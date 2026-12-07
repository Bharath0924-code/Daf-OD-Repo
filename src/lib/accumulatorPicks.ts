import type { DayBoardPick, LiveBoardPick } from "./dayBoardEngine";

export type AccaMode = "pre-match" | "live";
export type AccaTier = "SAFE" | "BALANCED" | "VALUE" | "TARGET";
export type AccaRisk = "LOW" | "MEDIUM" | "HIGH" | "EXTREME";

export interface AccaCandidate {
  id: string;
  lineKey: string;
  matchKey: string;
  sport: string;
  league: string;
  fixture: string;
  selectionLabel: string; // e.g. "Under 2.5"
  odds: number;
  probPct: number;
  probLowPct: number;
  evPct: number;
  confidence: number;
  sampleSize: number;
  ageMinutes: number | null;
  kickoffLabel: string;
}

export interface SmartAcca {
  id: string;
  tier: AccaTier;
  title: string;
  mode: AccaMode;
  legs: AccaCandidate[];
  combinedOdds: number;
  combinedProbPct: number;
  combinedProbLowPct: number;
  fairOdds: number;
  evPct: number;
  evLowPct: number;
  weakestLegId: string;
  stake: number;
  note: string;
  /** Roughly 1 in N chance that every leg wins, from the combined probability. */
  hitOneIn: number;
  risk: AccaRisk;
  targetOdds?: number;
  reached?: boolean;
}

// Combined probability gets a small haircut per extra leg: legs are never perfectly independent
// (same weather, same day, same league effects).
const CORRELATION_HAIRCUT = 0.97;

function legProbLow(probPct: number, sample: number): number {
  const p = probPct / 100;
  const se = Math.sqrt((p * (1 - p)) / (sample + 20));
  return Math.max(0.05, p - 1.28 * se) * 100;
}

function preToCandidate(p: DayBoardPick): AccaCandidate {
  const pLow = Math.max(5, ((p.evLcbPct / 100 + 1) / p.odds) * 100);
  return {
    id: p.id,
    lineKey: p.lineKey,
    matchKey: p.matchKey || p.lineKey.split("__")[0],
    sport: p.sport,
    league: p.league,
    fixture: `${p.home} vs ${p.away}`,
    selectionLabel: `${p.side} ${p.point}`,
    odds: p.odds,
    probPct: p.winProbPct,
    probLowPct: Number(pLow.toFixed(1)),
    evPct: p.evPct,
    confidence: p.confidence,
    sampleSize: p.sampleSize,
    ageMinutes: null,
    kickoffLabel: p.kickoffLabel,
  };
}

function liveToCandidate(p: LiveBoardPick): AccaCandidate {
  return {
    id: p.id,
    lineKey: p.lineKey,
    matchKey: p.matchKey || p.lineKey.split("__")[0],
    sport: p.sport,
    league: p.league,
    fixture: p.fixture,
    selectionLabel: `${p.side} ${p.point}`,
    odds: p.odds,
    probPct: p.winProbPct,
    probLowPct: Number(legProbLow(p.winProbPct, 0).toFixed(1)),
    evPct: p.evPct,
    confidence: p.confidence,
    sampleSize: 0,
    ageMinutes: p.ageMinutes,
    kickoffLabel: "LIVE",
  };
}

export function candidatesFromPrePicks(picks: DayBoardPick[]): AccaCandidate[] {
  return picks
    .filter((p) => p.dataFlag === "OK" && (p.recommendation === "BACK" || p.recommendation === "WATCH"))
    .map(preToCandidate);
}

export function candidatesFromLivePicks(picks: LiveBoardPick[]): AccaCandidate[] {
  return picks
    .filter((p) => p.signal === "ENTER" && (p.ageMinutes === null || p.ageMinutes <= 5))
    .map(liveToCandidate);
}

function pickLegs(
  pool: AccaCandidate[],
  count: number,
  rank: (c: AccaCandidate) => number,
  maxPerLeague: number
): AccaCandidate[] | null {
  const sorted = [...pool].sort((a, b) => rank(b) - rank(a));
  const legs: AccaCandidate[] = [];
  const matches = new Set<string>();
  const perLeague: Record<string, number> = {};
  for (const c of sorted) {
    if (matches.has(c.matchKey)) continue; // never two legs from one match
    if ((perLeague[c.league] ?? 0) >= maxPerLeague) continue;
    legs.push(c);
    matches.add(c.matchKey);
    perLeague[c.league] = (perLeague[c.league] ?? 0) + 1;
    if (legs.length === count) return legs;
  }
  return null;
}

