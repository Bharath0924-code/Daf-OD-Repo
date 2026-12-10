from __future__ import annotations

import json
import os
import requests
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from supabase import create_client
from grader_and_patterns import classify_move, odds_band_label

load_dotenv(override=True)


class DayBoardScanner:
    def __init__(self, config_path: str | Path = "markets_config.json"):
        cfg = json.loads(Path(config_path).read_text(encoding="utf-8-sig"))
        self.policy = cfg.get("default_market_policy", {})
        band = self.policy.get("target_odds_band") or {"min": 1.30, "max": 6.00}
        self.band_min = float(band.get("min", 1.30))
        self.band_max = float(band.get("max", 6.00))
        self.min_sample_size = int(self.policy.get("min_sample_size", 30))
        self.min_expected_ev = float(self.policy.get("min_expected_ev", 0.03))
        self.alerts_enabled = bool(self.policy.get("enable_alerts", True))

    def scan_and_log_alerts(self, supabase_client: Any, checkpoint: str = "DRIFT") -> list[dict[str, Any]]:
        if not self.alerts_enabled:
            return []

        c_res = (
            supabase_client.table("cohort_stats")
            .select("*")
            .gte("sample_size", self.min_sample_size)
            .gte("expected_ev", self.min_expected_ev)
            .execute()
        )
        valid_cohorts = c_res.data or []
        if not valid_cohorts:
            return []

        cohort_lookup: dict[tuple[str, str, str, float, str, str], dict[str, Any]] = {}
        for c in valid_cohorts:
            key = (
                str(c.get("sport_code") or ""),
                str(c.get("market_type") or ""),
                str(c.get("market_scope") or "Match"),
                round(float(c.get("line") or 0.0), 2),
                str(c.get("odds_band") or ""),
                str(c.get("move_direction") or "FLAT"),
            )
            cohort_lookup[key] = c

        m_res = (
            supabase_client.table("match_markets")
            .select("*")
            .eq("status", "OPEN")
            .execute()
        )
        open_markets = m_res.data or []
        if not open_markets:
            return []

        match_res = supabase_client.table("matches").select("canonical_match_id,sport_code,sport").execute()
        match_sport_map: dict[str, str] = {}
        for mr in match_res.data or []:
            cid = mr.get("canonical_match_id")
            sp = mr.get("sport_code") or mr.get("sport")
            if cid and sp:
                match_sport_map[str(cid)] = str(sp).upper()

        now_iso = datetime.now(timezone.utc).isoformat()
        alerts_to_insert: list[dict[str, Any]] = []

        for mk in open_markets:
            cid = str(mk.get("canonical_match_id") or mk.get("match_id") or "")
            sp = match_sport_map.get(cid) or str(mk.get("sport") or "").upper()
            m_type = str(mk.get("market_type") or mk.get("market_key") or "")
            scope = str(mk.get("market_scope") or "Match")
            line_val = round(float(mk.get("line") or 0.0), 2)

            open_a = mk.get("opening_odds_a")
            close_a = mk.get("closing_odds_a") or mk.get("side_a_odds")
            move_dir = classify_move(
                float(open_a) if open_a else None,
                float(close_a) if close_a else None,
            )

            candidates = [
                ("SIDE_A", mk.get("side_a_odds"), mk.get("fair_prob_a")),
                ("SIDE_B", mk.get("side_b_odds"), mk.get("fair_prob_b")),
                ("DRAW", mk.get("draw_odds"), mk.get("fair_prob_draw")),
            ]

            for side_name, raw_odds, raw_fp in candidates:
                if raw_odds is None:
                    continue
                odds_val = float(raw_odds)
                if not (self.band_min <= odds_val <= self.band_max):
                    continue

                band_lbl = odds_band_label(odds_val, 0.25, self.band_min, self.band_max)
                cohort = cohort_lookup.get((sp, m_type, scope, line_val, band_lbl, move_dir))
                if not cohort:
                    continue

                w_low = float(cohort.get("wilson_lower_bound") or 0.0)
                fp_val = float(raw_fp) if raw_fp is not None else (1.0 / odds_val)
                if w_low <= fp_val:
                    continue

                ev = round((w_low * odds_val) - 1.0, 4)
                if ev < self.min_expected_ev:
                    continue

                alerts_to_insert.append({
                    "canonical_match_id": cid,
                    "sport_code": sp,
                    "market_type": m_type,
                    "market_scope": scope,
                    "line": line_val,
                    "checkpoint": checkpoint,
                    "recommended_side": side_name,
                    "entry_odds": round(odds_val, 3),
                    "fair_prob": round(fp_val, 4),
                    "cohort_sample_size": int(cohort.get("sample_size") or 0),
                    "wilson_lower_bound": round(w_low, 4),
                    "expected_ev": ev,
                    "actual_result": "PENDING",
                    "triggered_at": now_iso,
                })

        if alerts_to_insert:
            supabase_client.table("alert_log").upsert(
                alerts_to_insert,
                on_conflict="canonical_match_id,market_type,market_scope,line,checkpoint,recommended_side",
                ignore_duplicates=True,
            ).execute()

        return alerts_to_insert




def send_alert_log_telegram(alerts: list[dict[str, Any]], token: str | None = None, chat_id: str | None = None) -> int:
    tg_token = (token if token is not None else os.getenv("TELEGRAM_BOT_TOKEN", "")).strip()
    tg_chat = (chat_id if chat_id is not None else os.getenv("TELEGRAM_CHAT_ID", "")).strip()
    if not alerts or not tg_token or not tg_chat:
        return 0

    url = f"https://api.telegram.org/bot{tg_token}/sendMessage"
    sent = 0
    for a in alerts:
        text = (
            f"<b>Ovrline Signal [{a.get('checkpoint', 'DRIFT')}]</b>\n"
            f"Match: <code>{a.get('canonical_match_id', '')}</code> ({a.get('sport_code', '')})\n"
            f"Market: <b>{a.get('market_type', '')}</b> | Side: <b>{a.get('recommended_side', '')}</b> | Line: {a.get('line', 0.0)}\n"
            f"Entry Odds: <b>{a.get('entry_odds', '')}</b> | EV: <b>{a.get('expected_ev', '')}</b> | Wilson LB: {a.get('wilson_lower_bound', '')} (n={a.get('cohort_sample_size', 0)})"
        )
        try:
            resp = requests.post(
                url,
                json={"chat_id": tg_chat, "text": text, "parse_mode": "HTML"},
                timeout=15,
            )
            if resp.ok:
                sent += 1
        except Exception:
            pass
    return sent


if __name__ == "__main__":
    url = os.environ["SUPABASE_URL"].strip()
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"].strip()
    sb = create_client(url, key)
    scanner = DayBoardScanner("markets_config.json")
    found = scanner.scan_and_log_alerts(sb, checkpoint="DRIFT")
    tg_sent = send_alert_log_telegram(found)
    print(f"DayBoardScanner complete | New alerts logged: {len(found)} | Telegram sent: {tg_sent}")
