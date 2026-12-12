import { connection, NextRequest, NextResponse } from "next/server";
import { serverSupabase } from "@/lib/sharedFeedStore";
import { isSrlMatch } from "@/lib/srlFilter";
import {
  canonicalDafabetSport,
  DAFABET_SPORT_MARKETS,
  DAFABET_SPORT_ORDER,
  MARKET_COHORT_RULES,
  MARKET_REGISTRY_VERSION,
} from "@/lib/dafabetMarketNormalizer";


const DISALLOWED_MARKETS = new Set(["CR_WDW_MATCH", "IH_WDW_REGULAR"]);

const CACHE_TTL_MS = 8000;
const responseCache = new Map<string, { at: number; body: unknown }>();

export async function GET(req: NextRequest) {
  await connection();
  if (!serverSupabase) {
    return NextResponse.json(
      { ok: false, error: "Server Supabase not configured" },
      { status: 500 }
    );
  }

  const { searchParams } = new URL(req.url);
  const view = (searchParams.get("view") || "all").toLowerCase();
  const sportParam = (searchParams.get("sport") || "ALL").toUpperCase();
  const matchId = searchParams.get("matchId") || "";
  const since = searchParams.get("since") || "";

  const cacheKey = `${view}|${sportParam}|${matchId}|${since}`;
  const cached = responseCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return NextResponse.json(cached.body, {
      headers: { "Cache-Control": "public, s-maxage=20, stale-while-revalidate=40", "X-Feed-Cache": "HIT" },
    });
  }

  const cutoffIso = since || new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();

  const [matchesRes, marketsRes, predsRes] = await Promise.all([
    serverSupabase
      .from("matches")
      .select(
        "id,canonical_match_id,sport,league,home_team,away_team,kickoff_at,status,match_clock,home_score,away_score,updated_at"
      )
      .gte("updated_at", cutoffIso)
      .order("updated_at", { ascending: false })
      .limit(1500),
    serverSupabase
      .from("match_markets")
      .select(
        "id,canonical_match_id,dafabet_market_id,market_type,market_scope,line,status,side_a_label,side_a_odds,side_b_label,side_b_odds,extra_outcomes,winning_side,is_suspended,updated_at"
      )
      .gte("updated_at", cutoffIso)
      .order("updated_at", { ascending: false })
      .limit(2000),
    serverSupabase
      .from("live_predictions")
      .select(
        "match_id,point,outcome_name,edge_pct,updated_at"
      )
      .order("updated_at", { ascending: false })
      .limit(1000),
  ]);

  const rawMatches = (matchesRes.data as Array<Record<string, unknown>>) ?? [];
  const rawMarkets = (marketsRes.data as Array<Record<string, unknown>>) ?? [];
  const rawPreds = (predsRes.data as Array<Record<string, unknown>>) ?? [];

  const cleanMatches = rawMatches.filter(
    (m) =>
      !isSrlMatch({
        sport: String(m.sport ?? ""),
        league: String(m.league ?? ""),
        homeTeam: String(m.home_team ?? ""),
        awayTeam: String(m.away_team ?? ""),
      })
  );

  const validMatchIds = new Set(
    cleanMatches.map((m) => String(m.canonical_match_id || m.id || "")).filter(Boolean)
  );

  const cleanMarkets = rawMarkets.filter((mk) => {
    const mType = String(mk.market_type || "").toUpperCase();
    if (DISALLOWED_MARKETS.has(mType)) return false;
    const cid = String(mk.canonical_match_id || "");
    return !cid || validMatchIds.has(cid);
  });

  // Stage health counters & sportCounts across all 8 sports
  const sportCounts: Record<string, number> = { ALL: 0 };
  const stageHealth: Record<string, { matches: number; markets: number; predictions: number }> = {};
  for (const s of DAFABET_SPORT_ORDER) {
    if (s.id !== "ALL") {
      sportCounts[s.id] = 0;
      stageHealth[s.id] = { matches: 0, markets: 0, predictions: 0 };
    }
  }

  const matchSportMap = new Map<string, string>();
  for (const m of cleanMatches) {
    const sp = canonicalDafabetSport(String(m.sport ?? ""));
    const cid = String(m.canonical_match_id || m.id || "");
    if (sp && stageHealth[sp]) {
      sportCounts[sp] += 1;
      sportCounts.ALL += 1;
      stageHealth[sp].matches += 1;
      if (cid) matchSportMap.set(cid, sp);
    }
  }

  for (const mk of cleanMarkets) {
    const cid = String(mk.canonical_match_id || "");
    const sp = matchSportMap.get(cid);
    if (sp && stageHealth[sp]) stageHealth[sp].markets += 1;
  }

  for (const pr of rawPreds) {
    const mid = String(pr.match_id || "");
    const sp = matchSportMap.get(mid);
    if (sp && stageHealth[sp]) stageHealth[sp].predictions += 1;
  }

  const filteredMatches =
    sportParam === "ALL"
      ? cleanMatches
      : cleanMatches.filter((m) => canonicalDafabetSport(String(m.sport ?? "")) === sportParam);

  const filteredMatchIds = new Set(
    filteredMatches.map((m) => String(m.canonical_match_id || m.id || ""))
  );

  const filteredMarkets = cleanMarkets.filter((mk) => {
    const cid = String(mk.canonical_match_id || "");
    if (matchId && cid !== matchId) return false;
    return sportParam === "ALL" || filteredMatchIds.has(cid);
  });

  const latestIngestAt = cleanMatches[0]?.updated_at ?? null;
  const stale =
    !latestIngestAt || Date.now() - Date.parse(String(latestIngestAt)) > 3 * 60 * 1000;

  const LIVE_STATUSES = new Set(["LIVE", "HT", "IN_PLAY"]);
  const liveMatches =
    view === "live" || view === "inplay"
      ? filteredMatches.filter((m) => LIVE_STATUSES.has(String(m.status ?? "").toUpperCase()) && !m.is_completed)
      : filteredMatches;
  const liveIds = new Set(liveMatches.map((m) => String(m.canonical_match_id || m.id || "")));
  const liveMarkets =
    view === "live" || view === "inplay"
      ? filteredMarkets.filter((mk) => liveIds.has(String(mk.canonical_match_id || "")))
      : filteredMarkets;

  const payload = {
      ok: true,
      view,
      sport: sportParam,
      registry: {
        version: MARKET_REGISTRY_VERSION,
        cohortRules: MARKET_COHORT_RULES,
        sportOrder: DAFABET_SPORT_ORDER,
        marketsBySport: DAFABET_SPORT_MARKETS,
      },
      sportCounts,
      health: {
        lastIngestAt: latestIngestAt,
        stale,
        hasServiceRoleKey: Boolean(
          process.env.SUPABASE_SERVICE_ROLE_KEY ||
            process.env.SUPABASE_SERVICE_KEY ||
            process.env.SUPABASE_SECRET_KEY
        ),
        errors: {
          matches: matchesRes.error?.message ?? null,
          markets: marketsRes.error?.message ?? null,
          predictions: predsRes.error?.message ?? null,
        },
        stages: stageHealth,
      },
      matches: view === "inplay" && !matchId && sportParam === "ALL" ? [] : liveMatches,
      markets: liveMarkets,
      predictions: rawPreds,
  };
  responseCache.set(cacheKey, { at: Date.now(), body: payload });
  if (responseCache.size > 50) {
    const oldest = [...responseCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) responseCache.delete(oldest[0]);
  }
  return NextResponse.json(payload, {
    headers: { "Cache-Control": "public, s-maxage=20, stale-while-revalidate=40", "X-Feed-Cache": "MISS" },
  });
}
