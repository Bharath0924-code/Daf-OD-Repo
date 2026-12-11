export interface SettledOutcomeInput {
  match_id: string;
  outcome_name: string; // "Over" | "Under"
  point: number;
  closing_odds?: number | null;
  winning_odds?: number | null;
  grade_status: string; // "WON" | "LOST" | "PUSH" | "PENDING"
  is_winner?: boolean | null;
}

export interface UpcomingLineInput {
  match_id: string;
  sport?: string | null;
  home_team: string;
  away_team: string;
  commence_time: string;
  outcome_name: string; // "Over" | "Under"
  point: number;
  odds: number;
  paired_odds?: number | null;
}

export interface SignatureStat {
  signatureKey: string;
  outcome_name: string;
  point: number;
  odds: number;
  wins: number;
  losses: number;
  totalSettled: number;
  winRatioPct: number;
  impliedPct: number;
  edgePct: number;
}

export interface PatternMatchAlert {
  alertId: string;
  match_id: string;
  home_team: string;
  away_team: string;
  commence_time: string;
  hoursToKickoff: number;
  windowTag: "PRE_12H" | "PRE_24H";
  outcome_name: string;
  point: number;
  odds: number;
  paired_odds?: number | null;
  wins: number;
  losses: number;
  totalSettled: number;
  winRatioPct: number;
  edgePct: number;
}

export function makeSignatureKey(outcomeName: string, point: number, odds: number): string {
  const normSide = outcomeName.toLowerCase() === "under" ? "Under" : "Over";
  return `${normSide}|${Number(point).toFixed(2)}|${Number(odds).toFixed(2)}`;
}

export function computeSignatureStats(
  settledRows: SettledOutcomeInput[],
  minSettled = 3,
  minWinRatioPct = 58
): Map<string, SignatureStat> {
  const tally = new Map<
    string,
    { outcome_name: string; point: number; odds: number; wins: number; losses: number }
  >();

  for (const row of settledRows) {
    const status = (row.grade_status || "").toUpperCase();
    if (status !== "WON" && status !== "LOST") continue;
    const rawOdds = Number(row.closing_odds ?? row.winning_odds ?? 0);
    if (!Number.isFinite(rawOdds) || rawOdds <= 1) continue;

    const normSide = row.outcome_name?.toLowerCase() === "under" ? "Under" : "Over";
    const normPoint = Number(row.point);
    const normOdds = Number(rawOdds.toFixed(2));
    const key = makeSignatureKey(normSide, normPoint, normOdds);

    const cur = tally.get(key) ?? {
      outcome_name: normSide,
      point: normPoint,
      odds: normOdds,
      wins: 0,
      losses: 0,
    };
    if (status === "WON" || row.is_winner) {
      cur.wins += 1;
    } else {
      cur.losses += 1;
    }
    tally.set(key, cur);
  }

  const statsMap = new Map<string, SignatureStat>();
  for (const [key, item] of tally.entries()) {
    const totalSettled = item.wins + item.losses;
    if (totalSettled < minSettled) continue;
    const winRatioPct = Number(((100 * item.wins) / totalSettled).toFixed(1));
    if (winRatioPct < minWinRatioPct) continue;
    const impliedPct = Number((100 / item.odds).toFixed(1));
    const edgePct = Number((winRatioPct - impliedPct).toFixed(1));
    statsMap.set(key, {
      signatureKey: key,
      outcome_name: item.outcome_name,
      point: item.point,
      odds: item.odds,
      wins: item.wins,
      losses: item.losses,
      totalSettled,
      winRatioPct,
      impliedPct,
      edgePct,
    });
  }

  return statsMap;
}

