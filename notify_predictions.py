import json
import math
import os
import re
import smtplib
import time
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path

import requests
from dotenv import load_dotenv
from supabase import create_client

for env_file in (".env", ".env.local"):
    if Path(env_file).exists():
        load_dotenv(dotenv_path=Path(env_file), override=True)

SUPABASE_URL = os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL")
SUPABASE_KEY = (
    os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    or os.getenv("SUPABASE_KEY")
    or os.getenv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
)

TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "").strip()

ALERT_EMAIL_TO = os.getenv("ALERT_EMAIL_TO", "").strip()
SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com").strip()
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", "").strip()
SMTP_PASS = os.getenv("SMTP_PASS", "").strip()

MIN_SETTLED = int(os.getenv("MIN_SETTLED", "6"))
MIN_WIN_RATIO_PCT = float(os.getenv("MIN_WIN_RATIO_PCT", "56.0"))
MIN_WILSON_PCT = float(os.getenv("MIN_WILSON_PCT", "48.0"))
MIN_EV_PCT = float(os.getenv("MIN_EV_PCT", "1.0"))
MAX_VIG_PCT = float(os.getenv("MAX_VIG_PCT", "14.0"))
SERIES_OVERRIDE_MIN_SETTLED = int(os.getenv("SERIES_OVERRIDE_MIN_SETTLED", "8"))
SERIES_OVERRIDE_MIN_DELTA_PCT = float(os.getenv("SERIES_OVERRIDE_MIN_DELTA_PCT", "10.0"))
DEFAULT_STAKE_INR = int(os.getenv("DEFAULT_STAKE_INR", "1000"))
TG_MAX_CHARS = 3900


def is_cricket_row(sport_val: str, home: str = "", away: str = "") -> bool:
    blob = f"{sport_val} {home} {away}".lower()
    return "[cricket]" in blob or "cricket" in blob or "t20" in blob or "odi" in blob or "test" in blob and "football" not in blob


def is_simulated_cricket(sport_val: str, home: str = "", away: str = "") -> bool:
    blob = f"{sport_val} {home} {away}".lower()
    return (
        "simulated reality" in blob
        or "virtual cricket" in blob
        or "electronic league" in blob
        or "e-cricket" in blob
        or bool(re.search(r"\bsrl\b", blob))
    )


def classify_competition_tier(sport_val: str, league_val: str = "", home: str = "", away: str = "") -> str:
    blob = f"{sport_val} {league_val} {home} {away}".lower()
    international_markers = [
        "international", "icc", "world cup", "champions league", "europa",
        "english premier league", "la liga", "serie a", "bundesliga", "ligue 1",
        "nba", "euroleague", "odi", "t20i", "test match", "ashes",
    ]
    if any(k in blob for k in international_markers):
        return "INTL / TIER-1"
    return "DOMESTIC / REG"


def normalize_team_name(name: str) -> str:
    s = re.sub(r"\b(fc|cf|sc|ac|afc|u19|u21|u23|res\.?|women|w)\b", "", str(name or ""), flags=re.I)
    return re.sub(r"\s+", " ", s).strip().lower()


def normalize_cricket_series(sport_val: str) -> str:
    s = re.sub(r"\[live\]|\[cricket\]", "", str(sport_val or ""), flags=re.I).strip()
    return s if s else "Cricket Global"


