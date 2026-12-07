import { DayBoardWindowBucket, FrozenDayBoardPick } from "./dayBoardFrozenLedger";

export interface MarketOddsLeg {
  selection: string;
  odds: number;
}

export interface NoVigCalculation {
  impliedProb: number;
  overroundPct: number;
  noVigProb: number;
  fairOdds: number;
  rawEdgePct: number;
}

export interface WalkForwardFoldResult {
  foldIndex: number;
  trainCount: number;
  testCount: number;
  testHitRatePct: number | null;
  testNetUnits: number;
  brierScore: number | null;
}

export interface WalkForwardBacktestReport {
  sampleSize: number;
  overallHitRatePct: number | null;
  overallNetUnits: number;
  avgBrierScore: number | null;
  folds: WalkForwardFoldResult[];
}

/**
 * Computes no-vig fair probability and fair decimal odds across a multi-outcome market
 * (e.g., Home/Draw/Away or Over/Under).
 */
export function computeMarketNoVig(
  targetOdds: number,
  marketLegs: MarketOddsLeg[]
): NoVigCalculation {
  const safeTarget = Number.isFinite(targetOdds) && targetOdds > 1 ? targetOdds : 1.01;
  const impliedProb = 1 / safeTarget;

  const validLegs = marketLegs
    .map((l) => Number(l.odds))
    .filter((o) => Number.isFinite(o) && o > 1);

  const totalImplied =
    validLegs.length >= 2
      ? validLegs.reduce((acc, o) => acc + 1 / o, 0)
      : Math.max(impliedProb * 1.05, impliedProb);

  const overroundPct = Number(((totalImplied - 1) * 100).toFixed(2));
  const noVigProb =
    totalImplied > 0 ? Math.min(0.99, Math.max(0.01, impliedProb / totalImplied)) : impliedProb;
  const fairOdds = Number((1 / noVigProb).toFixed(3));
  const rawEdgePct = Number((((safeTarget - fairOdds) / fairOdds) * 100).toFixed(2));

  return {
    impliedProb: Number(impliedProb.toFixed(4)),
    overroundPct,
    noVigProb: Number(noVigProb.toFixed(4)),
    fairOdds,
    rawEdgePct,
  };
}

/**
 * Blends no-vig implied probability with empirical historical hit rate for the same
 * (sport, marketKey, windowBucket) using conservative Bayesian smoothing.
 */
export function computeBaselineWinProb(params: {
  noVigProb: number;
  historicalWins: number;
  historicalSettled: number;
  windowBucket: DayBoardWindowBucket;
}): {
  blendedWinProb: number;
  smoothedHistRate: number;
  baselineEdgePct: number;
} {
  const priorWeight = params.windowBucket === "3H" || params.windowBucket === "6H" ? 12 : 18;
  const priorMean = Math.min(0.85, Math.max(0.15, params.noVigProb));

  const smoothedHistRate =
    params.historicalSettled > 0
      ? (params.historicalWins + priorWeight * priorMean) / (params.historicalSettled + priorWeight)
      : priorMean;

  // Weight historical hit rate higher once sample size grows; keep no-vig anchored early
  const histWeight = Math.min(0.45, params.historicalSettled / 120);
  const blendedWinProb = Number(
    Math.min(
      0.95,
      Math.max(0.05, (1 - histWeight) * params.noVigProb + histWeight * smoothedHistRate)
    ).toFixed(4)
  );

  const fairDecimal = 1 / blendedWinProb;
  const impliedDecimal = params.noVigProb > 0 ? 1 / params.noVigProb : fairDecimal;
  const baselineEdgePct = Number(
    (((impliedDecimal - fairDecimal) / fairDecimal) * 100).toFixed(2)
  );

  return {
    blendedWinProb,
    smoothedHistRate: Number(smoothedHistRate.toFixed(4)),
    baselineEdgePct,
  };
}

/**
 * Strict chronological walk-forward backtest over settled Day Board picks.
 * Only uses picks settled prior to each test slice to avoid look-ahead leakage.
 */
export function runWalkForwardBacktest(
  settledPicks: FrozenDayBoardPick[],
  foldCount = 4
): WalkForwardBacktestReport {
  const decisive = settledPicks
    .filter((p) => p.gradeStatus === "WIN" || p.gradeStatus === "LOSS")
    .sort((a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime());

  if (decisive.length < 4) {
    const wins = decisive.filter((p) => p.gradeStatus === "WIN").length;
    const net = Number(
      decisive.reduce((acc, p) => acc + (p.pnlUnitsAtMaxCap ?? 0), 0).toFixed(3)
    );
    return {
      sampleSize: decisive.length,
      overallHitRatePct:
        decisive.length > 0 ? Number(((wins / decisive.length) * 100).toFixed(1)) : null,
      overallNetUnits: net,
      avgBrierScore: null,
      folds: [],
    };
  }

  const effectiveFolds = Math.min(foldCount, Math.max(1, Math.floor(decisive.length / 2)));
  const testSize = Math.max(1, Math.floor(decisive.length / (effectiveFolds + 1)));
  const folds: WalkForwardFoldResult[] = [];
  const allBrier: number[] = [];

  for (let f = 0; f < effectiveFolds; f++) {
    const testStart = decisive.length - (effectiveFolds - f) * testSize;
    const testEnd =
      f === effectiveFolds - 1 ? decisive.length : Math.min(decisive.length, testStart + testSize);
    if (testStart <= 0 || testStart >= testEnd) continue;

    const trainSlice = decisive.slice(0, testStart);
    const testSlice = decisive.slice(testStart, testEnd);

    const trainWins = trainSlice.filter((p) => p.gradeStatus === "WIN").length;
    const baseRate = trainWins / trainSlice.length;

    let testWins = 0;
    let testNet = 0;
    let foldBrierSum = 0;

    for (const pick of testSlice) {
      const won = pick.gradeStatus === "WIN" ? 1 : 0;
      if (won === 1) testWins++;
      testNet += pick.pnlUnitsAtMaxCap ?? (won === 1 ? pick.entryOdds - 1 : -1);

      const prob =
        pick.noVigProb !== null && Number.isFinite(pick.noVigProb)
          ? 0.7 * pick.noVigProb + 0.3 * baseRate
          : baseRate;
      const brier = Math.pow(prob - won, 2);
      foldBrierSum += brier;
      allBrier.push(brier);
    }

    folds.push({
      foldIndex: f + 1,
      trainCount: trainSlice.length,
      testCount: testSlice.length,
      testHitRatePct: Number(((testWins / testSlice.length) * 100).toFixed(1)),
      testNetUnits: Number(testNet.toFixed(3)),
      brierScore: Number((foldBrierSum / testSlice.length).toFixed(4)),
    });
  }

  const totalWins = decisive.filter((p) => p.gradeStatus === "WIN").length;
  const totalNet = Number(
    decisive.reduce((acc, p) => acc + (p.pnlUnitsAtMaxCap ?? 0), 0).toFixed(3)
  );

  return {
    sampleSize: decisive.length,
    overallHitRatePct: Number(((totalWins / decisive.length) * 100).toFixed(1)),
    overallNetUnits: totalNet,
    avgBrierScore:
      allBrier.length > 0
        ? Number((allBrier.reduce((a, b) => a + b, 0) / allBrier.length).toFixed(4))
        : null,
    folds,
  };
}
