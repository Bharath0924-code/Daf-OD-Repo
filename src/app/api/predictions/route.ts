import { NextRequest, NextResponse } from "next/server";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

function getServerSupabase(): SupabaseClient<any> | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

function normalizeSportAndLeague(rawSport: string): { sport: string; league: string } {
  const s = rawSport.trim();
  const lower = s.toLowerCase();

  const known = [
    "football",
    "cricket",
    "tennis",
    "basketball",
    "table_tennis",
    "volleyball",
    "badminton",
    "ice_hockey",
    "esports",
  ];
  if (known.includes(lower)) {
    return { sport: lower, league: s.toUpperCase() };
  }

  const cleanedLeague = s.replace(/^\[LIVE\]\s*/i, "").replace(/^\[[A-Z_]+\]\s*/i, "").trim();

  if (lower.includes("[cricket]")) return { sport: "cricket", league: cleanedLeague };
  if (lower.includes("[tennis]")) return { sport: "tennis", league: cleanedLeague };
  if (lower.includes("[basketball]")) return { sport: "basketball", league: cleanedLeague };
  if (lower.includes("[table_tennis]") || lower.includes("table tennis")) {
    return { sport: "table_tennis", league: cleanedLeague };
  }
  if (lower.includes("[volleyball]")) return { sport: "volleyball", league: cleanedLeague };
  if (lower.includes("[badminton]")) return { sport: "badminton", league: cleanedLeague };
  if (lower.includes("[ice_hockey]") || lower.includes("ice hockey")) {
    return { sport: "ice_hockey", league: cleanedLeague };
  }
  if (lower.includes("[esports]")) return { sport: "esports", league: cleanedLeague };

  return { sport: "football", league: cleanedLeague || "FOOTBALL" };
}

function classifyMarket(
  outcomeNorm: string,
  roundedPt: number,
  sport: string
): {
  groupKey: string;
  marketKey: string;
  marketType: string;
  side: "A" | "B";
  labelA: string;
  labelB: string;
  line: number | null;
} | null {
  if (outcomeNorm === "home" || outcomeNorm === "away") {
    return {
      groupKey: `TWO_WAY|0`,
      marketKey: "MATCH_WINNER",
      marketType: "TWO_WAY_WINNER",
      side: outcomeNorm === "home" ? "A" : "B",
      labelA: "HOME WIN",
      labelB: "AWAY WIN",
      line: null,
    };
  }

  if (outcomeNorm === "yes" || outcomeNorm === "no") {
    return {
      groupKey: `BTTS|0`,
      marketKey: "BTTS",
      marketType: "BTTS",
      side: outcomeNorm === "yes" ? "A" : "B",
      labelA: "BTTS YES",
      labelB: "BTTS NO",
      line: null,
    };
  }

  if (
    outcomeNorm === "over" ||
    outcomeNorm === "match over" ||
    outcomeNorm === "under" ||
    outcomeNorm === "match under"
  ) {
    const isOver = outcomeNorm === "over" || outcomeNorm === "match over";
    const mType =
      sport === "football" && Math.abs(roundedPt - 2.5) < 0.05
        ? "TOTAL_GOALS_2_5"
        : sport === "football" && Math.abs(roundedPt - 1.5) < 0.05
        ? "TOTAL_GOALS_1_5"
        : sport === "football" && Math.abs(roundedPt - 3.5) < 0.05
        ? "TOTAL_GOALS_3_5"
        : `TOTALS_${roundedPt}`;

    return {
      groupKey: `TOTALS|${roundedPt}`,
      marketKey: `TOTALS (${roundedPt})`,
      marketType: mType,
      side: isOver ? "A" : "B",
      labelA: `OVER ${roundedPt}`,
      labelB: `UNDER ${roundedPt}`,
      line: roundedPt,
    };
  }

  return null;
}

