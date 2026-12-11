import { NextRequest, NextResponse } from "next/server";
import { isSrlMatch } from "@/lib/srlFilter";
import { computeNoVigProb } from "@/lib/predictionEngine";
import { archiveSettledMatchOdds, settleCompletedMatch } from "@/lib/settlementEngine";
import { serverSupabase } from "@/lib/sharedFeedStore";

import { ALL_OVER_UNDER_MARKET_KEYS } from "@/lib/dafabetMarketNormalizer";
const isOverUnderKey = (k: string) => ALL_OVER_UNDER_MARKET_KEYS.has(k) || k.startsWith("OU_");




interface IngestMarketPayload {
  marketKey: string;
  selection: string;
  line?: number | null;
  odds: number;
  siblingOdds?: number[];
  isSuspended?: boolean;
}

interface IngestMatchPayload {
  id: string;
  sport: string;
  league: string;
  country?: string | null;
  homeTeam: string;
  awayTeam: string;
  kickoffAt: string;
  status: "NS" | "LIVE" | "HT" | "FT" | "AET" | "PEN" | "VOID";
  matchClock?: string | null;
  homeScore?: number;
  awayScore?: number;
  htHomeScore?: number | null;
  htAwayScore?: number | null;
  dafabetEventId?: string | null;
  sofascoreEventId?: string | null;
  espnEventId?: string | null;
  resultSource?: string;
  markets?: IngestMarketPayload[];
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function isUpstreamDisconnect(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes("upstream connect error") ||
    m.includes("remote connection failure") ||
    m.includes("disconnect/reset") ||
    m.includes("statement timeout") ||
    m.includes("connection terminated")
  );
}

