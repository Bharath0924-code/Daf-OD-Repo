import { NextRequest, NextResponse } from "next/server";
import { collectPreMatchAndInPlayOdds, type RawCollectedOddsItem } from "@/lib/oddsCollector";

export async function POST(req: NextRequest) {
  const expectedSecret = process.env.INGEST_SECRET;
  if (expectedSecret) {
    const provided = req.headers.get("x-ingest-secret");
    if (provided !== expectedSecret) {
      return NextResponse.json({ error: "Unauthorized ingest token" }, { status: 401 });
    }
  }

  const body = (await req.json().catch(() => ({}))) as { items?: RawCollectedOddsItem[] };
  const items = Array.isArray(body?.items) ? body.items : [];
  if (items.length === 0) {
    return NextResponse.json({ ok: true, preMatchUpserted: 0, liveTicksInserted: 0, skippedSrl: 0 });
  }

  const result = await collectPreMatchAndInPlayOdds(items);
  return NextResponse.json({ ok: true, ...result });
}
