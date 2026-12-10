
def _load_local_env():
    from pathlib import Path
    import os
    for fname in (".env", ".env.local"):
        p = Path(fname)
        if not p.exists():
            continue
        for raw in p.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v
_load_local_env()

import time
from dotenv import load_dotenv
from pathlib import Path

for env_file in (".env", ".env.local"):
    if Path(env_file).exists():
        load_dotenv(dotenv_path=Path(env_file), override=True)

import os
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from playwright.sync_api import sync_playwright
from supabase import create_client
from market_normalizer import MarketNormalizer, flush_to_supabase

SUPABASE_URL = os.environ["SUPABASE_URL"].strip()
SUPABASE_SERVICE_ROLE_KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"].strip()
DAFABET_PROXY = os.getenv("DAFABET_PROXY")

INCLUDE_FOOT_AND_CRIC = os.getenv("INCLUDE_FOOT_AND_CRIC", "1").strip() != "0"

ACTIVE_SPORT_CODES = {"TENN", "BASK", "VOLL", "BADM", "TABL", "ICEH"}
DEFAULT_URLS = [
    "https://sports.indiaplayzone.com/in/sports/239-TENN",
    "https://sports.indiaplayzone.com/in/live/sport/239-TENN",
    "https://sports.indiaplayzone.com/in/sports/227-BASK",
    "https://sports.indiaplayzone.com/in/live/sport/227-BASK",
    "https://sports.indiaplayzone.com/in/sports/245-TABL",
    "https://sports.indiaplayzone.com/in/live/sport/245-TABL",
    "https://sports.indiaplayzone.com/in/sports/210-ICEH",
    "https://sports.indiaplayzone.com/in/live/sport/210-ICEH",
    "https://sports.indiaplayzone.com/in/sports/1200-VOLL",
    "https://sports.indiaplayzone.com/in/live/sport/1200-VOLL",
    "https://sports.indiaplayzone.com/in/sports/5000-BADM",
    "https://sports.indiaplayzone.com/in/live/sport/5000-BADM",
]

if INCLUDE_FOOT_AND_CRIC:
    ACTIVE_SPORT_CODES.update({"FOOT", "CRIC"})
    DEFAULT_URLS.extend([
        "https://sports.indiaplayzone.com/in/sports/240-FOOT",
        "https://sports.indiaplayzone.com/in/sports/215-CRIC",
        "https://sports.indiaplayzone.com/in/live/sport/215-CRIC",
    ])

raw_urls = os.getenv("DAFABET_MULTISPORT_URLS", ",".join(DEFAULT_URLS))
TARGET_URLS = [u.strip() for u in raw_urls.split(",") if u.strip()]

supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
normalizer = MarketNormalizer("markets_config.json")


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


def index_event(ev: dict, events_by_id: dict, market_to_event: dict, is_live: bool):
    if not isinstance(ev, dict):
        return
    sp_code = str(ev.get("sportCode") or "").upper()
    if sp_code not in ACTIVE_SPORT_CODES:
        return
    canon_sport = normalizer.resolve_sport_code(sp_code)
    if not canon_sport:
        return

    eid = ev.get("id")
    desc = ev.get("description") or ""
    if not eid or not desc:
        return

    league = extract_league(ev.get("eventPaths") or [], canon_sport)
    if is_simulated(f"{sp_code} {league} {desc}"):
        return

    home, away = split_teams(desc)
    commence = ev.get("eventDate") or datetime.now(timezone.utc).isoformat()

    events_by_id[str(eid)] = {
        "sport": canon_sport,
        "sport_code": sp_code,
        "league_name": league,
        "home_team": home,
        "away_team": away,
        "commence_time": str(commence),
        "is_live": is_live,
    }
    for m in ev.get("markets") or []:
        if isinstance(m, dict) and m.get("id") is not None:
            market_to_event[str(m["id"])] = str(eid)
        elif isinstance(m, (int, str)):
            market_to_event[str(m)] = str(eid)


def _fetch_event_markets_via_api(api_ctx, eid: str) -> list[dict]:
    try:
        resp = api_ctx.get(f"https://sports.indiaplayzone.com/xapi/rest/markets/{eid}", timeout=7000)
        if resp.ok and "json" in (resp.headers.get("content-type") or ""):
            data = resp.json()
            if isinstance(data, list):
                out = []
                for m in data:
                    if isinstance(m, dict):
                        m.setdefault("eventId", eid)
                        out.append(m)
                return out
    except Exception:
        pass
    return []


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
                        if isinstance(sp, dict) and str(sp.get("sportCode") or "").upper() in ACTIVE_SPORT_CODES:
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
                page.wait_for_timeout(5000)
                for _ in range(2):
                    page.mouse.wheel(0, 1400)
                    page.wait_for_timeout(700)
            except Exception as exc:
                print(f"Warning loading {u}: {exc}")

        sample_eids = list(events_by_id.keys())[:45]
        if sample_eids:
            with ThreadPoolExecutor(max_workers=8) as pool:
                futures = [pool.submit(_fetch_event_markets_via_api, context.request, eid) for eid in sample_eids]
                for fut in as_completed(futures):
                    raw_markets.extend(fut.result())

        browser.close()

    normalized = normalizer.normalize_batch(
        raw_markets=raw_markets,
        events_by_id=events_by_id,
        market_to_event=market_to_event,
        checkpoint_hint="OPEN",
        fetched_at=fetched_at,
    )
    flush_to_supabase(supabase, normalized)
    active_ids = {str(m.get("canonical_match_id") or m.get("id") or "") for m in (normalized.get("matches") or []) if (m.get("canonical_match_id") or m.get("id"))}
    stale_finished = mark_stale_live_finished(supabase, active_ids, fetched_at, stale_minutes=45)

def mark_stale_live_finished(supabase_client, active_match_ids: set[str], fetched_at_iso: str, stale_minutes: int = 45) -> int:
    from datetime import datetime, timedelta, timezone
    cutoff = (datetime.now(timezone.utc) - timedelta(minutes=stale_minutes)).isoformat()
    rows = (
        supabase_client.table("matches")
        .select("id,canonical_match_id,last_seen_at,updated_at")
        .eq("status", "LIVE")
        .execute()
        .data
    ) or []
    stale_ids = []
    for r in rows:
        mid = str(r.get("canonical_match_id") or r.get("id") or "")
        if not mid or mid in active_match_ids:
            continue
        seen_ts = str(r.get("last_seen_at") or r.get("updated_at") or "")
        if seen_ts and seen_ts <= cutoff:
            stale_ids.append(mid)
    if not stale_ids:
        return 0
    supabase_client.table("matches").update({
        "status": "FINISHED",
        "match_phase": "FINISHED",
        "is_completed": True,
        "updated_at": fetched_at_iso,
    }).in_("canonical_match_id", stale_ids).execute()
    return len(stale_ids)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Continuous Dafabet multi-sport live feed runner")
    parser.add_argument("--once", action="store_true", help="Run a single collection pass and exit")
    parser.add_argument("--interval", type=float, default=5.0, help="Seconds between live cycles")
    args = parser.parse_args()

    while True:
        started = time.monotonic()
        try:
            collect_multi_sport()
        except Exception as loop_exc:
            print(f"[multi_sport_runner] loop error: {loop_exc}", flush=True)
        if args.once:
            break
        elapsed = time.monotonic() - started
        sleep_for = max(1.0, args.interval - elapsed)
        time.sleep(sleep_for)