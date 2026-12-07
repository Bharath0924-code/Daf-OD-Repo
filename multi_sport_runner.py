from dotenv import load_dotenv
from pathlib import Path

for env_file in (".env", ".env.local"):
    if Path(env_file).exists():
        load_dotenv(dotenv_path=Path(env_file), override=True)

import os
import re
from datetime import datetime, timezone
from playwright.sync_api import sync_playwright
from supabase import create_client

SUPABASE_URL = os.environ["SUPABASE_URL"].strip()
SUPABASE_SERVICE_ROLE_KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"].strip()
DAFABET_PROXY = os.getenv("DAFABET_PROXY")

# Set INCLUDE_FOOT_AND_CRIC=1 only if you want multi_sport_runner.py to also collect FOOT & CRIC
INCLUDE_FOOT_AND_CRIC = os.getenv("INCLUDE_FOOT_AND_CRIC", "1").strip() != "0"

# Strictly scoped to UI SportFilter options and selected full-match markets
UI_SPORT_CONFIG = {
    "TENN": {
        "tag": "TENNIS",
        "allow_winner": True,
        "allow_totals": True,
        "min_pt": 12.5,
        "max_pt": 55.5,
    },
    "BASK": {
        "tag": "BASKETBALL",
        "allow_winner": True,
        "allow_totals": True,
        "min_pt": 120.5,
        "max_pt": 275.5,
    },
    "TABL": {
        "tag": "TABLE_TENNIS",
        "allow_winner": True,
        "allow_totals": True,
        "min_pt": 45.5,
        "max_pt": 135.5,
    },
    "ICEH": {
        "tag": "ICE_HOCKEY",
        "allow_winner": True,
        "allow_totals": True,
        "min_pt": 3.5,
        "max_pt": 9.5,
    },
}

if INCLUDE_FOOT_AND_CRIC:
    UI_SPORT_CONFIG["FOOT"] = {
        "tag": "FOOTBALL",
        "allow_winner": True,
        "allow_totals": True,
        "min_pt": 0.5,
        "max_pt": 9.5,
    }
    UI_SPORT_CONFIG["CRIC"] = {
        "tag": "CRICKET",
        "allow_winner": True,
        "allow_totals": True,
        "min_pt": 20.0,
        "max_pt": 850.0,
    }

DEFAULT_URLS = [
    "https://sports.playveer.com/in/sports/239-TENN",
    "https://sports.playveer.com/in/live/sport/239-TENN",
    "https://sports.playveer.com/in/sports/227-BASK",
    "https://sports.playveer.com/in/live/sport/227-BASK",
    "https://sports.playveer.com/in/sports/245-TABL",
    "https://sports.playveer.com/in/live/sport/245-TABL",
    "https://sports.playveer.com/in/sports/210-ICEH",
    "https://sports.playveer.com/in/live/sport/210-ICEH",
]
if INCLUDE_FOOT_AND_CRIC:
    DEFAULT_URLS.extend([
        "https://sports.playveer.com/in/sports/240-FOOT",
        "https://sports.playveer.com/in/sports/215-CRIC",
        "https://sports.playveer.com/in/live/sport/215-CRIC",
    ])

raw_urls = os.getenv("DAFABET_MULTISPORT_URLS", ",".join(DEFAULT_URLS))
TARGET_URLS = [u.strip() for u in raw_urls.split(",") if u.strip()]

supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)


def is_simulated(blob: str) -> bool:
    low = blob.lower()
    return (
        "simulated reality" in low
        or "virtual" in low
        or "electronic league" in low
        or "e-basket" in low
        or "e-hockey" in low
        or "e-football" in low
        or "e-soccer" in low
        or "e-cricket" in low
        or "esport" in low
        or bool(re.search(r"\bsrl\b", low))
    )


def split_teams(description: str) -> tuple[str, str]:
    for sep in [" vs ", " v ", " - "]:
        if sep in description:
            parts = description.split(sep, 1)
            return parts[0].strip(), parts[1].strip()
    return description.strip(), "Opponent"


def extract_league(event_paths: list, fallback: str) -> str:
    if not isinstance(event_paths, list) or not event_paths:
        return fallback
    names = [p.get("description") for p in event_paths if isinstance(p, dict) and p.get("description")]
    if len(names) >= 3:
        return f"{names[1]} - {names[2]}"
    return names[-1] if names else fallback


def extract_decimal_price(outcome: dict) -> float:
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