export function assemble(tier: AccaTier, title: string, mode: AccaMode, legs: AccaCandidate[], bankroll: number): SmartAcca {
  const haircut = Math.pow(CORRELATION_HAIRCUT, legs.length - 1);
  const combinedOdds = legs.reduce((a, l) => a * l.odds, 1);
  const pMid = legs.reduce((a, l) => a * (l.probPct / 100), 1) * haircut;
  // Combine leg uncertainties as independent relative errors (multiplying every leg's lower bound would
  // stack the pessimism and make the combined range far too wide).
  const relVar = legs.reduce((a, l) => {
    const p = l.probPct / 100;
    const se = Math.max(0, (l.probPct - l.probLowPct) / 128);
    return a + Math.pow(se / p, 2);
  }, 0);
  const pLow = Math.max(0.01, pMid - 1.28 * pMid * Math.sqrt(relVar));
  const evPct = (pMid * combinedOdds - 1) * 100;
  const evLowPct = (pLow * combinedOdds - 1) * 100;
  const weakest = [...legs].sort((a, b) => a.probLowPct - b.probLowPct)[0];

  // Quarter-Kelly on the conservative probability, hard-capped at 1% of bankroll per accumulator.
  let stake = 0;
  if (bankroll > 0 && evLowPct > 0 && combinedOdds > 1.05) {
    const b = combinedOdds - 1;
    const kelly = (pLow * b - (1 - pLow)) / b;
    if (kelly > 0) {
      stake = Math.max(10, Math.round(Math.min(bankroll * 0.01, bankroll * kelly * 0.25) / 10) * 10);
    }
  }

  return {
    id: `${mode}:${tier}:${legs.map((l) => l.id).join("+")}`,
    tier,
    title,
    mode,
    legs,
    combinedOdds: Number(combinedOdds.toFixed(2)),
    combinedProbPct: Number((pMid * 100).toFixed(1)),
    combinedProbLowPct: Number((pLow * 100).toFixed(1)),
    fairOdds: pMid > 0 ? Number((1 / pMid).toFixed(2)) : 0,
    evPct: Number(evPct.toFixed(1)),
    evLowPct: Number(evLowPct.toFixed(1)),
    weakestLegId: weakest.id,
    stake,
    hitOneIn: pMid > 0 ? Math.max(1, Math.round(1 / pMid)) : 0,
    risk: combinedOdds < 5 ? "LOW" : combinedOdds < 50 ? "MEDIUM" : combinedOdds < 500 ? "HIGH" : "EXTREME",
    note:
      combinedOdds >= 500
        ? "Lottery-style slip: almost always loses. Keep the stake tiny."
        : mode === "live"
        ? "Live prices move fast. Re-check every leg before placing."
        : evLowPct > 0
        ? "Edge holds even with conservative probabilities."
        : "Edge disappears under conservative probabilities; treat as watch-only.",
  };
}

/**
 * Builds up to three accumulators from the app's own predictions:
 *  - SAFE: 2 legs, ranked by lower-bound win probability
 *  - BALANCED: 3 legs, ranked by lower-bound probability with an edge requirement
 *  - VALUE: 4 legs, ranked by conservative EV
 * Rules: one leg per match, at most 2 per league, only positive-edge legs with sane prices.
 */
export function buildSmartAccumulators(
  candidates: AccaCandidate[],
  options: { mode: AccaMode; bankroll: number; maxPerLeague?: number }
): SmartAcca[] {
  const { mode, bankroll, maxPerLeague = 2 } = options;
  const maxOdds = mode === "live" ? 2.6 : 3.0;
  const minConf = mode === "live" ? 55 : 58;
  const pool = candidates.filter(
    (c) => c.odds >= 1.25 && c.odds <= maxOdds && c.evPct > 0 && c.confidence >= minConf && c.probPct >= 45
  );

  const slips: SmartAcca[] = [];
  const safe = pickLegs(pool, 2, (c) => c.probLowPct + c.confidence * 0.1, maxPerLeague);
  if (safe) slips.push(assemble("SAFE", "Safe double", mode, safe, bankroll));
  const bal = pickLegs(pool, 3, (c) => c.probLowPct * 0.6 + c.evPct * 0.4, maxPerLeague);
  if (bal) slips.push(assemble("BALANCED", "Balanced treble", mode, bal, bankroll));
  const val = pickLegs(pool, 4, (c) => (c.probLowPct / 100) * c.odds * 100 - 100 + c.confidence * 0.05, maxPerLeague);
  if (val) slips.push(assemble("VALUE", "Value four-fold", mode, val, bankroll));

  const seen = new Set<string>();
  return slips.filter((s) => {
    if (seen.has(s.id)) return false;
    seen.add(s.id);
    return s.evPct > 0;
  });
}

