import { NextRequest, NextResponse } from "next/server";
import { serverSupabase } from "@/lib/sharedFeedStore";

/** POST: log ENTER signals once (first sight). GET: track record summary. */
export async function POST(req: NextRequest) {
  if (!serverSupabase) return NextResponse.json({ ok: false, error: "Supabase not configured" }, { status: 500 });
  const body = (await req.json().catch(() => null)) as { picks?: Record<string, unknown>[] } | null;
  const picks = Array.isArray(body?.picks) ? body!.picks!.slice(0, 50) : [];
  const rows = picks
    .filter((p) => p && p.match_id && (p.side === "Over" || p.side === "Under") && Number.isFinite(Number(p.point)) && Number(p.odds) > 1.01)
    .map((p) => ({
      match_id: String(p.match_id).slice(0, 80),
      sport: String(p.sport ?? "").slice(0, 40),
      league: String(p.league ?? "").slice(0, 120),
      home_team: String(p.home_team ?? "").slice(0, 120),
      away_team: String(p.away_team ?? "").slice(0, 120),
      side: p.side as string,
      point: Number(p.point),
      label: String(p.label ?? "").slice(0, 40),
      odds_at_signal: Number(p.odds),
      prob_pct: p.prob_pct === null || p.prob_pct === undefined ? null : Number(p.prob_pct),
      edge_pts: p.edge_pts === null || p.edge_pts === undefined ? null : Number(p.edge_pts),
      minute: p.minute === null || p.minute === undefined ? null : Number(p.minute),
      goals_at_signal: p.goals === null || p.goals === undefined ? null : Number(p.goals),
    }));
  if (rows.length === 0) return NextResponse.json({ ok: true, logged: 0 });
  const { error } = await serverSupabase
    .from("in_play_prediction_log")
    .upsert(rows, { onConflict: "match_id,side,point", ignoreDuplicates: true });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, logged: rows.length });
}

export async function GET() {
  if (!serverSupabase) return NextResponse.json({ logged: 0, graded: 0, wins: 0, hitRatePct: null });
  const { data, error } = await serverSupabase.from("v_in_play_track_record").select("*").limit(1);
  if (error || !data || data.length === 0) return NextResponse.json({ logged: 0, graded: 0, wins: 0, hitRatePct: null });
  const r = data[0] as { logged: number; graded: number; wins: number; hit_rate_pct: number | null };
  return NextResponse.json({ logged: r.logged, graded: r.graded, wins: r.wins, hitRatePct: r.hit_rate_pct });
}