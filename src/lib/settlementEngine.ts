import { getOddsBand } from "./predictionEngine";
import { serverSupabase } from "./sharedFeedStore";

export interface CompletedMatchRecord {
  id: string;
  sport: string;
  league: string;
  home_team: string;
  away_team: string;
  status: string;
  home_score: number;
  away_score: number;
  ht_home_score: number | null;
  ht_away_score: number | null;
}

interface WinningOutcome {
  market_key: string;
  winning_selection: string;
  line: number | null;
}

function evaluateFootballWinners(m: CompletedMatchRecord): WinningOutcome[] {
  const outcomes: WinningOutcome[] = [];
  const totalGoals = m.home_score + m.away_score;

  // 1. Match Winner (1X2) + Draw
  if (m.home_score > m.away_score) {
    outcomes.push({ market_key: "1X2", winning_selection: "HOME", line: null });
  } else if (m.away_score > m.home_score) {
    outcomes.push({ market_key: "1X2", winning_selection: "AWAY", line: null });
  } else {
    outcomes.push({ market_key: "1X2", winning_selection: "DRAW", line: null });
    outcomes.push({ market_key: "DRAW", winning_selection: "DRAW", line: null });
  }

  // 2. Over / Under Goal Lines
  for (const line of [1.5, 2.5, 3.5]) {
    outcomes.push({
      market_key: `OU_${line}`,
      winning_selection: totalGoals > line ? "OVER" : "UNDER",
      line,
    });
  }

  // 3. Both Teams To Score (BTTS)
  outcomes.push({
    market_key: "BTTS",
    winning_selection: m.home_score > 0 && m.away_score > 0 ? "YES" : "NO",
    line: null,
  });

  // 4. Half-Time Markets (when HT score is recorded)
  if (m.ht_home_score !== null && m.ht_away_score !== null) {
    const htTotal = m.ht_home_score + m.ht_away_score;
    const htWinner =
      m.ht_home_score > m.ht_away_score
        ? "HOME"
        : m.ht_away_score > m.ht_home_score
        ? "AWAY"
        : "DRAW";
    outcomes.push({ market_key: "HT_1X2", winning_selection: htWinner, line: null });
    outcomes.push({
      market_key: "HT_OU_0.5",
      winning_selection: htTotal > 0.5 ? "OVER" : "UNDER",
      line: 0.5,
    });
    outcomes.push({
      market_key: "HT_OU_1.5",
      winning_selection: htTotal > 1.5 ? "OVER" : "UNDER",
      line: 1.5,
    });
  }

  return outcomes;
}

function evaluateGeneralWinners(m: CompletedMatchRecord): WinningOutcome[] {
  if (m.sport.toLowerCase() === "football") {
    return evaluateFootballWinners(m);
  }
  const outcomes: WinningOutcome[] = [];
  if (m.home_score !== m.away_score) {
    outcomes.push({
      market_key: "MATCH_WINNER",
      winning_selection: m.home_score > m.away_score ? "HOME" : "AWAY",
      line: null,
    });
  }
  return outcomes;
}

export type TotalsResult = "WIN" | "LOSS" | "PUSH" | "HALF_WIN" | "HALF_LOSS";

function singleLineResult(selection: "OVER" | "UNDER", line: number, total: number): "WIN" | "LOSS" | "PUSH" {
  const diff = total - line;
  if (Math.abs(diff) < 1e-9) return "PUSH";
  const overWins = diff > 0;
  return (selection === "OVER") === overWins ? "WIN" : "LOSS";
}

/**
 * Grades one Over/Under selection, including whole-number lines (push) and quarter lines (half win / half loss).
 * Returns the result and the profit per 1 unit staked at the given odds.
 */
export function gradeTotalsSelection(
  selection: string,
  line: number,
  total: number,
  odds: number
): { result: TotalsResult; profitPerUnit: number } | null {
  const sel = selection.toUpperCase();
  if ((sel !== "OVER" && sel !== "UNDER") || !Number.isFinite(line) || !Number.isFinite(total)) return null;
  const quarter = Math.abs(line * 4 - Math.round(line * 4)) < 1e-9 && Math.round(line * 4) % 2 !== 0;
  const parts = quarter ? [line - 0.25, line + 0.25] : [line];
  const profit = (r: "WIN" | "LOSS" | "PUSH") => (r === "WIN" ? odds - 1 : r === "LOSS" ? -1 : 0);
  const results = parts.map((l) => singleLineResult(sel as "OVER" | "UNDER", l, total));
  const profitPerUnit = results.reduce((a, r) => a + profit(r), 0) / parts.length;
  let result: TotalsResult;
  if (!quarter) result = results[0];
  else if (results.every((r) => r === "WIN")) result = "WIN";
  else if (results.every((r) => r === "LOSS")) result = "LOSS";
  else if (results.includes("WIN")) result = "HALF_WIN";
  else if (results.includes("LOSS")) result = "HALF_LOSS";
  else result = "PUSH";
  return { result, profitPerUnit: Number(profitPerUnit.toFixed(4)) };
}

