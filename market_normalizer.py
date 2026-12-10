from __future__ import annotations

import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def _slug(text: str) -> str:
    cleaned = re.sub(r"\[LIVE\]", "", str(text or ""), flags=re.IGNORECASE)
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "_", cleaned.strip().lower()).strip("_")
    return cleaned or "unknown"


def _strip_live_prefix(text: str) -> str:
    return re.sub(r"^\s*\[LIVE\]\s*", "", str(text or ""), flags=re.IGNORECASE).strip()


def compute_vig_and_fair_probs(odds_list: list[float]) -> tuple[float | None, list[float]]:
    valid = [o for o in odds_list if isinstance(o, (int, float)) and o > 1.0]
    if len(valid) < 2:
        return None, []
    implied = [1.0 / float(o) for o in valid]
    total_implied = sum(implied)
    if total_implied <= 0:
        return None, []
    vig_pct = round((total_implied - 1.0) * 100.0, 2)
    fair_probs = [round(p / total_implied, 4) for p in implied]
    return vig_pct, fair_probs


class MarketNormalizer:
    def __init__(self, config_path: str | Path = "markets_config.json"):
        path = Path(config_path)
        raw = json.loads(path.read_text(encoding="utf-8-sig"))
        self.policy = raw.get("default_market_policy", {})
        self.sports_cfg: dict[str, dict[str, Any]] = raw.get("sports", {})
        self._code_to_sport: dict[str, str] = {}
        self._tag_lookup: dict[tuple[str, str], list[tuple[str, dict[str, Any]]]] = {}

        for sport_code, s_cfg in self.sports_cfg.items():
            if not s_cfg.get("enabled", True):
                continue
            daf_code = str(s_cfg.get("dafabet_code") or "").upper()
            if daf_code:
                self._code_to_sport[daf_code] = sport_code
            self._code_to_sport[sport_code.upper()] = sport_code

            for m_key, m_cfg in (s_cfg.get("markets") or {}).items():
                tags = list(m_cfg.get("dafabet_market_tags") or [])
                if m_cfg.get("dafabet_market_tag"):
                    tags.append(m_cfg["dafabet_market_tag"])
                for raw_tag in tags:
                    tag = str(raw_tag or "").strip().lower()
                    if tag:
                        self._tag_lookup.setdefault((sport_code, tag), []).append((m_key, m_cfg))

        self._last_seen_state: dict[tuple[str, str, int, float], dict[str, Any]] = {}

    def resolve_sport_code(self, raw_sport: str | None) -> str | None:
        if not raw_sport:
            return None
        token = _strip_live_prefix(raw_sport).upper().strip()
        if token in self._code_to_sport:
            return self._code_to_sport[token]
        for k, v in self._code_to_sport.items():
            if k and k in token:
                return v
        return None

    def build_canonical_match_id(self, sport_code: str, home_team: str, away_team: str, commence_time: str | None) -> str:
        h = _slug(_strip_live_prefix(home_team))
        a = _slug(_strip_live_prefix(away_team))
        pair_sorted = "__".join(sorted([h, a]))
        day_part = "nodate"
        if commence_time:
            m = re.match(r"^(\d{4}-\d{2}-\d{2})", str(commence_time).strip())
            if m:
                day_part = m.group(1)
        return f"{sport_code.lower()}__{pair_sorted}__{day_part}"

    def _effective_market_rule(self, sport_code: str, m_cfg: dict[str, Any]) -> dict[str, Any]:
        s_cfg = self.sports_cfg.get(sport_code, {})
        merged = dict(self.policy)
        for key in ("checkpoints",):
            if s_cfg.get(key):
                merged[key] = s_cfg[key]
        for key, val in m_cfg.items():
            merged[key] = val
        return merged

    def _extract_decimal_price(self, outcome: dict[str, Any]) -> float:
        cp = outcome.get("consolidatedPrice")
        if isinstance(cp, dict):
            cur = cp.get("currentPrice")
            if isinstance(cur, dict) and cur.get("decimal") is not None:
                return float(cur["decimal"])
        price = outcome.get("price")
        if isinstance(price, dict):
            val = price.get("decimal") or price.get("dec") or price.get("odds") or price.get("price")
            if val is not None:
                return float(val)
        elif price is not None:
            return float(price)
        for k in ("decimalOdds", "odds", "dec"):
            if outcome.get(k) is not None:
                return float(outcome[k])
        return 0.0

    def _extract_line(
        self,
        market: dict[str, Any],
        outcomes: list[dict[str, Any]],
        rule: dict[str, Any],
        rejections: list[dict[str, Any]],
        event_id: str,
        market_id: str,
        m_desc: str,
        sport_code: str,
    ) -> tuple[bool, float]:
        if not rule.get("has_line", False):
            return True, 0.0

        raw_line = market.get("line")
        if raw_line is None and market.get("handicap") is not None:
            raw_line = market.get("handicap")

        if raw_line is None:
            for out in outcomes:
                label = str(out.get("description") or out.get("name") or "")
                if "," in label and rule.get("reject_split_lines", True):
                    rejections.append({
                        "sport_code": sport_code,
                        "dafabet_event_id": event_id,
                        "dafabet_market_id": market_id,
                        "market_desc": m_desc,
                        "reason_code": "SPLIT_LINE",
                        "raw_sample": {"outcome": label},
                    })
                    return False, 0.0
                m = re.search(r"(\d+(?:\.\d+)?)", label)
                if m:
                    raw_line = float(m.group(1))
                    break

        if isinstance(raw_line, str):
            if "," in raw_line and rule.get("reject_split_lines", True):
                rejections.append({
                    "sport_code": sport_code,
                    "dafabet_event_id": event_id,
                    "dafabet_market_id": market_id,
                    "market_desc": m_desc,
                    "reason_code": "SPLIT_LINE",
                    "raw_sample": {"line": raw_line},
                })
                return False, 0.0
            try:
                line_val = float(raw_line.strip())
            except ValueError:
                return False, 0.0
        elif isinstance(raw_line, (int, float)):
            line_val = float(raw_line)
        else:
            return False, 0.0

        allowed_lines = rule.get("allowed_lines")
        if allowed_lines is not None and line_val not in [float(x) for x in allowed_lines]:
            return False, 0.0

        min_line = rule.get("min_line")
        max_line = rule.get("max_line")
        if min_line is not None and line_val < float(min_line):
            return False, 0.0
        if max_line is not None and line_val > float(max_line):
            return False, 0.0

        return True, round(line_val, 2)

    def normalize_batch(
        self,
        raw_markets: list[dict[str, Any]],
        events_by_id: dict[str, dict[str, Any]],
        market_to_event: dict[str, str],
        checkpoint_hint: str = "OPEN",
        fetched_at: str | None = None,
    ) -> dict[str, list[dict[str, Any]]]:
        ts = fetched_at or datetime.now(timezone.utc).isoformat()
        matches_map: dict[str, dict[str, Any]] = {}
        markets_map: dict[tuple[str, str, int, float], dict[str, Any]] = {}
        snapshots: list[dict[str, Any]] = []
        rejections: list[dict[str, Any]] = []
        sport_counts: dict[str, dict[str, int]] = {}

        def _bump(sp: str, key: str, inc: int = 1) -> None:
            bucket = sport_counts.setdefault(sp, {"events": 0, "upserted": 0, "rejected": 0})
            bucket[key] += inc

        for eid, ev in events_by_id.items():
            sp = self.resolve_sport_code(ev.get("sport_code") or ev.get("sport"))
            if not sp:
                continue
            _bump(sp, "events", 1)
            home = _strip_live_prefix(ev.get("home_team") or "")
            away = _strip_live_prefix(ev.get("away_team") or "")
            commence = ev.get("commence_time")
            c_id = self.build_canonical_match_id(sp, home, away, commence)
            is_live = bool(ev.get("is_live"))
            matches_map[c_id] = {
                "id": c_id,
                "canonical_match_id": c_id,
                "dafabet_event_id": str(eid),
                "sport": sp,
                "sport_code": sp,
                "league": ev.get("league_name") or sp,
                "league_name": ev.get("league_name") or sp,
                "home_team": home,
                "away_team": away,
                "kickoff_at": commence,
                "status": "LIVE" if is_live else "PREMATCH",
                "match_phase": "PREMATCH",
                "last_seen_at": ts,
                "last_odds_at": ts,
                "updated_at": ts,
            }

        for m in raw_markets:
            if not isinstance(m, dict):
                continue
            mid = str(m.get("id") or "")
            eid = str(m.get("eventId") or market_to_event.get(mid) or "")
            ev = events_by_id.get(eid)
            if not ev:
                continue

            sport_code = self.resolve_sport_code(ev.get("sport_code") or ev.get("sport"))
            if not sport_code:
                continue

            m_desc_raw = str(m.get("description") or "").strip()
            m_desc_low = m_desc_raw.lower()
            candidates = self._tag_lookup.get((sport_code, m_desc_low))
            if not candidates:
                rejections.append({
                    "sport_code": sport_code,
                    "dafabet_event_id": eid,
                    "dafabet_market_id": mid,
                    "market_desc": m_desc_raw,
                    "reason_code": "NOT_ALLOWLISTED",
                    "raw_sample": {"description": m_desc_raw},
                })
                _bump(sport_code, "rejected", 1)
                continue

            period_id = int(m.get("periodId") if m.get("periodId") is not None else 100)
            matched = None
            all_allowed = []
            for cand_type, cand_cfg in candidates:
                cand_periods = [int(p) for p in (cand_cfg.get("period_ids") or [100])]
                all_allowed.extend(cand_periods)
                if period_id in cand_periods:
                    matched = (cand_type, cand_cfg)
                    break
            if not matched:
                rejections.append({
                    "sport_code": sport_code,
                    "dafabet_event_id": eid,
                    "dafabet_market_id": mid,
                    "market_desc": m_desc_raw,
                    "reason_code": "NOT_ALLOWLISTED",
                    "raw_sample": {"periodId": period_id, "allowed": sorted(set(all_allowed))},
                })
                _bump(sport_code, "rejected", 1)
                continue

            market_type, m_cfg = matched
            rule = self._effective_market_rule(sport_code, m_cfg)

            active_outcomes = [
                o for o in (m.get("outcomes") or [])
                if isinstance(o, dict) and not o.get("hidden") and not o.get("withdrawn")
            ]

            seen_names: set[str] = set()
            parsed_items: list[tuple[str, float]] = []
            min_odds = float(rule.get("min_valid_odds", 1.20))
            max_odds = float(rule.get("max_valid_odds", 15.00))
            bad_odds = False

            for o in active_outcomes:
                label = str(o.get("description") or o.get("name") or "").strip()
                norm_label = label.lower()
                if norm_label in seen_names:
                    rejections.append({
                        "sport_code": sport_code,
                        "dafabet_event_id": eid,
                        "dafabet_market_id": mid,
                        "market_desc": m_desc_raw,
                        "reason_code": "DUPLICATE_RUNNER",
                        "raw_sample": {"outcome": label},
                    })
                    _bump(sport_code, "rejected", 1)
                    bad_odds = True
                    break
                seen_names.add(norm_label)
                price = self._extract_decimal_price(o)
                if price < min_odds or price > max_odds:
                    bad_odds = True
                    break
                parsed_items.append((label, round(price, 3)))

            if bad_odds:
                rejections.append({
                    "sport_code": sport_code,
                    "dafabet_event_id": eid,
                    "dafabet_market_id": mid,
                    "market_desc": m_desc_raw,
                    "reason_code": "BAD_ODDS",
                    "raw_sample": {"count": len(active_outcomes)},
                })
                _bump(sport_code, "rejected", 1)
                continue

            expected_sides = rule.get("sides") or []
            is_multi = expected_sides == ["MULTI"]
            if not is_multi and len(parsed_items) < len(expected_sides):
                rejections.append({
                    "sport_code": sport_code,
                    "dafabet_event_id": eid,
                    "dafabet_market_id": mid,
                    "market_desc": m_desc_raw,
                    "reason_code": "INCOMPLETE_PAIR",
                    "raw_sample": {"got": len(parsed_items), "expected": len(expected_sides)},
                })
                _bump(sport_code, "rejected", 1)
                continue

            line_ok, line_val = self._extract_line(m, active_outcomes, rule, rejections, eid, mid, m_desc_raw, sport_code)
            if not line_ok:
                _bump(sport_code, "rejected", 1)
                continue

            prices_only = [p for _, p in parsed_items]
            vig_pct, fair_probs = compute_vig_and_fair_probs(prices_only)
            max_vig = float(rule.get("max_vig_pct", 10.0))
            if vig_pct is not None and vig_pct > max_vig:
                rejections.append({
                    "sport_code": sport_code,
                    "dafabet_event_id": eid,
                    "dafabet_market_id": mid,
                    "market_desc": m_desc_raw,
                    "reason_code": "HIGH_VIG",
                    "raw_sample": {"vig_pct": vig_pct, "max_vig_pct": max_vig},
                })
                _bump(sport_code, "rejected", 1)
                continue

            c_id = self.build_canonical_match_id(
                sport_code,
                ev.get("home_team") or "",
                ev.get("away_team") or "",
                ev.get("commence_time"),
            )
            state_key = (c_id, mid, period_id, line_val)

            side_a_label, side_a_odds = parsed_items[0] if len(parsed_items) >= 1 else (None, None)
            side_b_label, side_b_odds = parsed_items[1] if len(parsed_items) >= 2 else (None, None)
            draw_label, draw_odds = parsed_items[2] if len(parsed_items) >= 3 and not is_multi else (None, None)

            band = rule.get("target_odds_band") or {"min": 1.30, "max": 6.00}
            in_target_band = any(float(band["min"]) <= p <= float(band["max"]) for p in prices_only)
            extra_map: dict[str, Any] = {lbl: prc for lbl, prc in parsed_items} if is_multi else {}
            extra_map["_in_target_band"] = in_target_band

            fp_a = fair_probs[0] if len(fair_probs) >= 1 else None
            fp_b = fair_probs[1] if len(fair_probs) >= 2 else None
            fp_d = fair_probs[2] if len(fair_probs) >= 3 and not is_multi else None

            prev = self._last_seen_state.get(state_key)
            price_changed = (
                prev is None
                or prev.get("odds_a") != side_a_odds
                or prev.get("odds_b") != side_b_odds
                or prev.get("draw_odds") != draw_odds
            )

            ckpt = checkpoint_hint if prev is None else ("DRIFT" if price_changed else checkpoint_hint)
            seen_count = (prev.get("seen_count", 0) + 1) if prev else 1
            open_a = prev.get("open_a", side_a_odds) if prev else side_a_odds
            open_b = prev.get("open_b", side_b_odds) if prev else side_b_odds
            open_d = prev.get("open_d", draw_odds) if prev else draw_odds

            market_row = {
                "canonical_match_id": c_id,
                "dafabet_market_id": mid,
                "period_id": period_id,
                "market_type": market_type,
                "market_scope": str(rule.get("scope") or "Match"),
                "line": line_val,
                "status": "OPEN",
                "side_a_label": side_a_label,
                "side_a_odds": side_a_odds,
                "side_b_label": side_b_label,
                "side_b_odds": side_b_odds,
                "draw_label": draw_label,
                "draw_odds": draw_odds,
                "extra_outcomes": extra_map,
                "vig_pct": vig_pct,
                "fair_prob_a": fp_a,
                "fair_prob_b": fp_b,
                "fair_prob_draw": fp_d,
                "opening_odds_a": open_a,
                "opening_odds_b": open_b,
                "opening_odds_draw": open_d,
                "seen_count": seen_count,
                "last_seen_at": ts,
                "updated_at": ts,
            }
            markets_map[state_key] = market_row
            _bump(sport_code, "upserted", 1)

            if price_changed and rule.get("record_snapshots", True):
                snapshots.append({
                    "canonical_match_id": c_id,
                    "dafabet_market_id": mid,
                    "period_id": period_id,
                    "market_type": market_type,
                    "market_scope": str(rule.get("scope") or "Match"),
                    "line": line_val,
                    "checkpoint": ckpt,
                    "odds_a": side_a_odds,
                    "odds_b": side_b_odds,
                    "draw_odds": draw_odds,
                    "fair_prob_a": fp_a,
                    "fair_prob_b": fp_b,
                    "fair_prob_draw": fp_d,
                    "vig_pct": vig_pct,
                    "captured_at": ts,
                })

            self._last_seen_state[state_key] = {
                "odds_a": side_a_odds,
                "odds_b": side_b_odds,
                "draw_odds": draw_odds,
                "open_a": open_a,
                "open_b": open_b,
                "open_d": open_d,
                "seen_count": seen_count,
            }

        health_rows = [
            {
                "sport_code": sp,
                "last_capture_at": ts,
                "events_seen": counts["events"],
                "markets_upserted": counts["upserted"],
                "rows_rejected": counts["rejected"],
                "status": "OK",
            }
            for sp, counts in sport_counts.items()
        ]

        return {
            "matches": list(matches_map.values()),
            "match_markets": list(markets_map.values()),
            "odds_snapshots": snapshots,
            "rejected_feed_rows": rejections,
            "feed_health": health_rows,
        }