export function findPrematchPatternAlerts(
  upcomingLines: UpcomingLineInput[],
  settledRows: SettledOutcomeInput[],
  nowMs: number,
  windowHours: 12 | 24 = 24,
  minSettled = 3,
  minWinRatioPct = 58
): PatternMatchAlert[] {
  const statsMap = computeSignatureStats(settledRows, minSettled, minWinRatioPct);
  const alerts: PatternMatchAlert[] = [];
  const seen = new Set<string>();

  for (const line of upcomingLines) {
    const kickoffMs = new Date(line.commence_time).getTime();
    if (Number.isNaN(kickoffMs)) continue;
    const diffMs = kickoffMs - nowMs;
    if (diffMs <= 0 || diffMs > windowHours * 3600 * 1000) continue;

    const normSide = line.outcome_name?.toLowerCase() === "under" ? "Under" : "Over";
    const normOdds = Number(Number(line.odds).toFixed(2));
    const key = makeSignatureKey(normSide, Number(line.point), normOdds);
    const stat = statsMap.get(key);
    if (!stat) continue;

    const alertId = `${line.match_id}:${key}`;
    if (seen.has(alertId)) continue;
    seen.add(alertId);

    const hoursToKickoff = Number((diffMs / 3600000).toFixed(1));
    alerts.push({
      alertId,
      match_id: line.match_id,
      home_team: line.home_team,
      away_team: line.away_team,
      commence_time: line.commence_time,
      hoursToKickoff,
      windowTag: hoursToKickoff <= 12 ? "PRE_12H" : "PRE_24H",
      outcome_name: normSide,
      point: Number(line.point),
      odds: normOdds,
      paired_odds: line.paired_odds ?? null,
      wins: stat.wins,
      losses: stat.losses,
      totalSettled: stat.totalSettled,
      winRatioPct: stat.winRatioPct,
      edgePct: stat.edgePct,
    });
  }

  return alerts.sort(
    (a, b) => b.winRatioPct - a.winRatioPct || a.hoursToKickoff - b.hoursToKickoff
  );
}

export function buildPatternAccumulatorLegs(
  alerts: PatternMatchAlert[],
  maxLegs = 6,
  minTargetOdds = 10
) {
  const chosen: PatternMatchAlert[] = [];
  const usedMatches = new Set<string>();
  let runningOdds = 1;

  for (const a of alerts) {
    if (usedMatches.has(a.match_id)) continue;
    if (!Number.isFinite(a.odds) || a.odds <= 1) continue;
    usedMatches.add(a.match_id);
    chosen.push(a);
    runningOdds *= a.odds;
    if (runningOdds >= minTargetOdds || chosen.length >= maxLegs) break;
  }

  const combinedOdds =
    chosen.length === 0 ? 0 : Number(runningOdds.toFixed(2));
  const jointWinRatioPct =
    chosen.length === 0
      ? 0
      : Number(
          (chosen.reduce((acc, x) => acc * (x.winRatioPct / 100), 1) * 100).toFixed(1)
        );

  return { legs: chosen, combinedOdds, jointWinRatioPct };
}


export interface LadderLineOdds {
  line: number;
  overOdds?: number | null;
  underOdds?: number | null;
  htOverOdds?: number | null;
  htUnderOdds?: number | null;
}

export interface LadderMatchProfile {
  matchId: string;
  sport?: string;
  league?: string;
  homeTeam: string;
  awayTeam: string;
  lines: LadderLineOdds[];
  settledTotalGoals?: number | null;
}

export interface LadderPatternSignal {
  matchId: string;
  homeTeam: string;
  awayTeam: string;
  impliedTotalGoals: number;
  ladderSignature: string;
  recommendedLine: 1.5 | 2.5 | 3.5 | 4.5;
  recommendedSide: "Over" | "Under";
  fairProb: number;
  marketImpliedProb: number;
  edgePct: number;
  sampleSize: number;
  historicalHitRatePct: number | null;
  rationale: string;
}

function vigFreeOverProb(overOdds?: number | null, underOdds?: number | null): number | null {
  const o = overOdds && overOdds > 1 ? 1 / overOdds : 0;
  const u = underOdds && underOdds > 1 ? 1 / underOdds : 0;
  if (o <= 0 && u <= 0) return null;
  if (o > 0 && u > 0) return o / (o + u);
  return o > 0 ? Math.min(0.95, o * 0.94) : Math.max(0.05, 1 - u * 0.94);
}

