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
  for (const item of rawMatches) {
    if (!item?.id || isSrlMatch(item)) continue;
    const key = item.dafabetEventId ? `ev_${item.dafabetEventId}` : item.id;
    const prev = dedupedByEvent.get(key);
    if (!prev || (item.markets?.length ?? 0) >= (prev.markets?.length ?? 0)) {
      dedupedByEvent.set(key, item);
    }
  }

  const matches = Array.from(dedupedByEvent.values());
  const nowIso = new Date().toISOString();

  const withEventId = matches
    .filter((item) => Boolean(item.dafabetEventId))
    .map((item) => ({
      id: item.id,
      sport: item.sport.toLowerCase(),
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
      dafabet_event_id: item.dafabetEventId,
      sofascore_event_id: item.sofascoreEventId ?? null,
      espn_event_id: item.espnEventId ?? null,
      last_odds_at: item.markets && item.markets.length > 0 ? nowIso : undefined,
      last_score_at: nowIso,
      updated_at: nowIso,
    }));

  const withoutEventId = matches
    .filter((item) => !item.dafabetEventId)
    .map((item) => ({
      id: item.id,
      sport: item.sport.toLowerCase(),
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
      dafabet_event_id: null,
      sofascore_event_id: item.sofascoreEventId ?? null,
      espn_event_id: item.espnEventId ?? null,
      last_odds_at: item.markets && item.markets.length > 0 ? nowIso : undefined,
      last_score_at: nowIso,
      updated_at: nowIso,
    }));

  let upstreamUnhealthy = false;
  let upsertedCount = 0;

  for (const chunk of chunkArray(withEventId, 15)) {
    const { error } = await serverSupabase
      .from("matches")
      .upsert(chunk, { onConflict: "dafabet_event_id" });
    if (error) {
      console.error("[ingest/sync] batch event upsert error:", error.message);
      if (isUpstreamDisconnect(error.message)) {
        upstreamUnhealthy = true;
        await new Promise((r) => setTimeout(r, 1500));
        break;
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
      } else {
        upsertedCount += chunk.length;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  if (!upstreamUnhealthy) {
    const liveTickRows: Record<string, unknown>[] = [];
    for (const item of matches) {
      if (!item.markets || item.markets.length === 0) continue;
      if (item.status === "LIVE" || item.status === "HT") {
        const sport = item.sport.toLowerCase();
        for (const m of item.markets.slice(0, 8)) {
          liveTickRows.push({
            match_id: item.id,
            sport,
            market_key: m.marketKey,
            selection: m.selection,
            line: m.line ?? null,
            live_odds: m.odds,
            no_vig_prob: computeNoVigProb(m.odds, m.siblingOdds),
            is_suspended: Boolean(m.isSuspended),
            match_clock: item.matchClock ?? null,
            score_snapshot: `${item.homeScore ?? 0}-${item.awayScore ?? 0}`,
            recorded_at: nowIso,
          });
        }
      }
    }

    for (const chunk of chunkArray(liveTickRows.slice(0, 150), 75)) {
      const { error } = await serverSupabase.from("live_odds_ticks").insert(chunk);
      if (error) break;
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
  }

  return NextResponse.json({
    ok: !upstreamUnhealthy,
    processed: matches.length,
    upserted: upsertedCount,
    settledMatches: settledCount,
    upstreamUnhealthy,
  });
}
