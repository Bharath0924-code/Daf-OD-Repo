import { isSrlMatch } from "./srlFilter";
import { createClient } from "@supabase/supabase-js";
import {
  getOddsBand,
  MarketCalibrationRow,
  scoreThreeSourcePrediction,
  ThreeSourcePredictionOutput,
} from "./predictionEngine";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const supabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  process.env.SUPABASE_SERVICE_KEY ??
  process.env.SUPABASE_SECRET_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  "";

export const serverSupabase =
  supabaseUrl && supabaseKey
    ? createClient(supabaseUrl, supabaseKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

export interface NormalizedMarketView {
  marketKey: string;
  selection: string;
  line: number | null;
  liveOdds: number;
  preMatchOdds: number | null;
  driftPct: number;
  isSuspended: boolean;
  prediction?: ThreeSourcePredictionOutput;
}

export interface NormalizedMatchView {
  id: string;
  sport: string;
  league: string;
  country: string | null;
  homeTeam: string;
  awayTeam: string;
  kickoffAt: string;
  status: string;
  matchClock: string | null;
  homeScore: number;
  awayScore: number;
  htHomeScore: number | null;
  htAwayScore: number | null;
  lastOddsAt: string | null;
  markets: NormalizedMarketView[];
}

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();
const staleCache = new Map<string, CacheEntry<unknown>>();

function getStaleCached<T>(key: string): T | null {
  const hit = staleCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    staleCache.delete(key);
    return null;
  }
  return hit.data as T;
}

