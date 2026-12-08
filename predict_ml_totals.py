import argparse
import json
import os
from datetime import datetime, timezone
import urllib.parse
import urllib.request


def load_env_file(path: str) -> None:
    if not os.path.exists(path):
        return
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and k not in os.environ:
                os.environ[k] = v


def sb_get(base_url: str, key: str, table: str, params: dict) -> list[dict]:
    qs = urllib.parse.urlencode(params)
    url = f"{base_url.rstrip('/')}/rest/v1/{table}?{qs}"
    req = urllib.request.Request(
        url,
        headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.loads(resp.read().decode("utf-8"))


def send_telegram(token: str, chat_id: str, text: str) -> bool:
    if not token or not chat_id:
        return False
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    payload = urllib.parse.urlencode(
        {
            "chat_id": chat_id,
            "text": text,
            "parse_mode": "HTML",
            "disable_web_page_preview": "true",
        }
    ).encode("utf-8")
    req = urllib.request.Request(url, data=payload, method="POST")
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        return bool(data.get("ok"))


def parse_dt(raw: str) -> datetime | None:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None


def pair_and_score_market(
    market_key: str,
    cfg: dict,
    upcoming_rows: list[dict],
    settled_rows: list[dict],
    now_utc: datetime,
) -> list[dict]:
    mtype = cfg["market_type"]
    p_min = cfg.get("point_min")
    p_max = cfg.get("point_max")
    excl = [s.lower() for s in cfg.get("sport_exclude", [])]
    side_a_set = {x.lower().strip() for x in cfg["side_a"]["outcomes"]}
    side_b_set = {x.lower().strip() for x in cfg["side_b"]["outcomes"]}
    side_a_label = cfg["side_a"]["label"]
    side_b_label = cfg["side_b"]["label"]
    max_vig = float(cfg.get("max_vig_pct", 12.0))
    min_ev = float(cfg.get("min_ev", 0.01))

    # Empirical prior for this market_type from settled ml_markets_dataset
    valid_settled = [
        r for r in settled_rows
        if r.get("market_type") == mtype and str(r.get("winning_side") or "").upper() in ("SIDE_A", "SIDE_B")
    ]
    n_settled = len(valid_settled)
    a_wins = sum(1 for r in valid_settled if str(r.get("winning_side")).upper() == "SIDE_A")
    prior_a = 0.50 if n_settled == 0 else (0.5 * 0.50 + 0.5 * (a_wins / n_settled))

    # Group latest side_a and side_b rows per (match_id, rounded_point)
    grouped: dict[tuple[str, float], dict] = {}
    for r in upcoming_rows:
        sport = str(r.get("sport") or "")
        if any(ex in sport.lower() for ex in excl):
            continue

        ct = parse_dt(str(r.get("commence_time") or ""))
        if not ct or ct <= now_utc:
            continue

        pt = float(r.get("point") or 0.0)
        if p_min is not None and pt < float(p_min):
            continue
        if p_max is not None and pt > float(p_max):
            continue

        out_norm = str(r.get("outcome_name") or "").lower().strip()
        odds = float(r.get("odds") or 0.0)
        if odds <= 1.0:
            continue

        key = (str(r.get("match_id")), round(pt, 2))
        entry = grouped.setdefault(
            key,
            {
                "match_id": str(r.get("match_id")),
                "sport": sport,
                "home_team": r.get("home_team"),
                "away_team": r.get("away_team"),
                "commence_time": ct,
                "point": round(pt, 2),
                "side_a_odds": None,
                "side_b_odds": None,
            },
        )
        if out_norm in side_a_set:
            entry["side_a_odds"] = odds
        elif out_norm in side_b_set:
            entry["side_b_odds"] = odds

    picks: list[dict] = []
    for _, g in grouped.items():
        oa = g["side_a_odds"]
        ob = g["side_b_odds"]
        if not oa or not ob:
            continue

        inv_sum = (1.0 / oa) + (1.0 / ob)
        vig_pct = (inv_sum - 1.0) * 100.0
        if vig_pct > max_vig:
            continue

        fair_a = (1.0 / oa) / inv_sum
        fair_b = (1.0 / ob) / inv_sum

        sample_weight = min(0.35, n_settled / 120.0)
        model_a = (1.0 - sample_weight) * fair_a + sample_weight * prior_a
        model_b = 1.0 - model_a

        ev_a = (model_a * oa) - 1.0
        ev_b = (model_b * ob) - 1.0

        if ev_a >= ev_b and ev_a >= min_ev:
            pick_label, pick_odds, p_mod, p_fair, ev = side_a_label, oa, model_a, fair_a, ev_a
        elif ev_b > ev_a and ev_b >= min_ev:
            pick_label, pick_odds, p_mod, p_fair, ev = side_b_label, ob, model_b, fair_b, ev_b
        else:
            continue

        picks.append(
            {
                "market": market_key,
                "market_type": mtype,
                "match_id": g["match_id"],
                "sport": g["sport"],
                "match": f"{g['home_team']} vs {g['away_team']}",
                "commence_time": g["commence_time"].isoformat(),
                "pick": pick_label,
                "odds": round(pick_odds, 2),
                "pair_odds": f"{oa:.2f}/{ob:.2f}",
                "vig_pct": round(vig_pct, 2),
                "model_prob": round(p_mod * 100.0, 1),
                "fair_prob": round(p_fair * 100.0, 1),
                "ev_pct": round(ev * 100.0, 2),
            }
        )

    picks.sort(key=lambda x: (-x["ev_pct"], x["commence_time"]))
    return picks


def main() -> int:
    load_env_file(".env.local")
    load_env_file(".env")

    parser = argparse.ArgumentParser()
    parser.add_argument("--config", default="markets_config.json")
    parser.add_argument("--limit", type=int, default=15)
    parser.add_argument("--send-telegram", action="store_true")
    args = parser.parse_args()

    with open(args.config, "r", encoding="utf-8-sig") as f:
        cfg_root = json.load(f)

    sb_url = os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL")
    sb_key = (
        os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or os.getenv("SUPABASE_KEY")
        or os.getenv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
    )
    if not sb_url or not sb_key:
        raise RuntimeError("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY")

    now_utc = datetime.now(timezone.utc)
    upcoming_rows = sb_get(
        sb_url,
        sb_key,
        "prematch_totals",
        {
            "select": "match_id,sport,home_team,away_team,commence_time,outcome_name,point,odds,fetched_at",
            "order": "fetched_at.asc",
            "limit": "5000",
        },
    )

    try:
        settled_rows = sb_get(
            sb_url,
            sb_key,
            "ml_markets_dataset",
            {"select": "match_id,market_type,winning_side,winning_odds", "limit": "5000"},
        )
    except Exception:
        settled_rows = []

    all_picks: list[dict] = []
    for mkey, mcfg in cfg_root.get("markets", {}).items():
        if not mcfg.get("enabled", False):
            continue
        mpicks = pair_and_score_market(mkey, mcfg, upcoming_rows, settled_rows, now_utc)
        print(f"Market {mkey} ({mcfg['market_type']}): {len(mpicks)} picks")
        all_picks.extend(mpicks)

    all_picks.sort(key=lambda x: (-x["ev_pct"], x["commence_time"]))
    top_picks = all_picks[: args.limit]
    print(f"Total qualified picks across enabled markets: {len(all_picks)} (showing top {len(top_picks)})")
    for p in top_picks:
        print(
            f"  [{p['market']}] {p['match']} -> {p['pick']} @ {p['odds']:.2f} "
            f"(Pair {p['pair_odds']}, Vig {p['vig_pct']}%, Model {p['model_prob']}% vs Fair {p['fair_prob']}%, EV {p['ev_pct']:+.2f}%)"
        )

    if args.send_telegram and top_picks:
        token = os.getenv("TELEGRAM_BOT_TOKEN", "")
        chat_id = os.getenv("TELEGRAM_CHAT_ID", "")
        lines = ["<b>AI_Predict_Engine — Multi-Market Signals</b>"]
        for p in top_picks:
            lines.append(
                f"• <b>{p['match']}</b> [{p['market']}]\n"
                f"  Pick: <b>{p['pick']}</b> @ <b>{p['odds']:.2f}</b> (Pair {p['pair_odds']}) | "
                f"Prob: {p['model_prob']}% | EV: <b>{p['ev_pct']:+.2f}%</b>"
            )
        ok = send_telegram(token, chat_id, "\n".join(lines))
        print(f"Telegram sent: {ok}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

