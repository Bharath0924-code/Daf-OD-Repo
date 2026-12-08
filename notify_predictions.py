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

MIN_SETTLED = int(os.getenv("MIN_SETTLED", "2"))
MIN_WIN_RATIO_PCT = float(os.getenv("MIN_WIN_RATIO_PCT", "55.0"))
MIN_EV_PCT = float(os.getenv("MIN_EV_PCT", "-5.0"))
MAX_VIG_PCT = float(os.getenv("MAX_VIG_PCT", "18.0"))
SERIES_OVERRIDE_MIN_SETTLED = 6
SERIES_OVERRIDE_MIN_DELTA_PCT = 10.0
DEFAULT_STAKE_INR = int(os.getenv("DEFAULT_STAKE_INR", "1000"))
TG_MAX_CHARS = 3900


def is_cricket_row(sport_val: str) -> bool:
    return "[cricket]" in str(sport_val or "").lower()


def is_simulated_cricket(sport_val: str, home: str = "", away: str = "") -> bool:
    blob = f"{sport_val} {home} {away}".lower()
    return (
        "simulated reality" in blob
        or "virtual cricket" in blob
        or "electronic league" in blob
        or "e-cricket" in blob
        or bool(re.search(r"\bsrl\b", blob))
    )


def normalize_team_name(name: str) -> str:
    s = re.sub(r"\b(fc|cf|sc|ac|afc|u19|u21|u23|res\.?|women|w)\b", "", str(name or ""), flags=re.I)
    return re.sub(r"\s+", " ", s).strip().lower()


def normalize_cricket_series(sport_val: str) -> str:
    s = re.sub(r"\[live\]|\[cricket\]", "", str(sport_val or ""), flags=re.I).strip()
    return s if s else "Cricket Global"


def base_sig_key(outcome_name: str, point: float, odds: float, is_cricket: bool) -> str:
    raw_side = str(outcome_name or "").strip().lower()
    if is_cricket and float(point) == 0.0:
        side = "Away" if raw_side == "away" else "Home"
        return f"CRIC|WIN|{side}|0.00|{float(odds):.2f}"
    side = "Under" if raw_side == "under" else "Over"
    prefix = "CRIC|TOT" if is_cricket else "FOOT"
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


def compute_ev_pct(win_pct: float, odds: float) -> float:
    if odds <= 1.0:
        return -100.0
    return round((win_pct / 100.0) * odds * 100.0 - 100.0, 1)


def recommended_units(ev_pct: float, wilson_pct: float) -> str:
    score = ev_pct * 0.6 + (wilson_pct - 50.0) * 0.4
    if score >= 18.0:
        return "2.0u"
    if score >= 9.0:
        return "1.5u"
    if score >= 3.0:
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


def is_six_hour_digest_slot(now_utc: datetime) -> bool:
    force_flag = os.getenv("FORCE_6H_SLATE", "0").strip() == "1"
    return force_flag or (now_utc.hour % 6 == 0 and now_utc.minute < 35)


def resolve_signature_stat(
    row: dict,
    global_sigs: dict[str, dict[str, float]],
    series_sigs: dict[tuple[str, str], dict[str, float]],
) -> tuple[str, dict[str, float] | None, str]:
    sport_val = str(row.get("sport") or "")
    cricket = is_cricket_row(sport_val)
    point = float(row.get("point") or 0.0)
    odds = float(row.get("odds") or 0.0)
    sig = base_sig_key(row.get("outcome_name", "Over"), point, odds, cricket)
    g_stat = global_sigs.get(sig)

    if not cricket:
        return sig, g_stat, ""

    series_name = normalize_cricket_series(sport_val)
    s_stat = series_sigs.get((series_name, sig))
    if s_stat and s_stat["total"] >= SERIES_OVERRIDE_MIN_SETTLED:
        if not g_stat or abs(s_stat["win_pct"] - g_stat["win_pct"]) >= SERIES_OVERRIDE_MIN_DELTA_PCT:
            if s_stat["win_pct"] >= MIN_WIN_RATIO_PCT:
                return f"{sig}|{series_name}", s_stat, f" [SERIES: {series_name}]"
            return f"{sig}|{series_name}", None, ""

    if g_stat:
        return sig, g_stat, " [CRICKET GLOBAL]"
    return sig, None, ""


