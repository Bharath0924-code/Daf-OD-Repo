import { NextRequest, NextResponse } from "next/server";
import { getSharedFeedSnapshot } from "@/lib/sharedFeedStore";

export async function GET(req: NextRequest) {
  const sport = req.nextUrl.searchParams.get("sport") || "all";
  const snapshot = await getSharedFeedSnapshot({ mode: "live-feed", sport });
  return NextResponse.json(snapshot, {
    headers: { "Cache-Control": "no-store" },
  });
}