export async function POST(req: NextRequest) {
  const expectedSecret = process.env.INGEST_SECRET;
  if (expectedSecret) {
    const provided = req.headers.get("x-ingest-secret");
    if (provided !== expectedSecret) {
      return NextResponse.json({ error: "Unauthorized ingest token" }, { status: 401 });
    }
  }

  if (!serverSupabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });
  }

  const body = (await req.json().catch(() => ({}))) as { matches?: IngestMatchPayload[] };
  const rawMatches = Array.isArray(body.matches) ? body.matches.slice(0, 120) : [];
  if (rawMatches.length === 0) {
    return NextResponse.json({ ok: true, processed: 0 });
  }

  const dedupedByEvent = new Map<string, IngestMatchPayload>();
  function isExcludedEgameOrSrl(item: IngestMatchPayload): boolean {
  const hay = `${item.sport ?? ""} ${item.league ?? ""} ${item.homeTeam ?? ""} ${item.awayTeam ?? ""}`;
  if (/\([^)]+\)/.test(item.homeTeam ?? "") || /\([^)]+\)/.test(item.awayTeam ?? "")) {
    return true;
  }
  return /\b(srl|simulated|virtual|esoccer|efootball|ebasketball|ecricket|esports|esportsbattle|eadriatic|electronic\s+leagues|quantum\s+cricket|yodha\s+premier|gt\s+sports\s+league|valhalla|valkyrie|volta|bots|cyber|super\s+over)\b/i.test(
    hay
  );
}

  for (const item of rawMatches) {
    if (!item?.id || isSrlMatch(item) || isExcludedEgameOrSrl(item)) continue;
    const key = item.dafabetEventId ? `ev_${item.dafabetEventId}` : item.id;
    const prev = dedupedByEvent.get(key);
    if (!prev || (item.markets?.length ?? 0) >= (prev.markets?.length ?? 0)) {
      dedupedByEvent.set(key, item);
    }
  }
  const dedupedByFixture = new Map<string, IngestMatchPayload>();
  for (const item of dedupedByEvent.values()) {
    const sportNorm = item.sport.trim().toLowerCase();
    const homeNorm = item.homeTeam.trim().toLowerCase();
    const awayNorm = item.awayTeam.trim().toLowerCase();
    const fixtureKey = `${sportNorm}|${homeNorm}|${awayNorm}|${item.kickoffAt}`;
    const prev = dedupedByFixture.get(fixtureKey);
    if (!prev || (item.markets?.length ?? 0) >= (prev.markets?.length ?? 0)) {
      dedupedByFixture.set(fixtureKey, {
        ...item,
        sport: sportNorm,
        homeTeam: item.homeTeam.trim(),
        awayTeam: item.awayTeam.trim(),
      });
    }
  }

  const matches = Array.from(dedupedByFixture.values());
  const nowIso = new Date().toISOString();

  const mapMatchRow = (item: IngestMatchPayload, hasEventId: boolean) => ({
    id: item.id,
    canonical_match_id: item.id,
    sport: item.sport,
    league: item.league,
    country: item.country ?? null,
    home_team: item.homeTeam,
    away_team: item.awayTeam,
    kickoff_at: item.kickoffAt,
    status: item.status,
    match_clock: item.matchClock ?? null,
    home_score: item.homeScore ?? 0,
    away_score: item.awayScore ?? 0,
    ht_home_score: item.htHomeScore ?? null,
    ht_away_score: item.htAwayScore ?? null,
    dafabet_event_id: hasEventId ? item.dafabetEventId : null,
    sofascore_event_id: item.sofascoreEventId ?? null,
    espn_event_id: item.espnEventId ?? null,
    last_odds_at: item.markets && item.markets.length > 0 ? nowIso : undefined,
    last_score_at: item.status !== "NS" ? nowIso : undefined,
    updated_at: nowIso,
  });

  const withEventId = matches
    .filter((item) => Boolean(item.dafabetEventId))
    .map((item) => mapMatchRow(item, true));

  const withoutEventId = matches
    .filter((item) => !item.dafabetEventId)
    .map((item) => mapMatchRow(item, false));

  let upstreamUnhealthy = false;
  let upsertedCount = 0;

  for (const chunk of chunkArray(withEventId, 15)) {
    const { error } = await serverSupabase
      .from("matches")
      .upsert(chunk, { onConflict: "id" });
    if (error) {
      console.error("[ingest/sync] batch event upsert error:", error.message);
      if (isUpstreamDisconnect(error.message)) {
        upstreamUnhealthy = true;
        await new Promise((r) => setTimeout(r, 1500));
        break;
      }
      for (const row of chunk) {
        const { error: rowErr } = await serverSupabase
          .from("matches")
          .upsert(row, { onConflict: "id" });
        if (rowErr) console.error('[ingest/sync] row upsert error:', rowErr.message, row.id, row.dafabet_event_id); else upsertedCount += 1;
      }
    } else {
      upsertedCount += chunk.length;
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  if (!upstreamUnhealthy) {
    for (const chunk of chunkArray(withoutEventId, 15)) {
      const { error } = await serverSupabase.from("matches").upsert(chunk, { onConflict: "id" });
      if (error) {
        console.error("[ingest/sync] batch id upsert error:", error.message);
        if (isUpstreamDisconnect(error.message)) {
          upstreamUnhealthy = true;
          await new Promise((r) => setTimeout(r, 1500));
          break;
        }
        for (const row of chunk) {
          const { error: rowErr } = await serverSupabase
            .from("matches")
            .upsert(row, { onConflict: "id" });
          if (rowErr) console.error('[ingest/sync] row upsert error:', rowErr.message, row.id, row.dafabet_event_id); else upsertedCount += 1;
        }
      } else {
        upsertedCount += chunk.length;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  const FULL_MATCH_TOTAL_KEYS = ALL_OVER_UNDER_MARKET_KEYS;

  if (!upstreamUnhealthy) {
    const prematchMap = new Map<string, Record<string, unknown>>();
    const liveTickMap = new Map<string, Record<string, unknown>>();

    for (const item of matches) {
      if (!item.markets || item.markets.length === 0) continue;
      const sport = item.sport.toLowerCase();

      for (const m of item.markets) {
        if (m.isSuspended) continue;
        if (!FULL_MATCH_TOTAL_KEYS.has(m.marketKey)) continue;

        const clean = m.selection.trim();
        const parsedSel = clean.match(/^(OVER|UNDER)(?:\s+([0-9]+(?:\.[0-9]+)?))?$/i);
        if (!parsedSel) continue;

        const outcomeName = /^OVER$/i.test(parsedSel[1]) ? "Over" : "Under";
        const point =
          typeof m.line === "number" && Number.isFinite(m.line)
            ? m.line
            : parsedSel[2] !== undefined
            ? Number(parsedSel[2])
            : NaN;
        if (!Number.isFinite(point)) continue;

        const dedupKey = `${item.id}|${outcomeName}|${point}`;

        if (item.status === "NS") {
          prematchMap.set(dedupKey, {
            match_id: item.id,
            sport,
            home_team: item.homeTeam,
            away_team: item.awayTeam,
            commence_time: item.kickoffAt,
            bookmaker: item.resultSource || "playveer",
            outcome_name: outcomeName,
            point,
            odds: m.odds,
            fetched_at: nowIso,
          });
        } else if (item.status === "LIVE" || item.status === "HT") {
          const parsedMin = parseInt(String(item.matchClock ?? "").replace(/\D+/g, ""), 10);
          liveTickMap.set(dedupKey, {
            match_id: item.id,
            sport,
            home_team: item.homeTeam,
            away_team: item.awayTeam,
            commence_time: item.kickoffAt,
            match_minute: Number.isFinite(parsedMin) ? parsedMin : null,
            current_home_goals: item.homeScore ?? 0,
            current_away_goals: item.awayScore ?? 0,
            bookmaker: item.resultSource || "playveer",
            outcome_name: outcomeName,
            point,
            odds: m.odds,
            fetched_at: nowIso,
          });
        }
      }
    }

    const pairedMarketMap = new Map<string, Record<string, unknown>>();
    const liveGroupedMap = new Map<string, Record<string, unknown>>();
    const ouLadderByMatch = new Map<string, Record<string, { over?: number; under?: number }>>();


    const computeVigAndFair = (a: number | null, b: number | null, d: number | null) => {
      const invA = a && a > 1 ? 1 / a : 0;
      const invB = b && b > 1 ? 1 / b : 0;
      const invD = d && d > 1 ? 1 / d : 0;
      const sum = invA + invB + invD;
      if (sum <= 0) {
        return { vig_pct: null, fair_prob_a: null, fair_prob_b: null, fair_prob_draw: null };
      }
      return {
        vig_pct: Number(((sum - 1) * 100).toFixed(3)),
        fair_prob_a: invA > 0 ? Number((invA / sum).toFixed(4)) : null,
        fair_prob_b: invB > 0 ? Number((invB / sum).toFixed(4)) : null,
        fair_prob_draw: invD > 0 ? Number((invD / sum).toFixed(4)) : null,
      };
    };

    for (const item of matches) {
      if (!item.markets || item.markets.length === 0) continue;
      const sport = item.sport.toLowerCase();
      const statusUpper = String(item.status || "NS").toUpperCase();

      for (const m of item.markets) {
        const lineVal = typeof m.line === "number" && Number.isFinite(m.line) ? m.line : 0;
        const mKey = String(m.marketKey || "MATCH_WINNER").toUpperCase();
        const selRaw = String(m.selection || "").trim();
        const selLower = selRaw.toLowerCase();
        const oddsNum = Number(m.odds);
        if (!selRaw || !Number.isFinite(oddsNum) || oddsNum <= 1) continue;

        const groupKey = `${item.id}|${mKey}|${lineVal}`;
        const existingRow = pairedMarketMap.get(groupKey);
        const prevOutcomes = (existingRow?.extra_outcomes as Record<string, number>) ?? {};
        const nextOutcomes: Record<string, number> = { ...prevOutcomes, [selRaw]: oddsNum };

        let sideALabel = (existingRow?.side_a_label as string | null) ?? null;
        let sideAOdds = (existingRow?.side_a_odds as number | null) ?? null;
        let sideBLabel = (existingRow?.side_b_label as string | null) ?? null;
        let sideBOdds = (existingRow?.side_b_odds as number | null) ?? null;
        let drawLabel = (existingRow?.draw_label as string | null) ?? null;
        let drawOdds = (existingRow?.draw_odds as number | null) ?? null;

        if (selLower === "draw" || selLower === "x") {
          drawLabel = selRaw;
          drawOdds = oddsNum;
        } else if (selLower.startsWith("over")) {
          sideALabel = selRaw;
          sideAOdds = oddsNum;
        } else if (selLower.startsWith("under")) {
          sideBLabel = selRaw;
          sideBOdds = oddsNum;
        } else if (!sideALabel || sideALabel === selRaw) {
          sideALabel = selRaw;
          sideAOdds = oddsNum;
        } else if (!sideBLabel || sideBLabel === selRaw) {
          sideBLabel = selRaw;
          sideBOdds = oddsNum;
        }

        const vigMetrics = computeVigAndFair(sideAOdds, sideBOdds, drawOdds);
        const rowPayload: Record<string, unknown> = {
          canonical_match_id: String(item.id),
          dafabet_market_id: String((m as { marketId?: string }).marketId || `${item.id}:${mKey}:${lineVal}`),
          period_id: Number((m as { periodId?: number }).periodId ?? 0),
          market_type: mKey,
          market_scope: String((m as { marketScope?: string }).marketScope || "FULL_TIME"),
          line: lineVal,
          status: statusUpper,
          side_a_label: sideALabel,
          side_a_odds: sideAOdds,
          side_b_label: sideBLabel,
          side_b_odds: sideBOdds,
          draw_label: drawLabel,
          draw_odds: drawOdds,
          extra_outcomes: nextOutcomes,
          ...vigMetrics,
          is_suspended: Boolean(m.isSuspended),
          seen_count: Number(existingRow?.seen_count ?? 0) + 1,
          last_seen_at: nowIso,
          updated_at: nowIso,
        };

        if (statusUpper === "HT") {
          if (sideAOdds) rowPayload.ht_odds_a = sideAOdds;
          if (sideBOdds) rowPayload.ht_odds_b = sideBOdds;
          if (drawOdds) rowPayload.ht_odds_draw = drawOdds;
        }

        pairedMarketMap.set(groupKey, rowPayload);

        // Build unified Over/Under ladder (1.5 / 2.5 / 3.5 + any 4th line) per game
        if (isOverUnderKey(mKey) && lineVal > 0 && (selLower.startsWith("over") || selLower.startsWith("under"))) {
          const matchLadder = ouLadderByMatch.get(String(item.id)) ?? {};
          const lineKey = String(lineVal);
          const slot = matchLadder[lineKey] ?? {};
          if (selLower.startsWith("over")) slot.over = oddsNum;
          if (selLower.startsWith("under")) slot.under = oddsNum;
          matchLadder[lineKey] = slot;
          ouLadderByMatch.set(String(item.id), matchLadder);
        }

        if (statusUpper === "LIVE" || statusUpper === "HT") {
          const liveKey = `${item.id}|${mKey}|${lineVal}`;
          const prevLive = liveGroupedMap.get(liveKey);
          const mergedOutcomes = {
            ...((prevLive?.outcomes as Record<string, number>) ?? {}),
            [selRaw]: oddsNum,
          };
          liveGroupedMap.set(liveKey, {
            match_id: item.id,
            sport,
            market_key: mKey,
            line: lineVal,
            outcomes: mergedOutcomes,
            is_suspended: Boolean(m.isSuspended),
            match_clock: item.matchClock ?? null,
            home_score: item.homeScore ?? 0,
            away_score: item.awayScore ?? 0,
            captured_at: nowIso,
          });
        }
      }

      // Store unified OU_LADDER bundle row per match so 1.5 / 2.5 / 3.5 sit together as one market
      const ladder = ouLadderByMatch.get(String(item.id));
      if (ladder && Object.keys(ladder).length > 0) {
        const sortedLines = Object.keys(ladder).sort((a, b) => Number(a) - Number(b));
        const orderedLadder: Record<string, { over?: number; under?: number }> = {};
        for (const lk of sortedLines) orderedLadder[lk] = ladder[lk];

        const l15 = orderedLadder["1.5"];
        const l25 = orderedLadder["2.5"];
        const l35 = orderedLadder["3.5"];
        const anchor = l25 || l15 || l35 || orderedLadder[sortedLines[0]];

        pairedMarketMap.set(`${item.id}|OU_LADDER|0`, {
          canonical_match_id: String(item.id),
          dafabet_market_id: `${item.id}:OU_LADDER:0`,
          period_id: 0,
          market_type: "OU_LADDER",
          market_scope: "FULL_TIME",
          line: 0,
          status: statusUpper,
          side_a_label: "Over Ladder",
          side_a_odds: anchor?.over ?? null,
          side_b_label: "Under Ladder",
          side_b_odds: anchor?.under ?? null,
          draw_label: null,
          draw_odds: null,
          extra_outcomes: orderedLadder,
          ...computeVigAndFair(anchor?.over ?? null, anchor?.under ?? null, null),
          is_suspended: false,
          seen_count: 1,
          last_seen_at: nowIso,
          updated_at: nowIso,
        });
      }
    }

    // Fetch existing match_markets rows so opening_odds stay locked and closing_odds freeze on NS -> LIVE
    const candidateMarketIds = Array.from(pairedMarketMap.values())
      .map((r) => String(r.dafabet_market_id))
      .slice(0, 300);

    const matchMetaById = new Map<string, IngestMatchPayload>();
    for (const item of matches) {
      matchMetaById.set(String(item.id), item);
    }

    if (candidateMarketIds.length > 0) {
      const { data: existingMarkets } = await serverSupabase
        .from("match_markets")
        .select(
          "dafabet_market_id,period_id,market_scope,line,status,is_suspended,opening_odds_a,opening_odds_b,opening_odds_draw,closing_odds_a,closing_odds_b,closing_odds_draw,side_a_odds,side_b_odds,draw_odds,ht_odds_a,ht_odds_b,ht_odds_draw,extra_outcomes"
        )
        .in("dafabet_market_id", candidateMarketIds);

      const existingByKey = new Map<string, any>();
      for (const em of existingMarkets ?? []) {
        existingByKey.set(
          `${em.dafabet_market_id}|${em.period_id}|${em.market_scope}|${Number(em.line ?? 0)}`,
          em
        );
      }

      // Query recent settled rows for empirical Historical Odds Win % matching
      const activeMarketTypes = Array.from(new Set(Array.from(pairedMarketMap.values()).map((r) => String(r.market_type))));
      const { data: settledHistory } = await serverSupabase
        .from("match_markets")
        .select("market_type,winning_side,closing_odds_a,closing_odds_b,side_a_odds,side_b_odds")
        .in("market_type", activeMarketTypes)
        .not("winning_side", "is", null)
        .limit(2000);

      const calcEmpiricalWinPct = (mType: string, oddsA: number | null) => {
        if (!oddsA || oddsA <= 1.01 || !settledHistory || settledHistory.length === 0) return null;
        const bandLow = oddsA - 0.12;
        const bandHigh = oddsA + 0.12;
        let wins = 0;
        let total = 0;
        for (const sh of settledHistory) {
          if (String(sh.market_type) !== mType) continue;
          const refOdds = Number(sh.closing_odds_a ?? sh.side_a_odds ?? 0);
          if (refOdds >= bandLow && refOdds <= bandHigh) {
            total += 1;
            if (sh.winning_side === "SIDE_A" || sh.winning_side === "OVER") wins += 1;
          }
        }
        if (total === 0) return null;
        return {
          win_pct: Number(((wins / total) * 100).toFixed(1)),
          wins,
          total,
          band: `${bandLow.toFixed(2)}-${bandHigh.toFixed(2)}`,
        };
      };

      for (const row of pairedMarketMap.values()) {
        const k = `${row.dafabet_market_id}|${row.period_id}|${row.market_scope}|${Number(row.line ?? 0)}`;
        const prev = existingByKey.get(k);
        const curStatus = String(row.status || "NS");
        const mInfo = matchMetaById.get(String(row.canonical_match_id));
        const isCricket = String(mInfo?.sport || "").toLowerCase().includes("cricket");

        // 1. Lock opening odds on first observation
        row.opening_odds_a = prev?.opening_odds_a ?? (curStatus === "NS" ? row.side_a_odds ?? null : null);
        row.opening_odds_b = prev?.opening_odds_b ?? (curStatus === "NS" ? row.side_b_odds ?? null : null);
        row.opening_odds_draw =
          prev?.opening_odds_draw ?? (curStatus === "NS" ? row.draw_odds ?? null : null);

        // 2. Freeze closing odds when match transitions out of NS into LIVE/HT/FT
        if (curStatus === "NS") {
          row.closing_odds_a = row.side_a_odds ?? prev?.closing_odds_a ?? null;
          row.closing_odds_b = row.side_b_odds ?? prev?.closing_odds_b ?? null;
          row.closing_odds_draw = row.draw_odds ?? prev?.closing_odds_draw ?? null;
        } else {
          row.closing_odds_a = prev?.closing_odds_a ?? prev?.side_a_odds ?? null;
          row.closing_odds_b = prev?.closing_odds_b ?? prev?.side_b_odds ?? null;
          row.closing_odds_draw = prev?.closing_odds_draw ?? prev?.draw_odds ?? null;
        }

        // 3. Preserve HT odds once captured
        if (curStatus !== "HT") {
          if (prev?.ht_odds_a != null) row.ht_odds_a = prev.ht_odds_a;
          if (prev?.ht_odds_b != null) row.ht_odds_b = prev.ht_odds_b;
          if (prev?.ht_odds_draw != null) row.ht_odds_draw = prev.ht_odds_draw;
        }

        const extraObj: Record<string, any> = {
          ...((prev?.extra_outcomes as Record<string, any>) ?? {}),
          ...((row.extra_outcomes as Record<string, any>) ?? {}),
        };

        // 4. Cricket single-record phase lifecycle: Pre-Match -> After-Toss -> After-1st-Innings
        if (isCricket) {
          const prevLife = (extraObj._cricket_lifecycle as Record<string, any>) ?? {};
          const clockLower = String(mInfo?.matchClock || "").toLowerCase();
          const wasSuspended = Boolean(prev?.is_suspended);
          const nowActive = !Boolean(row.is_suspended) && Number(row.side_a_odds ?? 0) > 1.01;

          const prematchSnap =
            prevLife.prematch ??
            (curStatus === "NS" && nowActive
              ? {
                  side_a: row.side_a_odds,
                  side_b: row.side_b_odds,
                  captured_at: nowIso,
                }
              : null);

          if (curStatus === "NS" && nowActive && !prevLife.after_toss && prematchSnap) {
            prematchSnap.side_a = row.side_a_odds;
            prematchSnap.side_b = row.side_b_odds;
            prematchSnap.captured_at = nowIso;
          }

          const tossTrigger =
            nowActive &&
            !prevLife.after_toss &&
            ((wasSuspended && (curStatus === "NS" || curStatus === "LIVE")) ||
              /toss|opt|bat|bowl|0\.[0-5]/.test(clockLower) ||
              (prev?.status === "NS" && curStatus === "LIVE"));

          const afterTossSnap = prevLife.after_toss
            ? prevLife.after_toss
            : tossTrigger
            ? {
                side_a: row.side_a_odds,
                side_b: row.side_b_odds,
                shift_a_pct:
                  prematchSnap?.side_a && row.side_a_odds
                    ? Number((((Number(row.side_a_odds) - Number(prematchSnap.side_a)) / Number(prematchSnap.side_a)) * 100).toFixed(2))
                    : 0,
                captured_at: nowIso,
              }
            : null;

          const inn1BreakTrigger =
            nowActive &&
            !prevLife.after_1st_inn &&
            (curStatus === "HT" ||
              /innings\s*break|2nd\s*inn|target|need\s+\d+/.test(clockLower) ||
              (wasSuspended && Number(mInfo?.homeScore ?? 0) + Number(mInfo?.awayScore ?? 0) >= 40));

          const after1stInnSnap = prevLife.after_1st_inn
            ? prevLife.after_1st_inn
            : inn1BreakTrigger
            ? {
                side_a: row.side_a_odds,
                side_b: row.side_b_odds,
                inn1_score: `${mInfo?.homeScore ?? 0}-${mInfo?.awayScore ?? 0}`,
                captured_at: nowIso,
              }
            : null;

          extraObj._cricket_lifecycle = {
            phase: after1stInnSnap ? "AFTER_1ST_INN" : afterTossSnap ? "AFTER_TOSS" : "PREMATCH",
            prematch: prematchSnap,
            after_toss: afterTossSnap,
            after_1st_inn: after1stInnSnap,
          };
        }

        // 5. Attach empirical Historical Odds Win % from settled DB matches
        const empStats = calcEmpiricalWinPct(String(row.market_type), Number(row.side_a_odds ?? 0) || null);
        if (empStats) {
          extraObj._historical_win_pct = empStats;
        }

        row.extra_outcomes = extraObj;
      }
    }

    for (const chunk of chunkArray(Array.from(pairedMarketMap.values()).slice(0, 300), 75)) {
      const { error } = await serverSupabase
        .from("match_markets")
        .upsert(chunk, { onConflict: "dafabet_market_id,period_id,market_scope,line" });
      if (error) {
        console.error("[ingest/sync] match_markets upsert error:", error.message);
        break;
      }
    }

    for (const chunk of chunkArray(Array.from(liveGroupedMap.values()).slice(0, 200), 75)) {
      const { error } = await serverSupabase.from("live_odds_ticks").insert(chunk);
      if (error) {
        console.warn("[ingest/sync] live_odds_ticks insert warning:", error.message);
        break;
      }
    }

    for (const chunk of chunkArray(Array.from(prematchMap.values()).slice(0, 150), 75)) {
      const { error } = await serverSupabase
        .from("prematch_totals")
        .upsert(chunk, { onConflict: "match_id,outcome_name,point", ignoreDuplicates: true });
      if (error) {
        console.error("[ingest/sync] prematch_totals upsert error:", error.message);
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    for (const chunk of chunkArray(Array.from(liveTickMap.values()).slice(0, 150), 75)) {
      const { error } = await serverSupabase.from("live_totals_ticks").insert(chunk);
      if (error) {
        console.error("[ingest/sync] live_totals_ticks insert error:", error.message);
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  let settledCount = 0;
  if (!upstreamUnhealthy) {
    for (const item of matches.filter((m) => m.status === "FT" || m.status === "AET" || m.status === "PEN" || m.status === "VOID")) {
      // Grade match_markets winning_side, winning_odds, and CLV% directly on completion
      try {
        const hScore = Number(item.homeScore ?? 0);
        const aScore = Number(item.awayScore ?? 0);
        const totalGoals = hScore + aScore;
        const { data: matchMkts } = await serverSupabase
          .from("match_markets")
          .select("id,market_type,line,side_a_odds,side_b_odds,draw_odds,opening_odds_a,opening_odds_b,opening_odds_draw,closing_odds_a,closing_odds_b,closing_odds_draw")
          .eq("canonical_match_id", String(item.id));

        for (const mm of matchMkts ?? []) {
          const mType = String(mm.market_type || "").toUpperCase();
          const lineVal = Number(mm.line ?? 0);
          let winSide: string | null = null;
          let winOdds: number | null = null;
          let openOdds: number | null = null;
          let closeOdds: number | null = null;

          if (
            mType === "MATCH_WINNER" ||
            mType === "HEAD_TO_HEAD_MATCH" ||
            mType.endsWith("_H2H_MATCH") ||
            mType.endsWith("_H2H_REGULAR") ||
            mType.endsWith("_WDW_REGULAR") ||
            mType === "1X2"
          ) {
            if (hScore > aScore) {
              winSide = "SIDE_A";
              winOdds = Number(mm.closing_odds_a ?? mm.side_a_odds ?? 0) || null;
              openOdds = Number(mm.opening_odds_a ?? 0) || null;
              closeOdds = Number(mm.closing_odds_a ?? 0) || null;
            } else if (aScore > hScore) {
              winSide = "SIDE_B";
              winOdds = Number(mm.closing_odds_b ?? mm.side_b_odds ?? 0) || null;
              openOdds = Number(mm.opening_odds_b ?? 0) || null;
              closeOdds = Number(mm.closing_odds_b ?? 0) || null;
            } else {
              winSide = "DRAW";
              winOdds = Number(mm.closing_odds_draw ?? mm.draw_odds ?? 0) || null;
              openOdds = Number(mm.opening_odds_draw ?? 0) || null;
              closeOdds = Number(mm.closing_odds_draw ?? 0) || null;
            }
          } else if (isOverUnderKey(mType) && lineVal > 0) {
            if (totalGoals > lineVal) {
              winSide = "OVER";
              winOdds = Number(mm.closing_odds_a ?? mm.side_a_odds ?? 0) || null;
              openOdds = Number(mm.opening_odds_a ?? 0) || null;
              closeOdds = Number(mm.closing_odds_a ?? 0) || null;
            } else if (totalGoals < lineVal) {
              winSide = "UNDER";
              winOdds = Number(mm.closing_odds_b ?? mm.side_b_odds ?? 0) || null;
              openOdds = Number(mm.opening_odds_b ?? 0) || null;
              closeOdds = Number(mm.closing_odds_b ?? 0) || null;
            } else {
              winSide = "PUSH";
              winOdds = 1.0;
            }
          }

          if (winSide) {
            const clvPct =
              openOdds && closeOdds && closeOdds > 1
                ? Number((((openOdds / closeOdds) - 1) * 100).toFixed(3))
                : null;
            await serverSupabase
              .from("match_markets")
              .update({
                status: String(item.status),
                winning_side: winSide,
                winning_odds: winOdds,
                clv_pct: clvPct,
                updated_at: nowIso,
              })
              .eq("id", mm.id);
          }
        }
      } catch (gradeErr) {
        console.warn("[ingest/sync] match_markets grading warning:", gradeErr);
      }

      try {
        const res = await settleCompletedMatch(
          {
            id: item.id,
            sport: item.sport.toLowerCase(),
            league: item.league,
            home_team: item.homeTeam,
            away_team: item.awayTeam,
            status: item.status,
            home_score: item.homeScore ?? 0,
            away_score: item.awayScore ?? 0,
            ht_home_score: item.htHomeScore ?? null,
            ht_away_score: item.htAwayScore ?? null,
          },
          item.resultSource || "sofascore"
        );
        if (res.settledMarkets > 0) {
          settledCount += 1;
          await archiveSettledMatchOdds(item.id, `${item.homeScore ?? 0}-${item.awayScore ?? 0}`);
        }
      } catch {
        // Ignore if optional settlement tables are not present
      }
    }
  }

  return NextResponse.json({
    ok: !upstreamUnhealthy,
    processed: matches.length,
    upserted: upsertedCount,
    settledMatches: settledCount,
    upstreamUnhealthy,
  });
}

export async function GET(req: any) {
  return POST(req);
}
