/**
 * Playveer (16 Pre-Match + Live Sport Feeds) -> Ovrline /api/ingest/sync Collector
 * Run with: npx tsx scripts/collectorWorker.ts
 */
import { chromium, type Response } from "playwright";

const INGEST_ENDPOINT = process.env.OVRLINE_INGEST_URL || "http://localhost:3000/api/ingest/sync";
const INGEST_SECRET = process.env.INGEST_SECRET || "";

interface PlayveerFeedConfig {
  url: string;
  sport: string;
  mode: "NS" | "LIVE";
}

const PLAYVEER_FEEDS: PlayveerFeedConfig[] = [
  { url: "https://sports.playveer.com/in/sports/240-FOOT", sport: "football", mode: "NS" },
  { url: "https://sports.playveer.com/in/live/sport/240-FOOT", sport: "football", mode: "LIVE" },
  { url: "https://sports.playveer.com/in/sports/215-CRIC", sport: "cricket", mode: "NS" },
  { url: "https://sports.playveer.com/in/live/sport/215-CRIC", sport: "cricket", mode: "LIVE" },
  { url: "https://sports.playveer.com/in/sports/227-BASK", sport: "basketball", mode: "NS" },
  { url: "https://sports.playveer.com/in/live/sport/227-BASK", sport: "basketball", mode: "LIVE" },
  { url: "https://sports.playveer.com/in/sports/239-TENN", sport: "tennis", mode: "NS" },
  { url: "https://sports.playveer.com/in/live/sport/239-TENN", sport: "tennis", mode: "LIVE" },
  { url: "https://sports.playveer.com/in/sports/1200-VOLL", sport: "volleyball", mode: "NS" },
  { url: "https://sports.playveer.com/in/live/sport/1200-VOLL", sport: "volleyball", mode: "LIVE" },
  { url: "https://sports.playveer.com/in/sports/2100-ICEH", sport: "ice_hockey", mode: "NS" },
  { url: "https://sports.playveer.com/in/live/sport/2100-ICEH", sport: "ice_hockey", mode: "LIVE" },
  { url: "https://sports.playveer.com/in/sports/1900-TABL", sport: "table_tennis", mode: "NS" },
  { url: "https://sports.playveer.com/in/live/sport/1900-TABL", sport: "table_tennis", mode: "LIVE" },
  { url: "https://sports.playveer.com/in/sports/5000-BADM", sport: "badminton", mode: "NS" },
  { url: "https://sports.playveer.com/in/live/sport/5000-BADM", sport: "badminton", mode: "LIVE" },
];

interface NormalizedIngestMatch {
  id: string;
  sport: string;
  league: string;
  homeTeam: string;
  awayTeam: string;
  kickoffAt: string;
  status: "NS" | "LIVE" | "HT" | "FT";
  matchClock?: string | null;
  homeScore: number;
  awayScore: number;
  dafabetEventId?: string;
  resultSource: string;
  markets: {
    marketKey: string;
    selection: string;
    line?: number | null;
    odds: number;
    siblingOdds?: number[];
    isSuspended?: boolean;
  }[];
}

