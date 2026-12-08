import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

function getServerSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function GET() {
  try {
    const supabase = getServerSupabase();

    const { data: liveRows, error: liveErr } = await supabase
      .from("matches")
      .select("id, sport, league, home_team, away_team, status, home_score, away_score, updated_at")
      .eq("status", "LIVE")
      .order("updated_at", { ascending: false })
      .limit(600);

    if (liveErr) {
      return NextResponse.json({ ok: false, error: liveErr.message }, { status: 500 });
    }

    const { data: tickRows } = await supabase
      .from("live_odds_ticks").select("*")
      .limit(1000);

    return NextResponse.json({
      ok: true,
      matches: liveRows ?? [],
      ticks: tickRows ?? [],
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 }
    );
  }
}