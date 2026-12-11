import { NextResponse } from "next/server";

import { createClient, SupabaseClient } from "@supabase/supabase-js";

function getServerSupabase(): SupabaseClient<any> | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

let _inPlayCache: { ts: number; body: unknown } | null = null;
const IN_PLAY_TTL_MS = 10_000;

export async function GET() {
  if (_inPlayCache && Date.now() - _inPlayCache.ts < IN_PLAY_TTL_MS) {
    return NextResponse.json(_inPlayCache.body, {
      headers: { "Cache-Control": "public, s-maxage=10, stale-while-revalidate=20" },
    });
  }
  try {
    const supabase = getServerSupabase();
    if (!supabase) {
      return NextResponse.json({ ok: true, matches: [], ticks: [] });
    }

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
      .from("live_odds_ticks")
      .select("*")
      .limit(1000);

    let ticks = Array.isArray(tickRows) ? tickRows : [];
    if (ticks.length === 0) {
      const { data: fallbackTicks } = await supabase
        .from("live_totals_ticks")
        .select("*")
        .order("fetched_at", { ascending: false })
        .limit(1000);
      if (Array.isArray(fallbackTicks)) ticks = fallbackTicks;
    }

    const payload = {
      ok: true,
      matches: liveRows ?? [],
      ticks,
    };
    _inPlayCache = { ts: Date.now(), body: payload };

    return NextResponse.json(payload, {
      headers: { "Cache-Control": "public, s-maxage=10, stale-while-revalidate=20" },
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 }
    );
  }
}