def format_market_label(
    sport_val: str,
    outcome_name: str,
    point: float,
    home: str = "",
    away: str = "",
) -> tuple[str, bool]:
    """
    Returns (readable_market_label, is_valid_actionable_market).
    Blocks ambiguous sub-5 totals on cricket unless explicitly tagged as a single-over market.
    """
    side_raw = str(outcome_name or "").strip()
    side_low = side_raw.lower()
    side_norm = "Under" if "under" in side_low else ("Over" if "over" in side_low else side_raw.title())
    pt = float(point)

    if is_cricket_row(sport_val, home, away):
        blob = f"{sport_val} {side_raw}".lower()
        over_match = re.search(r"\b(?:over|ov)\s*(\d{1,2})\b", blob)
        if over_match and ("1st over" in blob or "2nd over" in blob or "3rd over" in blob or "4th over" in blob or "5th over" in blob or "6th over" in blob or "single over" in blob or "over runs" in blob):
            ov_num = int(over_match.group(1))
            if pt <= 0:
                return "", False
            return f"1st Inn • Over {ov_num} Only Runs ({side_norm} {pt:g})", True
        if "6 overs" in blob or "6-over" in blob or "overs 1-6" in blob or "powerplay" in blob or "6ov" in blob:
            if pt < 15:
                return "", False
            return f"1st Inn • Overs 1–6 (Powerplay) Total ({side_norm} {pt:g})", True
        if "10 overs" in blob or "10-over" in blob or "overs 1-10" in blob or "10ov" in blob:
            if pt < 25:
                return "", False
            return f"1st Inn • Overs 1–10 Total ({side_norm} {pt:g})", True
        if pt == 0.0:
            winner_label = away if side_low == "away" else (home if side_low == "home" else side_raw)
            return f"Match Winner ({winner_label})", True
        # Reject ambiguous small lines like Over/Under 2.5 on cricket when no over/session scope exists
        if pt < 20.0:
            return "", False
        return f"Innings / Match Runs ({side_norm} {pt:g})", True

    # Football / Basketball / Multi-sport
    if pt == 0.0:
        winner_label = away if side_low == "away" else (home if side_low == "home" else side_raw)
        return f"Moneyline / Winner ({winner_label})", True
    if side_norm in ("Over", "Under"):
        return f"Total Over/Under {pt:g} ({side_norm} {pt:g})", True
    return f"{side_raw} ({pt:+g})", True


def base_sig_key(outcome_name: str, point: float, odds: float, cricket: bool) -> str:
    raw_side = str(outcome_name or "").strip().lower()
    if cricket and float(point) == 0.0:
        side = "Away" if raw_side == "away" else "Home"
        return f"CRIC|WIN|{side}|0.00|{float(odds):.2f}"
    side = "Under" if "under" in raw_side else "Over"
    prefix = "CRIC|TOT" if cricket else "FOOT"
    return f"{prefix}|{side}|{float(point):.2f}|{float(odds):.2f}"


def wilson_lower_bound_pct(wins: int, total: int, z: float = 1.2816) -> float:
    if total <= 0:
        return 0.0
    p = wins / total
    z2 = z * z
    denom = 1.0 + z2 / total
    centre = p + z2 / (2.0 * total)
    spread = z * math.sqrt((p * (1.0 - p) + z2 / (4.0 * total)) / total)
    return round(100.0 * max(0.0, (centre - spread) / denom), 1)


def compute_calibrated_prob_pct(win_pct: float, wilson_pct: float, implied_pct: float) -> float:
    """
    Blends historical win rate, Wilson lower bound, and market implied probability
    so small sample streaks never produce inflated 100% win probabilities.
    """
    anchored_hist = min(win_pct, max(wilson_pct + 12.0, 40.0))
    if implied_pct > 0:
        blended = 0.50 * anchored_hist + 0.30 * wilson_pct + 0.20 * implied_pct
    else:
        blended = 0.60 * anchored_hist + 0.40 * wilson_pct
    return round(max(5.0, min(88.0, blended)), 1)


def compute_ev_pct(calibrated_prob_pct: float, odds: float) -> float:
    if odds <= 1.0:
        return -100.0
    return round((calibrated_prob_pct / 100.0) * odds * 100.0 - 100.0, 1)


def recommended_units(ev_pct: float, wilson_pct: float) -> str:
    score = ev_pct * 0.6 + (wilson_pct - 50.0) * 0.4
    if score >= 14.0:
        return "2.0u"
    if score >= 7.0:
        return "1.5u"
    if score >= 2.0:
        return "1.0u"
    return "0.5u"