export function slipAsText(a: SmartAcca): string {
  const lines = a.legs.map((l) => `• ${l.fixture} — ${l.selectionLabel} @ ${l.odds.toFixed(2)}`);
  return `${a.title} (${a.mode})\n${lines.join("\n")}\nCombined @ ${a.combinedOdds.toFixed(2)} · est. win ${a.combinedProbPct}% (low ${a.combinedProbLowPct}%) · fair ${a.fairOdds.toFixed(2)}`;
}


/* ------------------------------------------------------------------ */
/* Target-odds accumulator builder (1.1x up to 10,000x)                */
/* ------------------------------------------------------------------ */

export const MIN_TARGET_ODDS = 1.1;
export const MAX_TARGET_ODDS = 10000;

/** Wider pool for the target builder: neutral-edge legs are allowed so large targets can be reached. */
export function looseCandidatesFromPrePicks(picks: DayBoardPick[]): AccaCandidate[] {
  return picks
    .filter((p) => p.dataFlag !== "CHECK" && p.evPct > -4 && p.odds >= 1.1 && p.odds <= 4.5)
    .map(preToCandidate);
}

export function looseCandidatesFromLivePicks(picks: LiveBoardPick[]): AccaCandidate[] {
  return picks
    .filter(
      (p) =>
        (p.signal === "ENTER" || p.signal === "WAIT") &&
        p.evPct > -4 &&
        p.odds >= 1.1 &&
        p.odds <= 4 &&
        (p.ageMinutes === null || p.ageMinutes <= 10)
    )
    .map(liveToCandidate);
}

export interface TargetAccaOptions {
  targetOdds: number;
  tolerancePct: number;
  bankroll: number;
  mode: AccaMode;
  locked?: string[];
  excluded?: string[];
  maxLegs?: number;
}

export interface TargetAccaResult {
  acca: SmartAcca | null;
  reached: boolean;
  targetOdds: number;
  gapPct: number;
  poolSize: number;
  maxReachable: number;
  message: string;
}

function efficiency(c: AccaCandidate): number {
  // Probability cost per unit of log-odds. Lower is better: it buys odds with the least loss of win chance.
  const p = Math.min(0.97, Math.max(0.02, c.probPct / 100));
  return -Math.log(p) / Math.log(c.odds) - c.confidence * 0.0005;
}