function estimateLambdaFromLines(lines: LadderLineOdds[]): number {
  const probs: number[] = [];
  for (const l of lines) {
    const pOver = vigFreeOverProb(l.overOdds, l.underOdds);
    if (pOver == null) continue;
    // Poisson tail approximation: P(Goals > k) ~ 1 - CDF(floor(k), lambda)
    const k = Math.floor(l.line);
    const approxLambda = k + 0.5 + (pOver - 0.5) * 2.2;
    probs.push(Math.max(0.4, Math.min(6.5, approxLambda)));
  }
  if (probs.length === 0) return 2.5;
  return Number((probs.reduce((a, b) => a + b, 0) / probs.length).toFixed(2));
}

export function buildLadderSignature(lines: LadderLineOdds[]): string {
  const targetLines: (1.5 | 2.5 | 3.5 | 4.5)[] = [1.5, 2.5, 3.5, 4.5];
  return targetLines
    .map((line) => {
      const found = lines.find((x) => Number(x.line) === line);
      const o = found?.overOdds && found.overOdds > 1 ? found.overOdds.toFixed(2) : "na";
      const u = found?.underOdds && found.underOdds > 1 ? found.underOdds.toFixed(2) : "na";
      return `L${line}:O${o}/U${u}`;
    })
    .join("|");
}

export function evaluateLadderPatternAlerts(
  upcoming: LadderMatchProfile[],
  settledHistory: LadderMatchProfile[],
  minEdgePct = 2.0
): LadderPatternSignal[] {
  const signals: LadderPatternSignal[] = [];

  for (const game of upcoming) {
    const relevantLines = game.lines.filter((l) => [1.5, 2.5, 3.5, 4.5].includes(Number(l.line)));
    if (relevantLines.length === 0) continue;

    const impliedTotalGoals = estimateLambdaFromLines(relevantLines);
    const ladderSignature = buildLadderSignature(relevantLines);

    // Find historical settled matches with similar implied goal expectation (within 0.45 goals)
    const similarSettled = settledHistory.filter((h) => {
      if (typeof h.settledTotalGoals !== "number" || !Number.isFinite(h.settledTotalGoals)) return false;
      const hLambda = estimateLambdaFromLines(h.lines);
      return Math.abs(hLambda - impliedTotalGoals) <= 0.45;
    });

    // Pick strongest line among 1.5 / 2.5 / 3.5 where edge is clearest
    let best: LadderPatternSignal | null = null;

    for (const candidateLine of [2.5, 1.5, 3.5, 4.5] as const) {
      const row = relevantLines.find((r) => Number(r.line) === candidateLine);
      if (!row) continue;

      const overOdds = row.overOdds && row.overOdds > 1 ? row.overOdds : null;
      const underOdds = row.underOdds && row.underOdds > 1 ? row.underOdds : null;
      if (!overOdds && !underOdds) continue;

      const fairOver = vigFreeOverProb(overOdds, underOdds);
      const fairUnder = fairOver != null ? 1 - fairOver : null;

      let histOverHits = 0;
      let histUnderHits = 0;
      for (const s of similarSettled) {
        const gTotal = Number(s.settledTotalGoals);
        if (gTotal > candidateLine) histOverHits += 1;
        else if (gTotal < candidateLine) histUnderHits += 1;
      }

      const sampleSize = similarSettled.length;
      const histOverRate = sampleSize > 0 ? histOverHits / sampleSize : null;
      const histUnderRate = sampleSize > 0 ? histUnderHits / sampleSize : null;

      for (const side of ["Over", "Under"] as const) {
        const rawOdds = side === "Over" ? overOdds : underOdds;
        const mktProb = rawOdds && rawOdds > 1 ? 1 / rawOdds : null;
        const vigFreeSideProb = side === "Over" ? fairOver : fairUnder;
        const histRate = side === "Over" ? histOverRate : histUnderRate;

        if (!rawOdds || !mktProb || vigFreeSideProb == null) continue;

        // Blend bookmaker vig-free probability with historical ladder cohort when sample >= 8
        const calibratedProb =
          sampleSize >= 8 && histRate != null
            ? vigFreeSideProb * 0.65 + histRate * 0.35
            : vigFreeSideProb;

        const edgePct = Number(((calibratedProb - mktProb) * 100).toFixed(2));
        if (edgePct < minEdgePct) continue;

        const signal: LadderPatternSignal = {
          matchId: game.matchId,
          homeTeam: game.homeTeam,
          awayTeam: game.awayTeam,
          impliedTotalGoals,
          ladderSignature,
          recommendedLine: candidateLine,
          recommendedSide: side,
          fairProb: Number(calibratedProb.toFixed(4)),
          marketImpliedProb: Number(mktProb.toFixed(4)),
          edgePct,
          sampleSize,
          historicalHitRatePct: histRate != null ? Number((histRate * 100).toFixed(1)) : null,
          rationale:
            sampleSize >= 8 && histRate != null
              ? `1.5/2.5/3.5/4.5 ladder est. ${impliedTotalGoals} goals; ${side} ${candidateLine} at ${rawOdds.toFixed(2)} shows +${edgePct}% edge (${(histRate * 100).toFixed(1)}% hit across ${sampleSize} similar ladder games).`
              : `1.5/2.5/3.5/4.5 ladder est. ${impliedTotalGoals} goals; ${side} ${candidateLine} at ${rawOdds.toFixed(2)} shows +${edgePct}% vig-adjusted edge.`,
        };

        if (!best || signal.edgePct > best.edgePct) {
          best = signal;
        }
      }
    }

    if (best) signals.push(best);
  }

  return signals.sort((a, b) => b.edgePct - a.edgePct);
}


