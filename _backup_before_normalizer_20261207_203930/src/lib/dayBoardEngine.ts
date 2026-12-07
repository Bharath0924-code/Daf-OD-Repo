import { isSrlMatch } from "./srlFilter";
﻿import { computeDayBoardDecisionScore, type DecisionScoreBreakdown } from "@/lib/dayBoardDecisionScore";

export const TOTALS_MARKET_IDS = new Set<string>([
  "ALL",
  "HEAD_TO_HEAD",
  "OVER_UNDER",
  "WDW_REGULAR",
  "CORRECT_SCORE",
  "CR_H2H_MATCH",
  "CR_TOTAL_SPREADS_1ST_INN",
  "CR_AFTER_1ST_INN_WINNER",
  "FB_WDW_REGULAR",
  "FB_WDW_FIRST_HALF",
  "FB_OU_REGULAR",
  "FB_DOUBLE_CHANCE_REGULAR",
  "FB_BTTS_REGULAR",
  "TN_H2H_MATCH",
  "TN_EXACT_SETS_MATCH",
  "TN_OU_GAMES_MATCH",
  "TN_CORRECT_SCORE_MATCH",
  "BK_H2H_MATCH",
  "BK_OU_MATCH",
  "VB_H2H_MATCH",
  "VB_OU_POINTS_MATCH",
  "BD_H2H_MATCH",
  "BD_OU_POINTS_MATCH",
  "BD_NUM_GAMES_MATCH",
  "TT_H2H_MATCH",
  "TT_OU_POINTS_MATCH",
  "TT_CORRECT_SCORE_MATCH",
  "IH_H2H_REGULAR",
  "IH_OU_TOTAL_GOALS_MATCH",
]);

export type BoardWindowHours = 3 | 6 | 12 | 24;

export interface BoardLineInput {
  key: string;
  match_id: string | number;
  sport?: string | null;
  league: string;
  home_team: string;
  away_team: string;
  commence_time?: string | null;
  hours_to_kickoff?: number | null;
  outcome_name: string;
  point: number;
  open_odds?: number | null;
  curr_odds: number;
  float_move_pct?: number | null;
  sparkline?: number[];
}

export interface GradedOutcomeRow {
  match_id: string | number;
  outcome_name: string;
  point: number;
  float_move_pct?: number | null;
  grade_status?: string | null;
  is_winner?: boolean | null;
  winning_odds?: number | null;
  closing_odds?: number | null;
  open_odds?: number | null;
}

export interface SettledTallyBucket {
  wins: number;
  losses: number;
  total: number;
  missingClosingOdds: number;
}

export interface SettledTallies {
  bySideBand: Record<string, SettledTallyBucket>;
  bySideLineBand: Record<string, SettledTallyBucket>;
  missingOddsCount: number;
}

export interface DayBoardPick {
  id: string;
  lineKey: string;
  sport: string;
  league: string;
  home: string;
  away: string;
  side: string;
  point: number;
  marketType?: string;
  marketLabel?: string;
  odds: number;
  fairOdds: number;
  winProbPct: number;
  noVigProbPct: number;
  evPct: number;
  confidence: number;
  recommendation: "BACK" | "WATCH" | "SKIP";
  hoursToKickoff: number | null;
  kickoffLabel: string;
  sparkline: number[];
  sampleSize: number;
  reasons: string[];
  decisionScore?: DecisionScoreBreakdown;
  /** Lower-bound EV using a conservative (lower) win probability. Used for ranking and BACK gating. */
  evLcbPct: number;
  /** OK = enough data and plausible edge; THIN = small sample; CHECK = edge too large to trust. */
  dataFlag: "OK" | "THIN" | "CHECK";
  matchKey: string;
  pairedNoVig: boolean;
}

export interface LiveBoardPick {
  id: string;
  lineKey: string;
  sport: string;
  league: string;
  fixture: string;
  side: string;
  point: number;
  odds: number;
  fairOdds: number;
  winProbPct: number;
  evPct: number;
  confidence: number;
  signal: "ENTER" | "WAIT" | "AVOID" | "STALE";
  ageMinutes: number | null;
  reasons: string[];
  matchKey: string;
}

export interface PulseEvent {
  id: string;
  lineKey: string;
  kind: "STEAM" | "PICK" | "ENTER" | "SHOCK";
  label: string;
  detail: string;
}

export interface BoardHealth {
  feedAgeMinutes: number | null;
  settledRows: number;
  missingClosingOdds: number;
}

function oddsBand(odds: number): string {
  if (odds < 1.65) return "LT_1.65";
  if (odds < 1.95) return "1.65_1.94";
  if (odds < 2.35) return "1.95_2.34";
  return "GTE_2.35";
}