def split_telegram_chunks(text: str, max_len: int = TG_MAX_CHARS) -> list[str]:
    if len(text) <= max_len:
        return [text]
    chunks: list[str] = []
    current: list[str] = []
    cur_len = 0
    for line in text.split("\n"):
        add_len = len(line) + 1
        if current and cur_len + add_len > max_len:
            chunks.append("\n".join(current))
            current = [line]
            cur_len = len(line)
        else:
            current.append(line)
            cur_len += add_len
    if current:
        chunks.append("\n".join(current))
    return chunks


def send_telegram(text: str) -> bool:
    if not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID or not text.strip():
        return False
    url = f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage"
    chunks = split_telegram_chunks(text)
    all_ok = True
    for idx, chunk in enumerate(chunks):
        resp = requests.post(
            url,
            json={"chat_id": TELEGRAM_CHAT_ID, "text": chunk, "parse_mode": "HTML"},
            timeout=20,
        )
        if not resp.ok:
            print(f"[WARN] Telegram chunk {idx + 1}/{len(chunks)} failed: {resp.status_code} {resp.text[:200]}")
            all_ok = False
        if idx < len(chunks) - 1:
            time.sleep(0.35)
    return all_ok


def send_email(subject: str, body: str) -> bool:
    if not (ALERT_EMAIL_TO and SMTP_USER and SMTP_PASS):
        return False
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = SMTP_USER
    msg["To"] = ALERT_EMAIL_TO
    msg.set_content(body)
    with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=20) as server:
        server.starttls()
        server.login(SMTP_USER, SMTP_PASS)
        server.send_message(msg)
    return True


def resolve_signature_stat(
    row: dict,
    global_sigs: dict[str, dict[str, float]],
    series_sigs: dict[tuple[str, str], dict[str, float]],
) -> tuple[str, dict[str, float] | None, str]:
    sport_val = str(row.get("sport") or "")
    home_raw = str(row.get("home_team") or "")
    away_raw = str(row.get("away_team") or "")
    cricket = is_cricket_row(sport_val, home_raw, away_raw)
    tier_label = classify_competition_tier(sport_val, "", home_raw, away_raw)
    point = float(row.get("point") or 0.0)
    odds = float(row.get("odds") or 0.0)
    sig = base_sig_key(row.get("outcome_name", "Over"), point, odds, cricket)
    g_stat = global_sigs.get(sig)

    if not cricket:
        return sig, g_stat, f" [{tier_label}]"

    series_name = normalize_cricket_series(sport_val)
    s_stat = series_sigs.get((series_name, sig))
    if s_stat and s_stat["total"] >= SERIES_OVERRIDE_MIN_SETTLED:
        if not g_stat or abs(s_stat["win_pct"] - g_stat["win_pct"]) >= SERIES_OVERRIDE_MIN_DELTA_PCT:
            if s_stat["win_pct"] >= MIN_WIN_RATIO_PCT:
                return f"{sig}|{series_name}", s_stat, f" [{tier_label} • {series_name}]"
            return f"{sig}|{series_name}", None, ""

    if g_stat:
        return sig, g_stat, f" [{tier_label} • CRICKET]"
    return sig, None, ""


def classify_window(hours_out: float) -> str:
    if hours_out <= 6.0:
        return "6H"
    if hours_out <= 12.0:
        return "12H"
    return "24H"


