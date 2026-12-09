import { NextRequest, NextResponse } from "next/server";
import { serverSupabase } from "@/lib/sharedFeedStore";

/** Grades logged In-Play signals once results exist. Schedule every 10 minutes with header x-ingest-secret. */
async function handle(req: NextRequest) {
  const expected = process.env.INGEST_SECRET;
  if (expected && req.headers.get("x-ingest-secret") !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!serverSupabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });
  const { data, error } = await serverSupabase.rpc("grade_in_play_predictions");
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, graded: data ?? 0 });
}

export const GET = handle;
export const POST = handle;