import os
from datetime import datetime, timezone, timedelta
import requests

ALLOWED_8_SPORTS = (
    "football",
    "cricket",
    "tennis",
    "basketball",
    "table_tennis",
    "ice_hockey",
    "volleyball",
    "badminton",
)

ESPN_8_SPORT_FEEDS: list[tuple[str, str]] = [
    ("football", "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard"),
    ("football", "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard"),
    ("football", "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.2/scoreboard"),
    ("football", "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.3/scoreboard"),
    ("football", "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.4/scoreboard"),
    ("football", "https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard"),
    ("football", "https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/scoreboard"),
    ("football", "https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard"),
    ("football", "https://site.api.espn.com/apis/site/v2/sports/soccer/fra.1/scoreboard"),
    ("football", "https://site.api.espn.com/apis/site/v2/sports/soccer/ind.1/scoreboard"),
    ("football", "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard"),
    ("football", "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.europa/scoreboard"),
    ("basketball", "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard"),
    ("ice_hockey", "https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard"),
    ("tennis", "https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard"),
    ("tennis", "https://site.api.espn.com/apis/site/v2/sports/tennis/wta/scoreboard"),
]

THESPORTSDB_8_SPORTS: list[tuple[str, str]] = [
    ("volleyball", "Volleyball"),
    ("table_tennis", "Table Tennis"),
    ("badminton", "Badminton"),
]


def _extract_espn_competitors(ev: dict) -> list[dict]:
    comps = (ev.get("competitions") or [{}])[0].get("competitors") or []
    if comps:
        return comps
    for grp in ev.get("groupings") or []:
        g_comps = (grp.get("competitions") or [{}])[0].get("competitors") or []
        if g_comps:
            return g_comps
    return []


def _parse_espn_score(comp: dict) -> int:
    raw = comp.get("score")
    if isinstance(raw, (int, float)):
        return int(raw)
    if isinstance(raw, str) and raw.strip():
        token = raw.strip().split()[0]
        try:
            return int(float(token))
        except ValueError:
            pass
    linescores = comp.get("linescores") or []
    if linescores:
        sets_won = sum(1 for s in linescores if isinstance(s, dict) and s.get("winner") is True)
        if sets_won > 0:
            return sets_won
    return 1 if comp.get("winner") is True else 0


def _fetch_espn_8(now_utc: datetime, target_sports: set[str]) -> list[dict]:
    rows: list[dict] = []
    seen: set[str] = set()
    date_params = [
        "",
        f"?dates={(now_utc - timedelta(days=1)).strftime('%Y%m%d')}",
        f"?dates={now_utc.strftime('%Y%m%d')}",
    ]

    for sport_key, base_url in ESPN_8_SPORT_FEEDS:
        if sport_key not in target_sports:
            continue
        urls = [f"{base_url}{dp}" for dp in date_params] if "/all/" in base_url else [base_url]
        for url in urls:
            try:
                resp = requests.get(url, timeout=15)
                if resp.status_code != 200:
                    continue
                payload = resp.json()
                league_name = (payload.get("leagues") or [{}])[0].get("name") or sport_key
                for ev in payload.get("events") or []:
                    eid = f"espn:{sport_key}:{ev.get('id')}"
                    if eid in seen:
                        continue
                    seen.add(eid)

                    status_obj = (ev.get("status") or {}).get("type") or {}
                    state = str(status_obj.get("state") or "").lower()
                    completed = bool(status_obj.get("completed", False)) or state == "post"
                    if state not in ("in", "post") and not completed:
                        continue

                    comps = _extract_espn_competitors(ev)
                    home = next((c for c in comps if c.get("homeAway") == "home"), comps[0] if len(comps) > 0 else None)
                    away = next((c for c in comps if c.get("homeAway") == "away"), comps[1] if len(comps) > 1 else None)
                    if not home or not away:
                        continue

                    home_name = (home.get("team") or {}).get("displayName") or (home.get("athlete") or {}).get("displayName") or ""
                    away_name = (away.get("team") or {}).get("displayName") or (away.get("athlete") or {}).get("displayName") or ""
                    if not home_name or not away_name:
                        continue

                    h_score = _parse_espn_score(home)
                    a_score = _parse_espn_score(away)
                    winner_side = "Home" if h_score > a_score else ("Away" if a_score > h_score else "Draw")
                    clock = (ev.get("status") or {}).get("displayClock", "") or status_obj.get("shortDetail", "")

                    rows.append({
                        "id": eid,
                        "source": "ESPN",
                        "sport": sport_key,
                        "league": league_name,
                        "start_time": ev.get("date", ""),
                        "home": home_name,
                        "away": away_name,
                        "home_score": h_score,
                        "away_score": a_score,
                        "total_score": h_score + a_score,
                        "completed": completed,
                        "winner_side": winner_side if completed else None,
                        "clock": clock,
                        "note": str(status_obj.get("detail") or clock),
                    })
            except Exception:
                continue
    return rows


