import { NextResponse } from "next/server";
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

    // Auto-settle any stale LIVE matches on status check
    const { data: newlySettled } = await supabase.rpc("settle_stale_live_matches");

    const [liveRes, nsRes, ftRes, latestUpdateRes] = await Promise.all([
      supabase.from("matches").select("id", { count: "exact", head: true }).in("status", ["LIVE", "HT"]),
      supabase.from("matches").select("id", { count: "exact", head: true }).eq("status", "NS"),
      supabase.from("matches").select("id", { count: "exact", head: true }).eq("status", "FT"),
      supabase
        .from("matches")
        .select("updated_at")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const lastUpdatedAt = latestUpdateRes.data?.updated_at ?? null;
    const ageSeconds = lastUpdatedAt
      ? Math.max(0, Math.round((Date.now() - new Date(lastUpdatedAt).getTime()) / 1000))
      : null;

    const collectorHealthy = ageSeconds !== null && ageSeconds <= 90;

    return NextResponse.json({
      ok: true,
      collectorHealthy,
      ageSeconds,
      lastUpdatedAt,
      newlySettled: Number(newlySettled ?? 0),
      counts: {
        live: liveRes.count ?? 0,
        upcoming: nsRes.count ?? 0,
        settled: ftRes.count ?? 0,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown sync status error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}