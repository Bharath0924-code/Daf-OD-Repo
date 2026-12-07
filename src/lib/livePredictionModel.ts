export interface LiveEdgeInput {
  odds: number;
  counterOdds?: number | null;
  modelWinProbPct: number;
  floatMovePct?: number | null;
  tickAgeMinutes?: number | null;
  isLiveMatch: boolean;
}

export interface LiveEdgeEvaluation {
  rawImpliedPct: number;
  fairImpliedPct: number;
  vigPct: number;
  trueEdgePct: number;
  freshnessScore: number;
  confidenceScore: number;
  verdict: "STRONG_EDGE" | "VALUE_EDGE" | "NEUTRAL" | "STALE_OR_JUICED";
}

/**
 * Computes vig-adjusted fair implied probability, true edge over fair odds,
 * and freshness-weighted confidence for in-play and pre-match selections.
 */
export function evaluateLiveEdge(input: LiveEdgeInput): LiveEdgeEvaluation {
  const safeOdds = Number.isFinite(input.odds) && input.odds > 1.01 ? input.odds : 1.01;
  const rawImpliedPct = (1 / safeOdds) * 100;

  const oppOdds =
    input.counterOdds && Number.isFinite(input.counterOdds) && input.counterOdds > 1.01
      ? input.counterOdds
      : null;

  const oppImpliedPct = oppOdds ? (1 / oppOdds) * 100 : null;
  const overroundSumPct = oppImpliedPct !== null ? rawImpliedPct + oppImpliedPct : rawImpliedPct * 1.05;
  const vigPct = Math.max(0, overroundSumPct - 100);
  const fairImpliedPct =
    overroundSumPct > 0 ? (rawImpliedPct / overroundSumPct) * 100 : rawImpliedPct;

  const clampedModelProb = Math.max(1, Math.min(99, Number(input.modelWinProbPct) || 50));
  const trueEdgePct = clampedModelProb - fairImpliedPct;

  const ageMins =
    typeof input.tickAgeMinutes === "number" && Number.isFinite(input.tickAgeMinutes)
      ? Math.max(0, input.tickAgeMinutes)
      : 0;
  const staleLimitMins = input.isLiveMatch ? 5 : 25;
  const freshnessScore = Math.max(
    0,
    Math.min(100, Math.round(100 - (ageMins / staleLimitMins) * 100))
  );

  // Negative floatMovePct means odds shortened toward this selection (steam alignment)
  const floatMove =
    typeof input.floatMovePct === "number" && Number.isFinite(input.floatMovePct)
      ? input.floatMovePct
      : 0;
  const steamBonus = floatMove < -1.5 ? 8 : floatMove > 3.0 ? -8 : 0;

  const rawConfidence =
    freshnessScore * 0.45 +
    Math.max(0, Math.min(45, (trueEdgePct + 5) * 3)) +
    steamBonus +
    (input.isLiveMatch ? 5 : 0);

  const confidenceScore = Math.max(5, Math.min(99, Math.round(rawConfidence)));

  let verdict: LiveEdgeEvaluation["verdict"] = "NEUTRAL";
  if (freshnessScore < 25 || (input.isLiveMatch && ageMins > 6)) {
    verdict = "STALE_OR_JUICED";
  } else if (trueEdgePct >= 6 && confidenceScore >= 65) {
    verdict = "STRONG_EDGE";
  } else if (trueEdgePct >= 2.5 && confidenceScore >= 50) {
    verdict = "VALUE_EDGE";
  }

  return {
    rawImpliedPct,
    fairImpliedPct,
    vigPct,
    trueEdgePct,
    freshnessScore,
    confidenceScore,
    verdict,
  };
}