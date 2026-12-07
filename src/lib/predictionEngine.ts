export type PredictionTier = "Strong" | "Value" | "Hold" | "Avoid";

export interface MarketCalibrationRow {
  sport: string;
  market_key: string;
  selection: string;
  odds_band: string;
  sample_size: number;
  historical_win_rate: number;
  realized_roi: number;
}

export interface ThreeSourcePredictionInput {
  sport: string;
  marketKey: string;
  selection: string;
  liveOdds: number;
  siblingLiveOdds?: number[];
  preMatchOdds?: number | null;
  siblingPreOdds?: number[];
  dbCalibration?: MarketCalibrationRow | null;
  matchClock?: string | null;
  isSuspended?: boolean;
  lastOddsAgeMs?: number;
}

export interface ThreeSourcePredictionOutput {
  liveOdds: number;
  preMatchOdds: number | null;
  driftPct: number;
  liveNoVigProb: number;
  preNoVigProb: number | null;
  dbHistoricalWinRate: number | null;
  dbSampleSize: number;
  modelWinProb: number;
  winningRatio: number;
  netReturnRatio: number;
  edgePct: number;
  tier: PredictionTier;
  isStale: boolean;
  signalReason: string;
}

export function getOddsBand(odds: number): string {
  if (odds < 1.35) return "1.01-1.34";
  if (odds < 1.55) return "1.35-1.54";
  if (odds < 1.75) return "1.55-1.74";
  if (odds < 1.95) return "1.75-1.94";
  if (odds < 2.30) return "1.95-2.29";
  if (odds < 3.00) return "2.30-2.99";
  return "3.00+";
}

export function computeNoVigProb(targetOdds: number, siblingOdds?: number[]): number {
  if (!targetOdds || targetOdds <= 1) return 0;
  const rawTarget = 1 / targetOdds;
  if (!siblingOdds || siblingOdds.length < 2) {
    return Math.min(0.98, Math.max(0.01, rawTarget * 0.95));
  }
  const validSiblings = siblingOdds.filter((o) => Number.isFinite(o) && o > 1);
  if (validSiblings.length < 2) {
    return Math.min(0.98, Math.max(0.01, rawTarget * 0.95));
  }
  const overround = validSiblings.reduce((acc, o) => acc + 1 / o, 0);
  if (overround <= 0) return rawTarget;
  return Math.min(0.98, Math.max(0.01, rawTarget / overround));
}

export function scoreThreeSourcePrediction(
  input: ThreeSourcePredictionInput
): ThreeSourcePredictionOutput {
  const {
    liveOdds,
    siblingLiveOdds,
    preMatchOdds = null,
    siblingPreOdds,
    dbCalibration = null,
    isSuspended = false,
    lastOddsAgeMs = 0,
  } = input;

  const isStale = isSuspended || lastOddsAgeMs > 15_000 || !Number.isFinite(liveOdds) || liveOdds <= 1.01;
  const liveNoVigProb = computeNoVigProb(liveOdds, siblingLiveOdds);
  const preNoVigProb =
    preMatchOdds && preMatchOdds > 1 ? computeNoVigProb(preMatchOdds, siblingPreOdds) : null;

  const driftPct =
    preMatchOdds && preMatchOdds > 1
      ? Number((((liveOdds - preMatchOdds) / preMatchOdds) * 100).toFixed(2))
      : 0;

  const dbSampleSize = dbCalibration?.sample_size ?? 0;
  const dbHistoricalWinRate =
    dbCalibration && dbSampleSize > 0 ? Number(dbCalibration.historical_win_rate) : null;
  const wDb = dbHistoricalWinRate !== null ? Math.min(0.30, (dbSampleSize / (dbSampleSize + 40)) * 0.35) : 0;

  const remaining = 1 - wDb;
  const wPre = preNoVigProb !== null ? remaining * 0.25 : 0;
  const wLive = remaining - wPre;

  let blendedProb =
    wLive * liveNoVigProb +
    (preNoVigProb !== null ? wPre * preNoVigProb : 0) +
    (dbHistoricalWinRate !== null ? wDb * dbHistoricalWinRate : 0);

  if (preNoVigProb !== null && liveOdds >= 1.75 && preNoVigProb > liveNoVigProb + 0.04) {
    blendedProb += Math.min(0.035, (preNoVigProb - liveNoVigProb) * 0.35);
  }

  const modelWinProb = Number(Math.min(0.97, Math.max(0.02, blendedProb)).toFixed(4));
  const winningRatio = Number(liveOdds.toFixed(2));
  const netReturnRatio = Number(Math.max(0, liveOdds - 1).toFixed(2));
  const edgePct = Number(((modelWinProb * liveOdds - 1) * 100).toFixed(2));

  let tier: PredictionTier = "Hold";
  let signalReason = "Neutral market alignment";

  if (isStale) {
    tier = "Avoid";
    signalReason = isSuspended ? "Market suspended" : "Stale live odds (>15s)";
  } else if (edgePct >= 4.0 && modelWinProb >= 0.48) {
    tier = "Strong";
    signalReason = `High +EV (${edgePct.toFixed(1)}%) across pre/live/DB`;
  } else if (edgePct >= 1.5 || (liveOdds >= 1.8 && edgePct >= 0.5)) {
    tier = "Value";
    signalReason =
      driftPct > 3
        ? `Drift value @ ${winningRatio}x (+${driftPct.toFixed(1)}% vs pre)`
        : `Positive edge (${edgePct.toFixed(1)}%) @ ${winningRatio}x`;
  } else if (edgePct < -3.5) {
    tier = "Avoid";
    signalReason = `Negative EV (${edgePct.toFixed(1)}%) / heavy vig`;
  }

  return {
    liveOdds,
    preMatchOdds,
    driftPct,
    liveNoVigProb: Number(liveNoVigProb.toFixed(4)),
    preNoVigProb: preNoVigProb !== null ? Number(preNoVigProb.toFixed(4)) : null,
    dbHistoricalWinRate,
    dbSampleSize,
    modelWinProb,
    winningRatio,
    netReturnRatio,
    edgePct,
    tier,
    isStale,
    signalReason,
  };
}