def build_single_game_telegram_card(item: dict) -> str:
    est_ret = round(DEFAULT_STAKE_INR * float(item["odds"]))
    ev_val = float(item["ev_pct"])
    ev_sign = "+" if ev_val >= 0 else ""
    opp_line = (
        f" • Counter Odds: <b>{item['opp_odds']:.2f}</b>"
        if item.get("opp_odds")
        else ""
    )
    return "\n".join([
        f"<b>OVRLINE SIGNAL • {item['sport_badge']} ({item['window']})</b>",
        f"<b>{item['match']}</b>{item['tier_tag']}",
        f"Kickoff: <b>{item['hours']}h</b> • Market: <b>{item['market_label']}</b>",
        f"Odds: <b>{item['odds']:.2f}</b> (₹{DEFAULT_STAKE_INR:,} → <b>₹{est_ret:,}</b>){opp_line}",
        f"Settled DB: <b>{item['win_pct']}%</b> ({item['record']}, WLB <b>{item['wilson_pct']}%</b>) • Implied: <b>{item['implied_pct']}%</b>",
        f"Calibrated Edge: <b>{ev_sign}{ev_val}%</b> • Move: <b>{item['drift_tag']}</b> • Stake: <b>{item['units']}</b>",
    ])


def main() -> int:
    if not SUPABASE_URL or not SUPABASE_KEY:
        print("Missing Supabase credentials; skipping notifications.")
        return 0

    sb = create_client(SUPABASE_URL, SUPABASE_KEY)

    settled_res = (
        sb.table("graded_line_outcomes")
        .select("sport,home_team,away_team,outcome_name,point,closing_odds,winning_odds,grade_status")
        .in_("grade_status", ["WON", "LOST"])
        .limit(5000)
        .execute()
    )
    global_tally: dict[str, dict[str, int]] = {}
    series_tally: dict[tuple[str, str], dict[str, int]] = {}

    for row in settled_res.data or []:
        sport_val = str(row.get("sport") or "")
        home_raw = str(row.get("home_team") or "")
        away_raw = str(row.get("away_team") or "")
        if is_simulated_cricket(sport_val, home_raw, away_raw):
            continue
        odds = float(row.get("closing_odds") or row.get("winning_odds") or 0)
        point = row.get("point")
        if odds <= 1.0 or point is None:
            continue
        cricket = is_cricket_row(sport_val, home_raw, away_raw)
        key = base_sig_key(row.get("outcome_name", "Over"), float(point), odds, cricket)
        won = str(row.get("grade_status")).upper() == "WON"

        gb = global_tally.setdefault(key, {"wins": 0, "losses": 0})
        gb["wins" if won else "losses"] += 1

        if cricket:
            s_name = normalize_cricket_series(sport_val)
            sb_bucket = series_tally.setdefault((s_name, key), {"wins": 0, "losses": 0})
            sb_bucket["wins" if won else "losses"] += 1

    global_sigs: dict[str, dict[str, float]] = {}
    for key, b in global_tally.items():
        total = b["wins"] + b["losses"]
        if total < MIN_SETTLED:
            continue
        win_pct = round(100.0 * b["wins"] / total, 1)
        wlb_pct = wilson_lower_bound_pct(b["wins"], total)
        if win_pct >= MIN_WIN_RATIO_PCT and wlb_pct >= MIN_WILSON_PCT:
            global_sigs[key] = {
                "wins": b["wins"],
                "losses": b["losses"],
                "total": total,
                "win_pct": win_pct,
                "wilson_pct": wlb_pct,
            }

    series_sigs: dict[tuple[str, str], dict[str, float]] = {}
    for s_key, b in series_tally.items():
        total = b["wins"] + b["losses"]
        if total >= SERIES_OVERRIDE_MIN_SETTLED:
            win_pct = round(100.0 * b["wins"] / total, 1)
            wlb_pct = wilson_lower_bound_pct(b["wins"], total)
            series_sigs[s_key] = {
                "wins": b["wins"],
                "losses": b["losses"],
                "total": total,
                "win_pct": win_pct,
                "wilson_pct": wlb_pct,
            }

    now = datetime.now(timezone.utc)
    upcoming_res = (
        sb.table("prematch_totals")
        .select("match_id,sport,home_team,away_team,commence_time,outcome_name,point,odds,fetched_at")
        .gte("commence_time", now.isoformat())
        .order("fetched_at", desc=False)
        .limit(6000)
        .execute()
    )

    latest_by_pick: dict[tuple[str, str, str], dict] = {}
    opening_odds_map: dict[tuple[str, str, str], float] = {}
    opp_odds_map: dict[tuple[str, str, str], float] = {}

    for row in upcoming_res.data or []:
        mid = str(row.get("match_id") or "")
        out_name = str(row.get("outcome_name") or "").strip()
        pt_val = row.get("point")
        odds_val = float(row.get("odds") or 0)
        if not mid or not out_name or pt_val is None or odds_val <= 1.0:
            continue
        pt_str = f"{float(pt_val):.2f}"
        pick_k = (mid, out_name.lower(), pt_str)
        if pick_k not in opening_odds_map:
            opening_odds_map[pick_k] = odds_val
        latest_by_pick[pick_k] = row

        side_low = out_name.lower()
        opp_side = "under" if "over" in side_low else ("over" if "under" in side_low else "")
        if opp_side:
            opp_odds_map[(mid, opp_side, pt_str)] = odds_val

    already_sent: set[str] = set()
    try:
        sent_res = sb.table("sent_prediction_alerts").select("alert_key").limit(5000).execute()
        already_sent = {r["alert_key"] for r in (sent_res.data or []) if r.get("alert_key")}
    except Exception:
        pass

    active_pred_rows = []
    fresh_items = []
    new_alert_rows = []

    for pick_k, row in latest_by_pick.items():
        sport_val = str(row.get("sport") or "")
        home_raw = str(row.get("home_team") or "")
        away_raw = str(row.get("away_team") or "")
        if is_simulated_cricket(sport_val, home_raw, away_raw):
            continue

        ct_raw = row.get("commence_time")
        point = row.get("point")
        odds = float(row.get("odds") or 0)
        if not ct_raw or point is None or odds <= 1.0:
            continue

        market_label, is_valid_market = format_market_label(
            sport_val, str(row.get("outcome_name") or ""), float(point), home_raw, away_raw
        )
        if not is_valid_market or not market_label:
            continue

        ct = datetime.fromisoformat(str(ct_raw).replace("Z", "+00:00"))
        hours_out = (ct - now).total_seconds() / 3600.0
        if hours_out <= 0 or hours_out > 24.0:
            continue

        sig_id, stat, tier_tag = resolve_signature_stat(row, global_sigs, series_sigs)
        if not stat:
            continue

        mid, side_low, pt_str = pick_k
        opp_side = "under" if "over" in side_low else ("over" if "under" in side_low else "")
        opp_odds: float | None = None
        implied_pct = round(100.0 / odds, 1)
        vig_pct = 0.0

        if opp_side and (mid, opp_side, pt_str) in opp_odds_map:
            opp_o = opp_odds_map[(mid, opp_side, pt_str)]
            opp_odds = opp_o
            raw_sum = (1.0 / odds) + (1.0 / opp_o)
            vig_pct = round((raw_sum - 1.0) * 100.0, 1)
            if vig_pct > MAX_VIG_PCT:
                continue
            implied_pct = round(((1.0 / odds) / raw_sum) * 100.0, 1)

        win_pct = float(stat["win_pct"])
        wilson_pct = float(stat.get("wilson_pct") or wilson_lower_bound_pct(int(stat["wins"]), int(stat["total"])))
        cal_prob_pct = compute_calibrated_prob_pct(win_pct, wilson_pct, implied_pct)
        ev_pct = compute_ev_pct(cal_prob_pct, odds)
        if ev_pct < MIN_EV_PCT:
            continue

        open_o = opening_odds_map.get(pick_k, odds)
        drift_delta = round(odds - open_o, 2)
        if drift_delta <= -0.05:
            drift_tag = f"Steam({open_o:.2f}→{odds:.2f})"
        elif drift_delta >= 0.05:
            drift_tag = f"Drift({open_o:.2f}→{odds:.2f})"
        else:
            drift_tag = f"Steady({odds:.2f})"

        steam_bonus = 4.0 if drift_delta <= -0.05 else (-2.0 if drift_delta >= 0.05 else 0.0)
        vig_penalty = max(0.0, vig_pct - 6.0) * 0.35
        rank_score = round(wilson_pct * 0.55 + ev_pct * 0.45 + steam_bonus - vig_penalty, 2)
        units = recommended_units(ev_pct, wilson_pct)

        cricket = is_cricket_row(sport_val, home_raw, away_raw)
        sport_badge = "CRICKET" if cricket else "FOOTBALL / SPORT"
        alert_key = f"{mid}|{sig_id}"
        window_bucket = classify_window(hours_out)

        active_pred_rows.append({
            "alert_key": alert_key,
            "match_id": mid,
            "home_team": home_raw,
            "away_team": away_raw,
            "commence_time": ct.isoformat(),
            "window_bucket": window_bucket,
            "outcome_name": market_label,
            "point": float(point),
            "odds": float(odds),
            "win_pct": cal_prob_pct,
            "wins": int(stat["wins"]),
            "losses": int(stat["losses"]),
            "updated_at": now.isoformat(),
        })

        item = {
            "alert_key": alert_key,
            "match_id": mid,
            "window": window_bucket,
            "sport_badge": sport_badge,
            "tier_tag": tier_tag,
            "match": f"{home_raw} vs {away_raw}",
            "market_label": market_label,
            "hours": round(hours_out, 1),
            "win_pct": win_pct,
            "wilson_pct": wilson_pct,
            "implied_pct": implied_pct,
            "cal_prob_pct": cal_prob_pct,
            "ev_pct": ev_pct,
            "rank_score": rank_score,
            "drift_tag": drift_tag,
            "units": units,
            "settled": int(stat["total"]),
            "record": f"{int(stat['wins'])}W-{int(stat['losses'])}L",
            "odds": odds,
            "opp_odds": opp_odds,
        }

        if alert_key not in already_sent:
            fresh_items.append(item)
            new_alert_rows.append({"alert_key": alert_key, "payload": json.dumps(item)})

    try:
        sb.table("pattern_predictions").delete().lt("commence_time", now.isoformat()).execute()
        if active_pred_rows:
            sb.table("pattern_predictions").upsert(active_pred_rows, on_conflict="alert_key").execute()
            print(f"Synced {len(active_pred_rows)} qualified predictions to pattern_predictions.")
    except Exception as exc:
        print(f"Note: pattern_predictions sync ({exc}).")

    if not fresh_items:
        print("No new qualified single-game alerts to dispatch.")
        return 0

    fresh_items.sort(key=lambda x: (-x["rank_score"], -x["ev_pct"], x["hours"]))

    dispatched_keys: list[str] = []
    for item in fresh_items:
        single_msg = build_single_game_telegram_card(item)
        plain_msg = re.sub(r"<[^>]+>", "", single_msg).replace("&amp;", "&")
        tg_ok = send_telegram(single_msg)
        mail_ok = send_email(f"Ovrline Signal: {item['match']} ({item['market_label']})", plain_msg)
        print(f"Single-game alert [{item['match']}] -> Telegram={tg_ok}, Email={mail_ok}")
        if tg_ok or mail_ok:
            dispatched_keys.append(item["alert_key"])
        time.sleep(0.4)

    if dispatched_keys:
        rows_to_mark = [r for r in new_alert_rows if r["alert_key"] in set(dispatched_keys)]
        try:
            sb.table("sent_prediction_alerts").upsert(rows_to_mark, on_conflict="alert_key").execute()
        except Exception as exc:
            print(f"Note: sent_prediction_alerts upsert ({exc}).")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

