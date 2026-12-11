/**
 * Playveer (16 Pre-Match + Live Sport Feeds) -> Ovrline /api/ingest/sync Collector
 * Run with: npx tsx scripts/collectorWorker.ts
 */
import { chromium, type Response } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeDafabetMarket } from "../src/lib/dafabetMarketNormalizer";

const LOCK_PATH = path.join(os.tmpdir(), "ovrline_playveer_collector.lock");

function acquireSingleWorkerLock(): void {
  if (fs.existsSync(LOCK_PATH)) {
    const existingPid = Number(fs.readFileSync(LOCK_PATH, "utf8").trim());
    if (Number.isFinite(existingPid) && existingPid > 0 && existingPid !== process.pid) {
      try {
        process.kill(existingPid, 0);
        console.error(`[Playveer Collector] Another worker is already active (PID ${existingPid}). Exiting to prevent duplicate fetches.`);
        process.exit(0);
      } catch {
        // Stale PID file from a crashed process — safe to take over
      }
    }
  }
  fs.writeFileSync(LOCK_PATH, String(process.pid), "utf8");
  const cleanup = () => {
    try {
      if (fs.existsSync(LOCK_PATH) && fs.readFileSync(LOCK_PATH, "utf8").trim() === String(process.pid)) {
        fs.unlinkSync(LOCK_PATH);
      }
    } catch {}
  };
  process.on("exit", cleanup);
  process.on("SIGINT", () => { cleanup(); process.exit(0); });
  process.on("SIGTERM", () => { cleanup(); process.exit(0); });
}

acquireSingleWorkerLock();

// Load .env.local / .env for standalone tsx execution
for (const envFile of [".env.local", ".env"]) {
  const envPath = path.join(process.cwd(), envFile);
  if (fs.existsSync(envPath)) {
    for (const raw of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const m = raw.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
      }
    }
  }
}

const INGEST_ENDPOINT = process.env.OVRLINE_INGEST_URL || "http://localhost:3000/api/ingest/sync";
const INGEST_SECRET = process.env.INGEST_SECRET || "";

interface PlayveerFeedConfig {
  url: string;
  sport: string;
  mode: "NS" | "LIVE";
}