def _exec_with_retry(fn, attempts: int = 3):
    last_exc = None
    for idx in range(attempts):
        try:
            return fn()
        except Exception as exc:
            last_exc = exc
            if idx < attempts - 1:
                time.sleep(1.5 * (idx + 1))
    raise last_exc


def flush_to_supabase(supabase_client: Any, normalized: dict[str, list[dict[str, Any]]]) -> None:
    if normalized.get("matches"):
        _exec_with_retry(
            lambda: supabase_client.table("matches")
            .upsert(normalized["matches"], on_conflict="canonical_match_id")
            .execute()
        )
    if normalized.get("match_markets"):
        _exec_with_retry(
            lambda: supabase_client.table("match_markets")
            .upsert(
                normalized["match_markets"],
                on_conflict="canonical_match_id,dafabet_market_id,period_id,line",
            )
            .execute()
        )
    if normalized.get("odds_snapshots"):
        _exec_with_retry(
            lambda: supabase_client.table("odds_snapshots")
            .insert(normalized["odds_snapshots"])
            .execute()
        )
    if normalized.get("rejected_feed_rows"):
        _exec_with_retry(
            lambda: supabase_client.table("rejected_feed_rows")
            .insert(normalized["rejected_feed_rows"])
            .execute()
        )
    if normalized.get("feed_health"):
        _exec_with_retry(
            lambda: supabase_client.table("feed_health")
            .upsert(normalized["feed_health"], on_conflict="sport_code")
            .execute()
        )
    if normalized.get("match_markets"):
        from datetime import datetime, timezone
        now_iso = datetime.now(timezone.utc).isoformat()
        match_meta = {}
        for m in (normalized.get("matches") or []):
            if isinstance(m, dict):
                mid_key = m.get("canonical_match_id") or m.get("id")
                if mid_key:
                    match_meta[str(mid_key)] = m

        tick_rows = []
        for mk in normalized["match_markets"]:
            if not isinstance(mk, dict):
                continue
            cid = str(mk.get("canonical_match_id") or "")
            if not cid:
                continue
            meta = match_meta.get(cid) or {}
            if str(meta.get("status") or "").upper() != "LIVE":
                continue

            fk_match_id = str(meta.get("id") or cid)
            sport_name = str(meta.get("sport") or mk.get("sport_code") or "UNKNOWN").upper()
            mkt_key = str(mk.get("market_type") or "1X2")
            line_val = mk.get("line")
            is_susp = str(mk.get("status") or "OPEN").upper() != "OPEN"

            outcomes_payload = []
            for lbl, odd, open_o, fp in [
                (mk.get("side_a_label") or "HOME", mk.get("side_a_odds"), mk.get("opening_odds_a"), mk.get("fair_prob_a")),
                (mk.get("side_b_label") or "AWAY", mk.get("side_b_odds"), mk.get("opening_odds_b"), mk.get("fair_prob_b")),
                (mk.get("draw_label") or "DRAW", mk.get("draw_odds"), mk.get("opening_odds_draw"), mk.get("fair_prob_draw")),
            ]:
                if odd is None:
                    continue
                try:
                    live_o = float(odd)
                    if live_o <= 1.01:
                        continue
                except (TypeError, ValueError):
                    continue
                outcomes_payload.append({
                    "name": str(lbl),
                    "odds": live_o,
                    "opening_odds": float(open_o) if open_o is not None else live_o,
                    "fair_prob": float(fp) if fp is not None else None,
                })

            if not outcomes_payload:
                continue

            h_score = meta.get("home_score")
            a_score = meta.get("away_score")
            tick_rows.append({
                "match_id": fk_match_id,
                "sport": sport_name,
                "market_key": mkt_key,
                "line": line_val,
                "outcomes": outcomes_payload,
                "is_suspended": is_susp,
                "match_clock": meta.get("match_clock") or meta.get("clock") or "LIVE",
                "home_score": int(h_score) if isinstance(h_score, (int, float)) else None,
                "away_score": int(a_score) if isinstance(a_score, (int, float)) else None,
                "captured_at": now_iso,
            })

        if tick_rows:
            try:
                _exec_with_retry(
                    lambda: supabase_client.table("live_odds_ticks")
                    .insert(tick_rows[:600])
                    .execute()
                )
            except Exception as exc:
                print(f"[flush_to_supabase] live_odds_ticks insert skipped: {exc}")