def _fetch_cricket_8(target_sports: set[str]) -> list[dict]:
    if "cricket" not in target_sports:
        return []
    api_key = os.getenv("CRICKETDATA_API_KEY", "").strip()
    if not api_key:
        return []

    rows: list[dict] = []
    seen: set[str] = set()
    url = f"https://api.cricapi.com/v1/currentMatches?apikey={api_key}&offset=0"
    try:
        resp = requests.get(url, timeout=20)
        if not resp.ok:
            return []
        for m in resp.json().get("data") or []:
            mid = f"cricdata:{m.get('id')}"
            if not m.get("id") or mid in seen:
                continue
            started = bool(m.get("matchStarted"))
            ended = bool(m.get("matchEnded"))
            if not started and not ended:
                continue
            teams = m.get("teams") or []
            if len(teams) < 2:
                continue

            home_name, away_name = str(teams[0]), str(teams[1])
            status_text = str(m.get("status") or "")
            status_low = status_text.lower()
            winner_side = None
            if ended:
                if any(k in status_low for k in ("no result", "abandoned", "match tied", "tie")):
                    winner_side = "VOID"
                elif home_name.lower() in status_low and "won" in status_low:
                    winner_side = "Home"
                elif away_name.lower() in status_low and "won" in status_low:
                    winner_side = "Away"

            h_runs = 0
            a_runs = 0
            for sc in m.get("score") or []:
                inning = str(sc.get("inning") or "").lower()
                runs = int(sc.get("r") or 0)
                if home_name.lower() in inning:
                    h_runs += runs
                elif away_name.lower() in inning:
                    a_runs += runs

            seen.add(mid)
            rows.append({
                "id": mid,
                "source": "CricketData",
                "sport": "cricket",
                "league": str(m.get("matchType") or "cricket").upper(),
                "start_time": str(m.get("dateTimeGMT") or m.get("date") or ""),
                "home": home_name,
                "away": away_name,
                "home_score": h_runs,
                "away_score": a_runs,
                "total_score": h_runs + a_runs,
                "completed": ended,
                "winner_side": winner_side,
                "clock": "FT" if ended else "LIVE",
                "note": status_text,
            })
    except Exception:
        pass
    return rows


def _fetch_thesportsdb_8(now_utc: datetime, target_sports: set[str]) -> list[dict]:
    api_key = os.getenv("THESPORTSDB_API_KEY", "3").strip() or "3"
    rows: list[dict] = []
    seen: set[str] = set()
    dates = [
        (now_utc - timedelta(days=1)).strftime("%Y-%m-%d"),
        now_utc.strftime("%Y-%m-%d"),
    ]

    for sport_key, sdb_name in THESPORTSDB_8_SPORTS:
        if sport_key not in target_sports:
            continue
        for d_str in dates:
            url = f"https://www.thesportsdb.com/api/v1/json/{api_key}/eventsday.php?d={d_str}&s={requests.utils.quote(sdb_name)}"
            try:
                resp = requests.get(url, timeout=15)
                if not resp.ok:
                    continue
                for ev in resp.json().get("events") or []:
                    eid = f"sdb:{sport_key}:{ev.get('idEvent')}"
                    if not ev.get("idEvent") or eid in seen:
                        continue
                    h_raw = ev.get("intHomeScore")
                    a_raw = ev.get("intAwayScore")
                    if h_raw is None or a_raw is None:
                        continue
                    h_score = int(float(h_raw))
                    a_score = int(float(a_raw))
                    status_str = str(ev.get("strStatus") or "").upper()
                    completed = status_str in ("FT", "AOT", "AP", "FINISHED", "ENDED", "MATCH FINISHED")
                    seen.add(eid)
                    rows.append({
                        "id": eid,
                        "source": "TheSportsDB",
                        "sport": sport_key,
                        "league": str(ev.get("strLeague") or sdb_name),
                        "start_time": str(ev.get("strTimestamp") or ev.get("dateEvent") or ""),
                        "home": str(ev.get("strHomeTeam") or ""),
                        "away": str(ev.get("strAwayTeam") or ""),
                        "home_score": h_score,
                        "away_score": a_score,
                        "total_score": h_score + a_score,
                        "completed": completed,
                        "winner_side": ("Home" if h_score > a_score else ("Away" if a_score > h_score else "Draw")) if completed else None,
                        "clock": status_str or "FT",
                        "note": str(ev.get("strEvent") or ""),
                    })
            except Exception:
                continue
    return rows


def fetch_all_sport_scores(sports: list[str] | None = None) -> list[dict]:
    """Fetch live & completed scores strictly across the 8 target sports."""
    allowed = set(ALLOWED_8_SPORTS)
    requested = {s.strip().lower() for s in sports} if sports else allowed
    target = requested & allowed
    if not target:
        return []

    now_utc = datetime.now(timezone.utc)
    rows: list[dict] = []
    rows.extend(_fetch_espn_8(now_utc, target))
    rows.extend(_fetch_cricket_8(target))
    rows.extend(_fetch_thesportsdb_8(now_utc, target))
    return [r for r in rows if r.get("sport") in ALLOWED_8_SPORTS]