def classify_window(hours_out: float) -> str:
    if hours_out <= 6.0:
        return "6H"
    if hours_out <= 12.0:
        return "12H"
    return "24H"


def pick_uncorrelated_legs(items: list[dict], max_legs: int = 3) -> list[dict]:
    ranked = sorted(items, key=lambda x: (-x["rank_score"], -x["ev_pct"], x["hours"]))
    selected: list[dict] = []
    seen_matches: set[str] = set()
    for item in ranked:
        mid = str(item.get("match_id") or item.get("match"))
        if mid in seen_matches:
            continue
        selected.append(item)
        seen_matches.add(mid)
        if len(selected) >= max_legs:
            break
    return selected


def format_window_section(title: str, items: list[dict], max_singles: int = 8, max_acca_legs: int = 3) -> list[str]:
    if not items:
        return []
    ranked = sorted(items, key=lambda x: (-x["rank_score"], -x["ev_pct"], x["hours"]))
    lines = [f"\n<b>{title} ({len(ranked)} Qualified)</b>", "<u>Separated Singles Odds:</u>"]
    for idx, x in enumerate(ranked[:max_singles], start=1):
        single_ret = round(DEFAULT_STAKE_INR * x["odds"])
        ev_sign = "+" if x["ev_pct"] >= 0 else ""
        lines.append(
            f"{idx}. {x['match']} — <b>{x['pick']}</b> | Odds: <b>{x['odds']:.2f}</b> "
            f"(₹{DEFAULT_STAKE_INR:,}→₹{single_ret:,}) • {x['win_pct']}% ({x['record']}, WLB {x['wilson_pct']}%) "
            f"• EV {ev_sign}{x['ev_pct']}% • {x['drift_tag']} • {x['units']} • {x['hours']}h"
        )
    if len(ranked) > max_singles:
        lines.append(f"<i>...+{len(ranked) - max_singles} more qualified games in this window</i>")

    acca_legs = pick_uncorrelated_legs(ranked, max_legs=max_acca_legs)
    if len(acca_legs) >= 2:
        combined_odds = 1.0
        leg_labels = []
        for leg in acca_legs:
            combined_odds *= leg["odds"]
            leg_labels.append(f"{leg['match']} ({leg['odds']:.2f})")
        acca_ret = round(DEFAULT_STAKE_INR * combined_odds)
        lines.append(
            f"<u>Combined {len(acca_legs)}-Leg Acca Odds:</u> <b>{combined_odds:.2f}x</b> "
            f"(₹{DEFAULT_STAKE_INR:,} → <b>₹{acca_ret:,}</b>)"
        )
        lines.append(f"<i>Legs: {' + '.join(leg_labels)}</i>")
    return lines