function normalizeSide(raw: string): string {
  const cleaned = String(raw || "").trim();
  if (!cleaned) return "Over";
  const u = cleaned.toUpperCase();
  if (u === "OVER" || u.startsWith("OVER ") || u === "O") return "Over";
  if (u === "UNDER" || u.startsWith("UNDER ") || u === "U") return "Under";
  if (u === "YES" || u === "BTTS YES" || u === "GG") return "Yes";
  if (u === "NO" || u === "BTTS NO" || u === "NG") return "No";
  if (u === "HOME" || u === "1") return "Home";
  if (u === "DRAW" || u === "X") return "Draw";
  if (u === "AWAY" || u === "2") return "Away";
  return cleaned;
}

/** A bucket with many results but zero wins or zero losses is almost always a data problem, not a real pattern. */
export function isSuspectBucket(b: SettledTallyBucket | undefined): boolean {
  return !!b && b.total >= 10 && (b.wins === 0 || b.losses === 0);
}

export function buildSettledTallies(rows: GradedOutcomeRow[]): SettledTallies {
  const bySideBand: Record<string, SettledTallyBucket> = {};
  const bySideLineBand: Record<string, SettledTallyBucket> = {};
  let missingOddsCount = 0;

  for (const r of rows) {
    const status = String(r.grade_status ?? "").toUpperCase();
    if (status === "PENDING" || status === "VOID" || status === "PUSH") continue;
    const isWin = r.is_winner === true || status === "WIN" || status === "WON";
    const isLoss = r.is_winner === false || status === "LOSS" || status === "LOST";
    if (!isWin && !isLoss) continue;

    // Bucket every row (winner AND loser) by the SAME pre-match reference price.
    // winning_odds can be a live price and is only filled for winners, so it must not be used here.
    // Previously losers fell back to a fixed 1.9 and landed in a different band than winners,
    // which produced buckets like "26W-0L".
    const ref = Number(r.closing_odds ?? r.open_odds ?? NaN);
    if (!Number.isFinite(ref) || ref <= 1.01) {
      missingOddsCount += 1;
      continue;
    }

    const side = normalizeSide(r.outcome_name);
    const pt = Number(r.point);
    const band = oddsBand(ref);
    const k1 = `${side}|${band}`;
    const k2 = `${side}|${Number.isFinite(pt) ? pt.toFixed(2) : "0.00"}|${band}`;

    if (!bySideBand[k1]) bySideBand[k1] = { wins: 0, losses: 0, total: 0, missingClosingOdds: 0 };
    if (!bySideLineBand[k2]) bySideLineBand[k2] = { wins: 0, losses: 0, total: 0, missingClosingOdds: 0 };

    if (isWin) {
      bySideBand[k1].wins += 1;
      bySideLineBand[k2].wins += 1;
    } else {
      bySideBand[k1].losses += 1;
      bySideLineBand[k2].losses += 1;
    }
    bySideBand[k1].total += 1;
    bySideLineBand[k2].total += 1;
  }

  return { bySideBand, bySideLineBand, missingOddsCount };
}

const MIN_HOURS_TO_KICKOFF = 10 / 60; // picks closer than 10 minutes are not actionable
const MAX_LIVE_ODDS = 8;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function estimateWinProb(
  side: string,
  point: number,
  odds: number,
  oppositeOdds: number | null,
  driftPct: number,
  tallies: SettledTallies
): {
  probPct: number;
  probLowPct: number;
  noVigProbPct: number;
  fairOdds: number;
  bandSample: number;
  wins: number;
  losses: number;
  paired: boolean;
  ignoredSuspect: boolean;
} {
  const implied = odds > 1.01 ? 1 / odds : 0.5;
  const paired = oppositeOdds !== null && oppositeOdds > 1.01;
  // True no-vig when both sides of the same line are known; otherwise a flat 5.5% margin estimate.
  const noVigRaw = paired ? implied / (implied + 1 / (oppositeOdds as number)) : implied / 1.055;
  const noVig = clamp(noVigRaw, 0.08, 0.92);
  const driftNudge =
    driftPct < 0 ? Math.min(0.02, Math.abs(driftPct) * 0.003) : Math.max(-0.02, -driftPct * 0.002);
  const prior = clamp(noVig + driftNudge, 0.08, 0.92);

  const band = oddsBand(odds);
  const b1 = tallies.bySideBand[`${side}|${band}`];
  const b2 = tallies.bySideLineBand[`${side}|${Number(point).toFixed(2)}|${band}`];

  let blended = prior;
  let bandSample = 0;
  let wins = 0;
  let losses = 0;
  let ignoredSuspect = false;

  if (b1 && b1.total > 0) {
    if (isSuspectBucket(b1)) {
      ignoredSuspect = true;
    } else {
      const w1 = b1.total / (b1.total + 40);
      blended = (1 - w1) * blended + w1 * (b1.wins / b1.total);
      bandSample = b1.total;
      wins = b1.wins;
      losses = b1.losses;
    }
  }

  if (b2 && b2.total > 0) {
    if (isSuspectBucket(b2)) {
      ignoredSuspect = true;
    } else {
      const w2 = b2.total / (b2.total + 25);
      blended = (1 - w2) * blended + w2 * (b2.wins / b2.total);
      bandSample = b2.total;
      wins = b2.wins;
      losses = b2.losses;
    }
  }

  // The model may only drift a limited distance from the market; the cap widens slowly with sample size.
  const maxGap = 0.05 + Math.min(0.05, bandSample / 600);
  const capped = clamp(blended, noVig - maxGap, noVig + maxGap);
  const p = clamp(capped, 0.14, 0.88);

  const se = Math.sqrt((p * (1 - p)) / (bandSample + 20));
  const pLow = Math.max(0.05, p - 1.28 * se);

  return {
    probPct: Number((p * 100).toFixed(1)),
    probLowPct: Number((pLow * 100).toFixed(1)),
    noVigProbPct: Number((noVig * 100).toFixed(1)),
    fairOdds: Number((1 / p).toFixed(2)),
    bandSample,
    wins,
    losses,
    paired,
    ignoredSuspect,
  };
}

