import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";


function getServerSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  return createClient(url, key, { auth: { persistSession: false } });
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

    const supabase = getServerSupabase();
    const { data, error } = await supabase.rpc("get_value_predictions", {
      p_min_samples: minSamples,
      p_min_edge: minEdge,
    });

    if (error) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 500 }
      );
    }

    const rows = Array.isArray(data) ? data : [];
    const filtered =
      sport === "all"
        ? rows
        : rows.filter(
            (r) => String(r.sport || "").toLowerCase() === sport
          );

    return NextResponse.json({
      ok: true,
      params: { minSamples, minEdge, sport },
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