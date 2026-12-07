import { isSrlMatch } from "@/lib/srlFilter";
﻿import { NextRequest, NextResponse } from "next/server";
import { computeNoVigProb } from "@/lib/predictionEngine";
import { ensurePreMatchBaseline, upsertPreMatchOdds } from "@/lib/preMatchOddsStore";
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

  const body = (await req.json()) as { matches?: IngestMatchPayload[] };
  const matches = body.matches ?? [];
  if (matches.length === 0) {
    return NextResponse.json({ ok: true, processed: 0 });
  }

  const nowIso = new Date().toISOString();
  let settledCount = 0;

  for (const item of matches) {
    if (isSrlMatch(item)) continue;
{
    if (isSrlMatch(item)) continue;
    const sport = item.sport.toLowerCase();

    // 1. Upsert canonical match row
    await serverSupabase.from("matches").upsert(
      {
        id: item.id,
        sport,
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
        dafabet_event_id: item.dafabetEventId ?? null,
        sofascore_event_id: item.sofascoreEventId ?? null,
        espn_event_id: item.espnEventId ?? null,
        last_odds_at: item.markets && item.markets.length > 0 ? nowIso : undefined,
        last_score_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: "id" }
    );

    // 2. Store pre-match baseline (when NS) & live odds ticks (when NS or LIVE/HT)
    if (item.markets && item.markets.length > 0) {
      if (item.status === "NS") {
        await upsertPreMatchOdds(
          item.markets.map((m) => ({
            matchId: item.id,
            sport,
            marketKey: m.marketKey,
            selection: m.selection,
            line: m.line ?? null,
            odds: m.odds,
            siblingOdds: m.siblingOdds,
            kickoffAt: item.kickoffAt,
            matchStatus: item.status,
          }))
        );
      } else if (item.status === "LIVE" || item.status === "HT" || item.status === "FT" || item.status === "AET" || item.status === "PEN" || item.status === "VOID") {
        await ensurePreMatchBaseline(
          item.markets.map((m) => ({
            matchId: item.id,
            sport,
            marketKey: m.marketKey,
            selection: m.selection,
            line: m.line ?? null,
            odds: m.odds,
            siblingOdds: m.siblingOdds,
            kickoffAt: item.kickoffAt,
            matchStatus: item.status,
          }))
        );
      }

      if (item.status === "NS" || item.status === "LIVE" || item.status === "HT") {
        const tickRows = item.markets.map((m) => ({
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
        }));

        await serverSupabase.from("live_odds_ticks").insert(tickRows);
      }
    }

    // 3. Automatically grade and store settled winning markets when match hits FT
    if (item.status === "FT" || item.status === "AET" || item.status === "PEN" || item.status === "VOID") {
      const res = await settleCompletedMatch(
        {
          id: item.id,
          sport,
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
    }
  }

  return NextResponse.json({
    ok: true,
    processed: matches.length,
    settledMatches: settledCount,
  });
}
}