export function buildTargetAccumulator(candidates: AccaCandidate[], opts: TargetAccaOptions): TargetAccaResult {
  const T = Math.min(MAX_TARGET_ODDS, Math.max(MIN_TARGET_ODDS, opts.targetOdds));
  const tol = Math.min(0.25, Math.max(0.005, opts.tolerancePct / 100));
  const lo = T * (1 - tol);
  const hi = T * (1 + tol);
  const maxLegs = opts.maxLegs ?? 30;
  const leagueCap = T <= 20 ? 2 : T <= 200 ? 3 : 5;
  const excluded = new Set(opts.excluded ?? []);

  // one candidate per match: keep the most efficient
  const byMatch = new Map<string, AccaCandidate>();
  for (const c of candidates) {
    if (excluded.has(c.id)) continue;
    const cur = byMatch.get(c.matchKey);
    if (!cur || efficiency(c) < efficiency(cur) || (opts.locked ?? []).includes(c.id)) byMatch.set(c.matchKey, c);
  }
  const pool = [...byMatch.values()];

  const selected: AccaCandidate[] = [];
  const used = new Set<string>();
  const perLeague: Record<string, number> = {};
  const lockedSet = new Set(opts.locked ?? []);
  let prod = 1;
  const add = (c: AccaCandidate) => {
    selected.push(c);
    used.add(c.matchKey);
    perLeague[c.league] = (perLeague[c.league] ?? 0) + 1;
    prod *= c.odds;
  };
  const canAdd = (c: AccaCandidate) =>
    !used.has(c.matchKey) && (perLeague[c.league] ?? 0) < leagueCap && selected.length < maxLegs;

  for (const c of pool) if (lockedSet.has(c.id) && canAdd(c)) add(c);

  const rest = pool.filter((c) => !used.has(c.matchKey));
  const byEff = [...rest].sort((a, b) => efficiency(a) - efficiency(b));
  for (const c of byEff) {
    if (prod >= lo) break;
    if (canAdd(c) && prod * c.odds <= hi) add(c);
  }
  if (prod < lo) {
    const byOdds = pool.filter((c) => !used.has(c.matchKey)).sort((a, b) => b.odds - a.odds);
    for (const c of byOdds) {
      if (prod >= lo) break;
      if (canAdd(c) && prod * c.odds <= hi) add(c);
    }
  }

  // local search: swap unlocked legs for unused ones when that lands closer to the target
  const dist = (v: number) => Math.abs(Math.log(v / T));
  for (let iter = 0; iter < 40 && !(prod >= lo && prod <= hi); iter++) {
    let best: { i: number; cand: AccaCandidate; prod: number } | null = null;
    let bestDist = dist(prod);
    selected.forEach((leg, i) => {
      if (lockedSet.has(leg.id)) return;
      for (const cand of pool) {
        if (used.has(cand.matchKey) && cand.matchKey !== leg.matchKey) continue;
        if (cand.id === leg.id) continue;
        const sameLeague = cand.league === leg.league;
        if (!sameLeague && (perLeague[cand.league] ?? 0) >= leagueCap) continue;
        const np = (prod / leg.odds) * cand.odds;
        const d = dist(np);
        if (d < bestDist - 1e-9) {
          bestDist = d;
          best = { i, cand, prod: np };
        }
      }
    });
    if (!best) break;
    const b = best as { i: number; cand: AccaCandidate; prod: number };
    const old = selected[b.i];
    used.delete(old.matchKey);
    perLeague[old.league] -= 1;
    selected[b.i] = b.cand;
    used.add(b.cand.matchKey);
    perLeague[b.cand.league] = (perLeague[b.cand.league] ?? 0) + 1;
    prod = b.prod;
  }
  // try one more leg if it still fits
  if (prod < lo) {
    const extra = pool
      .filter((c) => !used.has(c.matchKey) && canAdd(c) && prod * c.odds <= hi)
      .sort((a, b) => Math.abs(Math.log((prod * a.odds) / T)) - Math.abs(Math.log((prod * b.odds) / T)))[0];
    if (extra) add(extra);
  }

  // best case for the message
  const maxReachable = Number(
    pool
      .map((c) => c.odds)
      .sort((a, b) => b - a)
      .slice(0, maxLegs)
      .reduce((a, o) => a * o, 1)
      .toFixed(2)
  );

  if (selected.length === 0) {
    return {
      acca: null,
      reached: false,
      targetOdds: T,
      gapPct: -100,
      poolSize: pool.length,
      maxReachable,
      message: pool.length === 0 ? "No qualifying matches right now." : "No legs fit this target.",
    };
  }

  const acca = assemble("TARGET", `${T.toLocaleString("en-US")}x target`, opts.mode, selected, opts.bankroll);
  acca.targetOdds = T;
  const reached = prod >= lo && prod <= hi;
  acca.reached = reached;
  const gapPct = Number(((prod / T - 1) * 100).toFixed(1));
  return {
    acca,
    reached,
    targetOdds: T,
    gapPct,
    poolSize: pool.length,
    maxReachable,
    message: reached
      ? `Built ${acca.combinedOdds.toFixed(2)}x from ${selected.length} matches (${gapPct >= 0 ? "+" : ""}${gapPct}% vs target).`
      : prod < lo
      ? `Closest from current matches is ${acca.combinedOdds.toFixed(2)}x. Widen the kickoff window to add more matches.`
      : `Closest achievable is ${acca.combinedOdds.toFixed(2)}x. Try a wider tolerance.`,
  };
}
