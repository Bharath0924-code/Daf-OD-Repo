import { NextRequest, NextResponse } from "next/server";
import { isSrlMatch } from "@/lib/srlFilter";
import { computeNoVigProb } from "@/lib/predictionEngine";
import { archiveSettledMatchOdds, settleCompletedMatch } from "@/lib/settlementEngine";
import { serverSupabase } from "@/lib/sharedFeedStore";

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
  const FULL_MATCH_TOTAL_KEYS = new Set([
    "TOTALS",
    "OU_1.5",
    "OU_2.5",
    "OU_3.5",
    "TOTAL_POINTS",
    "TOTAL_GAMES",
    "1ST_INN_TOTAL_RUNS",
  ]);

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
    const liveMarketTicks: Record<string, unknown>[] = [];

    for (const item of matches) {
      if (!item.markets || item.markets.length === 0) continue;
      const sport = item.sport.toLowerCase();
      for (const m of item.markets) {
        const lineVal = typeof m.line === "number" && Number.isFinite(m.line) ? m.line : 0;
        const mKey = String(m.marketKey || "MATCH_WINNER").toUpperCase();

        if (item.status === "NS") {
          const groupKey = `${item.id}|${mKey}|${lineVal}`;
          const existingRow = pairedMarketMap.get(groupKey);
          const prevOutcomes = ((existingRow?.extra_outcomes as Record<string, number>) ?? {});
          const nextOutcomes: Record<string, number> = { ...prevOutcomes, [String(m.selection)]: Number(m.odds) };

          let sideALabel = (existingRow?.side_a_label as string | null) ?? null;
          let sideAOdds = (existingRow?.side_a_odds as number | null) ?? null;
          let sideBLabel = (existingRow?.side_b_label as string | null) ?? null;
          let sideBOdds = (existingRow?.side_b_odds as number | null) ?? null;
          let drawLabel = (existingRow?.draw_label as string | null) ?? null;
          let drawOdds = (existingRow?.draw_odds as number | null) ?? null;

          const selLower = String(m.selection || "").trim().toLowerCase();
          const oddsNum = Number(m.odds);
          if (selLower === "draw" || selLower === "x") {
            drawLabel = String(m.selection);
            drawOdds = oddsNum;
          } else if (!sideALabel || sideALabel === String(m.selection)) {
            sideALabel = String(m.selection);
            sideAOdds = oddsNum;
          } else if (!sideBLabel || sideBLabel === String(m.selection)) {
            sideBLabel = String(m.selection);
            sideBOdds = oddsNum;
          }

          pairedMarketMap.set(groupKey, {
            canonical_match_id: String(item.id),
            dafabet_market_id: String((m as { marketId?: string }).marketId || `${item.id}:${mKey}:${lineVal}`),
            period_id: Number((m as { periodId?: number }).periodId ?? 0),
            market_type: mKey,
            market_scope: String((m as { marketScope?: string }).marketScope || "FULL_TIME"),
            line: lineVal,
            status: String(item.status),
            side_a_label: sideALabel,
            side_a_odds: sideAOdds,
            side_b_label: sideBLabel,
            side_b_odds: sideBOdds,
            draw_label: drawLabel,
            draw_odds: drawOdds,
            extra_outcomes: nextOutcomes,
            is_suspended: Boolean(m.isSuspended),
            seen_count: Number(existingRow?.seen_count ?? 0) + 1,
            last_seen_at: nowIso,
            updated_at: nowIso,
          });
        } else if (item.status === "LIVE" || item.status === "HT") {
          liveMarketTicks.push({
            match_id: item.id,
            sport,
            market_key: mKey,
            line: lineVal,
            outcomes: { [m.selection]: m.odds },
            is_suspended: Boolean(m.isSuspended),
            match_clock: item.matchClock ?? null,
            home_score: item.homeScore ?? 0,
            away_score: item.awayScore ?? 0,
            captured_at: nowIso,
          });
        }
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

    for (const chunk of chunkArray(liveMarketTicks.slice(0, 200), 75)) {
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


  return NextResponse.json({
    ok: !upstreamUnhealthy,
    processed: matches.length,
    upserted: upsertedCount,
    settledMatches: settledCount,
    upstreamUnhealthy,
  });
}
}

export async function GET(req: any) {
  return POST(req);
}
