export interface RawMarketOutcome {
  marketKey?: string;
  marketId?: string;
  periodId?: number;
  marketScope?: string;
  selection: string;
  odds: number;
  line?: number | null;
  isSuspended?: boolean;
}

export interface GroupedGameMarket {
  groupKey: string;
  canonicalMatchId: string;
  sport: string;
  marketType: string;
  periodId: number;
  marketScope: string;
  line: number;
  sideALabel: string | null;
  sideAOdds: number | null;
  sideBLabel: string | null;
  sideBOdds: number | null;
  drawLabel: string | null;
  drawOdds: number | null;
  outcomes: Record<string, number>;
  ladderLines?: Record<string, { over?: number; under?: number }>;
  vigPct: number | null;
  fairProbA: number | null;
  fairProbB: number | null;
  fairProbDraw: number | null;
  isSuspended: boolean;
}

function calcVigAndFair(a: number | null, b: number | null, d: number | null) {
  const ia = a && a > 1 ? 1 / a : 0;
  const ib = b && b > 1 ? 1 / b : 0;
  const id = d && d > 1 ? 1 / d : 0;
  const total = ia + ib + id;
  if (total <= 0) {
    return { vigPct: null, fairProbA: null, fairProbB: null, fairProbDraw: null };
  }
  return {
    vigPct: Number(((total - 1) * 100).toFixed(3)),
    fairProbA: ia > 0 ? Number((ia / total).toFixed(4)) : null,
    fairProbB: ib > 0 ? Number((ib / total).toFixed(4)) : null,
    fairProbDraw: id > 0 ? Number((id / total).toFixed(4)) : null,
  };
}

export function normalizeSportMarkets(
  canonicalMatchId: string,
  sportRaw: string,
  rawMarkets: RawMarketOutcome[]
): GroupedGameMarket[] {
  const sport = String(sportRaw || "football").toLowerCase();
  const map = new Map<string, GroupedGameMarket>();
  const ladderBucket: Record<string, { over?: number; under?: number }> = {};

  for (const m of rawMarkets) {
    const odds = Number(m.odds);
    const sel = String(m.selection || "").trim();
    if (!sel || !Number.isFinite(odds) || odds <= 1) continue;

    const mKey = String(m.marketKey || "MATCH_WINNER").toUpperCase();
    const periodId = Number(m.periodId ?? 0);
    const scope = String(m.marketScope || (periodId === 1 ? "FIRST_HALF" : periodId === 2 ? "SECOND_HALF" : "REGULAR_TIME")).toUpperCase();
    const line = typeof m.line === "number" && Number.isFinite(m.line) ? Number(m.line) : 0;
    const groupKey = `${canonicalMatchId}|${mKey}|${periodId}|${scope}|${line}`;

    const existing = map.get(groupKey);
    const outcomes: Record<string, number> = {
      ...(existing?.outcomes ?? {}),
      [sel]: odds,
    };

    let sideALabel = existing?.sideALabel ?? null;
    let sideAOdds = existing?.sideAOdds ?? null;
    let sideBLabel = existing?.sideBLabel ?? null;
    let sideBOdds = existing?.sideBOdds ?? null;
    let drawLabel = existing?.drawLabel ?? null;
    let drawOdds = existing?.drawOdds ?? null;

    const selLower = sel.toLowerCase();
    if (selLower === "draw" || selLower === "x") {
      drawLabel = sel;
      drawOdds = odds;
    } else if (selLower.startsWith("over") || selLower.startsWith("o ") || selLower === "yes") {
      sideALabel = sel;
      sideAOdds = odds;
    } else if (selLower.startsWith("under") || selLower.startsWith("u ") || selLower === "no") {
      sideBLabel = sel;
      sideBOdds = odds;
    } else if (!sideALabel || sideALabel === sel) {
      sideALabel = sel;
      sideAOdds = odds;
    } else if (!sideBLabel || sideBLabel === sel) {
      sideBLabel = sel;
      sideBOdds = odds;
    }

    const vig = calcVigAndFair(sideAOdds, sideBOdds, drawOdds);
    map.set(groupKey, {
      groupKey,
      canonicalMatchId,
      sport,
      marketType: mKey,
      periodId,
      marketScope: scope,
      line,
      sideALabel,
      sideAOdds,
      sideBLabel,
      sideBOdds,
      drawLabel,
      drawOdds,
      outcomes,
      ...vig,
      isSuspended: Boolean(m.isSuspended),
    });

    const isTotal =
      mKey === "TOTALS" ||
      mKey.startsWith("OU_") ||
      mKey.includes("TOTAL") ||
      selLower.startsWith("over") ||
      selLower.startsWith("under") ||
      selLower.startsWith("o ") ||
      selLower.startsWith("u ");

    if (isTotal && line > 0) {
      const lKey = String(line);
      const slot = ladderBucket[lKey] ?? {};
      if (selLower.startsWith("over") || selLower.startsWith("o ")) slot.over = odds;
      if (selLower.startsWith("under") || selLower.startsWith("u ")) slot.under = odds;
      ladderBucket[lKey] = slot;
    }
  }

  if (Object.keys(ladderBucket).length > 0) {
    const sortedLines = Object.keys(ladderBucket).sort((a, b) => Number(a) - Number(b));
    const ordered: Record<string, { over?: number; under?: number }> = {};
    for (const k of sortedLines) ordered[k] = ladderBucket[k];
    const anchor = ordered["2.5"] || ordered["1.5"] || ordered["3.5"] || ordered["4.5"] || ordered[sortedLines[0]];
    const vig = calcVigAndFair(anchor?.over ?? null, anchor?.under ?? null, null);

    map.set(`${canonicalMatchId}|OU_LADDER|0|REGULAR_TIME|0`, {
      groupKey: `${canonicalMatchId}|OU_LADDER|0|REGULAR_TIME|0`,
      canonicalMatchId,
      sport,
      marketType: "OU_LADDER",
      periodId: 0,
      marketScope: "REGULAR_TIME",
      line: 0,
      sideALabel: "Over Ladder",
      sideAOdds: anchor?.over ?? null,
      sideBLabel: "Under Ladder",
      sideBOdds: anchor?.under ?? null,
      drawLabel: null,
      drawOdds: null,
      outcomes: Object.fromEntries(
        sortedLines.flatMap((k) => [
          ...(ordered[k].over ? [[`Over ${k}`, ordered[k].over]] : []),
          ...(ordered[k].under ? [[`Under ${k}`, ordered[k].under]] : []),
        ])
      ),
      ladderLines: ordered,
      ...vig,
      isSuspended: false,
    });
  }

  return Array.from(map.values());
}
