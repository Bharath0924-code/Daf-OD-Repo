import { connection, NextResponse } from "next/server";
import { serverSupabase } from "@/lib/sharedFeedStore";

const SNAPSHOT_TTL_MS = 15_000;
const SLOW_TTL_MS = 180_000;

type QueryResult = { data: any[]; error: any };

let snapshotCache: { at: number; body: any } | null = null;
let inflightSnapshot: Promise<any> | null = null;
let slowCache: {
  at: number;
  resultRows: QueryResult;
  gradedRows: QueryResult;
} | null = null;

async function fetchPaged(
  queryFn: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>,
  pageSize: number,
  maxRows: number
): Promise<QueryResult> {
  const rows: any[] = [];
  let from = 0;
  while (from < maxRows) {
    const to = Math.min(from + pageSize - 1, maxRows - 1);
    const { data, error } = await queryFn(from, to);
    if (error) {
      return { data: rows, error: error.message || String(error) };
    }
    if (!Array.isArray(data) || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return { data: rows, error: null };
}

async function buildSnapshot() {
  const now = Date.now();
  const useSlow = Boolean(slowCache && now - slowCache.at < SLOW_TTL_MS);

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
      500,
      1500
    ),
    useSlow && slowCache
      ? Promise.resolve(slowCache.resultRows)
      : serverSupabase!
          .from("prematch_results")
          .select("match_id,home_goals,away_goals,total_goals")
          .limit(1000)
          .then((r) => ({
            data: Array.isArray(r.data) ? r.data : [],
            error: r.error ? r.error.message || String(r.error) : null,
          })),
    useSlow && slowCache
      ? Promise.resolve(slowCache.gradedRows)
      : (async (): Promise<QueryResult> => {
          const extended = await serverSupabase!
            .from("graded_line_outcomes")
            .select(
              "match_id,outcome_name,point,float_move_pct,grade_status,is_winner,winning_odds,open_odds,closing_odds"
            )
            .limit(1500);
          if (!extended.error) {
            return {
              data: Array.isArray(extended.data) ? extended.data : [],
              error: null,
            };
          }
          const fallback = await serverSupabase!
            .from("graded_line_outcomes")
            .select(
              "match_id,outcome_name,point,float_move_pct,grade_status,is_winner,winning_odds"
            )
            .limit(1500);
          return {
            data: Array.isArray(fallback.data) ? fallback.data : [],
            error: fallback.error ? fallback.error.message || String(fallback.error) : null,
          };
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
      600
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

  return {
    ok: true,
    cachedAt: new Date().toISOString(),
    tickRows,
    resultRows,
    gradedRows,
    liveTickRows,
    livePredRows,
  };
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

  try {
    if (!inflightSnapshot) {
      inflightSnapshot = buildSnapshot().finally(() => {
        inflightSnapshot = null;
      });
    }
    const body = await inflightSnapshot;
    snapshotCache = { at: Date.now(), body };

    return NextResponse.json(body, {
      headers: {
        "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30",
        "X-Snapshot-Cache": "MISS",
      },
    });
  } catch (err: any) {
    if (snapshotCache?.body) {
      return NextResponse.json(snapshotCache.body, {
        headers: {
          "Cache-Control": "public, s-maxage=15, stale-while-revalidate=30",
          "X-Snapshot-Cache": "STALE-FALLBACK",
        },
      });
    }
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to load market snapshot" },
      { status: 500 }
    );
  }
}