def index_event(ev: dict, events_by_id: dict, market_to_event: dict, is_live: bool):
    if not isinstance(ev, dict):
        return
    sp_code = str(ev.get("sportCode") or "").upper()
    cfg = UI_SPORT_CONFIG.get(sp_code)
    if not cfg:
        return

    eid = ev.get("id")
    desc = ev.get("description") or ""
    if not eid or not desc:
        return

    league = extract_league(ev.get("eventPaths") or [], cfg["tag"])
    if is_simulated(f"{sp_code} {league} {desc}"):
        return

    home, away = split_teams(desc)
    tag = f"[LIVE] [{cfg['tag']}] {league}" if is_live else f"[{cfg['tag']}] {league}"
    commence = ev.get("eventDate") or datetime.now(timezone.utc).isoformat()

    events_by_id[str(eid)] = {
        "match_id": str(eid),
        "sp_code": sp_code,
        "sport": tag,
        "home_team": home,
        "away_team": away,
        "commence_time": str(commence),
    }
    for m in ev.get("markets") or []:
        if isinstance(m, dict) and m.get("id") is not None:
            market_to_event[str(m["id"])] = str(eid)
        elif isinstance(m, (int, str)):
            market_to_event[str(m)] = str(eid)


def normalize_side(o_desc: str, home: str, away: str, idx: int) -> str | None:
    low = o_desc.lower().strip()
    h_low = home.lower().strip()
    a_low = away.lower().strip()
    if low in ("1", "home", h_low) or (len(h_low) >= 4 and h_low in low):
        return "Home"
    if low in ("2", "away", a_low) or (len(a_low) >= 4 and a_low in low):
        return "Away"
    if "draw" in low or "tie" in low or low == "x":
        return "Draw"
    return "Home" if idx == 0 else ("Away" if idx == 1 else None)


def extract_market_scope(m_desc: str, sp_code: str) -> str:
    d = m_desc.lower()
    # Cricket overs: e.g., "6 overs", "10 ov", "12 overs", "15 overs", "first 6 overs"
    ov_m = re.search(r"(?:first\s+|1st\s+|2nd\s+)?(\d{1,2})\s*(?:overs?|ov\b)", d)
    inn_prefix = "2nd Inn " if ("2nd inn" in d or "second inn" in d) else ("1st Inn " if ("1st inn" in d or "first inn" in d) else "")
    if ov_m:
        return f"{inn_prefix}{ov_m.group(1)} Ov".strip()
    if inn_prefix:
        return inn_prefix.strip()
    if "1st half" in d or "first half" in d or re.search(r"\b1h\b", d):
        return "1H"
    if "2nd half" in d or "second half" in d or re.search(r"\b2h\b", d):
        return "2H"
    set_m = re.search(r"(?:set\s*(\d)|(\d)(?:st|nd|rd|th)\s*set)", d)
    if set_m:
        sn = set_m.group(1) or set_m.group(2)
        return f"Set {sn}"
    qtr_m = re.search(r"(?:q\s*(\d)|quarter\s*(\d)|(\d)(?:st|nd|rd|th)\s*quarter)", d)
    if qtr_m:
        qn = qtr_m.group(1) or qtr_m.group(2) or qtr_m.group(3)
        return f"Q{qn}"
    per_m = re.search(r"(?:period\s*(\d)|(\d)(?:st|nd|rd|th)\s*period)", d)
    if per_m:
        pn = per_m.group(1) or per_m.group(2)
        return f"P{pn}"
    return "Match"


