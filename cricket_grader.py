from dotenv import load_dotenv
from pathlib import Path

for env_file in (".env", ".env.local"):
    if Path(env_file).exists():
        load_dotenv(dotenv_path=Path(env_file), override=True)

import os
import re
from datetime import datetime, timedelta, timezone
import requests
from supabase import create_client

SUPABASE_URL = os.environ["SUPABASE_URL"].strip()
SUPABASE_SERVICE_ROLE_KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"].strip()

supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

SOFASCORE_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Origin": "https://www.sofascore.com",
    "Referer": "https://www.sofascore.com/cricket",
}


def is_simulated_cricket(sport: str, home: str, away: str) -> bool:
    blob = f"{sport} {home} {away}".lower()
    return (
        "simulated reality" in blob
        or "virtual cricket" in blob
        or "electronic league" in blob
        or "e-cricket" in blob
        or bool(re.search(r"\bsrl\b", blob))
    )


def norm_team(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", " ", (name or "").lower()).strip()
    tokens = [t for t in s.split() if t not in {"xi", "women", "w", "u19", "a", "cricket", "club", "cc"}]
    return " ".join(tokens) if tokens else s


def teams_match(a: str, b: str) -> bool:
    na, nb = norm_team(a), norm_team(b)
    if not na or not nb:
        return False
    if na == nb or na in nb or nb in na:
        return True
    sa, sb = set(na.split()), set(nb.split())
    if not sa or not sb:
        return False
    return (len(sa & sb) / min(len(sa), len(sb))) >= 0.67


def extract_runs(score_obj: dict | None) -> int | None:
    if not isinstance(score_obj, dict):
        return None
    for key in ("current", "display", "innings1", "totalRuns", "runs"):
        val = score_obj.get(key)
        if isinstance(val, (int, float)):
            return int(val)
        if isinstance(val, str):
            m = re.match(r"^\s*(\d{1,4})", val)
            if m:
                return int(m.group(1))
    return None


def _fetch_espn_cricket_events(now: datetime) -> list[dict]:
    events: list[dict] = []
    seen_espn: set[str] = set()
    for offset in (0, -1, -2):
        d_str = (now + timedelta(days=offset)).strftime("%Y%m%d")
        url = f"https://site.api.espn.com/apis/site/v2/sports/cricket/scoreboard?dates={d_str}"
        try:
            resp = requests.get(url, timeout=20)
            if not resp.ok:
                continue
            for ev in resp.json().get("events") or []:
                eid = str(ev.get("id") or "")
                if not eid or eid in seen_espn:
                    continue
                status_type = ev.get("status", {}).get("type", {})
                state = str(status_type.get("state") or "").lower()
                completed = bool(status_type.get("completed", False))
                if state != "post" and not completed:
                    continue
                comps = (ev.get("competitions") or [{}])[0].get("competitors") or []
                home = next((c for c in comps if c.get("homeAway") == "home"), comps[0] if len(comps) > 0 else None)
                away = next((c for c in comps if c.get("homeAway") == "away"), comps[1] if len(comps) > 1 else None)
                if not home or not away:
                    continue
                winner_code = None
                if home.get("winner") is True:
                    winner_code = 1
                elif away.get("winner") is True:
                    winner_code = 2
                note = str(status_type.get("detail") or status_type.get("description") or ev.get("name") or "")
                seen_espn.add(eid)
                events.append({
                    "id": f"espn-{eid}",
                    "homeTeam": {"name": (home.get("team") or {}).get("displayName", "")},
                    "awayTeam": {"name": (away.get("team") or {}).get("displayName", "")},
                    "winnerCode": winner_code,
                    "homeScore": {"display": str(home.get("score") or "")},
                    "awayScore": {"display": str(away.get("score") or "")},
                    "note": note,
                })
        except Exception as exc:
            print(f"[cricket_grader] ESPN cricket fetch error ({d_str}): {exc}")
    return events


def _fetch_cricketdata_events() -> list[dict]:
    api_key = os.getenv("CRICKETDATA_API_KEY", "").strip()
    if not api_key:
        return []
    events: list[dict] = []
    seen_cd: set[str] = set()
    url = f"https://api.cricapi.com/v1/currentMatches?apikey={api_key}&offset=0"
    try:
        resp = requests.get(url, timeout=20)
        if not resp.ok:
            return []
        payload = resp.json()
        for m in payload.get("data") or []:
            mid = str(m.get("id") or "")
            if not mid or mid in seen_cd:
                continue
            if not m.get("matchEnded"):
                continue
            teams = m.get("teams") or []
            if len(teams) < 2:
                continue
            home_name, away_name = str(teams[0]), str(teams[1])
            status_text = str(m.get("status") or "")
            status_low = status_text.lower()
            winner_code = None
            if home_name.lower() in status_low and "won" in status_low:
                winner_code = 1
            elif away_name.lower() in status_low and "won" in status_low:
                winner_code = 2

            h_runs = 0
            a_runs = 0
            for sc in m.get("score") or []:
                inning = str(sc.get("inning") or "").lower()
                runs = int(sc.get("r") or 0)
                if home_name.lower() in inning:
                    h_runs += runs
                elif away_name.lower() in inning:
                    a_runs += runs

            seen_cd.add(mid)
            events.append({
                "id": f"cricdata-{mid}",
                "homeTeam": {"name": home_name},
                "awayTeam": {"name": away_name},
                "winnerCode": winner_code,
                "homeScore": {"current": h_runs} if h_runs > 0 else {},
                "awayScore": {"current": a_runs} if a_runs > 0 else {},
                "note": status_text,
            })
    except Exception as exc:
        print(f"[cricket_grader] CricketData fetch error: {exc}")
    return events


def fetch_finished_cricket_events() -> list[dict]:
    seen_ids: set[int] = set()
    finished: list[dict] = []
    now = datetime.now(timezone.utc)
    for offset in (0, -1, -2):
        day_str = (now + timedelta(days=offset)).strftime("%Y-%m-%d")
        for suffix in ("", "/inverse"):
            url = f"https://api.sofascore.com/api/v1/sport/cricket/scheduled-events/{day_str}{suffix}"
            try:
                resp = requests.get(url, headers=SOFASCORE_HEADERS, timeout=20)
                if not resp.ok:
                    continue
                data = resp.json()
                for ev in data.get("events") or []:
                    eid = ev.get("id")
                    if eid in seen_ids:
                        continue
                    status_type = str(((ev.get("status") or {}).get("type") or "")).lower()
                    if status_type in ("finished", "ended", "closed"):
                        if eid is not None:
                            seen_ids.add(eid)
                        finished.append(ev)
            except Exception as exc:
                print(f"[cricket_grader] Error fetching {day_str}{suffix}: {exc}")
    cd_finished = _fetch_cricketdata_events()
    if cd_finished:
        finished.extend(cd_finished)
    return finished


def determine_winner_side(ev: dict, home_team: str, away_team: str) -> str | None:
    ev_home = ((ev.get("homeTeam") or {}).get("name") or "")
    ev_away = ((ev.get("awayTeam") or {}).get("name") or "")
    swapped = teams_match(ev_home, away_team) and teams_match(ev_away, home_team)

    winner_code = ev.get("winnerCode")
    if winner_code == 1:
        return "Away" if swapped else "Home"
    if winner_code == 2:
        return "Home" if swapped else "Away"

    note = str(ev.get("note") or ev.get("winnerDescription") or "").lower()
    if not note:
        return None
    if any(k in note for k in ("no result", "abandoned", "match tied", "tie")):
        return "VOID"
    if home_team.lower() in note:
        return "Home"
    if away_team.lower() in note:
        return "Away"
    return None


def extract_total_runs(ev: dict) -> int | None:
    h_runs = extract_runs(ev.get("homeScore"))
    a_runs = extract_runs(ev.get("awayScore"))
    if h_runs is not None and a_runs is not None:
        return h_runs + a_runs
    if h_runs is not None:
        return h_runs
    if a_runs is not None:
        return a_runs
    return None


def match_event(ev: dict, home_team: str, away_team: str) -> bool:
    ev_home = ((ev.get("homeTeam") or {}).get("name") or "")
    ev_away = ((ev.get("awayTeam") or {}).get("name") or "")
    return (teams_match(ev_home, home_team) and teams_match(ev_away, away_team)) or (
        teams_match(ev_home, away_team) and teams_match(ev_away, home_team)
    )


def grade_cricket() -> None:
    now_iso = datetime.now(timezone.utc).isoformat()
    res = (
        supabase.table("prematch_totals")
        .select("match_id,sport,home_team,away_team,commence_time,bookmaker,outcome_name,point,odds,fetched_at")
        .ilike("sport", "%[CRICKET]%")
        .lt("commence_time", now_iso)
        .limit(3000)
        .execute()
    )
    rows = [
        r for r in (res.data or [])
        if not is_simulated_cricket(str(r.get("sport") or ""), str(r.get("home_team") or ""), str(r.get("away_team") or ""))
    ]
    if not rows:
        print("[cricket_grader] No past real [CRICKET] odds rows found to grade.")
        return

    finished_events = fetch_finished_cricket_events()
    print(f"[cricket_grader] Past cricket rows: {len(rows)} | Finished Sofascore cricket events: {len(finished_events)}")
    if not finished_events:
        return

    grouped: dict[tuple, list[dict]] = {}
    for r in rows:
        key = (str(r.get("match_id")), str(r.get("bookmaker") or "Dafabet"), str(r.get("outcome_name")), float(r.get("point") or 0.0))
        grouped.setdefault(key, []).append(r)

    graded_rows = []
    result_rows = []
    seen_results: set[tuple] = set()
    graded_at = datetime.now(timezone.utc).isoformat()

    for (match_id, bookmaker, outcome_name, point), grp in grouped.items():
        grp_sorted = sorted(grp, key=lambda x: str(x.get("fetched_at") or ""))
        first = grp_sorted[0]
        last = grp_sorted[-1]
        home_team = str(first.get("home_team") or "")
        away_team = str(first.get("away_team") or "")
        sport_tag = str(first.get("sport") or "[CRICKET]")

        matched_ev = next((ev for ev in finished_events if match_event(ev, home_team, away_team)), None)
        if not matched_ev:
            continue

        odds_val = float(last.get("odds") or first.get("odds") or 0.0)
        status = None
        actual_label = None

        if point == 0.0 and outcome_name in ("Home", "Away"):
            winner_side = determine_winner_side(matched_ev, home_team, away_team)
            if winner_side == "VOID":
                status = "VOID"
                actual_label = "No Result / Tie"
            elif winner_side in ("Home", "Away"):
                status = "WON" if winner_side == outcome_name else "LOST"
                actual_label = f"Winner: {winner_side}"
        elif point >= 20.0 and outcome_name in ("Over", "Under"):
            total_runs = extract_total_runs(matched_ev)
            if total_runs is not None:
                actual_label = f"Total Runs: {total_runs} vs Line {point}"
                if total_runs == point:
                    status = "VOID"
                elif outcome_name == "Over":
                    status = "WON" if total_runs > point else "LOST"
                else:
                    status = "WON" if total_runs < point else "LOST"

        if not status:
            continue

        res_key = (match_id, bookmaker)
        if res_key not in seen_results:
            seen_results.add(res_key)
            result_rows.append({
                "match_id": match_id,
                "sport": sport_tag,
                "home_team": home_team,
                "away_team": away_team,
                "commence_time": first.get("commence_time"),
                "bookmaker": bookmaker,
                "actual_result": actual_label,
                "graded_at": graded_at,
            })

        graded_rows.append({
            "match_id": match_id,
            "sport": sport_tag,
            "home_team": home_team,
            "away_team": away_team,
            "commence_time": first.get("commence_time"),
            "bookmaker": bookmaker,
            "outcome_name": outcome_name,
            "point": point,
            "opening_odds": float(first.get("odds") or odds_val),
            "closing_odds": odds_val,
            "winning_odds": odds_val if status == "WON" else None,
            "grade_status": status,
            "actual_summary": actual_label,
            "graded_at": graded_at,
        })

    if result_rows:
        try:
            supabase.table("prematch_results").upsert(result_rows, on_conflict="match_id,bookmaker").execute()
        except Exception as exc:
            print(f"[cricket_grader] prematch_results upsert note: {exc}")

    if graded_rows:
        supabase.table("graded_line_outcomes").upsert(
            graded_rows, on_conflict="match_id,bookmaker,outcome_name,point"
        ).execute()
        print(f"[cricket_grader] Graded {len(graded_rows)} cricket market line(s).")
    else:
        print("[cricket_grader] No settled cricket matches matched yet.")


if __name__ == "__main__":
    grade_cricket()
