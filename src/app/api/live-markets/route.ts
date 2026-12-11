import { NextResponse } from "next/server";
import { serverSupabase } from "@/lib/sharedFeedStore";
import { isSrlMatch } from "@/lib/srlFilter";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!serverSupabase) {
    return NextResponse.json(
      { ok: false, error: "Server Supabase not configured", matches: [], markets: [] },
      { status: 500 }
    );
  }

  const cutoffIso = new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString();
  const [matchesRes, marketsRes] = await Promise.all([
    serverSupabase
      .from("matches")
      .select(
        "id,canonical_match_id,sport,league,home_team,away_team,kickoff_at,status,match_clock,home_score,away_score,updated_at"
      )
      .gte("updated_at", cutoffIso)
      .order("updated_at", { ascending: false })
      .limit(3000),
    serverSupabase
      .from("match_markets")
      .select("*")
      .gte("updated_at", cutoffIso)
      .order("updated_at", { ascending: false })
      .limit(5000),
  ]);

  const matches = ((matchesRes.data as Array<Record<string, unknown>>) ?? []).filter(
    (m) =>
      !isSrlMatch({
        sport: String(m.sport ?? ""),
        league: String(m.league ?? ""),
        homeTeam: String(m.home_team ?? ""),
        awayTeam: String(m.away_team ?? ""),
      })
  );
  const markets = (marketsRes.data as Array<Record<string, unknown>>) ?? [];

  return NextResponse.json({
    ok: true,
    matches,
    markets,
  });
}