def parse_selected_market(m: dict, events_by_id: dict, market_to_event: dict, captured: list, fetched_at: str):
    if not isinstance(m, dict) or m.get("status") not in (None, "open", "OPEN"):
        return
    mid = str(m.get("id") or "")
    eid = str(m.get("eventId") or market_to_event.get(mid) or "")
    ev_info = events_by_id.get(eid)
    if not ev_info:
        return

    sp_code = ev_info["sp_code"]
    cfg = UI_SPORT_CONFIG.get(sp_code)
    if not cfg:
        return

    m_desc = str(m.get("description") or "").strip().lower()
    outcomes = [o for o in (m.get("outcomes") or []) if isinstance(o, dict) and not o.get("hidden") and not o.get("withdrawn")]
    if not outcomes:
        return

    def add_row(outcome_label: str, pt: float, odds_val: float):
        if 1.01 <= odds_val <= 50.0:
            captured.append({
                "match_id": ev_info["match_id"],
                "sport": ev_info["sport"],
                "home_team": ev_info["home_team"],
                "away_team": ev_info["away_team"],
                "commence_time": ev_info["commence_time"],
                "bookmaker": "Dafabet",
                "outcome_name": outcome_label,
                "point": round(pt, 2),
                "odds": round(odds_val, 3),
                "fetched_at": fetched_at,
            })

    # 1. CRICKET: Toss Winner
    if sp_code == "CRIC" and "toss" in m_desc and "winner" in m_desc:
        for idx, out in enumerate(outcomes):
            o_desc = str(out.get("description") or out.get("name") or "").strip()
            side = normalize_side(o_desc, ev_info["home_team"], ev_info["away_team"], idx)
            if side in ("Home", "Away"):
                add_row(f"Toss {side}", 0.0, extract_decimal_price(out))
        return

    # 2. CRICKET: After 1st Innings Winner
    if sp_code == "CRIC" and ("1st inn" in m_desc or "first inn" in m_desc) and "winner" in m_desc:
        for idx, out in enumerate(outcomes):
            o_desc = str(out.get("description") or out.get("name") or "").strip()
            side = normalize_side(o_desc, ev_info["home_team"], ev_info["away_team"], idx)
            if side in ("Home", "Away", "Draw"):
                add_row(f"1st Inn {side}", 0.0, extract_decimal_price(out))
        return

    # 3. CRICKET: Over-by-over / Innings / Session Total Runs (e.g., 6 Ov, 10 Ov, 12 Ov, 1st Inn)
    if sp_code == "CRIC" and ("run" in m_desc or "total" in m_desc or "over/under" in m_desc or "overs" in m_desc) and not any(
        excl in m_desc for excl in ("player", "wicket", "six", "four", "boundary", "dismissal", "partnership")
    ):
        scope = extract_market_scope(m_desc, sp_code)
        for out in outcomes:
            o_desc = str(out.get("description") or out.get("name") or "").strip()
            ml = re.search(r"\b(Over|Under)\b\s*[:\-]?\s*(\d+(?:\.\d+)?)", o_desc, re.I)
            if ml:
                pt = float(ml.group(2))
                if 5.5 <= pt <= 900.0:
                    add_row(f"{scope} {ml.group(1).capitalize()}", pt, extract_decimal_price(out))
        return

    # 4. TENNIS: Set Winner / Set 1 Games O/U
    if sp_code == "TENN":
        if ("set 1" in m_desc or "1st set" in m_desc or "first set" in m_desc) and ("game" in m_desc or "total" in m_desc):
            for out in outcomes:
                o_desc = str(out.get("description") or out.get("name") or "").strip()
                ml = re.match(r"^(Over|Under)\s*[:\-]?\s*(\d+(?:\.\d+)?)$", o_desc, re.I)
                if ml:
                    add_row(f"Set1 {ml.group(1).capitalize()}", float(ml.group(2)), extract_decimal_price(out))
            return
        if ("set winner" in m_desc or "1st set winner" in m_desc or "2nd set winner" in m_desc):
            for idx, out in enumerate(outcomes):
                o_desc = str(out.get("description") or out.get("name") or "").strip()
                side = normalize_side(o_desc, ev_info["home_team"], ev_info["away_team"], idx)
                if side in ("Home", "Away"):
                    add_row(f"Set {side}", 0.0, extract_decimal_price(out))
            return

    # 5. BASKETBALL / TABLE TENNIS: Quarter Winner, Spread / Handicap, Team Totals
    if sp_code in ("BASK", "TABL"):
        if "quarter" in m_desc and "winner" in m_desc:
            for idx, out in enumerate(outcomes):
                o_desc = str(out.get("description") or out.get("name") or "").strip()
                side = normalize_side(o_desc, ev_info["home_team"], ev_info["away_team"], idx)
                if side in ("Home", "Away"):
                    add_row(f"Qtr {side}", 0.0, extract_decimal_price(out))
            return
        if ("spread" in m_desc or "handicap" in m_desc) and not any(x in m_desc for x in ("quarter", "half", "1st", "2nd")):
            for idx, out in enumerate(outcomes):
                o_desc = str(out.get("description") or out.get("name") or "").strip()
                hm = re.search(r"([+-]?\d+(?:\.\d+)?)\s*$", o_desc)
                pt = float(hm.group(1)) if hm else 0.0
                side = normalize_side(o_desc, ev_info["home_team"], ev_info["away_team"], idx)
                if side in ("Home", "Away"):
                    add_row(f"Spread {side}", pt, extract_decimal_price(out))
            return
        if "team total" in m_desc:
            for out in outcomes:
                o_desc = str(out.get("description") or out.get("name") or "").strip()
                ml = re.match(r"^(Over|Under)\s*[:\-]?\s*(\d+(?:\.\d+)?)$", o_desc, re.I)
                if ml:
                    add_row(f"Team {ml.group(1).capitalize()}", float(ml.group(2)), extract_decimal_price(out))
            return

    # 6. Double Chance (1X / X2 / 12)
    is_dc = "double chance" in m_desc
    if is_dc and not any(excl in m_desc for excl in ("half", "1st", "2nd", "set ", "quarter")):
        for out in outcomes:
            o_raw = str(out.get("description") or out.get("name") or "").strip().upper()
            dc_side = None
            if o_raw in ("1X", "1/X", "HOME OR DRAW", "HOME/DRAW"):
                dc_side = "1X"
            elif o_raw in ("X2", "X/2", "DRAW OR AWAY", "DRAW/AWAY"):
                dc_side = "X2"
            elif o_raw in ("12", "1/2", "HOME OR AWAY", "HOME/AWAY"):
                dc_side = "12"
            if dc_side:
                add_row(dc_side, 0.0, extract_decimal_price(out))
        return

    # 7. Both Teams To Score (Yes / No)
    is_btts = ("both teams" in m_desc or "btts" in m_desc or "both to score" in m_desc) and not any(
        excl in m_desc for excl in ("half", "1st", "2nd")
    )
    if is_btts:
        for out in outcomes:
            o_raw = str(out.get("description") or out.get("name") or "").strip().lower()
            yn_side = "Yes" if o_raw in ("yes", "y", "gg", "both teams to score") else ("No" if o_raw in ("no", "n", "ng") else None)
            if yn_side:
                add_row(yn_side, 0.0, extract_decimal_price(out))
        return

    # 8. 1st Half Totals Over / Under
    is_1h_total = ("1st half" in m_desc or "first half" in m_desc or "1h" in m_desc) and (
        "total" in m_desc or "over/under" in m_desc or "over / under" in m_desc
    )
    if is_1h_total:
        for out in outcomes:
            o_desc = str(out.get("description") or out.get("name") or "").strip()
            ml = re.match(r"^(Over|Under)\s*[:\-]?\s*(\d+(?:\.\d+)?)$", o_desc, re.I)
            if ml:
                pt = float(ml.group(2))
                if 0.5 <= pt <= 6.5:
                    add_row(f"1H {ml.group(1).capitalize()}", pt, extract_decimal_price(out))
        return

    # 9. Full-Match Winner / 1X2 (Home / Draw / Away)
    is_winner = cfg["allow_winner"] and any(
        k in m_desc for k in ("match winner", "winner", "money line", "moneyline", "to win", "1x2", "match result", "3-way", "3 way")
    ) and not any(
        excl in m_desc for excl in ("set ", "quarter", "half", "period", "player", "handicap", "spread", "toss", "inn")
    )
    if is_winner and len(outcomes) in (2, 3):
        for idx, out in enumerate(outcomes):
            o_desc = str(out.get("description") or out.get("name") or "").strip()
            side = normalize_side(o_desc, ev_info["home_team"], ev_info["away_team"], idx)
            if side:
                add_row(side, 0.0, extract_decimal_price(out))
        return

    # 10. All Scoped & Full-Match Totals Over / Under (Match, 1H, 2H, Set 1..5, Q1..Q4, P1..P3)
    is_total = cfg["allow_totals"] and ("total" in m_desc or "over/under" in m_desc or "over / under" in m_desc) and not any(
        excl in m_desc for excl in ("team", "player", "card", "penalty", "wicket", "six", "four", "corner", "booking")
    )
    if is_total:
        scope = extract_market_scope(m_desc, sp_code)
        min_allow = 0.5 if scope != "Match" else cfg["min_pt"]
        max_allow = cfg["max_pt"]
        for out in outcomes:
            o_desc = str(out.get("description") or out.get("name") or "").strip()
            ml = re.search(r"\b(Over|Under)\b\s*[:\-]?\s*(\d+(?:\.\d+)?)", o_desc, re.I)
            if ml:
                pt = float(ml.group(2))
                if min_allow <= pt <= max_allow:
                    add_row(f"{scope} {ml.group(1).capitalize()}", pt, extract_decimal_price(out))