export function parseLadderLineLabel(rawLabel: string | number): {
  label: string;
  primaryLine: number;
  secondaryLine: number | null;
  isQuarterLine: boolean;
} {
  const str = String(rawLabel ?? "").trim().replace(/^(o|u|over|under)\s*/i, "");
  const parts = str
    .split(",")
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);

  if (parts.length >= 2) {
    return {
      label: `${parts[0]}, ${parts[1]}`,
      primaryLine: parts[0],
      secondaryLine: parts[1],
      isQuarterLine: true,
    };
  }
  const single = parts.length === 1 ? parts[0] : 2.5;
  return {
    label: String(single),
    primaryLine: single,
    secondaryLine: null,
    isQuarterLine: false,
  };
}

export function settleLadderLineForGoals(
  rawLabel: string | number,
  side: "Over" | "Under",
  odds: number,
  totalGoals: number
): { returnMultiplier: number; status: "WIN" | "LOSS" | "HALF_WIN" | "HALF_LOSS" | "PUSH" } {
  const parsed = parseLadderLineLabel(rawLabel);
  const scoreSingle = (lineVal: number): number => {
    if (side === "Over") {
      if (totalGoals > lineVal) return odds;
      if (totalGoals === lineVal) return 1;
      return 0;
    } else {
      if (totalGoals < lineVal) return odds;
      if (totalGoals === lineVal) return 1;
      return 0;
    }
  };

  if (parsed.isQuarterLine && parsed.secondaryLine != null) {
    const m1 = scoreSingle(parsed.primaryLine);
    const m2 = scoreSingle(parsed.secondaryLine);
    const avg = (m1 + m2) / 2;
    let status: "WIN" | "LOSS" | "HALF_WIN" | "HALF_LOSS" | "PUSH" = "LOSS";
    if (avg > 1 && m1 >= 1 && m2 >= 1) status = "WIN";
    else if (avg > 1) status = "HALF_WIN";
    else if (avg === 1) status = "PUSH";
    else if (avg > 0) status = "HALF_LOSS";
    return { returnMultiplier: Number(avg.toFixed(4)), status };
  }

  const singleMult = scoreSingle(parsed.primaryLine);
  let status: "WIN" | "LOSS" | "HALF_WIN" | "HALF_LOSS" | "PUSH" = "LOSS";
  if (singleMult > 1) status = "WIN";
  else if (singleMult === 1) status = "PUSH";
  return { returnMultiplier: Number(singleMult.toFixed(4)), status };
}
