import type { NormalizedMatchView, NormalizedMarketView } from "./sharedFeedStore";

export interface AccumulatorLeg {
  matchId: string;
  sport: string;
  league: string;
  fixture: string;
  kickoffAt: string;
  status: string;
  matchClock: string | null;
  scoreSnapshot: string;
  marketKey: string;
  selection: string;
  line: number | null;
  odds: number;
  preMatchOdds: number | null;
  modelWinProb: number;
  edgePct: number;
  tier: "Strong" | "Value" | "Hold" | "Avoid";
}

export interface BuiltAccumulator {
  targetOdds: number;
  combinedOdds: number;
  combinedWinProbPct: number;
  avgEdgePct: number;
  legCount: number;
  legs: AccumulatorLeg[];
  systemSuggestion: string | null;
}

function rankCandidate(mkt: NormalizedMarketView): number {
  const tierBonus =
    mkt.prediction?.tier === "Strong"
      ? 25
      : mkt.prediction?.tier === "Value"
      ? 12
      : mkt.prediction?.tier === "Hold"
      ? 0
      : -40;
  return tierBonus + (mkt.prediction?.edgePct ?? 0) * 2.5 + (mkt.prediction?.modelWinProb ?? 0) * 35;
}

export function buildTargetAccumulator(options: {
  matches: NormalizedMatchView[];
  targetOdds: number;
  mode: "pre-match" | "in-play";
  maxLegs?: number;
}): BuiltAccumulator {
  const { matches, targetOdds, mode, maxLegs = 14 } = options;
  const safeTarget = Math.max(1.5, Math.min(5000, targetOdds));

  // Pick at most ONE highest-scoring valid market per match (prevents correlated same-match legs)
  const bestPerMatch: AccumulatorLeg[] = [];

  for (const m of matches) {
    if (mode === "in-play" && m.status !== "LIVE" && m.status !== "HT") continue;
    if (mode === "pre-match" && m.status !== "NS" && m.status !== "LIVE") continue;

    const validMarkets = m.markets.filter((mkt) => {
      if (mkt.isSuspended || !mkt.prediction || mkt.prediction.isStale) return false;
      const price = mode === "pre-match" ? mkt.preMatchOdds ?? mkt.liveOdds : mkt.liveOdds;
      if (!price || price < 1.2) return false;
      // Exclude negative-EV traps unless building extreme 100x+ targets
      if (safeTarget < 100 && mkt.prediction?.tier === "Avoid") return false;
      return true;
    });

    if (validMarkets.length === 0) continue;

    validMarkets.sort((a, b) => rankCandidate(b) - rankCandidate(a));
    const top = validMarkets[0];
    const chosenOdds =
      mode === "pre-match" ? top.preMatchOdds ?? top.liveOdds : top.liveOdds;

    bestPerMatch.push({
      matchId: m.id,
      sport: m.sport,
      league: m.league,
      fixture: `${m.homeTeam} vs ${m.awayTeam}`,
      kickoffAt: m.kickoffAt,
      status: m.status,
      matchClock: m.matchClock,
      scoreSnapshot: `${m.homeScore}-${m.awayScore}`,
      marketKey: top.marketKey,
      selection: top.selection,
      line: top.line,
      odds: Number(chosenOdds.toFixed(2)),
      preMatchOdds: top.preMatchOdds,
      modelWinProb: top.prediction?.modelWinProb ?? 0,
      edgePct: top.prediction?.edgePct ?? 0,
      tier: top.prediction?.tier ?? "Hold",
    });
  }

  // Sort candidates by highest accuracy/EV score first
  bestPerMatch.sort((a, b) => {
    const scoreA = a.edgePct * 2 + a.modelWinProb * 40;
    const scoreB = b.edgePct * 2 + b.modelWinProb * 40;
    return scoreB - scoreA;
  });

  const selectedLegs: AccumulatorLeg[] = [];
  let runningProduct = 1;

  for (const candidate of bestPerMatch) {
    if (selectedLegs.length >= maxLegs) break;
    if (runningProduct >= safeTarget * 0.95) break;

    selectedLegs.push(candidate);
    runningProduct *= candidate.odds;
  }

  const combinedOdds = Number(runningProduct.toFixed(2));
  const combinedWinProb = selectedLegs.reduce((acc, l) => acc * l.modelWinProb, 1);
  const avgEdge =
    selectedLegs.length > 0
      ? selectedLegs.reduce((acc, l) => acc + l.edgePct, 0) / selectedLegs.length
      : 0;

  let systemSuggestion: string | null = null;
  if (selectedLegs.length >= 6) {
    systemSuggestion = `High-leg combo (${selectedLegs.length} legs): consider System ${
      selectedLegs.length - 2
    }/${selectedLegs.length} or ${selectedLegs.length - 1}/${selectedLegs.length} to protect against 1-2 upsets.`;
  }

  return {
    targetOdds: safeTarget,
    combinedOdds: selectedLegs.length > 0 ? combinedOdds : 0,
    combinedWinProbPct: selectedLegs.length > 0 ? Number((combinedWinProb * 100).toFixed(2)) : 0,
    avgEdgePct: Number(avgEdge.toFixed(2)),
    legCount: selectedLegs.length,
    legs: selectedLegs,
    systemSuggestion,
  };
}