function withTimeout<T>(promiseLike: PromiseLike<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    Promise.resolve(promiseLike).then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function getCached<T>(key: string): T | null {
  const hit = memoryCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return hit.data as T;
}

function setCached<T>(key: string, data: T, ttlMs: number): T {
  const entry = { data, expiresAt: Date.now() + ttlMs };
  memoryCache.set(key, entry);
  staleCache.set(key, { data, expiresAt: Date.now() + 5 * 60 * 1000 });
  return data;
}

function isPureInPlayStatus(row: Record<string, unknown>): boolean {
  const status = String(row.status ?? "").trim().toUpperCase();
  const isFinished = Boolean(row.is_completed) || ["FT", "AET", "PEN", "VOID", "FINISHED", "ENDED", "POST"].includes(status);
  if (isFinished) return false;
  if (["NS", "PRE", "SCHEDULED", "UPCOMING", "NOT_STARTED"].includes(status)) return false;
  return status === "LIVE" || status === "HT" || status === "IN_PLAY" || status.startsWith("H1") || status.startsWith("H2") || status.startsWith("Q") || status.startsWith("SET");
}

export async function getSharedFeedSnapshot(options: {
  mode: "live-feed" | "in-play";
  sport?: string;
}): Promise<{
  matches: NormalizedMatchView[];
  settledWinners: Record<string, unknown>[];
  fetchedAt: string;
  source: "cache" | "supabase" | "unconfigured";
}> {
  const sportKey = (options.sport || "all").toLowerCase();
  const cacheKey = `${options.mode}:${sportKey}`;
  const ttlMs = options.mode === "in-play" ? 4000 : 8000;

  const cached = getCached<{
    matches: NormalizedMatchView[];
    settledWinners: Record<string, unknown>[];
    fetchedAt: string;
    source: "cache" | "supabase" | "unconfigured";
  }>(cacheKey);

  if (cached) {
    return { ...cached, source: "cache" };
  }

  if (!serverSupabase) {
    return {
      matches: [],
      settledWinners: [],
      fetchedAt: new Date().toISOString(),
      source: "unconfigured",
    };
  }

  // 1. Fetch matches filtered strictly by mode ('LIVE'/'HT' for in-play; active + recent FT for live-feed)
  let matchQuery = serverSupabase
    .from("matches")
    .select("*")
    .order("kickoff_at", { ascending: true })
    .limit(250);

  if (options.mode === "in-play") {
    matchQuery = matchQuery.in("status", ["LIVE", "HT", "IN_PLAY"]);
  } else {
    matchQuery = matchQuery.in("status", ["NS", "LIVE", "HT", "FT"]);
  }

  if (sportKey !== "all") {
    matchQuery = matchQuery.eq("sport", sportKey);
  }

  let matchRows: Record<string, unknown>[] | null = null;
  let matchErr: unknown = null;
  try {
    const res = await withTimeout(matchQuery, 1800, "matches query");
    matchRows = (res.data ?? null) as Record<string, unknown>[] | null;
    matchErr = res.error ?? null;
  } catch (err) {
    matchErr = err;
  }
  if (matchErr || !matchRows) {
    if (matchErr) console.warn("[sharedFeedStore] matches query issue:", (matchErr as Error).message ?? matchErr);
    const fallback = getStaleCached<{
      matches: NormalizedMatchView[];
      settledWinners: Record<string, unknown>[];
      fetchedAt: string;
      source: "cache" | "supabase" | "unconfigured";
    }>(cacheKey);
    if (fallback) {
      return { ...fallback, source: "cache" };
    }
    return {
      matches: [],
      settledWinners: [],
      fetchedAt: new Date().toISOString(),
      source: "supabase",
    };
  }
  if (matchErr || !matchRows) {
    return {
      matches: [],
      settledWinners: [],
      fetchedAt: new Date().toISOString(),
      source: "supabase",
    };
  }

  const filteredMatchRows =
    options.mode === "in-play" ? matchRows.filter((m) => isPureInPlayStatus(m)) : matchRows;
  const matchIds = filteredMatchRows.map((m) => m.id);
  if (matchIds.length === 0) {
    return setCached(
      cacheKey,
      { matches: [], settledWinners: [], fetchedAt: new Date().toISOString(), source: "supabase" },
      ttlMs
    );
  }

  // 2. Parallel fetch: pre-match baseline odds, recent live ticks, calibration stats, and settled winners
  let preRes: { data?: Record<string, unknown>[] | null } = { data: [] };
  let liveRes: { data?: Record<string, unknown>[] | null } = { data: [] };
  let calRes: { data?: Record<string, unknown>[] | null } = { data: [] };
  let settledRes: { data?: Record<string, unknown>[] | null } = { data: [] };
  try {
    const [p, l, c, s] = await withTimeout(Promise.all([
    serverSupabase?.from("pre_match_odds").select("*").in("match_id", matchIds),
    serverSupabase
      .from("live_odds_ticks")
      .select("*")
      .in("match_id", matchIds)
      .order("recorded_at", { ascending: false })
      .limit(2000),
    serverSupabase?.from("market_calibration_stats").select("*"),
    options.mode === "live-feed"
      ? serverSupabase
          .from("settled_winning_markets")
          .select("*")
          .in("match_id", matchIds)
          .order("settled_at", { ascending: false })
          .limit(200)
      : Promise.resolve({ data: [] }),
    ]), 1800, "feed child queries");
    preRes = p as { data?: Record<string, unknown>[] | null };
    liveRes = l as { data?: Record<string, unknown>[] | null };
    calRes = c as { data?: Record<string, unknown>[] | null };
    settledRes = s as { data?: Record<string, unknown>[] | null };
  } catch {
    const fallback = getStaleCached<{
      matches: NormalizedMatchView[];
      settledWinners: Record<string, unknown>[];
      fetchedAt: string;
      source: "cache" | "supabase" | "unconfigured";
    }>(cacheKey);
    if (fallback) {
      return { ...fallback, source: "cache" };
    }
  }

  const preMap = new Map<string, { closing_odds: number }>();
  for (const row of preRes.data ?? []) {
    preMap.set(`${row.match_id}|${row.market_key}|${row.selection}|${row.line ?? ""}`, { closing_odds: Number((row as { closing_odds?: unknown }).closing_odds ?? 0) });
  }

  const calMap = new Map<string, MarketCalibrationRow>();
  for (const row of (calRes.data ?? []) as unknown as MarketCalibrationRow[]) {
    calMap.set(`${row.sport}|${row.market_key}|${row.selection}|${row.odds_band}`, row);
  }

  // Deduplicate to latest live tick per (match_id, market_key, selection, line)
  const latestLiveMap = new Map<string, Record<string, unknown>>();
  for (const row of liveRes.data ?? []) {
    const key = `${row.match_id}|${row.market_key}|${row.selection}|${row.line ?? ""}`;
    if (!latestLiveMap.has(key)) {
      latestLiveMap.set(key, row);
    }
  }

  // Group sibling live odds per (match_id, market_key, line) for vig removal
  const siblingOddsMap = new Map<string, number[]>();
  for (const row of latestLiveMap.values()) {
    const groupKey = `${row.match_id}|${row.market_key}|${row.line ?? ""}`;
    const arr = siblingOddsMap.get(groupKey) ?? [];
    arr.push(Number(row.live_odds));
    siblingOddsMap.set(groupKey, arr);
  }

  const marketsByMatch = new Map<string, NormalizedMarketView[]>();
  for (const [key, row] of latestLiveMap.entries()) {
    const matchId = String(row.match_id);
    const sport = String(row.sport);
    const marketKey = String(row.market_key);
    const selection = String(row.selection);
    const line = row.line !== null && row.line !== undefined ? Number(row.line) : null;
    const liveOdds = Number(row.live_odds);

    const preRow = preMap.get(key);
    const preMatchOdds = preRow ? Number(preRow.closing_odds) : null;
    const band = getOddsBand(liveOdds);
    const dbCal = calMap.get(`${sport}|${marketKey}|${selection}|${band}`) ?? null;
    const recordedAtMs = row.recorded_at ? new Date(String(row.recorded_at)).getTime() : Date.now();
    const lastOddsAgeMs = Math.max(0, Date.now() - recordedAtMs);

    const prediction =
      options.mode === "live-feed"
        ? undefined
        : scoreThreeSourcePrediction({
      sport,
      marketKey,
      selection,
      liveOdds,
      siblingLiveOdds: siblingOddsMap.get(`${matchId}|${marketKey}|${line ?? ""}`),
      preMatchOdds,
      dbCalibration: dbCal,
      matchClock: row.match_clock ? String(row.match_clock) : null,
      isSuspended: Boolean(row.is_suspended),
      lastOddsAgeMs,
    });

    const list = marketsByMatch.get(matchId) ?? [];
    list.push({
      marketKey,
      selection,
      line,
      liveOdds,
      preMatchOdds,
      driftPct: preMatchOdds && preMatchOdds > 0 ? Number((((liveOdds - preMatchOdds) / preMatchOdds) * 100).toFixed(2)) : 0,
      isSuspended: Boolean(row.is_suspended),
      ...(prediction ? { prediction } : {}),
    });
    marketsByMatch.set(matchId, list);
  }

  const normalizedMatches: NormalizedMatchView[] = filteredMatchRows.map((m) => ({
    id: String(m.id),
    sport: String(m.sport),
    league: String(m.league),
    country: m.country ? String(m.country) : null,
    homeTeam: String(m.home_team),
    awayTeam: String(m.away_team),
    kickoffAt: String(m.kickoff_at),
    status: String(m.status),
    matchClock: m.match_clock ? String(m.match_clock) : null,
    homeScore: Number(m.home_score ?? 0),
    awayScore: Number(m.away_score ?? 0),
    htHomeScore: m.ht_home_score !== null && m.ht_home_score !== undefined ? Number(m.ht_home_score) : null,
    htAwayScore: m.ht_away_score !== null && m.ht_away_score !== undefined ? Number(m.ht_away_score) : null,
    lastOddsAt: m.last_odds_at ? String(m.last_odds_at) : null,
    markets: (marketsByMatch.get(String(m.id)) ?? []),
  }));

  return setCached(
    cacheKey,
    {
      matches: normalizedMatches,
      settledWinners: (settledRes.data ?? []) as Record<string, unknown>[],
      fetchedAt: new Date().toISOString(),
      source: "supabase",
    },
    ttlMs
  );
}
