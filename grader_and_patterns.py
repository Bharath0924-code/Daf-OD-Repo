from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from supabase import create_client
import os

load_dotenv(override=True)


def wilson_lower_bound(wins: int, total: int, z: float = 1.64) -> float:
    if total <= 0 or wins <= 0:
        return 0.0
    p = wins / total
    z2 = z * z
    denom = 1.0 + z2 / total
    center = p + z2 / (2.0 * total)
    margin = z * math.sqrt((p * (1.0 - p) / total) + (z2 / (4.0 * total * total)))
    return round(max(0.0, (center - margin) / denom), 4)


def classify_move(open_odds: float | None, close_odds: float | None) -> str:
    if not open_odds or not close_odds or open_odds <= 1.0 or close_odds <= 1.0:
        return "FLAT"
    pct_diff = (close_odds - open_odds) / open_odds
    if pct_diff <= -0.03:
        return "STEAM"
    if pct_diff >= 0.03:
        return "DRIFT"
    return "FLAT"


def odds_band_label(odds_val: float, step: float = 0.25, min_val: float = 1.30, max_val: float = 6.00) -> str:
    clamped = max(min_val, min(max_val, float(odds_val)))
    bucket_idx = int((clamped - min_val) // step)
    low = round(min_val + bucket_idx * step, 2)
    high = round(min(max_val, low + step), 2)
    return f"{low:.2f}-{high:.2f}"


class GraderAndPatternEngine:
    def __init__(self, config_path: str | Path = "markets_config.json"):
        cfg = json.loads(Path(config_path).read_text(encoding="utf-8-sig"))
        self.policy = cfg.get("default_market_policy", {})
        band = self.policy.get("target_odds_band") or {"min": 1.30, "max": 6.00}
        self.band_min = float(band.get("min", 1.30))
        self.band_max = float(band.get("max", 6.00))
        self.min_sample_size = int(self.policy.get("min_sample_size", 30))
        self.min_expected_ev = float(self.policy.get("min_expected_ev", 0.03))

    def settle_match(
        self,
        supabase_client: Any,
        canonical_match_id: str,
        outcome_code: str,  # e.g. 'SIDE_A', 'SIDE_B', 'HOME', 'AWAY', 'DRAW', 'OVER', 'UNDER', 'YES', 'NO', 'VOID'
        settled_at: str | None = None,
    ) -> dict[str, int]:
        ts = settled_at or datetime.now(timezone.utc).isoformat()
        norm_code = str(outcome_code or "").upper().strip()

        if norm_code in ("VOID", "ABANDONED", "NO_RESULT", "CANCELLED", "RETIRED", "WALKOVER"):
            supabase_client.table("matches").update({
                "status": "VOID",
                "match_phase": "VOID",
                "is_completed": True,
                "updated_at": ts,
            }).eq("canonical_match_id", canonical_match_id).execute()

            supabase_client.table("match_markets").update({
                "status": "VOID",
                "updated_at": ts,
            }).eq("canonical_match_id", canonical_match_id).execute()
            return {"settled_markets": 0, "patterns_written": 0, "voided": 1}

        m_res = supabase_client.table("matches").select("*").eq("canonical_match_id", canonical_match_id).limit(1).execute()
        match_row = (m_res.data or [None])[0]
        if not match_row:
            return {"settled_markets": 0, "patterns_written": 0, "voided": 0}

        mk_res = supabase_client.table("match_markets").select("*").eq("canonical_match_id", canonical_match_id).execute()
        markets = mk_res.data or []
        snap_res = (
            supabase_client.table("odds_snapshots")
            .select("*")
            .eq("canonical_match_id", canonical_match_id)
            .order("captured_at", desc=False)
            .execute()
        )
        snaps = snap_res.data or []

        patterns_to_upsert: list[dict[str, Any]] = []
        settled_count = 0

        for mk in markets:
            m_type = mk.get("market_type") or mk.get("market_key") or "UNKNOWN"
            m_scope = mk.get("market_scope") or "Match"
            line_val = float(mk.get("line") or 0.0)
            mid = mk.get("dafabet_market_id") or ""
            period_id = int(mk.get("period_id") or 100)

            win_odds = None
            if norm_code in ("SIDE_A", "HOME", "OVER", "YES"):
                win_odds = mk.get("side_a_odds")
            elif norm_code in ("SIDE_B", "AWAY", "UNDER", "NO"):
                win_odds = mk.get("side_b_odds")
            elif norm_code == "DRAW":
                win_odds = mk.get("draw_odds")

            supabase_client.table("match_markets").update({
                "status": "SETTLED",
                "winning_side": norm_code,
                "winning_odds": win_odds,
                "updated_at": ts,
            }).eq("id", mk["id"]).execute()
            settled_count += 1

            mk_snaps = [
                s for s in snaps
                if str(s.get("dafabet_market_id")) == str(mid)
                and int(s.get("period_id") or 100) == period_id
                and float(s.get("line") or 0.0) == line_val
            ]

            def _side_price(snap: dict[str, Any]) -> float | None:
                if norm_code in ("SIDE_A", "HOME", "OVER", "YES"):
                    return snap.get("odds_a")
                if norm_code in ("SIDE_B", "AWAY", "UNDER", "NO"):
                    return snap.get("odds_b")
                if norm_code == "DRAW":
                    return snap.get("draw_odds")
                return None

            open_p = next((_side_price(s) for s in mk_snaps if s.get("checkpoint") == "OPEN" and _side_price(s)), None) or win_odds
            toss_p = next((_side_price(s) for s in mk_snaps if s.get("checkpoint") == "POST_TOSS" and _side_price(s)), None)
            inn1_p = next((_side_price(s) for s in mk_snaps if s.get("checkpoint") == "POST_INNINGS_1" and _side_price(s)), None)
            close_p = next((_side_price(s) for s in reversed(mk_snaps) if _side_price(s)), None) or win_odds

            if close_p is not None and float(close_p) > 1.0:
                trajectory = [
                    {
                        "checkpoint": s.get("checkpoint"),
                        "odds_a": s.get("odds_a"),
                        "odds_b": s.get("odds_b"),
                        "draw_odds": s.get("draw_odds"),
                        "captured_at": s.get("captured_at"),
                    }
                    for s in mk_snaps
                ]
                patterns_to_upsert.append({
                    "source_match_id": canonical_match_id,
                    "sport_code": match_row.get("sport_code") or match_row.get("sport") or "UNKNOWN",
                    "league_name": match_row.get("league_name") or match_row.get("league"),
                    "market_type": m_type,
                    "market_scope": m_scope,
                    "line": line_val,
                    "winning_side": norm_code,
                    "opening_winning_odds": open_p,
                    "pre_toss_winning_odds": toss_p,
                    "post_innings_winning_odds": inn1_p,
                    "closing_winning_odds": round(float(close_p), 3),
                    "move_direction": classify_move(
                        float(open_p) if open_p else None,
                        float(close_p) if close_p else None,
                    ),
                    "odds_trajectory": trajectory,
                    "settled_at": ts,
                })

        if patterns_to_upsert:
            supabase_client.table("winning_odds_patterns").upsert(
                patterns_to_upsert,
                on_conflict="source_match_id,market_type,market_scope,line",
            ).execute()

        supabase_client.table("matches").update({
            "status": "FINISHED",
            "match_phase": "FINISHED",
            "winner_side": norm_code,
            "is_completed": True,
            "updated_at": ts,
        }).eq("canonical_match_id", canonical_match_id).execute()

        return {
            "settled_markets": settled_count,
            "patterns_written": len(patterns_to_upsert),
            "voided": 0,
        }

    def refresh_cohort_stats(self, supabase_client: Any, as_of_iso: str | None = None) -> int:
        cutoff = as_of_iso or datetime.now(timezone.utc).isoformat()
        p_res = (
            supabase_client.table("winning_odds_patterns")
            .select("*")
            .lt("settled_at", cutoff)
            .execute()
        )
        rows = p_res.data or []
        if not rows:
            return 0

        buckets: dict[tuple[str, str, str, float, str, str], list[float]] = {}
        for r in rows:
            odds_val = float(r.get("closing_winning_odds") or 0.0)
            if not (self.band_min <= odds_val <= self.band_max):
                continue
            sp = str(r.get("sport_code") or "")
            m_type = str(r.get("market_type") or "")
            scope = str(r.get("market_scope") or "Match")
            line_val = round(float(r.get("line") or 0.0), 2)
            band_lbl = odds_band_label(odds_val, 0.25, self.band_min, self.band_max)
            move_dir = str(r.get("move_direction") or "FLAT")
            key = (sp, m_type, scope, line_val, band_lbl, move_dir)
            buckets.setdefault(key, []).append(odds_val)

        today_str = datetime.now(timezone.utc).date().isoformat()
        cohort_rows: list[dict[str, Any]] = []
        for (sp, m_type, scope, line_val, band_lbl, move_dir), win_odds_list in buckets.items():
            total = len(win_odds_list)
            wins = total
            raw_rate = round(wins / total, 4) if total > 0 else 0.0
            w_low = wilson_lower_bound(wins, total)
            avg_odds = round(sum(win_odds_list) / total, 3) if total > 0 else 0.0
            ev = round((w_low * avg_odds) - 1.0, 4)
            is_valid = (total >= self.min_sample_size) and (ev >= self.min_expected_ev)
            cohort_rows.append({
                "as_of_date": today_str,
                "sport_code": sp,
                "market_type": m_type,
                "market_scope": scope,
                "line": line_val,
                "odds_band": band_lbl,
                "move_direction": move_dir,
                "sample_size": wins,
                "wins": wins,
                "raw_win_rate": raw_rate,
                "wilson_lower_bound": w_low,
                "avg_closing_odds": avg_odds,
                "expected_ev": ev,
                "is_validated": is_valid,
                "updated_at": cutoff,
            })

        if cohort_rows:
            supabase_client.table("cohort_stats").upsert(
                cohort_rows,
                on_conflict="as_of_date,sport_code,market_type,market_scope,line,odds_band,move_direction",
            ).execute()
        return len(cohort_rows)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Grade finished matches and refresh cohort_stats")
    parser.add_argument("--settle", dest="match_id", default="", help="canonical_match_id to settle")
    parser.add_argument("--outcome", dest="outcome", default="", help="Outcome code (e.g. HOME, AWAY, DRAW, OVER, UNDER, YES, NO, VOID)")
    parser.add_argument("--settled-at", dest="settled_at", default="", help="Optional ISO timestamp")
    args = parser.parse_args()

    url = os.environ["SUPABASE_URL"].strip()
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"].strip()
    sb = create_client(url, key)
    engine = GraderAndPatternEngine("markets_config.json")

    if args.match_id.strip():
        if not args.outcome.strip():
            raise SystemExit("--outcome is required when --settle is provided")
        summary = engine.settle_match(
            sb,
            canonical_match_id=args.match_id.strip(),
            outcome_code=args.outcome.strip(),
            settled_at=args.settled_at.strip() or None,
        )
        print(f"Settled {args.match_id.strip()} ({args.outcome.strip().upper()}): {summary}")

    updated = engine.refresh_cohort_stats(sb)
    print(f"GraderAndPatternEngine ready | Cohorts refreshed: {updated}")
