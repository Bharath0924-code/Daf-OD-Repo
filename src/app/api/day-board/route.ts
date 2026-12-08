import { NextRequest, NextResponse } from "next/server";
import { buildTargetAccumulator } from "@/lib/accumulatorEngine";
import { getSharedFeedSnapshot, serverSupabase } from "@/lib/sharedFeedStore";
import { freezeDayBoardPicks, gradeFrozenDayBoardPicks } from "@/lib/dayBoardFrozenLedger";
import { runWalkForwardBacktest } from "@/lib/dayBoardBaselineModel";
import { dispatchTelegramSignal } from "@/lib/telegramNotifier";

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

  // 2. Extract matched predictions (at most 1 highest-conviction pick per matchId)
  const allCandidates = windowedMatches.flatMap((m) =>
    m.markets
      .filter((mkt) => !mkt.isSuspended && mkt.prediction && mkt.prediction!.edgePct > 0 && mkt.prediction!.tier !== "Avoid")
      .map((mkt) => {
        const modelProbPct = Number((mkt.prediction!.modelWinProb * 100).toFixed(1));
        const dbRate = mkt.prediction!.dbHistoricalWinRate;
        const winningChancesPct =
          dbRate !== null && Number.isFinite(dbRate)
            ? Number(dbRate.toFixed(1))
            : Number(Math.min(95, Math.max(50, modelProbPct * 0.7 + (50 + mkt.prediction!.edgePct * 1.4) * 0.3)).toFixed(1));
        const score =
          (dbRate !== null && Number.isFinite(dbRate) ? 30 : 0) +
          (mkt.prediction!.tier === "Strong" ? 20 : 0) +
          mkt.prediction!.edgePct * 2 +
          winningChancesPct * 0.25;
        return {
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
          dbWinRate: dbRate,
          modelWinProb: mkt.prediction!.modelWinProb,
          winningProbPct: modelProbPct,
          winningChancesPct,
          winningRatio: mkt.prediction!.winningRatio,
          edgePct: mkt.prediction!.edgePct,
          tier: mkt.prediction!.tier,
          signalReason: mkt.prediction!.signalReason,
          __score: score,
        };
      })
  );

  const bestByMatch = new Map<string, (typeof allCandidates)[number]>();
  for (const c of allCandidates) {
    const prev = bestByMatch.get(c.matchId);
    if (!prev || c.__score > prev.__score) {
      bestByMatch.set(c.matchId, c);
    }
  }

  const accuratePicks = Array.from(bestByMatch.values())
    .sort((a, b) => b.__score - a.__score)
    .map(({ __score: _ignored, ...rest }) => rest);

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

  // 5. Fetch Top DB Calibration Insights for Row 4 (non-blocking)
  let calibrationStats: Record<string, unknown>[] = [];
  if (serverSupabase) {
    try {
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
    } catch {
      calibrationStats = [];
    }
  }

  let frozenPicks: any[] = [];
  let gradingSummary: any = {
    total: 0,
    settled: 0,
    pending: 0,
    wins: 0,
    losses: 0,
    winRatePct: 0,
    roiPct: 0,
  };
  try {
    await freezeDayBoardPicks(accuratePicks, nowMs);
    const graded = await gradeFrozenDayBoardPicks(nowMs);
    frozenPicks = graded.picks ?? [];
    gradingSummary = graded.summary ?? gradingSummary;
  } catch {
    // Non-blocking when frozen ledger table or write key is unavailable
  }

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
