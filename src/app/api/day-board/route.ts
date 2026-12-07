import { NextRequest, NextResponse } from "next/server";
import { buildTargetAccumulator } from "@/lib/accumulatorEngine";
import { getSharedFeedSnapshot, serverSupabase } from "@/lib/sharedFeedStore";
import { freezeDayBoardPicks, gradeFrozenDayBoardPicks } from "@/lib/dayBoardFrozenLedger";
import { runWalkForwardBacktest } from "@/lib/dayBoardBaselineModel";

export interface TickerNotification {
  id: string;
  tag: "DRIFT" | "LIVE" | "SETTLED" | "VALUE";
  text: string;
  timestamp: string;
}

const WINDOW_HOURS: Record<string, number> = {
  "3H": 3,
  "6H": 6,
  "12H": 12,
  "24H": 24,
};

export async function GET(req: NextRequest) {
  const sport = (req.nextUrl.searchParams.get("sport") || "all").toLowerCase();
  const windowParam = (req.nextUrl.searchParams.get("window") || "12H").toUpperCase();
  const targetOddsParam = Number(req.nextUrl.searchParams.get("targetOdds") || "10");
  const targetOdds = Number.isFinite(targetOddsParam) && targetOddsParam >= 1.5 ? targetOddsParam : 10;

  // Reuse shared feed cache (all sports or filtered sport)
  const snapshot = await getSharedFeedSnapshot({ mode: "live-feed", sport });
  const nowMs = Date.now();
  const windowHours = WINDOW_HOURS[windowParam] ?? 24;
  const maxKickoffMs = nowMs + windowHours * 3600 * 1000;

  // 1. Filter matches within selected kickoff timeframe (3H / 6H / 12H / 24H)
  const windowedMatches = snapshot.matches.filter((m) => {
    if (m.status === "FT" || m.status === "VOID") return false;
    const kickoffMs = new Date(m.kickoffAt).getTime();
    if (!Number.isFinite(kickoffMs)) return true;
    return kickoffMs <= maxKickoffMs;
  });

  // 2. Extract high-accuracy predictions (Strong / Value + positive edge) sorted by confidence
  const accuratePicks = windowedMatches
    .flatMap((m) =>
      m.markets
        .filter((mkt) => !mkt.isSuspended && mkt.prediction && mkt.prediction!.edgePct > 0 && mkt.prediction!.tier !== "Avoid")
        .map((mkt) => ({
          matchId: m.id,
          sport: m.sport,
          league: m.league,
          fixture: `${m.homeTeam} vs ${m.awayTeam}`,
          kickoffAt: m.kickoffAt,
          status: m.status,
          matchClock: m.matchClock,
          scoreSnapshot: `${m.homeScore}-${m.awayScore}`,
          marketKey: mkt.marketKey,
          selection: mkt.selection,
          line: mkt.line,
          preMatchOdds: mkt.preMatchOdds,
          liveOdds: mkt.liveOdds,
          driftPct: mkt.driftPct,
          dbWinRate: mkt.prediction!.dbHistoricalWinRate,
          modelWinProb: mkt.prediction!.modelWinProb,
          winningRatio: mkt.prediction!.winningRatio,
          edgePct: mkt.prediction!.edgePct,
          tier: mkt.prediction!.tier,
          signalReason: mkt.prediction!.signalReason,
        }))
    )
    .sort((a, b) => {
      const scoreA = (a.tier === "Strong" ? 20 : 0) + a.edgePct * 2 + a.modelWinProb * 30;
      const scoreB = (b.tier === "Strong" ? 20 : 0) + b.edgePct * 2 + b.modelWinProb * 30;
      return scoreB - scoreA;
    });

  // 3. Build Pre-Match Target Accumulator across active sport/window
  const preMatchAcca = buildTargetAccumulator({
    matches: windowedMatches,
    targetOdds,
    mode: "pre-match",
    maxLegs: targetOdds >= 500 ? 15 : targetOdds >= 50 ? 10 : 8,
  });

  // 4. Build Row 1 Live Ticker Notifications from high-edge picks + settled winners
  const tickerItems: TickerNotification[] = [];
  for (const pick of accuratePicks.slice(0, 8)) {
    tickerItems.push({
      id: `pick-${pick.matchId}-${pick.marketKey}-${pick.selection}`,
      tag: Math.abs(pick.driftPct) >= 4 ? "DRIFT" : "VALUE",
      text: `${pick.sport.toUpperCase()} • ${pick.fixture}: ${pick.marketKey} ${pick.selection}${
        pick.line !== null ? ` (${pick.line})` : ""
      } @ ${pick.liveOdds.toFixed(2)} | Win ${(pick.modelWinProb * 100).toFixed(0)}% | Edge +${pick.edgePct.toFixed(1)}%`,
      timestamp: snapshot.fetchedAt,
    });
  }
  for (const w of snapshot.settledWinners.slice(0, 5)) {
    tickerItems.push({
      id: `settled-${String(w.id ?? Math.random())}`,
      tag: "SETTLED",
      text: `SETTLED WON • ${String(w.league ?? "")}: ${String(w.market_key)} ${String(
        w.winning_selection
      )} @ ${Number(w.winning_odds ?? 0).toFixed(2)} (${String(w.final_score)})`,
      timestamp: String(w.settled_at ?? snapshot.fetchedAt),
    });
  }

  // 5. Fetch Top DB Calibration Insights for Row 4
  let calibrationStats: Record<string, unknown>[] = [];
  if (serverSupabase) {
    let calQuery = serverSupabase
      .from("market_calibration_stats")
      .select("*")
      .gte("sample_size", 5)
      .order("historical_win_rate", { ascending: false })
      .limit(8);
    if (sport !== "all") {
      calQuery = calQuery.eq("sport", sport);
    }
    const { data } = await calQuery;
    calibrationStats = (data ?? []) as Record<string, unknown>[];
  }

    await freezeDayBoardPicks(accuratePicks, nowMs);
  const { picks: frozenPicks, summary: gradingSummary } = await gradeFrozenDayBoardPicks(nowMs);
  const walkForwardBaseline = runWalkForwardBacktest(frozenPicks);

return NextResponse.json(
    {
      sport,
      window: windowParam,
      tickerItems,
      accuratePicks,
      preMatchAcca,
      calibrationStats,
      frozenPicks,
      gradingSummary,
      walkForwardBaseline,
      fetchedAt: snapshot.fetchedAt,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