def collect_multi_sport():
    fetched_at = datetime.now(timezone.utc).isoformat()
    events_by_id = {}
    market_to_event = {}
    raw_markets = []

    launch_kwargs = {"headless": True}
    if DAFABET_PROXY:
        launch_kwargs["proxy"] = {"server": DAFABET_PROXY}

    with sync_playwright() as p:
        browser = p.chromium.launch(**launch_kwargs)
        context = browser.new_context(
            user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            locale="en-IN",
            ignore_https_errors=True,
        )
        page = context.new_page()

        def handle_response(response):
            try:
                ct = response.headers.get("content-type", "")
                if "json" not in ct or response.status != 200 or "/xapi/rest/" not in response.url:
                    return
                data = response.json()
                if "/xapi/rest/live/events" in response.url and isinstance(data, dict):
                    for sp in data.get("sports") or []:
                        if isinstance(sp, dict) and str(sp.get("sportCode") or "").upper() in UI_SPORT_CONFIG:
                            for ev in sp.get("events") or []:
                                index_event(ev, events_by_id, market_to_event, is_live=True)
                                for m in ev.get("markets") or []:
                                    if isinstance(m, dict) and "outcomes" in m:
                                        m.setdefault("eventId", ev.get("id"))
                                        raw_markets.append(m)
                elif "/xapi/rest/events" in response.url and isinstance(data, list):
                    for ev in data:
                        index_event(ev, events_by_id, market_to_event, is_live=False)
                        for m in ev.get("markets") or []:
                            if isinstance(m, dict) and "outcomes" in m:
                                m.setdefault("eventId", ev.get("id"))
                                raw_markets.append(m)
                elif "/xapi/rest/markets/" in response.url and isinstance(data, list):
                    raw_markets.extend(data)
            except Exception:
                pass

        page.on("response", handle_response)
        for u in TARGET_URLS:
            try:
                print(f"Navigating to {u} ...")
                page.goto(u, wait_until="domcontentloaded", timeout=45000)
                page.wait_for_timeout(6500)
                for _ in range(3):
                    page.mouse.wheel(0, 1400)
                    page.wait_for_timeout(900)
            except Exception as exc:
                print(f"Warning loading {u}: {exc}")
        # Fetch detailed markets for discovered events via /xapi/rest/markets/{eventId}
        sample_eids = list(events_by_id.keys())[:45]
        for eid in sample_eids:
            try:
                m_url = f"https://sports.playveer.com/xapi/rest/markets/{eid}"
                resp = page.request.get(m_url, timeout=8000)
                if resp.ok and "json" in (resp.headers.get("content-type") or ""):
                    m_data = resp.json()
                    if isinstance(m_data, list):
                        for m in m_data:
                            if isinstance(m, dict):
                                m.setdefault("eventId", eid)
                                raw_markets.append(m)
            except Exception:
                pass

        browser.close()

    captured = []
    for m in raw_markets:
        parse_selected_market(m, events_by_id, market_to_event, captured, fetched_at)

    deduped = {(r["match_id"], r["outcome_name"], r["point"], r["odds"]): r for r in captured}
    rows = list(deduped.values())
    print(f"[{fetched_at}] UI Sports events: {len(events_by_id)} | Selected market rows: {len(rows)}")

    if rows:
        supabase.table("prematch_totals").upsert(
            rows, on_conflict="match_id,bookmaker,outcome_name,point,odds", ignore_duplicates=True
        ).execute()

        live_ticks = [
            {
                "match_id": r["match_id"],
                "sport": r["sport"],
                "home_team": r["home_team"],
                "away_team": r["away_team"],
                "commence_time": r["commence_time"],
                "match_minute": 1,
                "current_home_goals": 0,
                "current_away_goals": 0,
                "bookmaker": r["bookmaker"],
                "outcome_name": r["outcome_name"],
                "point": r["point"],
                "odds": r["odds"],
                "fetched_at": r["fetched_at"],
            }
            for r in rows
            if "[LIVE]" in r["sport"]
        ]
        if live_ticks:
            try:
                supabase.table("live_totals_ticks").upsert(
                    live_ticks, on_conflict="match_id,bookmaker,outcome_name,point,fetched_at", ignore_duplicates=True
                ).execute()
            except Exception:
                supabase.table("live_totals_ticks").insert(live_ticks).execute()
            print(f"Synced {len(live_ticks)} live UI-sport ticks into live_totals_ticks.")


if __name__ == "__main__":
    collect_multi_sport()