function normalizeMarketKey(rawName: string, sport: string): string {
  const upper = rawName.toUpperCase();
  const sp = sport.toLowerCase();

  // Football / Ice Hockey 3-Way & Double Chance
  if (upper.includes("DOUBLE CHANCE")) return "DOUBLE_CHANCE";
  if (upper.includes("1X2") || upper.includes("FULL TIME RESULT") || upper.includes("MATCH ODDS") || upper.includes("3-WAY")) {
    return sp === "football" || sp === "ice_hockey" ? "1X2" : "MATCH_WINNER";
  }
  if (upper.includes("BOTH TEAMS") || upper.includes("BTTS")) return "BTTS";
  if ((upper.includes("1ST HALF") || upper.includes("FIRST HALF") || upper.includes("1H ")) && (upper.includes("OVER") || upper.includes("UNDER") || upper.includes("TOTAL"))) {
    return "1H_TOTALS";
  }

  // Cricket markets
  if (upper.includes("TOSS")) return "TOSS_WINNER";
  if ((upper.includes("1ST INNINGS") || upper.includes("FIRST INNINGS") || upper.includes("1ST INN")) && upper.includes("WINNER")) {
    return "POST_1ST_INN_WINNER";
  }
  if ((upper.includes("1ST INNINGS") || upper.includes("FIRST INNINGS") || upper.includes("1ST INN")) && (upper.includes("TOTAL") || upper.includes("RUNS"))) {
    return "1ST_INN_TOTAL_RUNS";
  }
  if (sp === "cricket" && (upper.includes("RUNS") || upper.includes("TOTAL"))) {
    return "POST_TOSS_TOTAL_RUNS";
  }

  // Tennis & Table Tennis markets
  if ((upper.includes("SET 1") || upper.includes("FIRST SET") || upper.includes("1ST SET")) && upper.includes("GAME")) {
    return "SET1_GAMES";
  }
  if (upper.includes("SET WINNER") || upper.includes("TO WIN SET")) return "SET_WINNER";
  if (upper.includes("SET SCORE") || upper.includes("CORRECT SCORE")) return "SET_SCORE";
  if (upper.includes("SET HANDICAP")) return "SET_HANDICAP";
  if (upper.includes("TOTAL GAMES")) return "TOTAL_GAMES";

  // Basketball & Spread/Quarter markets
  if (upper.includes("QUARTER") && upper.includes("WINNER")) return "QUARTER_WINNER";
  if (upper.includes("QUARTER") && (upper.includes("TOTAL") || upper.includes("SCORE") || upper.includes("POINTS"))) return "QUARTER_SCORE";
  if (upper.includes("TEAM TOTAL")) return "TEAM_TOTALS";
  if (upper.includes("SPREAD") || upper.includes("HANDICAP") || upper.includes("PUCK LINE")) return "SPREAD";

  // General Match Winner
  if (upper.includes("WINNER") || upper.includes("MONEYLINE") || upper.includes("HEAD TO HEAD")) {
    return "MATCH_WINNER";
  }

  // Totals / Over-Under
  if (upper.includes("OVER/UNDER") || upper.includes("TOTAL")) {
    if (sp === "basketball" || sp === "table_tennis") return "TOTAL_POINTS";
    if (upper.includes("1.5")) return "OU_1.5";
    if (upper.includes("2.5")) return "OU_2.5";
    if (upper.includes("3.5")) return "OU_3.5";
    return "TOTALS";
  }

  return upper.replace(/[^A-Z0-9_.]/g, "_").slice(0, 32) || "MATCH_WINNER";
}

function normalizeSelection(rawSel: string, homeTeam: string, awayTeam: string): string {
  const s = rawSel.trim();
  const u = s.toUpperCase();
  if (u === "1" || u === "HOME" || s.toLowerCase() === homeTeam.toLowerCase()) return "HOME";
  if (u === "2" || u === "AWAY" || s.toLowerCase() === awayTeam.toLowerCase()) return "AWAY";
  if (u === "X" || u === "DRAW" || u === "TIE") return "DRAW";
  if (u.startsWith("OVER") || u.startsWith("O ")) return "OVER";
  if (u.startsWith("UNDER") || u.startsWith("U ")) return "UNDER";
  if (u === "YES") return "YES";
  if (u === "NO") return "NO";
  return u;
}

