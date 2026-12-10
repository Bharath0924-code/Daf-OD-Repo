from pathlib import Path

p = Path("market_normalizer.py")
t = p.read_text(encoding="utf-8")

t = t.replace(
    "self._tag_lookup: dict[tuple[str, str], tuple[str, dict[str, Any]]] = {}",
    "self._tag_lookup: dict[tuple[str, str], list[tuple[str, dict[str, Any]]]] = {}",
)
t = t.replace(
    "self._tag_lookup[(sport_code, tag)] = (m_key, m_cfg)",
    "self._tag_lookup.setdefault((sport_code, tag), []).append((m_key, m_cfg))",
)

start_marker = "            matched = self._tag_lookup.get((sport_code, m_desc_low))"
end_marker = "            rule = self._effective_market_rule(sport_code, m_cfg)"

s_idx = t.find(start_marker)
e_idx = t.find(end_marker, s_idx) if s_idx != -1 else -1

assert s_idx != -1 and e_idx != -1, f"Markers not found: s_idx={s_idx}, e_idx={e_idx}"

replacement = """            candidates = self._tag_lookup.get((sport_code, m_desc_low))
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
"""

t = t[:s_idx] + replacement + t[e_idx:]
p.write_text(t, encoding="utf-8")
print("Successfully patched market_normalizer.py")