def build_six_hour_digest_message(now_utc: datetime, qualified_items: list[dict], total_scanned: int) -> str:
    slot_tag = now_utc.strftime("%Y-%m-%d %H:00 UTC")
    b6 = [x for x in qualified_items if x["window"] == "6H"]
    b12 = [x for x in qualified_items if x["window"] == "12H"]
    b24 = [x for x in qualified_items if x["window"] == "24H"]

    out = [
        f"<b>DREAM QUANTUM • 6H / 12H / 24H FULL DIGEST ({slot_tag})</b>",
        f"24H Games Scanned: <b>{total_scanned}</b> | Qualified: <b>{len(qualified_items)}</b>",
        f"Split: <b>6H:</b> {len(b6)} | <b>12H:</b> {len(b12)} | <b>24H:</b> {len(b24)}",
    ]

    if not qualified_items:
        out.append("<i>No upcoming matches currently pass the win-rate, EV, and vig filters.</i>")
        return "\n".join(out)

    out.extend(format_window_section("0–6H WINDOW (IMMEDIATE)", b6, max_singles=8, max_acca_legs=3))
    out.extend(format_window_section("6–12H WINDOW (MID-TERM)", b12, max_singles=8, max_acca_legs=3))
    out.extend(format_window_section("12–24H WINDOW (NEXT SLATE)", b24, max_singles=8, max_acca_legs=3))

    overall_legs = pick_uncorrelated_legs(qualified_items, max_legs=4)
    if len(overall_legs) >= 2:
        mega_odds = 1.0
        for leg in overall_legs:
            mega_odds *= leg["odds"]
        mega_ret = round(DEFAULT_STAKE_INR * mega_odds)
        out.append(
            f"\n<b>ALL-WINDOWS TOP {len(overall_legs)}-LEG COMBINED ODDS:</b> <b>{mega_odds:.2f}x</b> "
            f"(₹{DEFAULT_STAKE_INR:,} → <b>₹{mega_ret:,}</b>)"
        )

    return "\n".join(out)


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
    team_hist: dict[str, dict[str, float]] = {}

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
        cricket = is_cricket_row(sport_val)
        key = base_sig_key(row.get("outcome_name", "Over"), float(point), odds, cricket)
        won = str(row.get("grade_status")).upper() == "WON"

        gb = global_tally.setdefault(key, {"wins": 0, "losses": 0})
        gb["wins" if won else "losses"] += 1

        if cricket:
            s_name = normalize_cricket_series(sport_val)
            sb_bucket = series_tally.setdefault((s_name, key), {"wins": 0, "losses": 0})
            sb_bucket["wins" if won else "losses"] += 1

        for team_txt in (home_raw, away_raw):
            t_key = normalize_team_name(team_txt)
            if t_key:
                th = team_hist.setdefault(t_key, {"games": 0.0, "wins": 0.0, "pt_sum": 0.0})
                th["games"] += 1.0
                if won:
                    th["wins"] += 1.0
                th["pt_sum"] += float(point)

    global_sigs: dict[str, dict[str, float]] = {}
    for key, b in global_tally.items():
        total = b["wins"] + b["losses"]
        if total < MIN_SETTLED:
            continue
        win_pct = round(100.0 * b["wins"] / total, 1)
        if win_pct >= MIN_WIN_RATIO_PCT:
            global_sigs[key] = {
                "wins": b["wins"],
                "losses": b["losses"],
                "total": total,
                "win_pct": win_pct,
                "wilson_pct": wilson_lower_bound_pct(b["wins"], total),
            }

    series_sigs: dict[tuple[str, str], dict[str, float]] = {}
    for s_key, b in series_tally.items():
        total = b["wins"] + b["losses"]
        if total >= SERIES_OVERRIDE_MIN_SETTLED:
            win_pct = round(100.0 * b["wins"] / total, 1)
            series_sigs[s_key] = {
                "wins": b["wins"],
                "losses": b["losses"],
                "total": total,
                "win_pct": win_pct,
                "wilson_pct": wilson_lower_bound_pct(b["wins"], total),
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

    # Track opening vs latest odds per (match_id, outcome_name, point) and compute overround/vig per (match_id, point)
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
        opp_side = "under" if side_low == "over" else ("over" if side_low == "under" else "")
        if opp_side:
            opp_odds_map[(mid, opp_side, pt_str)] = odds_val

    already_sent: set[str] = set()
    try:
        sent_res = sb.table("sent_prediction_alerts").select("alert_key").limit(5000).execute()
        already_sent = {r["alert_key"] for r in (sent_res.data or []) if r.get("alert_key")}
    except Exception:
        pass

    active_pred_rows = []
    all_qualified_items = []
    fresh_items = []
    new_alert_rows = []
    total_scanned_24h = 0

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
        ct = datetime.fromisoformat(str(ct_raw).replace("Z", "+00:00"))
        hours_out = (ct - now).total_seconds() / 3600.0
        if hours_out <= 0 or hours_out > 24.0:
            continue

        total_scanned_24h += 1
        sig_id, stat, tier_tag = resolve_signature_stat(row, global_sigs, series_sigs)
        if not stat:
            continue

        win_pct = float(stat["win_pct"])
        wilson_pct = float(stat.get("wilson_pct") or wilson_lower_bound_pct(int(stat["wins"]), int(stat["total"])))
        ev_pct = compute_ev_pct(win_pct, odds)
        if ev_pct < MIN_EV_PCT:
            continue

        mid, side_low, pt_str = pick_k
        opp_side = "under" if side_low == "over" else ("over" if side_low == "under" else "")
        vig_pct = 0.0
        if opp_side and (mid, opp_side, pt_str) in opp_odds_map:
            opp_o = opp_odds_map[(mid, opp_side, pt_str)]
            vig_pct = round(((1.0 / odds + 1.0 / opp_o) - 1.0) * 100.0, 1)
            if vig_pct > MAX_VIG_PCT:
                continue

        open_o = opening_odds_map.get(pick_k, odds)
        drift_delta = round(odds - open_o, 2)
        if drift_delta <= -0.05:
            drift_tag = f"Steam({open_o:.2f}→{odds:.2f})"
        elif drift_delta >= 0.05:
            drift_tag = f"Drift({open_o:.2f}→{odds:.2f})"
        else:
            drift_tag = f"Steady({odds:.2f})"

        h_hist = team_hist.get(normalize_team_name(home_raw))
        a_hist = team_hist.get(normalize_team_name(away_raw))
        form_bits = []
        for h_item in (h_hist, a_hist):
            if h_item and h_item["games"] >= 2:
                avg_line = h_item["pt_sum"] / h_item["games"]
                form_bits.append(f"line~{avg_line:.1f}")
        form_note = f" [{'/'.join(form_bits)}]" if form_bits else ""

        steam_bonus = 4.0 if drift_delta <= -0.05 else (-2.0 if drift_delta >= 0.05 else 0.0)
        vig_penalty = max(0.0, vig_pct - 6.0) * 0.35
        rank_score = round(wilson_pct * 0.55 + ev_pct * 0.45 + steam_bonus - vig_penalty, 2)
        units = recommended_units(ev_pct, wilson_pct)

        alert_key = f"{mid}|{sig_id}"
        cricket = is_cricket_row(sport_val)
        sport_prefix = "[CRIC] " if cricket else ""
        pick_txt = (
            f"Winner: {row.get('outcome_name')}"
            if cricket and float(point) == 0.0
            else f"{row.get('outcome_name')} {point}"
        )

        window_bucket = classify_window(hours_out)
        active_pred_rows.append({
            "alert_key": alert_key,
            "match_id": mid,
            "home_team": home_raw,
            "away_team": away_raw,
            "commence_time": ct.isoformat(),
            "window_bucket": window_bucket,
            "outcome_name": row.get("outcome_name"),
            "point": float(point),
            "odds": float(odds),
            "win_pct": win_pct,
            "wins": int(stat["wins"]),
            "losses": int(stat["losses"]),
            "updated_at": now.isoformat(),
        })

        item = {
            "alert_key": alert_key,
            "match_id": mid,
            "window": window_bucket,
            "match": f"{sport_prefix}{home_raw} vs {away_raw}",
            "pick": f"{pick_txt}{tier_tag}{form_note}",
            "hours": round(hours_out, 1),
            "win_pct": win_pct,
            "wilson_pct": wilson_pct,
            "ev_pct": ev_pct,
            "rank_score": rank_score,
            "drift_tag": drift_tag,
            "units": units,
            "settled": int(stat["total"]),
            "record": f"{int(stat['wins'])}W-{int(stat['losses'])}L",
            "odds": odds,
        }
        all_qualified_items.append(item)

        if alert_key not in already_sent:
            fresh_items.append(item)
            new_alert_rows.append({"alert_key": alert_key, "payload": json.dumps(item)})

    try:
        sb.table("pattern_predictions").delete().lt("commence_time", now.isoformat()).execute()
        if active_pred_rows:
            sb.table("pattern_predictions").upsert(active_pred_rows, on_conflict="alert_key").execute()
            print(f"Synced {len(active_pred_rows)} active 6H/12H/24H predictions to pattern_predictions.")
    except Exception as exc:
        print(f"Note: pattern_predictions sync ({exc}).")

    if is_six_hour_digest_slot(now):
        force_now = os.getenv("FORCE_6H_SLATE", "0").strip() == "1"
        slate_key = f"6h_slate|{now.strftime('%Y-%m-%d|%H')}"
        if force_now or slate_key not in already_sent:
            digest_msg = build_six_hour_digest_message(now, all_qualified_items, total_scanned_24h)
            tg_digest_ok = send_telegram(digest_msg)
            print(f"6H/12H/24H full digest dispatch ({slate_key}): Telegram={tg_digest_ok}.")
            if tg_digest_ok and not force_now:
                try:
                    sb.table("sent_prediction_alerts").upsert(
                        [{"alert_key": slate_key, "payload": json.dumps({"slot": slate_key})}],
                        on_conflict="alert_key",
                    ).execute()
                except Exception:
                    pass

    if not new_alert_rows:
        print("No new 6H/12H/24H pattern alerts to dispatch.")
        return 0

    f6 = [x for x in fresh_items if x["window"] == "6H"]
    f12 = [x for x in fresh_items if x["window"] == "12H"]
    f24 = [x for x in fresh_items if x["window"] == "24H"]

    lines = [
        "<b>DREAM QUANTUM • NEW 6H / 12H / 24H SIGNALS</b>",
        f"New Signals: <b>{len(fresh_items)}</b> (6H: {len(f6)} | 12H: {len(f12)} | 24H: {len(f24)})",
    ]
    lines.extend(format_window_section("0–6H NEW SELECTIONS", f6, max_singles=8, max_acca_legs=3))
    lines.extend(format_window_section("6–12H NEW SELECTIONS", f12, max_singles=8, max_acca_legs=3))
    lines.extend(format_window_section("12–24H NEW SELECTIONS", f24, max_singles=8, max_acca_legs=3))

    top_fresh = pick_uncorrelated_legs(fresh_items, max_legs=3)
    if len(top_fresh) >= 2:
        acca_odds = 1.0
        for leg in top_fresh:
            acca_odds *= leg["odds"]
        est_inr = round(DEFAULT_STAKE_INR * acca_odds)
        lines.append(
            f"\n<b>CROSS-WINDOW TOP {len(top_fresh)}-LEG COMBINED ODDS:</b> <b>{acca_odds:.2f}x</b> "
            f"(₹{DEFAULT_STAKE_INR:,} → <b>₹{est_inr:,}</b>)"
        )

    tg_msg = "\n".join(lines)
    plain_msg = re.sub(r"<[^>]+>", "", tg_msg).replace("&amp;", "&")

    tg_ok = send_telegram(tg_msg)
    mail_ok = send_email("Dream Quantum: New 6H/12H/24H Odds Signals", plain_msg)
    print(f"Dispatched {len(new_alert_rows)} new alerts (Telegram={tg_ok}, Email={mail_ok}).")

    if tg_ok or mail_ok:
        try:
            sb.table("sent_prediction_alerts").upsert(new_alert_rows, on_conflict="alert_key").execute()
        except Exception as exc:
            print(f"Note: sent_prediction_alerts upsert ({exc}).")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())