async function computeAllSportMarkets(
  supabase: SupabaseClient<any>,
  minSamples: number,
  minEdge: number
): Promise<Record<string, unknown>[]> {
  const nowMs = Date.now();
  const [{ data: rawUpcoming, error: upErr }, { data: rawSettled }] = await Promise.all([
    supabase
      .from("prematch_totals")
      .select("match_id,sport,home_team,away_team,commence_time,outcome_name,point,odds,fetched_at")
      .order("fetched_at", { ascending: true })
      .limit(5000),
    supabase
      .from("ml_markets_dataset")
      .select("match_id,market_type,winning_side,winning_odds")
      .limit(5000),
  ]);

  const upcomingRows = (Array.isArray(rawUpcoming) ? rawUpcoming : []) as Record<string, unknown>[];
  if (upErr || upcomingRows.length === 0) {
    return [];
  }

  const settledList = (Array.isArray(rawSettled) ? rawSettled : []) as Record<string, unknown>[];
  const priorByType = new Map<string, { n: number; priorA: number }>();

  for (const r of settledList) {
    const mtype = String(r.market_type ?? "");
    const side = String(r.winning_side ?? "").toUpperCase();
    if (!mtype || (side !== "SIDE_A" && side !== "SIDE_B")) continue;
    const prev = priorByType.get(mtype) ?? { n: 0, priorA: 0 };
    prev.n += 1;
    if (side === "SIDE_A") prev.priorA += 1;
    priorByType.set(mtype, prev);
  }

  const grouped = new Map<
    string,
    {
      match_id: string;
      sport: string;
      league: string;
      home_team: string;
      away_team: string;
      kickoff_at: string;
      marketKey: string;
      marketType: string;
      labelA: string;
      labelB: string;
      line: number | null;
      sideAOdds: number | null;
      sideBOdds: number | null;
    }
  >();

  for (const row of upcomingRows) {
    const rawSport = String(row.sport ?? "").trim();
    if (!rawSport) continue;
    const { sport, league } = normalizeSportAndLeague(rawSport);

    const rawKickoff = String(row.commence_time ?? "").trim();
    const kickoffMs = rawKickoff ? new Date(rawKickoff).getTime() : NaN;
    if (Number.isFinite(kickoffMs) && kickoffMs <= nowMs - 24 * 3600 * 1000) continue;

    const pt = Number(row.point ?? 0);
    const roundedPt = Math.round(pt * 100) / 100;
    const outcomeNorm = String(row.outcome_name ?? "").toLowerCase().trim();
    const odds = Number(row.odds ?? 0);
    if (!Number.isFinite(odds) || odds <= 1.0) continue;

    const spec = classifyMarket(outcomeNorm, roundedPt, sport);
    if (!spec) continue;

    const matchId = String(row.match_id ?? "");
    const mapKey = `${matchId}|${spec.groupKey}`;

    const entry = grouped.get(mapKey) ?? {
      match_id: matchId,
      sport,
      league,
      home_team: String(row.home_team ?? "Home"),
      away_team: String(row.away_team ?? "Away"),
      kickoff_at: Number.isFinite(kickoffMs) ? new Date(kickoffMs).toISOString() : new Date(nowMs).toISOString(),
      marketKey: spec.marketKey,
      marketType: spec.marketType,
      labelA: spec.labelA,
      labelB: spec.labelB,
      line: spec.line,
      sideAOdds: null,
      sideBOdds: null,
    };

    if (spec.side === "A") {
      entry.sideAOdds = odds;
    } else {
      entry.sideBOdds = odds;
    }

    grouped.set(mapKey, entry);
  }

  const results: Record<string, unknown>[] = [];

  for (const g of grouped.values()) {
    const oa = g.sideAOdds;
    const ob = g.sideBOdds;
    if (!oa && !ob) continue;

    const stats = priorByType.get(g.marketType);
    const nSettled = stats?.n ?? 0;
    if (nSettled < minSamples) continue;

    const priorA =
      !stats || stats.n === 0 ? 0.5 : 0.5 * 0.5 + 0.5 * (stats.priorA / stats.n);
    const sampleWeight = Math.min(0.35, nSettled / 120.0);

    let selection: string;
    let takenOdds: number;
    let modelProb: number;
    let ev: number;

    if (oa && ob) {
      const invSum = 1 / oa + 1 / ob;
      const fairA = 1 / oa / invSum;
      const fairB = 1 / ob / invSum;

      const modelA = (1 - sampleWeight) * fairA + sampleWeight * priorA;
      const modelB = 1 - modelA;

      const evA = modelA * oa - 1;
      const evB = modelB * ob - 1;

      if (evA >= evB) {
        selection = g.labelA;
        takenOdds = oa;
        modelProb = modelA;
        ev = evA;
      } else {
        selection = g.labelB;
        takenOdds = ob;
        modelProb = modelB;
        ev = evB;
      }
    } else if (oa) {
      selection = g.labelA;
      takenOdds = oa;
      modelProb = 1 / oa;
      ev = 0;
    } else {
      selection = g.labelB;
      takenOdds = ob!;
      modelProb = 1 / ob!;
      ev = 0;
    }

    if (ev < minEdge) continue;

    results.push({
      match_id: g.match_id,
      sport: g.sport,
      league: g.league,
      home_team: g.home_team,
      away_team: g.away_team,
      kickoff_at: g.kickoff_at,
      market_key: g.marketKey,
      line: g.line,
      selection,
      current_odds: Number(takenOdds.toFixed(2)),
      implied_prob: Number((1 / takenOdds).toFixed(4)),
      historical_win_rate: Number(modelProb.toFixed(4)),
      expected_value: Number(ev.toFixed(4)),
      sample_size: nSettled,
    });
  }

  results.sort((a, b) => Number(b.expected_value ?? 0) - Number(a.expected_value ?? 0));
  return results;
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);

    const rawSamples = searchParams.get("minSamples");
    const parsedSamples = rawSamples !== null ? Number(rawSamples) : 0;
    const minSamples = Number.isFinite(parsedSamples) ? Math.max(0, Math.floor(parsedSamples)) : 0;

    const rawEdge = searchParams.get("minEdge");
    const parsedEdge = rawEdge !== null ? Number(rawEdge) : -1;
    const minEdge = Number.isFinite(parsedEdge) ? parsedEdge : -1;

    const sport = (searchParams.get("sport") || "all").toLowerCase();
    const sourceMode = (searchParams.get("source") || "all").toLowerCase();

    const supabase = getServerSupabase();
    if (!supabase) {
      return NextResponse.json({
        ok: true,
        params: { minSamples, minEdge, sport, source: sourceMode },
        count: 0,
        predictions: [],
      });
    }

    let combined: Record<string, unknown>[] = [];

    if (sourceMode !== "multi") {
      const { data, error } = await supabase.rpc("get_value_predictions", {
        p_min_samples: minSamples,
        p_min_edge: minEdge,
      });
      if (!error && Array.isArray(data)) {
        combined = [...(data as Record<string, unknown>[])];
      }
    }

    if (sourceMode === "multi" || sourceMode === "all" || combined.length === 0) {
      const multiRows = await computeAllSportMarkets(supabase, minSamples, minEdge);
      const seen = new Set(
        combined.map(
          (r) => `${r.match_id ?? ""}|${r.market_key ?? ""}|${r.selection ?? ""}`
        )
      );
      for (const m of multiRows) {
        const k = `${m.match_id ?? ""}|${m.market_key ?? ""}|${m.selection ?? ""}`;
        if (!seen.has(k)) {
          seen.add(k);
          combined.push(m);
        }
      }
    }

    const filtered =
      sport === "all"
        ? combined
        : combined.filter((r) => String(r.sport || "").toLowerCase() === sport);

    return NextResponse.json({
      ok: true,
      params: { minSamples, minEdge, sport, source: sourceMode },
      count: filtered.length,
      predictions: filtered,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