export function buildUpcomingPicks(
  lines: BoardLineInput[],
  tallies: SettledTallies,
  resolveSport: (rawSport: string | null | undefined, league: string, home: string, away: string) => string
): DayBoardPick[] {
  const byMatch: Record<string, DayBoardPick> = {};

  // Index both sides of every line so the true no-vig probability can be computed.
  const oddsBySide: Record<string, number> = {};
  for (const l of lines) {
    const o = Number(l.curr_odds);
    if (!Number.isFinite(o) || o <= 1.05) continue;
    oddsBySide[`${l.match_id}|${Number(l.point).toFixed(2)}|${normalizeSide(l.outcome_name)}`] = o;
  }

  for (const line of lines) {
    if (isSrlMatch(line)) continue;
    const odds = Number(line.curr_odds);
    if (!Number.isFinite(odds) || odds <= 1.05) continue;

    const htk =
      typeof line.hours_to_kickoff === "number" && Number.isFinite(line.hours_to_kickoff)
        ? line.hours_to_kickoff
        : line.commence_time
        ? (new Date(line.commence_time).getTime() - Date.now()) / 3600000
        : null;

    if (htk !== null && (htk < MIN_HOURS_TO_KICKOFF || htk > 24.5)) continue;

    const side = normalizeSide(line.outcome_name);
    const point = Number(line.point);
    const drift = Number(line.float_move_pct ?? 0);
    const oppMap: Record<string, string> = {
      Over: "Under",
      Under: "Over",
      Yes: "No",
      No: "Yes",
      Home: "Away",
      Away: "Home",
      "1H Over": "1H Under",
      "1H Under": "1H Over",
      "Toss Home": "Toss Away",
      "Toss Away": "Toss Home",
      "1st Inn Home": "1st Inn Away",
      "1st Inn Away": "1st Inn Home",
      "1st Inn Over": "1st Inn Under",
      "1st Inn Under": "1st Inn Over",
      "Set Home": "Set Away",
      "Set Away": "Set Home",
      "Set1 Over": "Set1 Under",
      "Set1 Under": "Set1 Over",
      "Qtr Home": "Qtr Away",
      "Qtr Away": "Qtr Home",
      "Spread Home": "Spread Away",
      "Spread Away": "Spread Home",
      "Team Over": "Team Under",
      "Team Under": "Team Over",
    };
    const oppKey = side.endsWith(" Over")
      ? side.slice(0, -5) + " Under"
      : side.endsWith(" Under")
      ? side.slice(0, -6) + " Over"
      : (oppMap[side] ?? null);
    const opposite = oppKey ? (oddsBySide[`${line.match_id}|${point.toFixed(2)}|${oppKey}`] ?? null) : null;
    const est = estimateWinProb(side, point, odds, opposite, drift, tallies);

    const ev = Number((((est.probPct / 100) * odds - 1) * 100).toFixed(1));
    const evLcb = Number((((est.probLowPct / 100) * odds - 1) * 100).toFixed(1));

    // Confidence measures how much we can trust the number (sample size, data quality, steam alignment).
    // It must NOT rise with EV: a very large EV is more likely a data problem than a real edge.
    const sampleScore = Math.min(30, est.bandSample * 0.75);
    const pairedBonus = est.paired ? 6 : 0;
    const steamBonus = drift <= -2 ? 6 : drift < 0 ? 3 : 0;
    const lateKickoffPenalty = htk !== null && htk < 0.5 ? 5 : 0;
    const suspicion = ev > 20 ? Math.min(25, (ev - 20) * 0.8) : 0;
    const confidence = Math.round(
      clamp(40 + sampleScore + pairedBonus + steamBonus - lateKickoffPenalty - suspicion, 25, 92)
    );

    const dataFlag: "OK" | "THIN" | "CHECK" =
      ev > 25 || est.ignoredSuspect ? "CHECK" : est.bandSample < 15 ? "THIN" : "OK";

    const recommendation: "BACK" | "WATCH" | "SKIP" =
      ev >= 3 && evLcb >= 0 && confidence >= 60 && dataFlag === "OK"
        ? "BACK"
        : ev >= 0.5 || confidence >= 52
        ? "WATCH"
        : "SKIP";

    const sport = resolveSport(line.sport, line.league, line.home_team, line.away_team);
    const reasons: string[] = [
      `Est. prob ${est.probPct}% vs no-vig ${est.noVigProbPct}% (fair ${est.fairOdds})${
        est.paired ? "" : " · margin estimated"
      }`,
      est.bandSample > 0
        ? `Empirical tally (${side} ${line.point}, ${oddsBand(odds)}): ${est.wins}W-${est.losses}L (n=${est.bandSample})`
        : "Market implied prior (building settled sample)",
      `Conservative EV ${evLcb >= 0 ? "+" : ""}${evLcb}% (lower-bound probability ${est.probLowPct}%)`,
    ];
    if (Math.abs(drift) >= 0.5) {
      reasons.push(`Odds drift: ${drift > 0 ? `+${drift.toFixed(1)}%` : `${drift.toFixed(1)}%`}`);
    }
    if (Math.abs(point - Math.round(point)) < 1e-9) {
      reasons.push(`Whole-number line: exactly ${point} goals is a push (stake returned)`);
    }
    if (est.ignoredSuspect) {
      reasons.push("History ignored: settled tally has no wins or no losses, which points to a data issue");
    } else if (dataFlag === "THIN") {
      reasons.push(`Thin sample (n=${est.bandSample}); BACK needs at least 15 settled matches`);
    }
    if (ev > 25) {
      reasons.push("Edge above 25% is usually a stale price or a data error; verify before acting");
    }

    const decisionScore = computeDayBoardDecisionScore({
      edgePct: ev,
      modelWinProb: est.probPct / 100,
      driftPct: drift,
      selection: line.outcome_name,
      liveOdds: odds,
      dbWinRate: est.bandSample > 0 ? est.probPct / 100 : null,
      tier: recommendation === "BACK" ? "Strong" : "Value",
    });

    const matchKey = String(line.match_id);
    const rawMarket = String((line as any).market_type ?? (line as any).market_key ?? (line as any).market ?? "").trim().toUpperCase();
    const sideUp = side.toUpperCase();
    const inferredMarket =
      rawMarket ||
      (sideUp.startsWith("1H ")
        ? "1H_TOTALS"
        : sideUp.startsWith("TOSS ")
        ? "TOSS_WINNER"
        : sideUp.startsWith("1ST INN OVER") || sideUp.startsWith("1ST INN UNDER")
        ? "1ST_INN_TOTAL_RUNS"
        : sideUp.startsWith("1ST INN ")
        ? "POST_1ST_INN_WINNER"
        : sideUp.startsWith("SET1 ")
        ? "SET1_GAMES"
        : sideUp.startsWith("SET ")
        ? "SET_WINNER"
        : sideUp.startsWith("SPREAD ")
        ? "SPREAD"
        : sideUp.startsWith("QTR ")
        ? "QUARTER_WINNER"
        : sideUp.startsWith("TEAM ")
        ? "TEAM_TOTALS"
        : ["YES", "NO", "BTTS YES", "BTTS NO", "GG", "NG"].includes(sideUp)
        ? "BTTS"
        : ["HOME", "DRAW", "AWAY", "1", "X", "2"].includes(sideUp)
        ? "1X2"
        : ["1X", "X2", "12", "HOME/DRAW", "DRAW/AWAY", "HOME/AWAY"].includes(sideUp)
        ? "DOUBLE_CHANCE"
        : "TOTALS");
    const isTotalMarket = /TOTAL|OVER_UNDER|GOALS|POINTS|RUNS|GAMES|SETS/.test(inferredMarket);
    const __sportKey = String(sport || "").toUpperCase().replace(/[^A-Z0-9]+/g, "_");
    const __specMap: Record<string, { primaryId: string; primaryLabel: string; allowedIds: readonly string[]; labels: Record<string, string> }> = {"CRICKET":{"primaryId":"CR_H2H_MATCH","primaryLabel":"Head To Head - Match","allowedIds":["CR_H2H_MATCH","CR_TOTAL_SPREADS_1ST_INN","CR_AFTER_1ST_INN_WINNER"],"labels":{"CR_H2H_MATCH":"Head To Head - Match","CR_TOTAL_SPREADS_1ST_INN":"Total Spreads - 1st Innings*","CR_AFTER_1ST_INN_WINNER":"After First innings winner- Match"}},"FOOTBALL":{"primaryId":"FB_WDW_REGULAR","primaryLabel":"Win/Draw/Win - Regular Time","allowedIds":["FB_WDW_REGULAR","FB_WDW_FIRST_HALF","FB_OU_REGULAR","FB_DOUBLE_CHANCE_REGULAR","FB_BTTS_REGULAR"],"labels":{"FB_WDW_REGULAR":"Win/Draw/Win - Regular Time","FB_WDW_FIRST_HALF":"Win/Draw/Win - First Half","FB_OU_REGULAR":"Over/Under - Regular Time","FB_DOUBLE_CHANCE_REGULAR":"Double Chance - Regular Time","FB_BTTS_REGULAR":"Both Teams To Score - Regular Time"}},"TENNIS":{"primaryId":"TN_H2H_MATCH","primaryLabel":"Head To Head - Match","allowedIds":["TN_H2H_MATCH","TN_EXACT_SETS_MATCH","TN_OU_GAMES_MATCH","TN_CORRECT_SCORE_MATCH"],"labels":{"TN_H2H_MATCH":"Head To Head - Match","TN_EXACT_SETS_MATCH":"Exact number of sets - Match","TN_OU_GAMES_MATCH":"Over/Under Games - Match","TN_CORRECT_SCORE_MATCH":"Correct Score - Match"}},"BASKETBALL":{"primaryId":"BK_H2H_MATCH","primaryLabel":"Head to Head - Match","allowedIds":["BK_H2H_MATCH","BK_OU_MATCH"],"labels":{"BK_H2H_MATCH":"Head to Head - Match","BK_OU_MATCH":"Over/Under - Match"}},"VOLLEYBALL":{"primaryId":"VB_H2H_MATCH","primaryLabel":"Head To Head - Match","allowedIds":["VB_H2H_MATCH","VB_OU_POINTS_MATCH"],"labels":{"VB_H2H_MATCH":"Head To Head - Match","VB_OU_POINTS_MATCH":"Over/Under Points - Match"}},"BADMINTON":{"primaryId":"BD_H2H_MATCH","primaryLabel":"Head To Head - Match","allowedIds":["BD_H2H_MATCH","BD_OU_POINTS_MATCH","BD_NUM_GAMES_MATCH"],"labels":{"BD_H2H_MATCH":"Head To Head - Match","BD_OU_POINTS_MATCH":"Over/Under - Points - Match","BD_NUM_GAMES_MATCH":"Number of games played - Match"}},"TABLE_TENNIS":{"primaryId":"TT_H2H_MATCH","primaryLabel":"Head To Head - Match","allowedIds":["TT_H2H_MATCH","TT_OU_POINTS_MATCH","TT_CORRECT_SCORE_MATCH"],"labels":{"TT_H2H_MATCH":"Head To Head - Match","TT_OU_POINTS_MATCH":"Over/Under Points - Match","TT_CORRECT_SCORE_MATCH":"Correct Score - Match"}},"ICE_HOCKEY":{"primaryId":"IH_H2H_REGULAR","primaryLabel":"Head To Head - Regular Time","allowedIds":["IH_H2H_REGULAR","IH_OU_TOTAL_GOALS_MATCH"],"labels":{"IH_H2H_REGULAR":"Head To Head - Regular Time","IH_OU_TOTAL_GOALS_MATCH":"Over/Under Total Goals - Match"}}};
    const __sportSpec = __specMap[__sportKey] || __specMap.FOOTBALL;
    const __rawMarket = String((line as any).market_type ?? (line as any).market_key ?? (line as any).market ?? "").trim().toUpperCase();
    const __sideUp = side.toUpperCase();
    const __isTotalOutcome = __sideUp === "OVER" || __sideUp === "UNDER" || __sideUp.startsWith("OVER ") || __sideUp.startsWith("UNDER ");
    let resolvedMarketId = __sportSpec.allowedIds.includes(__rawMarket) ? __rawMarket : "";
    if (!resolvedMarketId) {
      if (__sportKey === "CRICKET") {
        resolvedMarketId = __sideUp.includes("1ST INN") || __sideUp.includes("INNINGS") ? (__isTotalOutcome ? "CR_TOTAL_SPREADS_1ST_INN" : "CR_AFTER_1ST_INN_WINNER") : "CR_H2H_MATCH";
      } else if (__sportKey === "FOOTBALL") {
        resolvedMarketId = ["YES", "NO", "BTTS YES", "BTTS NO", "GG", "NG"].includes(__sideUp) ? "FB_BTTS_REGULAR" : ["1X", "X2", "12", "HOME/DRAW", "DRAW/AWAY", "HOME/AWAY"].includes(__sideUp) ? "FB_DOUBLE_CHANCE_REGULAR" : __sideUp.startsWith("1H ") ? "FB_WDW_FIRST_HALF" : __isTotalOutcome ? "FB_OU_REGULAR" : "FB_WDW_REGULAR";
      } else if (__sportKey === "TENNIS") {
        resolvedMarketId = /^\d+-\d+$/.test(__sideUp) ? "TN_CORRECT_SCORE_MATCH" : __sideUp.includes("SET") ? "TN_EXACT_SETS_MATCH" : __isTotalOutcome ? "TN_OU_GAMES_MATCH" : "TN_H2H_MATCH";
      } else if (__sportKey === "BASKETBALL") {
        resolvedMarketId = __isTotalOutcome ? "BK_OU_MATCH" : "BK_H2H_MATCH";
      } else if (__sportKey === "VOLLEYBALL") {
        resolvedMarketId = __isTotalOutcome ? "VB_OU_POINTS_MATCH" : "VB_H2H_MATCH";
      } else if (__sportKey === "BADMINTON") {
        resolvedMarketId = __sideUp.includes("GAME") ? "BD_NUM_GAMES_MATCH" : __isTotalOutcome ? "BD_OU_POINTS_MATCH" : "BD_H2H_MATCH";
      } else if (__sportKey === "TABLE_TENNIS") {
        resolvedMarketId = /^\d+-\d+$/.test(__sideUp) ? "TT_CORRECT_SCORE_MATCH" : __isTotalOutcome ? "TT_OU_POINTS_MATCH" : "TT_H2H_MATCH";
      } else if (__sportKey === "ICE_HOCKEY") {
        resolvedMarketId = __isTotalOutcome ? "IH_OU_TOTAL_GOALS_MATCH" : "IH_H2H_REGULAR";
      } else {
        resolvedMarketId = __sportSpec.primaryId;
      }
    }
    const resolvedMarketLabel = __sportSpec.labels[resolvedMarketId] || __sportSpec.primaryLabel;
    const __isTotalMarket = /_OU_|TOTAL_SPREADS|NUM_GAMES/.test(resolvedMarketId);
    const pickBucketKey = __isTotalMarket ? `${matchKey}|${resolvedMarketId}` : `${matchKey}|${resolvedMarketId}|${side}`;

    const candidate: DayBoardPick = {
      id: `pre:${line.key}`,
      lineKey: line.key,
      sport,
      league: line.league,
      home: line.home_team,
      away: line.away_team,
      side,
      point,
      marketType: resolvedMarketId,
      marketLabel: resolvedMarketLabel,
      odds,
      fairOdds: est.fairOdds,
      winProbPct: est.probPct,
      noVigProbPct: est.noVigProbPct,
      evPct: ev,
      confidence,
      recommendation,
      hoursToKickoff: htk !== null ? Number(Math.max(0, htk).toFixed(1)) : null,
      kickoffLabel:
        htk === null
          ? "Scheduled"
          : htk <= 1
          ? `${Math.max(1, Math.round(htk * 60))}m`
          : `${htk.toFixed(1)}h`,
      sparkline: Array.isArray(line.sparkline) && line.sparkline.length > 1 ? line.sparkline : [odds],
      sampleSize: est.bandSample,
      reasons,
      decisionScore,
      evLcbPct: evLcb,
      dataFlag,
      matchKey,
      pairedNoVig: est.paired,
    };

    const existing = byMatch[pickBucketKey];
    if (
      !existing ||
      candidate.confidence > existing.confidence ||
      (candidate.confidence === existing.confidence && candidate.evLcbPct > existing.evLcbPct)
    ) {
      byMatch[pickBucketKey] = candidate;
    }
  }

  return Object.values(byMatch).sort((a, b) => b.confidence - a.confidence || b.evLcbPct - a.evLcbPct);
}

