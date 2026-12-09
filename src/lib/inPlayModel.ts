import type { LiveGame, LiveGameMarket } from "./liveFeedModel";

export type InPlaySignal = "ENTER" | "WAIT" | "AVOID" | "STALE";
export type InPlayTrust = "SOLID" | "BUILDING" | "THIN" | "MARKET_ONLY";

export interface InPlayPrediction {
  id: string;
  gameId: string;
  sport: string;
  league: string;
  home: string;
  away: string;
  clock: string;
  score: string | null;
  minute: number | null;
  goals: number | null;
  label: string;
  side: "Over" | "Under";
  point: number | null;
  odds: number;
  fromOdds: number | null;
  movePct: number | null;
  ageSec: number | null;
  signal: InPlaySignal;
  probPct: number | null;
  lowPct: number | null;
  highPct: number | null;
  marketPct: number | null;
  edgePts: number | null;
  evPct: number | null;
  trust: InPlayTrust;
  samples: number;
  needs: string | null;
  reasons: string[];
  spark: number[];
  siblings: number;
}

const UNIT: Record<string, string> = {
  FOOTBALL: "goal",
  ICE_HOCKEY: "goal",
  BASKETBALL: "point",
  VOLLEYBALL: "point",
  TABLE_TENNIS: "point",
  BADMINTON: "point",
  CRICKET: "run",
  TENNIS: "game",
};

function unitWord(sport: string, n: number): string {
  const u = UNIT[sport.toUpperCase()] ?? "goal";
  return n === 1 ? u : `${u}s`;
}

/** What the line still needs (Over) or can still afford (Under) given the current total. */
export function needsText(sport: string, side: "Over" | "Under", point: number | null, goals: number | null): string | null {
  if (point === null || goals === null || !Number.isFinite(goals)) return null;
  if (side === "Over") {
    const need = Math.floor(point) + 1 - goals;
    if (need <= 0) return "Line already cleared";
    return `Needs ${need} more ${unitWord(sport, need)}`;
  }
  const room = Math.ceil(point) - 1 - goals;
  if (room < 0) return "Line already lost";
  return `Can afford ${room} more ${unitWord(sport, room)}`;
}

function marketProb(m: LiveGameMarket, game: LiveGame): number {
  const opposite = game.markets.find((x) => x.point === m.point && x.side !== m.side);
  const own = 1 / m.odds;
  if (opposite && opposite.odds > 1.01) return (own / (own + 1 / opposite.odds)) * 100;
  return (own / 1.055) * 100;
}

/**
 * Builds one prediction per live Over/Under line.
 * ENTER needs: a fresh tick (5 min or less), a comparable-state sample of 25+ finished games, edge of 3+ points,
 * EV of 3 to 30 percent and a sane price. Everything else stays WAIT, AVOID or STALE with the reason shown.
 */
export function buildInPlayPredictions(games: LiveGame[]): InPlayPrediction[] {
  const out: InPlayPrediction[] = [];
  for (const g of games) {
    if (g.lane !== "LIVE" && g.lane !== "HALFTIME") continue;
    for (const m of g.markets) {
      if (!Number.isFinite(m.odds) || m.odds <= 1.01) continue;
      const reasons: string[] = [];
      const p = m.pattern;
      const marketPct = Number(marketProb(m, g).toFixed(1));
      const age = typeof g.lastOddsAgeSec === "number" && Number.isFinite(g.lastOddsAgeSec) ? g.lastOddsAgeSec : null;

      let signal: InPlaySignal = "WAIT";
      let trust: InPlayTrust = "MARKET_ONLY";
      let probPct: number | null = marketPct;
      let lowPct: number | null = null;
      let highPct: number | null = null;
      let edgePts: number | null = null;
      let evPct: number | null = null;
      let samples = 0;

      if (p) {
        trust = p.trust;
        probPct = p.blendedPct;
        lowPct = p.lowPct;
        highPct = p.highPct;
        edgePts = Number((p.blendedPct - marketPct).toFixed(1));
        evPct = Number((((p.blendedPct / 100) * m.odds - 1) * 100).toFixed(1));
        samples = p.samples;
        reasons.push(`${p.wins} of ${p.samples} similar past states won (${p.hitRatePct}%, range ${p.lowPct}â€“${p.highPct}%)`);
        reasons.push(`Blended with the market price: ${p.blendedPct}% vs market ${marketPct}%`);
      } else {
        reasons.push("No similar finished games yet. Showing the market probability only.");
      }

      if (age === null || age > 600) {
        signal = "STALE";
        reasons.unshift(`Odds tick is ${age === null ? "missing" : `${Math.round(age / 60)} min old`}. Do not act on this price.`);
      } else if (m.odds > 8) {
        signal = "AVOID";
        reasons.unshift(`Longshot price (${m.odds.toFixed(2)}). Thin edge reliability.`);
      } else if (p && edgePts !== null && evPct !== null) {
        if (evPct > 30) {
          signal = "WAIT";
          reasons.unshift("EV above 30% is usually a stale price or a data problem. Verify the line first.");
        } else if (edgePts >= 3 && evPct >= 3 && p.samples >= 25 && (age ?? 9999) <= 300) {
          signal = "ENTER";
        } else if (edgePts <= -3) {
          signal = "AVOID";
          reasons.unshift("The market price is better than what similar games delivered.");
        } else {
          signal = "WAIT";
          if (p.samples < 25) reasons.unshift(`Only ${p.samples} similar games. ENTER needs 25 or more.`);
          else if (edgePts < 3) reasons.unshift("Edge is below 3 points.");
        }
      }
      if (age !== null && age > 300 && age <= 600) reasons.push("Tick older than 5 minutes: ENTER is paused.");

      out.push({
        id: `${g.id}|${m.side}|${m.point}`,
        gameId: g.id,
        sport: g.sport,
        league: g.league,
        home: g.home,
        away: g.away,
        clock: g.clock,
        score: g.score,
        minute: g.minute,
        goals: g.goals,
        label: (m.label && m.label.trim()) || `${m.side} ${m.point ?? ""}`.trim(),
        side: m.side,
        point: m.point,
        odds: m.odds,
        fromOdds: m.fromOdds,
        movePct: m.movePct,
        ageSec: age,
        signal,
        probPct,
        lowPct,
        highPct,
        marketPct,
        edgePts,
        evPct,
        trust,
        samples,
        needs: needsText(g.sport, m.side, m.point, g.goals),
        reasons,
        spark: m.spark,
        siblings: g.markets.length,
      });
    }
  }
  const rank: Record<InPlaySignal, number> = { ENTER: 0, WAIT: 1, AVOID: 2, STALE: 3 };
  return out.sort((a, b) => rank[a.signal] - rank[b.signal] || (b.edgePts ?? -99) - (a.edgePts ?? -99));
}