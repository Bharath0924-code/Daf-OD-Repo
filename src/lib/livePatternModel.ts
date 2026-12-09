/**
 * Live pattern model: compares a RUNNING match's current odds state with how similar live states ended.
 * Source table: live_pattern_stats (filled by the learn_live_patterns SQL function after each settled match).
 * A "state" = sport + market + selection + line + minute bucket (10 min) + goals so far + odds band.
 */

export interface LivePatternRow {
  sport: string;
  market_key: string;
  selection: string;
  line: number;
  minute_bucket: number;
  goals_so_far: number;
  odds_band: string;
  wins: number;
  losses: number;
  pushes: number;
}

export type LivePatternIndex = Record<string, LivePatternRow>;

export function liveOddsBand(odds: number): string {
  if (odds < 1.65) return "LT_1.65";
  if (odds < 1.95) return "1.65_1.94";
  if (odds < 2.35) return "1.95_2.34";
  return "GTE_2.35";
}

const keyOf = (sport: string, market: string, sel: string, line: number, bucket: number, goals: number, band: string) =>
  `${sport.toLowerCase()}|${market}|${sel.toUpperCase()}|${Number(line).toFixed(2)}|${bucket}|${goals}|${band}`;

export function buildLivePatternIndex(rows: LivePatternRow[]): LivePatternIndex {
  const idx: LivePatternIndex = {};
  for (const r of rows) {
    idx[keyOf(r.sport, r.market_key, r.selection, Number(r.line), r.minute_bucket, r.goals_so_far, r.odds_band)] = r;
  }
  return idx;
}

export interface LivePatternEstimate {
  samples: number;
  wins: number;
  losses: number;
  hitRatePct: number;
  /** 90% interval for the historical hit rate (Wilson). */
  lowPct: number;
  highPct: number;
  /** Market-implied probability with the margin removed (single-sided estimate). */
  marketPct: number;
  /** Historical rate pulled towards the market when samples are few. */
  blendedPct: number;
  edgePts: number;
  evPct: number;
  trust: "SOLID" | "BUILDING" | "THIN";
  pooledBuckets: number;
}

function wilson(wins: number, n: number, z = 1.645): { lo: number; hi: number } {
  if (n === 0) return { lo: 0, hi: 1 };
  const p = wins / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { lo: (c - m) / d, hi: (c + m) / d };
}

/**
 * Looks up the matching live state. If the exact minute bucket is thin, neighbouring minute buckets
 * (same goals so far) are pooled. Returns null when fewer than 10 comparable results exist.
 */
export function estimateLivePattern(
  index: LivePatternIndex,
  q: { sport: string; marketKey: string; selection: string; line: number; minute: number; goalsSoFar: number; odds: number }
): LivePatternEstimate | null {
  if (!/^OU_/i.test(q.marketKey)) return null;
  const band = liveOddsBand(q.odds);
  const bucket = Math.floor(q.minute / 10) * 10;
  let wins = 0;
  let losses = 0;
  let pooled = 0;
  for (const b of [bucket, bucket - 10, bucket + 10]) {
    const row = index[keyOf(q.sport, q.marketKey, q.selection, q.line, b, q.goalsSoFar, band)];
    if (!row) continue;
    // exact bucket first; pool neighbours only when the exact bucket is thin
    if (b !== bucket && wins + losses >= 30) continue;
    wins += row.wins;
    losses += row.losses;
    pooled += 1;
  }
  const n = wins + losses;
  if (n < 10) return null;

  const marketPct = (1 / q.odds / 1.055) * 100;
  const rate = wins / n;
  const w = wilson(wins, n);
  const blended = (n * rate + 30 * (marketPct / 100)) / (n + 30);
  const ev = (blended * q.odds - 1) * 100;
  return {
    samples: n,
    wins,
    losses,
    hitRatePct: Number((rate * 100).toFixed(1)),
    lowPct: Number((w.lo * 100).toFixed(1)),
    highPct: Number((w.hi * 100).toFixed(1)),
    marketPct: Number(marketPct.toFixed(1)),
    blendedPct: Number((blended * 100).toFixed(1)),
    edgePts: Number((blended * 100 - marketPct).toFixed(1)),
    evPct: Number(ev.toFixed(1)),
    trust: n >= 60 ? "SOLID" : n >= 25 ? "BUILDING" : "THIN",
    pooledBuckets: pooled,
  };
}