export async function settleCompletedMatch(
  match: CompletedMatchRecord,
  resultSource = "sofascore"
): Promise<{ settledMarkets: number; gradedJots: number }> {
  if (!serverSupabase || match.status !== "FT") {
    return { settledMarkets: 0, gradedJots: 0 };
  }

  const winners = evaluateGeneralWinners(match);
  if (winners.length === 0) return { settledMarkets: 0, gradedJots: 0 };

  // Fetch pre-match and live odds history for this match to record closing/peak/winning prices
  const [{ data: preRows }, { data: tickRows }] = await Promise.all([
    serverSupabase.from("pre_match_odds").select("*").eq("match_id", match.id),
    serverSupabase
      .from("live_odds_ticks")
      .select("*")
      .eq("match_id", match.id)
      .order("recorded_at", { ascending: false }),
  ]);

  const rowsToUpsert = winners.map((w) => {
    const preMatch = (preRows ?? []).find(
      (r) =>
        r.market_key === w.market_key &&
        r.selection === w.winning_selection &&
        (r.line ?? null) === w.line
    );
    const matchingTicks = (tickRows ?? []).filter(
      (r) =>
        r.market_key === w.market_key &&
        r.selection === w.winning_selection &&
        (r.line ?? null) === w.line
    );

    const liveOddsList = matchingTicks
      .map((t) => Number(t.live_odds))
      .filter((n) => Number.isFinite(n) && n > 1);

    const openingOdds = preMatch ? Number(preMatch.opening_odds) : liveOddsList.at(-1) ?? 1.9;
    const closingPreOdds = preMatch ? Number(preMatch.closing_odds) : openingOdds;
    const peakLiveOdds = liveOddsList.length > 0 ? Math.max(...liveOddsList) : closingPreOdds;
    const winningOdds = liveOddsList[0] ?? closingPreOdds;

    return {
      match_id: match.id,
      sport: match.sport.toLowerCase(),
      league: match.league,
      market_key: w.market_key,
      winning_selection: w.winning_selection,
      line: w.line,
      opening_odds: openingOdds,
      closing_pre_odds: closingPreOdds,
      peak_live_odds: peakLiveOdds,
      winning_odds: winningOdds,
      odds_band: getOddsBand(winningOdds),
      final_score: `${match.home_score}-${match.away_score}`,
      ht_score:
        match.ht_home_score !== null && match.ht_away_score !== null
          ? `${match.ht_home_score}-${match.ht_away_score}`
          : null,
      result_source: resultSource,
      settled_at: new Date().toISOString(),
    };
  });

  await serverSupabase
    .from("settled_winning_markets")
    .upsert(rowsToUpsert, { onConflict: "match_id,market_key,winning_selection,line" });

  // Store EVERY Over/Under line (winners AND losers, pushes, half results) so hit rates by odds band are unbiased.
  // The winners-only table above cannot be used to compute a hit rate on its own.
  if (match.sport.toLowerCase() === "football") {
    const fullTotal = match.home_score + match.away_score;
    const htTotal =
      match.ht_home_score !== null && match.ht_away_score !== null
        ? match.ht_home_score + match.ht_away_score
        : null;
    const allOutcomeRows = (preRows ?? [])
      .map((r) => {
        const key = String(r.market_key ?? "");
        const isHt = key.startsWith("HT_OU");
        if (!key.startsWith("OU_") && !isHt) return null;
        const total = isHt ? htTotal : fullTotal;
        if (total === null) return null;
        const line = Number(r.line);
        const closing = Number(r.closing_odds ?? r.opening_odds);
        const graded = gradeTotalsSelection(String(r.selection ?? ""), line, total, closing);
        if (!graded) return null;
        return {
          match_id: match.id,
          sport: match.sport.toLowerCase(),
          league: match.league,
          market_key: key,
          selection: String(r.selection).toUpperCase(),
          line,
          opening_odds: Number(r.opening_odds) || null,
          closing_odds: Number.isFinite(closing) ? closing : null,
          result: graded.result,
          profit_per_unit: graded.profitPerUnit,
          final_score: `${match.home_score}-${match.away_score}`,
          result_source: resultSource,
          settled_at: new Date().toISOString(),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (allOutcomeRows.length > 0) {
      await serverSupabase
        .from("settled_market_outcomes")
        .upsert(allOutcomeRows, { onConflict: "match_id,market_key,selection,line" });
    }

    // Label this match's recorded live odds states with the final result, once per match (guarded in SQL),
    // so running matches can later be compared with how similar live situations ended.
    await serverSupabase.rpc("learn_live_patterns", { p_match_id: match.id, p_total_goals: fullTotal });
  }

  // Grade any pending user slip_jots for this match
  const { data: pendingJots } = await serverSupabase
    .from("slip_jots")
    .select("*")
    .eq("match_id", match.id)
    .eq("status", "PENDING");

  let gradedJots = 0;
  for (const jot of pendingJots ?? []) {
    const won = winners.some(
      (w) =>
        w.market_key === jot.market_key &&
        w.winning_selection === jot.selection &&
        (w.line ?? null) === (jot.line ?? null)
    );
    const stake = Number(jot.stake ?? 1);
    const odds = Number(jot.taken_odds ?? 1);
    const pnl = won ? Number((stake * (odds - 1)).toFixed(2)) : Number((-stake).toFixed(2));

    await serverSupabase
      .from("slip_jots")
      .update({
        status: won ? "WON" : "LOST",
        pnl,
        settled_at: new Date().toISOString(),
      })
      .eq("id", jot.id);

    gradedJots += 1;
  }

  return { settledMarkets: rowsToUpsert.length, gradedJots };
}

export async function archiveSettledMatchOdds(
  matchId: string,
  finalScore: string
): Promise<{ archived: boolean; matchId: string; finalScore: string }> {
  if (!serverSupabase) {
    return { archived: false, matchId, finalScore };
  }
  try {
    await serverSupabase
      .from("matches")
      .update({ final_score: finalScore })
      .eq("id", matchId);
  } catch {
    // Non-blocking if column or table differs
  }
  return { archived: true, matchId, finalScore };
}
