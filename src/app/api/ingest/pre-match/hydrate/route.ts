import { NextRequest, NextResponse } from "next/server";
import { hydratePreMatchFromStoredOdds } from "@/lib/preMatchOddsStore";

export async function POST(req: NextRequest) {
  const expectedSecret = process.env.INGEST_SECRET;
  if (expectedSecret) {
    const provided = req.headers.get("x-ingest-secret");
    if (provided !== expectedSecret) {
      return NextResponse.json({ error: "Unauthorized ingest token" }, { status: 401 });
    }
  }

  let matchIds: string[] | undefined;
  try {
    const body = (await req.json()) as { matchIds?: string[] };
    if (Array.isArray(body?.matchIds)) matchIds = body.matchIds;
  } catch {
    // Empty body is valid for full hydration
  }

  const result = await hydratePreMatchFromStoredOdds(matchIds);
  return NextResponse.json({ ok: true, ...result });
}