export function buildLivePicks(
  liveFeatures: Array<{
    key: string;
    match_id: string | number;
    sport?: string | null;
    league: string;
    home_team: string;
    away_team: string;
    outcome_name: string;
    point: number;
    curr_odds: number;
    float_move_pct?: number | null;
    last_tick_at?: string | null;
    is_running?: boolean;
    live_score?: string | null;
    live_clock?: string | null;
  }>,
  getPred: (lf: any) => { win_prob?: number; edge_pct?: number; fair_odds?: number } | undefined,
  resolveSport: (rawSport: string | null | undefined, league: string, home: string, away: string) => string,
  nowMs: number = Date.now()
): LiveBoardPick[] {
  // Index opposite sides across live lines so true no-vig probability & fair odds are computed
  const liveOddsBySide: Record<string, number> = {};
  const oppMap: Record<string, string> = {
    Over: "Under",
    Under: "Over",
    Yes: "No",
    No: "Yes",
    Home: "Away",
    Away: "Home",
  };
  for (const lf of liveFeatures) {
    const o = Number(lf.curr_odds);
    if (!Number.isFinite(o) || o <= 1.02) continue;
    liveOddsBySide[`${lf.match_id}|${Number(lf.point).toFixed(2)}|${normalizeSide(lf.outcome_name)}`] = o;
  }

  const bestByMatch = new Map<string, LiveBoardPick>();

  for (const lf of liveFeatures) {
    const ageMinutes = lf.last_tick_at
      ? Math.max(0, Math.round((nowMs - new Date(lf.last_tick_at).getTime()) / 60000))
      : null;

    const isRunning = lf.is_running === true || String(lf.sport || "").toUpperCase().includes("[LIVE]");
    if (!isRunning && (ageMinutes === null || ageMinutes > 20)) continue;
    if (ageMinutes !== null && ageMinutes > 180) continue;

    const odds = Number(lf.curr_odds);
    if (!Number.isFinite(odds) || odds <= 1.03 || odds > MAX_LIVE_ODDS) continue;

    const side = normalizeSide(lf.outcome_name);
    const point = Number(lf.point);
    const drift = Number(lf.float_move_pct ?? 0);
    const pred = getPred(lf);

    const oppKey = oppMap[side] ?? null;
    const oppOdds = oppKey ? liveOddsBySide[`${lf.match_id}|${point.toFixed(2)}|${oppKey}`] : undefined;

    let noVigPct = (1 / odds) * 100;
    if (typeof oppOdds === "number" && oppOdds > 1.02) {
      const invSelf = 1 / odds;
      const invOpp = 1 / oppOdds;
      noVigPct = (invSelf / (invSelf + invOpp)) * 100;
    }

    const driftAdj = Math.max(-4.5, Math.min(4.5, -drift * 0.35));
    const winProbPct =
      typeof pred?.win_prob === "number"
        ? Number((pred.win_prob <= 1 ? pred.win_prob * 100 : pred.win_prob).toFixed(1))
        : Number(clamp(noVigPct + driftAdj, 8, 92).toFixed(1));

    const fairOdds =
      typeof pred?.fair_odds === "number" && pred.fair_odds > 1.01
        ? Number(pred.fair_odds.toFixed(2))
        : Number((100 / Math.max(5, winProbPct)).toFixed(2));

    const evPct =
      typeof pred?.edge_pct === "number"
        ? Number(pred.edge_pct.toFixed(1))
        : Number((((winProbPct / 100) * odds - 1) * 100).toFixed(1));

    const isGoalShock = Math.abs(drift) >= 18;
    let signal: "ENTER" | "WAIT" | "AVOID" | "STALE" = "WAIT";
    const reasons: string[] = [];

    if (lf.live_score || lf.live_clock) {
      reasons.push(`Live ${[lf.live_score, lf.live_clock].filter(Boolean).join(" · ")} | No-vig ${noVigPct.toFixed(1)}% · Fair ${fairOdds.toFixed(2)}`);
    } else {
      reasons.push(`No-vig ${noVigPct.toFixed(1)}% · Fair ${fairOdds.toFixed(2)}${Math.abs(drift) >= 0.5 ? ` · Drift ${drift > 0 ? "+" : ""}${drift.toFixed(1)}%` : ""}`);
    }

    if (ageMinutes !== null && ageMinutes > 25 && !lf.is_running) {
      signal = "STALE";
      reasons.push(`Tick age ${ageMinutes}m (> 25m freshness window)`);
    } else if (isGoalShock) {
      signal = "WAIT";
      reasons.push(`Momentum shock (${drift > 0 ? "+" : ""}${drift.toFixed(1)}%) — wait for line settle`);
    } else if (evPct > 28) {
      signal = "WAIT";
      reasons.push(`Outlier edge +${evPct}% — verify live price`);
    } else if (evPct >= 2.5 && odds >= 1.35) {
      signal = "ENTER";
      reasons.push(`Live edge +${evPct}% @ ${odds.toFixed(2)}`);
    } else if (evPct < -3.5) {
      signal = "AVOID";
      reasons.push(`Negative live edge (${evPct}%)`);
    }

    const freshnessPenalty = ageMinutes !== null ? Math.min(18, ageMinutes * 0.4) : 0;
    const pairedBonus = typeof oppOdds === "number" ? 6 : 0;
    const confidence = Math.round(
      clamp(54 + pairedBonus + Math.min(14, Math.max(-12, evPct * 0.9)) - freshnessPenalty, 32, 90)
    );

    const matchKey = `${lf.home_team.toLowerCase().trim()}__${lf.away_team.toLowerCase().trim()}`;
    const candidate: LiveBoardPick = {
      id: `live:${lf.key}`,
      lineKey: lf.key,
      sport: resolveSport(lf.sport, lf.league, lf.home_team, lf.away_team),
      league: lf.league,
      fixture: lf.live_score ? `${lf.home_team} vs ${lf.away_team} (${lf.live_score})` : `${lf.home_team} vs ${lf.away_team}`,
      side,
      point,
      odds,
      fairOdds,
      winProbPct,
      evPct,
      confidence,
      signal,
      ageMinutes,
      reasons,
      matchKey: String(lf.match_id),
    };

    const existing = bestByMatch.get(matchKey);
    const rank = (p: LiveBoardPick) =>
      (p.signal === "ENTER" ? 1000 : p.signal === "WAIT" ? 500 : 0) + p.confidence * 2 + p.evPct;
    if (!existing || rank(candidate) > rank(existing)) {
      bestByMatch.set(matchKey, candidate);
    }
  }

  return Array.from(bestByMatch.values()).sort((a, b) => {
    const sigOrder = { ENTER: 0, WAIT: 1, STALE: 2, AVOID: 3 };
    if (sigOrder[a.signal] !== sigOrder[b.signal]) return sigOrder[a.signal] - sigOrder[b.signal];
    return b.confidence - a.confidence;
  });
}

