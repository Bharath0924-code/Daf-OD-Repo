import json
import os
import urllib.request
from typing import List


def get_dafabet_urls(mode: str) -> List[str]:
    """
    Fetch centralized Dafabet/Playveer URLs from /api/feeds/dafabet (mode='prematch' or 'live').
    Falls back cleanly to DAFABET_SPORTS_URLS / DAFABET_LIVE_URLS env vars if API is unreachable.
    """
    mode_clean = "live" if mode.strip().lower() == "live" else "prematch"
    api_base = (
        os.getenv("OVRLINE_API_BASE_URL")
        or os.getenv("NEXT_PUBLIC_APP_URL")
        or ""
    ).strip().rstrip("/")
    secret = (os.getenv("INGEST_SECRET") or "").strip()

    if api_base and secret:
        endpoint = f"{api_base}/api/feeds/dafabet?mode={mode_clean}&action=urls"
        req = urllib.request.Request(
            endpoint,
            headers={
                "x-ingest-secret": secret,
                "Accept": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                if resp.status == 200:
                    payload = json.loads(resp.read().decode("utf-8"))
                    sources = payload.get("sources") or []
                    urls = [
                        str(item.get("url")).strip()
                        for item in sources
                        if isinstance(item, dict) and item.get("url")
                    ]
                    if urls:
                        return urls
        except Exception as exc:
            print(f"[dafabet_feed_client] API fallback ({mode_clean}): {exc}", flush=True)

    env_key = "DAFABET_LIVE_URLS" if mode_clean == "live" else "DAFABET_SPORTS_URLS"
    raw = os.getenv(env_key, "")
    return [u.strip() for u in raw.split(",") if u.strip()]
