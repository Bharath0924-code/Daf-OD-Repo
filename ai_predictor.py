from dotenv import load_dotenv
load_dotenv(override=True)

import os
import re
import math
from datetime import datetime, timezone
from supabase import create_client

SUPABASE_URL = (os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL") or "").strip()
SUPABASE_KEY = (
    os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    or os.getenv("SUPABASE_KEY")
    or os.getenv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
    or ""
).strip()

supabase = create_client(SUPABASE_URL, SUPABASE_KEY) if (SUPABASE_URL and SUPABASE_KEY) else None

AVAILABLE_8_GAMES = (
    "CRICKET",
    "FOOTBALL",
    "BASKETBALL",
    "TENNIS",
    "TABLE_TENNIS",
    "VOLLEYBALL",
    "BADMINTON",
    "ESPORTS",
    "HOCKEY",
)


def detect_sport_name(sport_val: str, home: str = "", away: str = "") -> str:
    blob = f"{sport_val} {home} {away}".lower()
    if any(k in blob for k in ("simulated reality", "virtual cricket", "e-soccer", "e-basketball", "\bsrl\b")):
        return "SIMULATED_EXCLUDED"
    if "[cricket]" in blob or "cricket" in blob or "t20" in blob or "odi" in blob or "test match" in blob:
        return "CRICKET"
    if "basketball" in blob or "nba" in blob or "wnba" in blob or "euroleague" in blob or "bcl" in blob:
        return "BASKETBALL"
    if any(k in blob for k in ("table tennis", "table_tennis", "tt cup", "setka cup", "challenger series tt", "\\btt\\b")):
        return "TABLE_TENNIS"
    if "tennis" in blob or "atp" in blob or "wta" in blob or "challenger" in blob or "itf" in blob:
        return "TENNIS"
    if "volleyball" in blob or "cev" in blob:
        return "VOLLEYBALL"
    if "badminton" in blob or "bwf" in blob:
        return "BADMINTON"
    if any(k in blob for k in ("esports", "cs2", "counter-strike", "dota", "league of legends", "valorant", "iem", "blast", "esl pro", "pgl", "vct", "lck", "lpl", "lec")):
        return "ESPORTS"
    if any(k in blob for k in ("hockey", "nhl", "khl", "ahl", "shl", "liiga", "del", "pwhl", "iihf")):
        return "HOCKEY"
    return "FOOTBALL"


def classify_division_tags(sport_val: str, home: str = "", away: str = "") -> tuple[str, str]:
    blob = f"{sport_val} {home} {away}".lower()
    is_women = bool(
        re.search(r"\b(women|womens|women's|ladies|wsl|wnba|wta|wbbl|wpl|wodi|wt20i|pwhl|w)\b", blob)
        or "(w)" in blob
        or "-w" in blob
    )
    gender = "WOMEN" if is_women else "MEN"

    is_youth_res = bool(
        re.search(r"\b(u17|u18|u19|u20|u21|u23|youth|primavera|reserves|reserve|ii)\b", blob)
    )
    age_group = "U21_RES" if is_youth_res else "SENIOR"
    return gender, age_group


def classify_tier(sport_val: str, home: str = "", away: str = "") -> str:
    blob = f"{sport_val} {home} {away}".lower()
    intl_keys = [
        "international", "icc", "world cup", "champions league", "europa",
        "english premier league", "la liga", "serie a", "bundesliga", "ligue 1",
        "nba", "euroleague", "odi", "t20i", "test match", "ashes",
        "iem", "blast", "esl pro", "pgl", "vct", "lck", "lpl", "lec", "the international",
    ]
    return "INTL_TIER1" if any(k in blob for k in intl_keys) else "DOMESTIC_REG"


def wilson_lb_pct(wins: int, total: int, z: float = 1.2816) -> float:
    if total <= 0:
        return 0.0
    p = wins / total
    z2 = z * z
    denom = 1.0 + z2 / total
    centre = p + z2 / (2.0 * total)
    spread = z * math.sqrt((p * (1.0 - p) + z2 / (4.0 * total)) / total)
    return round(100.0 * max(0.0, (centre - spread) / denom), 1)


def summarize_quant_odds_pairs(limit: int = 20) -> None:
    if not supabase:
        print("Missing Supabase credentials; skipping quant summary.")
        return

    now_iso = datetime.now(timezone.utc).isoformat()
    settled_res = (
        supabase.table("graded_line_outcomes")
        .select("sport,home_team,away_team,closing_odds,winning_odds,grade_status")
        .in_("grade_status", ["WON", "LOST"])
        .limit(5000)
        .execute()
    )

    tallies: dict[tuple[str, str, str, str, str], dict[str, float]] = {}
    for r in settled_res.data or []:
        kind = detect_sport_name(str(r.get("sport") or ""), str(r.get("home_team") or ""), str(r.get("away_team") or ""))
        if kind not in AVAILABLE_8_GAMES:
            continue
        gender, age_group = classify_division_tags(str(r.get("sport") or ""), str(r.get("home_team") or ""), str(r.get("away_team") or ""))
        tier = classify_tier(str(r.get("sport") or ""), str(r.get("home_team") or ""), str(r.get("away_team") or ""))
        if kind == "ESPORTS" and tier != "INTL_TIER1":
            continue
        odds = float(r.get("closing_odds") or r.get("winning_odds") or 0.0)
        if odds <= 1.0:
            continue
        band = "1.30-1.74" if odds < 1.75 else ("1.75-2.20" if odds <= 2.20 else "2.21+")
        b = tallies.setdefault((kind, gender, age_group, tier, band), {"wins": 0.0, "losses": 0.0})
        if str(r.get("grade_status")).upper() == "WON":
            b["wins"] += 1.0
        else:
            b["losses"] += 1.0

    resp = (
        supabase.table("prematch_totals")
        .select("match_id,sport,home_team,away_team,commence_time,outcome_name,point,odds")
        .eq("bookmaker", "Dafabet")
        .gt("commence_time", now_iso)
        .order("commence_time", desc=False)
        .limit(200)
        .execute()
    )

    pairs: dict[tuple[str, float], dict] = {}
    for r in resp.data or []:
        k = (str(r["match_id"]), float(r["point"]))
        pairs.setdefault(k, {"meta": r})[str(r["outcome_name"]).strip()] = float(r["odds"])

    shown = 0
    for (_, point), item in pairs.items():
        if "Over" not in item or "Under" not in item:
            continue
        meta = item["meta"]
        kind = detect_sport_name(str(meta.get("sport") or ""), str(meta.get("home_team") or ""), str(meta.get("away_team") or ""))
        if kind not in AVAILABLE_8_GAMES:
            continue
        gender, age_group = classify_division_tags(str(meta.get("sport") or ""), str(meta.get("home_team") or ""), str(meta.get("away_team") or ""))
        tier = classify_tier(str(meta.get("sport") or ""), str(meta.get("home_team") or ""), str(meta.get("away_team") or ""))
        if kind == "ESPORTS" and tier != "INTL_TIER1":
            continue

        o_odds, u_odds = float(item["Over"]), float(item["Under"])
        imp_o, imp_u = 1.0 / o_odds, 1.0 / u_odds
        vig_pct = round(((imp_o + imp_u) - 1.0) * 100.0, 2)
        fair_over_pct = round((imp_o / (imp_o + imp_u)) * 100.0, 1)

        band = "1.30-1.74" if o_odds < 1.75 else ("1.75-2.20" if o_odds <= 2.20 else "2.21+")
        st = tallies.get((kind, gender, age_group, tier, band), {"wins": 0.0, "losses": 0.0})
        tot = int(st["wins"] + st["losses"])
        win_pct = round(100.0 * st["wins"] / tot, 1) if tot > 0 else 0.0
        wlb_pct = wilson_lb_pct(int(st["wins"]), tot) if tot > 0 else 0.0

        print(
            f"[{kind}/{gender}/{age_group}/{tier}] {meta['home_team']} vs {meta['away_team']} (Line {point:g}): "
            f"Over {o_odds:.2f} / Under {u_odds:.2f} | Vig {vig_pct}% | Fair Over {fair_over_pct}% | "
            f"DB Band {band}: {int(st['wins'])}W-{int(st['losses'])}L ({win_pct}%, WLB {wlb_pct}%)"
        )
        shown += 1
        if shown >= limit:
            break


if __name__ == "__main__":
    summarize_quant_odds_pairs(limit=20)