function extractMatchesFromAnyJson(
  payload: unknown,
  feed: PlayveerFeedConfig,
  outMap: Map<string, NormalizedIngestMatch>
) {
  if (!payload || typeof payload !== "object") return;

  const visit = (node: unknown, inheritedLeague = "Playveer League") => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, inheritedLeague);
      return;
    }

    const obj = node as Record<string, unknown>;
    const leagueName = String(
      obj.leagueName ?? obj.competitionName ?? obj.tournamentName ?? obj.regionName ?? inheritedLeague
    );

    const rawId = obj.eventId ?? obj.id ?? obj.matchId ?? obj.fixtureId;
    const home =
      obj.homeTeam ??
      obj.homeName ??
      obj.participant1 ??
      (Array.isArray(obj.participants) ? (obj.participants[0] as Record<string, unknown>)?.name : null);
    const away =
      obj.awayTeam ??
      obj.awayName ??
      obj.participant2 ??
      (Array.isArray(obj.participants) ? (obj.participants[1] as Record<string, unknown>)?.name : null);

    if (rawId && home && away && String(home) !== String(away)) {
      const idStr = `pv_${feed.sport}_${String(rawId)}`;
      const homeTeam = String(home).trim();
      const awayTeam = String(away).trim();

      const rawMarkets = (obj.markets ?? obj.marketGroups ?? obj.odds ?? []) as unknown[];
      const parsedMarkets: NormalizedIngestMatch["markets"] = [];

      if (Array.isArray(rawMarkets)) {
        for (const m of rawMarkets) {
          if (!m || typeof m !== "object") continue;
          const mObj = m as Record<string, unknown>;
          const mKey = normalizeMarketKey(
            String(mObj.marketName ?? mObj.name ?? mObj.marketType ?? "MATCH_WINNER"),
            feed.sport
          );
          const line =
            mObj.handicap !== undefined && mObj.handicap !== null
              ? Number(mObj.handicap)
              : mObj.line !== undefined && mObj.line !== null
              ? Number(mObj.line)
              : null;

          const selections = (mObj.selections ?? mObj.outcomes ?? mObj.runners ?? []) as unknown[];
          if (!Array.isArray(selections)) continue;

          const validPrices = selections
            .map((sel) => {
              const sObj = sel as Record<string, unknown>;
              return Number(sObj.odds ?? sObj.price ?? sObj.decimalOdds ?? sObj.euOdds ?? 0);
            })
            .filter((n) => Number.isFinite(n) && n > 1.01);

          for (const sel of selections) {
            if (!sel || typeof sel !== "object") continue;
            const sObj = sel as Record<string, unknown>;
            const price = Number(sObj.odds ?? sObj.price ?? sObj.decimalOdds ?? sObj.euOdds ?? 0);
            if (!Number.isFinite(price) || price <= 1.01) continue;

            const selName = normalizeSelection(
              String(sObj.name ?? sObj.selectionName ?? sObj.outcome ?? ""),
              homeTeam,
              awayTeam
            );
            if (!selName) continue;

            parsedMarkets.push({
              marketKey: mKey,
              selection: selName,
              line: Number.isFinite(line as number) ? line : null,
              odds: Number(price.toFixed(2)),
              siblingOdds: validPrices,
              isSuspended: Boolean(mObj.suspended ?? sObj.suspended ?? sObj.isSuspended ?? false),
            });
          }
        }
      }

      if (parsedMarkets.length > 0) {
        const existing = outMap.get(idStr);
        const mergedMarkets = existing ? [...existing.markets, ...parsedMarkets] : parsedMarkets;

        const scoreObj = (obj.score ?? obj.scores ?? {}) as Record<string, unknown>;
        const homeScore = Number(obj.homeScore ?? scoreObj.home ?? 0) || 0;
        const awayScore = Number(obj.awayScore ?? scoreObj.away ?? 0) || 0;

        outMap.set(idStr, {
          id: idStr,
          sport: feed.sport,
          league: leagueName,
          homeTeam,
          awayTeam,
          kickoffAt: String(obj.startTime ?? obj.kickoffTime ?? obj.startDate ?? new Date().toISOString()),
          status: feed.mode,
          matchClock: obj.clock ? String(obj.clock) : obj.matchTime ? String(obj.matchTime) : null,
          homeScore,
          awayScore,
          dafabetEventId: String(rawId),
          resultSource: "playveer",
          markets: mergedMarkets,
        });
      }
    }

    for (const val of Object.values(obj)) {
      if (val && typeof val === "object") visit(val, leagueName);
    }
  };

  visit(payload);
}

async function syncToOvrline(matches: NormalizedIngestMatch[]) {
  if (matches.length === 0) return;
  const res = await fetch(INGEST_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(INGEST_SECRET ? { "x-ingest-secret": INGEST_SECRET } : {}),
    },
    body: JSON.stringify({ matches }),
  });
  const data = await res.json();
  console.log(`[${new Date().toLocaleTimeString()}] Synced ${matches.length} Playveer matches ->`, data);
}

async function runCollector() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    viewport: { width: 1366, height: 900 },
  });

  const page = await context.newPage();
  let activeFeed: PlayveerFeedConfig = PLAYVEER_FEEDS[0];
  const cycleMatches = new Map<string, NormalizedIngestMatch>();

  page.on("response", async (response: Response) => {
    try {
      const contentType = response.headers()["content-type"] || "";
      if (!contentType.includes("application/json")) return;
      const url = response.url();
      if (url.includes("google") || url.includes("analytics") || url.includes("sentry")) return;
      const json = await response.json();
      extractMatchesFromAnyJson(json, activeFeed, cycleMatches);
    } catch {
      // Ignore non-JSON or aborted stream responses
    }
  });

  console.log(`[Playveer Collector] Initialized ${PLAYVEER_FEEDS.length} sport feeds.`);

  while (true) {
    cycleMatches.clear();

    for (const feed of PLAYVEER_FEEDS) {
      activeFeed = feed;
      try {
        await page.goto(feed.url, { waitUntil: "networkidle", timeout: 20000 });
        await page.waitForTimeout(1800);
      } catch (err) {
        console.warn(`[Playveer Collector] Timeout/nav warning on ${feed.url}`);
      }
    }

    const batch = Array.from(cycleMatches.values());
    console.log(`[Playveer Collector] Cycle captured ${batch.length} matches with markets.`);
    if (batch.length > 0) {
      await syncToOvrline(batch);
    }

    await page.waitForTimeout(4000);
  }
}

void runCollector();