export function buildPulseEvents(
  allFeatures: BoardLineInput[],
  upcomingPicks: DayBoardPick[],
  livePicks: LiveBoardPick[],
  liveFeatures: Array<{ key: string; home_team: string; away_team: string; outcome_name: string; point: number; float_move_pct?: number | null }>
): PulseEvent[] {
  const events: PulseEvent[] = [];

  for (const p of upcomingPicks.filter((x) => x.recommendation === "BACK").slice(0, 4)) {
    events.push({
      id: `ev-pick-${p.id}`,
      lineKey: p.lineKey,
      kind: "PICK",
      label: `${p.home} vs ${p.away}`,
      detail: `${p.side} ${p.point} @ ${p.odds.toFixed(2)} (+${p.evPct}% EV)`,
    });
  }

  for (const lp of livePicks.filter((x) => x.signal === "ENTER").slice(0, 3)) {
    events.push({
      id: `ev-enter-${lp.id}`,
      lineKey: lp.lineKey,
      kind: "ENTER",
      label: lp.fixture,
      detail: `LIVE ${lp.side} ${lp.point} @ ${lp.odds.toFixed(2)}`,
    });
  }

  for (const lf of liveFeatures) {
    const d = Number(lf.float_move_pct ?? 0);
    if (Math.abs(d) >= 18) {
      events.push({
        id: `ev-shock-${lf.key}`,
        lineKey: lf.key,
        kind: "SHOCK",
        label: `${lf.home_team} vs ${lf.away_team}`,
        detail: `Shock move ${d > 0 ? "+" : ""}${d.toFixed(1)}% (${lf.outcome_name} ${lf.point})`,
      });
    }
  }

  for (const f of allFeatures) {
    const d = Number(f.float_move_pct ?? 0);
    if (d <= -2.0 && events.length < 12) {
      events.push({
        id: `ev-steam-${f.key}`,
        lineKey: f.key,
        kind: "STEAM",
        label: `${f.home_team} vs ${f.away_team}`,
        detail: `Steam ${d.toFixed(1)}% on ${f.outcome_name} ${f.point}`,
      });
    }
  }

  return events.slice(0, 12);
}

export function buildBoardHealth(tallies: SettledTallies, feedAgeMinutes: number | null): BoardHealth {
  let settledRows = 0;
  for (const b of Object.values(tallies.bySideBand)) {
    settledRows += b.total;
  }
  return {
    feedAgeMinutes,
    settledRows,
    missingClosingOdds: tallies.missingOddsCount,
  };
}
