from dotenv import load_dotenv
load_dotenv(override=True)

import os
import re
from datetime import datetime, timezone
from playwright.sync_api import sync_playwright
from supabase import create_client
from market_normalizer import MarketNormalizer, flush_to_supabase

SUPABASE_URL = os.environ["SUPABASE_URL"].strip()
SUPABASE_SERVICE_ROLE_KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"].strip()
DAFABET_PROXY = os.getenv("DAFABET_PROXY")

raw_urls = os.getenv(
    "DAFABET_CRICKET_URLS",
    "https://sports.indiaplayzone.com/in/sports/215-CRIC,https://sports.indiaplayzone.com/in/live/sport/215-CRIC",
)
TARGET_URLS = [u.strip() for u in raw_urls.split(",") if u.strip()]

supabase = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
normalizer = MarketNormalizer("markets_config.json")


def split_teams(description: str) -> tuple[str, str]:
    for sep in [" vs ", " v ", " - "]:
        if sep in description:
            parts = description.split(sep, 1)
            return parts[0].strip(), parts[1].strip()
    return description.strip(), "Opponent"


def extract_league(event_paths: list) -> str:
    if not isinstance(event_paths, list) or not event_paths:
        return "Cricket"
    names = [p.get("description") for p in event_paths if isinstance(p, dict) and p.get("description")]
    if len(names) >= 3:
        return f"{names[1]} - {names[2]}"
    return names[-1] if names else "Cricket"


def is_simulated_cricket(league: str, description: str) -> bool:
    blob = f"{league} {description}".lower()
    return (
        "simulated reality" in blob
        or "virtual cricket" in blob
        or "electronic league" in blob
        or "e-cricket" in blob
        or bool(re.search(r"\bsrl\b", blob))
    )


def index_event(ev: dict, events_by_id: dict, market_to_event: dict, is_live: bool):
    if not isinstance(ev, dict):
        return
    if ev.get("sportCode") and str(ev.get("sportCode")).upper() != "CRIC":
        return

    eid = ev.get("id")
    desc = ev.get("description") or ""
    if not eid or not desc:
        return

    home, away = split_teams(desc)
    league = extract_league(ev.get("eventPaths") or [])
    if is_simulated_cricket(league, desc):
        return

    commence = ev.get("eventDate") or datetime.now(timezone.utc).isoformat()
    events_by_id[str(eid)] = {
        "sport": "CRICKET",
        "sport_code": "CRIC",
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


def collect_cricket_odds():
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
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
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
                url = response.url

                if "/xapi/rest/live/events" in url and isinstance(data, dict):
                    for sp in data.get("sports") or []:
                        if isinstance(sp, dict) and (sp.get("sportCode") == "CRIC" or sp.get("id") == 215):
                            for ev in sp.get("events") or []:
                                index_event(ev, events_by_id, market_to_event, is_live=True)
                                for m in ev.get("markets") or []:
                                    if isinstance(m, dict) and "outcomes" in m:
                                        m.setdefault("eventId", ev.get("id"))
                                        raw_markets.append(m)

                elif "/xapi/rest/events" in url and isinstance(data, list):
                    for ev in data:
                        index_event(ev, events_by_id, market_to_event, is_live=False)
                        for m in ev.get("markets") or []:
                            if isinstance(m, dict) and "outcomes" in m:
                                m.setdefault("eventId", ev.get("id"))
                                raw_markets.append(m)

                elif "/xapi/rest/markets/" in url and isinstance(data, list):
                    raw_markets.extend(data)
            except Exception:
                pass

        page.on("response", handle_response)

        for target_url in TARGET_URLS:
            try:
                print(f"Navigating to {target_url} ...")
                page.goto(target_url, wait_until="domcontentloaded", timeout=45000)
                page.wait_for_timeout(6000)
                for _ in range(3):
                    page.mouse.wheel(0, 1400)
                    page.wait_for_timeout(800)
            except Exception as exc:
                print(f"Warning loading {target_url}: {exc}")

        browser.close()

    normalized = normalizer.normalize_batch(
        raw_markets=raw_markets,
        events_by_id=events_by_id,
        market_to_event=market_to_event,
        checkpoint_hint="OPEN",
        fetched_at=fetched_at,
    )
    flush_to_supabase(supabase, normalized)

    print(
        f"[{fetched_at}] Cricket events: {len(events_by_id)} | "
        f"Markets upserted: {len(normalized['match_markets'])} | "
        f"Snapshots written: {len(normalized['odds_snapshots'])} | "
        f"Rejected: {len(normalized['rejected_feed_rows'])}"
    )


if __name__ == "__main__":
    collect_cricket_odds()