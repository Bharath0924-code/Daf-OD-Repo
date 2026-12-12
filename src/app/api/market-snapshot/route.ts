import { connection, NextResponse } from "next/server";
import { serverSupabase } from "@/lib/sharedFeedStore";

const SNAPSHOT_TTL_MS = 15_000;
const SLOW_TTL_MS = 180_000;

let snapshotCache: { at: number; body: any } | null = null;
let slowCache: {
  at: number;
  resultRows: { data: any[]; error: any };
  gradedRows: { data: any[]; error: any };
} | null = null;

async function fetchPaged(
  queryFn: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>,
  pageSize: number,
  maxRows: number
) {
  const rows: any[] = [];
  let from = 0;
  while (from < maxRows) {
    const to = Math.min(from + pageSize - 1, maxRows - 1);
    const { data, error } = await queryFn(from, to);
    if (error) return { data: rows, error };
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return { data: rows, error: null };
}

export async function GET() {
  await connection();
  if (!serverSupabase) {
    return NextResponse.json(
      { ok: false, error: "Server Supabase not configured" },
      { status: 500 }
    );
  }

  const now = Date.now();
  if (snapshotCache && now - snapshotCache.at < SNAPSHOT_TTL_MS) {
    return NextResponse.json(snapshotCache.body, {
      headers: {
        "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30",
        "X-Snapshot-Cache": "HIT",
      },
    });
  }

  const useSlow = slowCache && now - slowCache.at < SLOW_TTL_MS;

  const [tickRows, resultRows, gradedRows, liveTickRows, livePredRows] = await Promise.all([
    fetchPaged(
      (from, to) =>
        serverSupabase!
          .from("prematch_totals")
          .select(
            "match_id,sport,home_team,away_team,commence_time,bookmaker,outcome_name,point,odds,fetched_at"
          )
          .eq("bookmaker", "Dafabet")
          .order("fetched_at", { ascending: false })
          .range(from, to),
      400,
      400
    ),
    useSlow
      ? Promise.resolve(slowCache!.resultRows)
      : serverSupabase
          .from("prematch_results")
          .select("match_id,home_goals,away_goals,total_goals")
          .limit(1000)
          .then((r) => ({ data: r.data ?? [], error: r.error })),
    useSlow
      ? Promise.resolve(slowCache!.gradedRows)
      : (async () => {
          const extended = await serverSupabase!
            .from("graded_line_outcomes")
            .select(
              "match_id,outcome_name,point,float_move_pct,grade_status,is_winner,winning_odds,open_odds,closing_odds"
            )
            .limit(1500);
          if (!extended.error) return { data: extended.data ?? [], error: null };
          const fallback = await serverSupabase!
            .from("graded_line_outcomes")
            .select("match_id,outcome_name,point,float_move_pct,grade_status,is_winner,winning_odds")
            .limit(1500);
          return { data: fallback.data ?? [], error: fallback.error };
        })(),
    fetchPaged(
      (from, to) =>
        serverSupabase!
          .from("live_totals_ticks")
          .select(
            "match_id,sport,home_team,away_team,commence_time,match_minute,current_home_goals,current_away_goals,bookmaker,outcome_name,point,odds,fetched_at"
          )
          .order("fetched_at", { ascending: false })
          .range(from, to),
      300,
      300
    ),
    fetchPaged(
      (from, to) =>
        serverSupabase!
          .from("live_predictions")
          .select(
            "match_id,point,outcome_name,predicted_win_pct,fair_odds,edge_pct,prematch_move_pct,signal_tag,updated_at"
          )
          .order("updated_at", { ascending: false })
          .range(from, to),
      500,
      500
    ),
  ]);

  if (!useSlow) {
    slowCache = {
      at: Date.now(),
      resultRows,
      gradedRows,
    };
  }

  const body = {
    ok: true,
    tickRows,
    resultRows,
    gradedRows,
    liveTickRows,
    livePredRows,
  };

  snapshotCache = { at: Date.now(), body };

  return NextResponse.json(body, {
    headers: {
      "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30",
      "X-Snapshot-Cache": "MISS",
    },
  });
}