const PLAYVEER_FEEDS: PlayveerFeedConfig[] = [
  { url: "https://sports.indiaplayzone.com/in/sports/240-FOOT", sport: "football", mode: "NS" },
  { url: "https://sports.indiaplayzone.com/in/live/sport/240-FOOT", sport: "football", mode: "LIVE" },
  { url: "https://sports.indiaplayzone.com/in/sports/215-CRIC", sport: "cricket", mode: "NS" },
  { url: "https://sports.indiaplayzone.com/in/live/sport/215-CRIC", sport: "cricket", mode: "LIVE" },
  { url: "https://sports.indiaplayzone.com/in/sports/227-BASK", sport: "basketball", mode: "NS" },
  { url: "https://sports.indiaplayzone.com/in/live/sport/227-BASK", sport: "basketball", mode: "LIVE" },
  { url: "https://sports.indiaplayzone.com/in/sports/239-TENN", sport: "tennis", mode: "NS" },
  { url: "https://sports.indiaplayzone.com/in/live/sport/239-TENN", sport: "tennis", mode: "LIVE" },
  { url: "https://sports.indiaplayzone.com/in/sports/1200-VOLL", sport: "volleyball", mode: "NS" },
  { url: "https://sports.indiaplayzone.com/in/live/sport/1200-VOLL", sport: "volleyball", mode: "LIVE" },
  { url: "https://sports.indiaplayzone.com/in/sports/2100-ICEH", sport: "ice_hockey", mode: "NS" },
  { url: "https://sports.indiaplayzone.com/in/live/sport/2100-ICEH", sport: "ice_hockey", mode: "LIVE" },
  { url: "https://sports.indiaplayzone.com/in/sports/1900-TABL", sport: "table_tennis", mode: "NS" },
  { url: "https://sports.indiaplayzone.com/in/live/sport/1900-TABL", sport: "table_tennis", mode: "LIVE" },
  { url: "https://sports.indiaplayzone.com/in/sports/5000-BADM", sport: "badminton", mode: "NS" },
  { url: "https://sports.indiaplayzone.com/in/live/sport/5000-BADM", sport: "badminton", mode: "LIVE" },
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

const ALLOWED_MARKETS_BY_SPORT: Record<string, Set<string>> = {
  football: new Set(["1X2", "BTTS", "DOUBLE_CHANCE", "SPREAD", "TOTALS", "OU_1.5", "OU_2.5", "OU_3.5"]),
  cricket: new Set(["MATCH_WINNER", "1ST_INN_TOTAL_RUNS", "POST_TOSS_TOTAL_RUNS", "TOTALS"]),
  basketball: new Set(["MATCH_WINNER", "SPREAD", "TOTAL_POINTS", "TOTALS"]),
  tennis: new Set(["MATCH_WINNER", "SPREAD", "TOTAL_GAMES", "TOTALS"]),
  table_tennis: new Set(["MATCH_WINNER", "SPREAD", "TOTAL_POINTS", "TOTALS"]),
  badminton: new Set(["MATCH_WINNER", "SPREAD", "TOTALS"]),
  volleyball: new Set(["MATCH_WINNER", "SPREAD", "TOTALS"]),
  ice_hockey: new Set(["1X2", "MATCH_WINNER", "SPREAD", "TOTALS"]),
};

function normalizeMarketKey(rawName: string, sport: string): string {
  const upper = rawName.toUpperCase();
  const sp = sport.toLowerCase();

  if (upper.includes("DOUBLE CHANCE")) return "DOUBLE_CHANCE";
  if (upper.includes("1X2") || upper.includes("FULL TIME RESULT") || upper.includes("MATCH ODDS") || upper.includes("3-WAY")) {
    return sp === "football" || sp === "ice_hockey" ? "1X2" : "MATCH_WINNER";
  }
  if (upper.includes("BOTH TEAMS") || upper.includes("BTTS")) return "BTTS";
  if ((upper.includes("1ST HALF") || upper.includes("FIRST HALF") || upper.includes("1H ")) && (upper.includes("OVER") || upper.includes("UNDER") || upper.includes("TOTAL"))) {
    return "1H_TOTALS";
  }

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

  if ((upper.includes("SET 1") || upper.includes("FIRST SET") || upper.includes("1ST SET")) && upper.includes("GAME")) {
    return "SET1_GAMES";
  }
  if (upper.includes("SET WINNER") || upper.includes("TO WIN SET")) return "SET_WINNER";
  if (upper.includes("SET SCORE") || upper.includes("CORRECT SCORE")) return "SET_SCORE";
  if (upper.includes("SET HANDICAP")) return "SET_HANDICAP";
  if (upper.includes("TOTAL GAMES")) return "TOTAL_GAMES";

  if (upper.includes("QUARTER") && upper.includes("WINNER")) return "QUARTER_WINNER";
  if (upper.includes("QUARTER") && (upper.includes("TOTAL") || upper.includes("SCORE") || upper.includes("POINTS"))) return "QUARTER_SCORE";
  if (upper.includes("TEAM TOTAL")) return "TEAM_TOTALS";
  if (upper.includes("SPREAD") || upper.includes("HANDICAP") || upper.includes("PUCK LINE")) return "SPREAD";

  if (upper.includes("WINNER") || upper.includes("MONEYLINE") || upper.includes("HEAD TO HEAD")) {
    return "MATCH_WINNER";
  }

  if (upper.includes("OVER/UNDER") || upper.includes("OVER / UNDER") || upper.includes("TOTAL") || upper.includes("GOAL LINE") || upper.includes("MATCH GOALS") || upper.includes("ALT GOALS")) {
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

function extractLineValue(rawLine: unknown, rawSelText: string, rawMarketText = ""): number | null {
  if (typeof rawLine === "number" && Number.isFinite(rawLine)) return rawLine;
  if (typeof rawLine === "string" && rawLine.trim() !== "") {
    const n = Number(rawLine.trim());
    if (Number.isFinite(n)) return n;
  }
  const selMatch = rawSelText.match(/(?:OVER|UNDER|O|U)\s*[\(\+]?\s*([0-9]+(?:\.[0-9]+)?)/i);
  if (selMatch?.[1]) {
    const parsed = Number(selMatch[1]);
    if (Number.isFinite(parsed)) return parsed;
  }
  const mktMatch = rawMarketText.match(/(?:OVER\/UNDER|TOTAL|GOAL LINE|O\/U)\s*[\(\+]?\s*([0-9]+(?:\.[0-9]+)?)/i);
  if (mktMatch?.[1]) {
    const parsed = Number(mktMatch[1]);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function pairOverUnderMarkets(
  items: NormalizedIngestMatch["markets"]
): NormalizedIngestMatch["markets"] {
  const pairedGroups = new Map<
    string,
    { over?: NormalizedIngestMatch["markets"][number]; under?: NormalizedIngestMatch["markets"][number] }
  >();
  const passthrough: NormalizedIngestMatch["markets"] = [];

  for (const m of items) {
    const isOu = (m.selection === "OVER" || m.selection === "UNDER") && m.line !== null && Number.isFinite(m.line);
    if (!isOu) {
      passthrough.push(m);
      continue;
    }
    const pairKey = `${m.marketKey}|${m.line}`;
    const bucket = pairedGroups.get(pairKey) ?? {};
    if (m.selection === "OVER") {
      if (!bucket.over || m.odds > 0) bucket.over = m;
    } else {
      if (!bucket.under || m.odds > 0) bucket.under = m;
    }
    pairedGroups.set(pairKey, bucket);
  }

  const combined: NormalizedIngestMatch["markets"] = [...passthrough];
  for (const bucket of pairedGroups.values()) {
    const pairPrices = [bucket.over?.odds, bucket.under?.odds].filter(
      (v): v is number => typeof v === "number" && Number.isFinite(v) && v > 1.01
    );
    if (bucket.over) {
      combined.push({
        ...bucket.over,
        siblingOdds: pairPrices.length > 0 ? pairPrices : bucket.over.siblingOdds,
      });
    }
    if (bucket.under) {
      combined.push({
        ...bucket.under,
        siblingOdds: pairPrices.length > 0 ? pairPrices : bucket.under.siblingOdds,
      });
    }
  }
  return combined;
}

function resolveEventSport(obj: Record<string, unknown>, league: string, fallbackSport: string): string {
  const candidates: string[] = [league];
  if (Array.isArray(obj.eventPaths)) {
    for (const p of obj.eventPaths as Record<string, unknown>[]) {
      if (p?.description) candidates.push(String(p.description));
      if (p?.code) candidates.push(String(p.code));
    }
  }
  for (const k of ["sport", "sportName", "sportCode", "sportSlug"]) {
    if (obj[k]) candidates.push(String(obj[k]));
  }
  const joined = candidates.join(" ").toLowerCase();
  if (joined.includes("table tennis") || joined.includes("setka cup") || joined.includes("liga pro") || joined.includes("tabl")) return "table_tennis";
  if (joined.includes("ice hockey") || joined.includes("nhl") || joined.includes("khl") || joined.includes("puck") || joined.includes("iceh")) return "ice_hockey";
  if (joined.includes("basketball") || joined.includes("basket") || joined.includes("bskt") || joined.includes("nba") || joined.includes("euroleague") || joined.includes("bask")) return "basketball";
  if (joined.includes("volleyball") || joined.includes("volley") || joined.includes("voll")) return "volleyball";
  if (joined.includes("badminton") || joined.includes("bwf") || joined.includes("badm")) return "badminton";
  if (joined.includes("cricket") || joined.includes("odi") || joined.includes("t20") || joined.includes("ipl") || joined.includes("bbl") || joined.includes("big bash") || joined.includes("test series") || joined.includes("cric")) return "cricket";
  if (joined.includes("tennis") || joined.includes("atp") || joined.includes("wta") || joined.includes("itf") || joined.includes("challenger") || joined.includes("tenn")) return "tennis";
  if (joined.includes("football") || joined.includes("soccer") || joined.includes("efootball") || joined.includes("premier league") || joined.includes("la liga") || joined.includes("serie a") || joined.includes("bundesliga") || joined.includes("champions league") || joined.includes("foot")) return "football";
  return fallbackSport;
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
    let resolvedLeague = inheritedLeague;
    if (Array.isArray(obj.eventPaths) && obj.eventPaths.length > 0) {
      const paths = obj.eventPaths as Record<string, unknown>[];
      const country = paths.find((p) => String(p.tag || "").toLowerCase() === "country" || Number(p.level) === 2)?.description;
      const tourney =
        paths.find((p) => String(p.tag || "").toLowerCase() === "tournament" || Number(p.level) === 3)?.description ??
        paths[paths.length - 1]?.description;
      if (tourney) {
        resolvedLeague = country ? `${String(country)} - ${String(tourney)}` : String(tourney);
      }
    } else if (obj.leagueName ?? obj.competitionName ?? obj.tournamentName ?? obj.regionName) {
      resolvedLeague = String(obj.leagueName ?? obj.competitionName ?? obj.tournamentName ?? obj.regionName);
    }

    const rawId = obj.eventId ?? obj.id ?? obj.matchId ?? obj.fixtureId;
    const opponents = Array.isArray(obj.opponents) ? (obj.opponents as Record<string, unknown>[]) : null;
    const participants = Array.isArray(obj.participants) ? (obj.participants as Record<string, unknown>[]) : null;

    const home =
      obj.homeTeam ??
      obj.homeName ??
      obj.participant1 ??
      (opponents && opponents[0] ? opponents[0].description ?? opponents[0].name : null) ??
      (participants && participants[0] ? participants[0].name ?? participants[0].description : null);

    const away =
      obj.awayTeam ??
      obj.awayName ??
      obj.participant2 ??
      (opponents && opponents[1] ? opponents[1].description ?? opponents[1].name : null) ??
      (participants && participants[1] ? participants[1].name ?? participants[1].description : null);

    const isEventObject =
      Boolean(rawId && home && away && String(home) !== String(away)) &&
      (String(obj.eventType || "") === "GAMEEVENT" ||
        Array.isArray(obj.opponents) ||
        Array.isArray(obj.markets) ||
        Array.isArray(obj.marketGroups) ||
        Array.isArray(obj.odds));

    if (isEventObject) {
      const rawIdStr = String(rawId);
      const resolvedSport = resolveEventSport(obj, resolvedLeague, feed.sport);
      if (resolvedSport !== feed.sport) {
        return;
      }

      const idStr = `pv_${resolvedSport}_${rawIdStr}`;
      const homeTeam = String(home).trim();
      const awayTeam = String(away).trim();
      const homeOppId = opponents?.[0]?.id !== undefined ? String(opponents[0].id) : null;
      const awayOppId = opponents?.[1]?.id !== undefined ? String(opponents[1].id) : null;

      const rawMarkets = (obj.markets ?? obj.marketGroups ?? obj.odds ?? []) as unknown[];
      const parsedMarkets: NormalizedIngestMatch["markets"] = [];

      if (Array.isArray(rawMarkets)) {
        for (const m of rawMarkets) {
          if (!m || typeof m !== "object") continue;
          const mObj = m as Record<string, unknown>;
          const rawMktHeader = String(mObj.description ?? mObj.marketName ?? mObj.name ?? mObj.marketType ?? "");
          const normMkt = normalizeDafabetMarket(rawMktHeader, resolvedSport);
          if (!normMkt.allowed) continue;
          const mKey = normMkt.marketKey;
          const marketLine =
            mObj.handicap !== undefined && mObj.handicap !== null
              ? Number(mObj.handicap)
              : mObj.line !== undefined && mObj.line !== null
              ? Number(mObj.line)
              : null;

          const selections = (mObj.outcomes ?? mObj.selections ?? mObj.runners ?? []) as unknown[];
          if (!Array.isArray(selections)) continue;

          const readPvPrice = (sObj: Record<string, unknown>) => {
            const cp = (sObj.consolidatedPrice as Record<string, unknown> | undefined)?.currentPrice as Record<string, unknown> | undefined;
            const rawPrice = cp?.decimal ?? sObj.price ?? sObj.decimalPrice ?? sObj.odds ?? sObj.decimalOdds ?? sObj.euOdds ?? 0;
            const rawSpread = cp?.spread ?? sObj.handicap ?? sObj.line ?? sObj.points;
            const numSpread = rawSpread !== undefined && rawSpread !== null ? Number(rawSpread) : NaN;
            const validSpread = Number.isFinite(numSpread) && Math.abs(numSpread) < 10000 ? numSpread : null;
            return { price: Number(rawPrice), spread: validSpread };
          };

          const validPrices = selections
            .map((sel) => (sel && typeof sel === "object" ? readPvPrice(sel as Record<string, unknown>).price : 0))
            .filter((n) => Number.isFinite(n) && n > 1.01);

          for (const sel of selections) {
            if (!sel || typeof sel !== "object") continue;
            const sObj = sel as Record<string, unknown>;
            if (sObj.hidden === true || sObj.withdrawn === true) continue;

            const { price, spread: selSpread } = readPvPrice(sObj);
            if (!Number.isFinite(price) || price <= 1.01) continue;

            const rawSelLabel = String(sObj.description ?? sObj.name ?? sObj.selectionName ?? sObj.outcome ?? "");
            const selName = normalizeSelection(rawSelLabel, homeTeam, awayTeam);
            if (!selName) continue;

            const validMarketLine =
              marketLine !== null && Number.isFinite(marketLine) && Math.abs(marketLine) < 10000
                ? marketLine
                : null;
            const resolvedLine =
              validMarketLine !== null
                ? validMarketLine
                : selSpread !== null
                ? selSpread
                : extractLineValue(null, rawSelLabel, String(mObj.description ?? mObj.marketName ?? mObj.name ?? ""));

            const mStatus = String(mObj.status ?? "").toUpperCase();
            const sStatus = String(sObj.status ?? "").toUpperCase();
            const isSusp =
              Boolean(mObj.suspended ?? sObj.suspended ?? sObj.isSuspended ?? false) ||
              mStatus === "SUSPENDED" ||
              sStatus === "SUSPENDED";

            let finalSelection = selName;
            let finalLine = resolvedLine;
            if (mKey === "SPREAD") {
              const lowerRaw = rawSelLabel.toLowerCase();
              const isHomeSide =
                selName === "HOME" ||
                (homeTeam.length > 1 && lowerRaw.includes(homeTeam.toLowerCase()));
              const isAwaySide =
                selName === "AWAY" ||
                (awayTeam.length > 1 && lowerRaw.includes(awayTeam.toLowerCase()));
              if (isHomeSide && !isAwaySide) {
                finalSelection = "HOME";
              } else if (isAwaySide && !isHomeSide) {
                finalSelection = "AWAY";
                if (typeof resolvedLine === "number" && Number.isFinite(resolvedLine)) {
                  finalLine = -resolvedLine;
                }
              }
            }

            parsedMarkets.push({
              marketKey: mKey,
              selection: finalSelection,
              line: finalLine !== null && Number.isFinite(finalLine) ? finalLine : null,
              odds: Number(price.toFixed(2)),
              siblingOdds: validPrices,
              isSuspended: isSusp,
            });
          }
        }
      }

      if (parsedMarkets.length > 0 || feed.mode === "LIVE") {
        // Key outMap by canonical rawIdStr so one event ID can never repeat across sports
        const existing = outMap.get(rawIdStr);
        const mergedMarkets = pairOverUnderMarkets(
          existing
            ? parsedMarkets.length > 0
              ? [...existing.markets, ...parsedMarkets]
              : existing.markets
            : parsedMarkets
        );

        let homeScore = Number(obj.homeScore ?? 0) || 0;
        let awayScore = Number(obj.awayScore ?? 0) || 0;
        const scoresObj = (obj.scores ?? obj.score ?? {}) as Record<string, unknown>;
        if (Array.isArray(scoresObj.score)) {
          for (const sc of scoresObj.score as Record<string, unknown>[]) {
            const oppId = String(sc.opponentId ?? "");
            const pts = Number(sc.points ?? sc.formattedPoints ?? 0) || 0;
            if (homeOppId && oppId === homeOppId) homeScore = pts;
            else if (awayOppId && oppId === awayOppId) awayScore = pts;
          }
        } else {
          homeScore = Number(obj.homeScore ?? scoresObj.home ?? homeScore) || 0;
          awayScore = Number(obj.awayScore ?? scoresObj.away ?? awayScore) || 0;
        }

        let matchClock: string | null = existing?.matchClock ?? null;
        if (obj.clock && typeof obj.clock === "object") {
          const clk = obj.clock as Record<string, unknown>;
          if (clk.minutes !== undefined) {
            matchClock = `${String(clk.minutes)}'`;
          } else if (obj.currentPeriod) {
            matchClock = String(obj.currentPeriod);
          }
        } else if (typeof obj.clock === "string" && obj.clock.trim()) {
          matchClock = obj.clock.trim();
        } else if (typeof obj.matchTime === "string" && obj.matchTime.trim()) {
          matchClock = obj.matchTime.trim();
        } else if (typeof obj.currentPeriod === "string" && obj.currentPeriod.trim()) {
          matchClock = obj.currentPeriod.trim();
        }

        const rawKickoff = String(obj.eventDate ?? obj.startDate ?? obj.kickoffTime ?? "");
        const kickoffAt =
          rawKickoff && !Number.isNaN(Date.parse(rawKickoff))
            ? new Date(rawKickoff).toISOString()
            : existing?.kickoffAt ?? new Date().toISOString();

        const explicitLiveFlag = Boolean(obj.isLive || obj.inPlay || obj.live || obj.isInPlay);
        const hasLiveSignal =
          feed.mode === "LIVE" ||
          existing?.status === "LIVE" ||
          explicitLiveFlag ||
          Boolean(matchClock) ||
          homeScore > 0 ||
          awayScore > 0;

        const status: NormalizedIngestMatch["status"] =
          obj.settled === true
            ? "FT"
            : String(obj.currentPeriod || "").toLowerCase().includes("half time")
            ? "HT"
            : hasLiveSignal
            ? "LIVE"
            : "NS";

        outMap.set(rawIdStr, {
          id: idStr,
          sport: resolvedSport,
          league: resolvedLeague,
          homeTeam,
          awayTeam,
          kickoffAt,
          status,
          matchClock,
          homeScore,
          awayScore,
          dafabetEventId: rawIdStr,
          resultSource: "playveer",
          markets: mergedMarkets,
        });
      }
      return;
    }

    for (const val of Object.values(obj)) {
      if (val && typeof val === "object") visit(val, resolvedLeague);
    }
  };

  visit(payload);
}

async function syncToOvrline(matches: NormalizedIngestMatch[]) {
  if (matches.length === 0) return;
  const chunkSize = 100;
  for (let i = 0; i < matches.length; i += chunkSize) {
    const batch = matches.slice(i, i + chunkSize);
    try {
      const res = await fetch(INGEST_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(INGEST_SECRET ? { "x-ingest-secret": INGEST_SECRET } : {}),
        },
        body: JSON.stringify({ matches: batch }),
      });
      const text = await res.text();
      console.log(
        `[${new Date().toLocaleTimeString()}] Synced batch ${i + 1}-${i + batch.length}/${matches.length} (${res.status}) ->`,
        text.slice(0, 180)
      );
    } catch (err) {
      console.warn(`[${new Date().toLocaleTimeString()}] Sync failed (check port 3000):`, (err as Error).message);
      break;
    }
  }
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

  const liveFeeds = PLAYVEER_FEEDS.filter((f) => f.mode === "LIVE");
  const prematchFeeds = PLAYVEER_FEEDS.filter((f) => f.mode === "NS");
  let lastPrematchSweepAt = 0;

  console.log(
    `[Playveer Collector] Initialized ${liveFeeds.length} LIVE feeds (fast loop) + ${prematchFeeds.length} NS feeds (60s sweep).`
  );

  while (true) {
    cycleMatches.clear();

    // 1. Fast in-play sweep across all LIVE sport feeds
    for (const feed of liveFeeds) {
      activeFeed = feed;
      try {
        await page.goto(feed.url, { waitUntil: "domcontentloaded", timeout: 12000 });
        await page.waitForTimeout(2400);
      } catch {
        console.warn(`[Playveer Collector] LIVE nav warning on ${feed.url}`);
      }
    }

    const liveBatch = Array.from(cycleMatches.values());
    if (liveBatch.length > 0) {
      console.log(`[Playveer Collector] LIVE sweep captured ${liveBatch.length} active matches.`);
      await syncToOvrline(liveBatch);
    }

    // 2. Pre-match (NS) sweep every 60 seconds
    if (Date.now() - lastPrematchSweepAt >= 60_000) {
      cycleMatches.clear();
      for (const feed of prematchFeeds) {
        activeFeed = feed;
        try {
          await page.goto(feed.url, { waitUntil: "domcontentloaded", timeout: 15000 });
          await page.waitForTimeout(1300);
        } catch {
          console.warn(`[Playveer Collector] NS nav warning on ${feed.url}`);
        }
      }
      const nsBatch = Array.from(cycleMatches.values());
      console.log(`[Playveer Collector] NS sweep captured ${nsBatch.length} upcoming matches.`);
      if (nsBatch.length > 0) {
        await syncToOvrline(nsBatch);
      }
      lastPrematchSweepAt = Date.now();
    }

    await page.waitForTimeout(4000);
  }
}

void runCollector();
