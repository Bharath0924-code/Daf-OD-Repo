import { DayBoardWindowBucket } from "./dayBoardFrozenLedger";

export interface DecisionScoreBreakdown {
  valueScore: number;       // 0..35 from edgePct + winProb
  momentumScore: number;    // 0..25 from favorable drift / steam confirmation
  calibrationScore: number; // 0..25 from historical / bucket win rate & tier
  qualityScore: number;     // 0..15 from valid odds & non-suspended status
  totalScore: number;       // 0..100 composite score
  band: "STRONG" | "SOLID" | "WATCH";
  rationale: string[];
}

export function computeDayBoardDecisionScore(input: {
  edgePct: number;
  modelWinProb: number;
  driftPct: number;
  selection: string;
  liveOdds: number;
  dbWinRate?: number | null;
  tier?: string;
  isSuspended?: boolean;
}): DecisionScoreBreakdown {
  const safeEdge = Math.max(0, Number(input.edgePct || 0));
  const safeProb = Math.min(0.95, Math.max(0.05, Number(input.modelWinProb || 0.5)));
  const drift = Number(input.driftPct || 0);
  const sel = (input.selection || "").toUpperCase();

  // 1. Value (0..35)
  const valueScore = Math.min(
    35,
    Math.round(Math.min(22, safeEdge * 2.2) + Math.max(0, (safeProb - 0.45) * 32))
  );

  // 2. Momentum / Steam (0..25): negative drift means odds shortening (steam toward selection)
  const isOverOrHome = sel.includes("OVER") || sel.includes("HOME") || sel === "1" || sel.includes("YES");
  const alignedDrift = isOverOrHome ? -drift : drift;
  let momentumScore = 12;
  if (alignedDrift >= 2) momentumScore = 25;
  else if (alignedDrift >= 0.5) momentumScore = 19;
  else if (alignedDrift <= -4) momentumScore = 5;
  else if (alignedDrift <= -1.5) momentumScore = 8;

  // 3. Calibration (0..25)
  const histRate =
    input.dbWinRate !== null && input.dbWinRate !== undefined && Number.isFinite(input.dbWinRate)
      ? input.dbWinRate > 1
        ? input.dbWinRate / 100
        : input.dbWinRate
      : safeProb;
  const tierBonus = input.tier === "Strong" ? 5 : 0;
  const calibrationScore = Math.min(
    25,
    Math.max(4, Math.round(histRate * 22 + tierBonus))
  );

  // 4. Quality (0..15)
  const validOdds = Number.isFinite(input.liveOdds) && input.liveOdds >= 1.15 && input.liveOdds <= 25;
  let qualityScore = input.isSuspended ? 2 : validOdds ? 13 : 8;
  if (input.liveOdds >= 1.45 && input.liveOdds <= 2.6) qualityScore = Math.min(15, qualityScore + 2);

  const totalScore = Math.min(
    100,
    Math.max(0, valueScore + momentumScore + calibrationScore + qualityScore)
  );

  const band: DecisionScoreBreakdown["band"] =
    totalScore >= 72 ? "STRONG" : totalScore >= 54 ? "SOLID" : "WATCH";

  const rationale: string[] = [
    `Value ${valueScore}/35 (+${safeEdge.toFixed(1)}% edge, ${(safeProb * 100).toFixed(0)}% win)`,
    `Momentum ${momentumScore}/25 (drift ${drift >= 0 ? "+" : ""}${drift.toFixed(1)}%)`,
    `Calibration ${calibrationScore}/25 (hist ${(histRate * 100).toFixed(0)}%)`,
    `Quality ${qualityScore}/15 (@ ${Number(input.liveOdds || 0).toFixed(2)})`,
  ];

  return {
    valueScore,
    momentumScore,
    calibrationScore,
    qualityScore,
    totalScore,
    band,
    rationale,
  };
}

export function buildDirectionalEmptyMessage(
  selectedWindow: DayBoardWindowBucket,
  countsByWindow: Record<DayBoardWindowBucket, number>
): string {
  const order: DayBoardWindowBucket[] = ["3H", "6H", "12H", "24H"];
  const startIdx = order.indexOf(selectedWindow);

  for (let i = startIdx + 1; i < order.length; i++) {
    const candidate = order[i];
    const cnt = countsByWindow[candidate] ?? 0;
    if (cnt > 0) {
      return `No qualifying picks in ${selectedWindow}. Next best: ${candidate} (${cnt} ${
        cnt === 1 ? "pick" : "picks"
      }).`;
    }
  }

  return `No qualifying picks in ${selectedWindow} or later windows right now.`;
}
