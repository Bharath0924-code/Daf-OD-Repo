import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("Missing Supabase environment variables");
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function GET() {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("graded_paper_bets")
      .select("*")
      .order("kickoff_at", { ascending: false })
      .limit(100);

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    const bets = data ?? [];
    const settled = bets.filter((b) => b.bet_result === "WON" || b.bet_result === "LOST");
    const won = settled.filter((b) => b.bet_result === "WON").length;
    const totalProfit = settled.reduce((acc, b) => acc + Number(b.profit_units || 0), 0);
    const totalStaked = settled.reduce((acc, b) => acc + Number(b.stake_units || 0), 0);
    const roiPct = totalStaked > 0 ? (totalProfit / totalStaked) * 100 : 0;

    return NextResponse.json({
      ok: true,
      summary: {
        totalTracked: bets.length,
        settledCount: settled.length,
        wonCount: won,
        lostCount: settled.length - won,
        profitUnits: Number(totalProfit.toFixed(2)),
        roiPct: Number(roiPct.toFixed(2)),
      },
      bets,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const supabase = getSupabaseAdmin();

    const row = {
      match_id: String(body.match_id),
      sport: String(body.sport),
      league: String(body.league),
      home_team: String(body.home_team),
      away_team: String(body.away_team),
      kickoff_at: String(body.kickoff_at),
      market_key: String(body.market_key),
      line: body.line !== null && body.line !== undefined ? Number(body.line) : null,
      selection: String(body.selection),
      taken_odds: Number(body.current_odds),
      implied_prob: Number(body.implied_prob),
      historical_win_rate: Number(body.historical_win_rate),
      expected_value: Number(body.expected_value),
      sample_size: Number(body.sample_size),
      stake_units: Number(body.stake_units ?? 1.0),
    };

    const { error } = await supabase
      .from("paper_bets")
      .upsert(row, { onConflict: "match_id,market_key,line,selection" });

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}