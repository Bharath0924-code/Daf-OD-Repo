import { NextRequest, NextResponse } from "next/server";
import { serverSupabase } from "@/lib/sharedFeedStore";

/**
 * Labels finished matches with how their live odds states ended (calls the learn_live_patterns_from_totals SQL
 * function). Hit it every 10 minutes from a Vercel cron or any scheduler, with header x-ingest-secret.
 */
async function handle(req: NextRequest) {
  const expected = process.env.INGEST_SECRET;
  if (expected && req.headers.get("x-ingest-secret") !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!serverSupabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });
  }
  const { data, error } = await serverSupabase?.rpc("learn_live_patterns_from_totals", { p_limit: 200 });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, matchesLearned: data ?? 0 });
}

export const POST = handle;
export const GET = handle;
