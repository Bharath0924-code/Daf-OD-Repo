import { NextRequest, NextResponse } from "next/server";
import { PreMatchOddsInput, upsertPreMatchOdds } from "@/lib/preMatchOddsStore";

export async function POST(req: NextRequest) {
  const expectedSecret = process.env.INGEST_SECRET;
  if (expectedSecret) {
    const provided = req.headers.get("x-ingest-secret");
    if (provided !== expectedSecret) {
      return NextResponse.json({ error: "Unauthorized ingest token" }, { status: 401 });
    }
  }

  const body = (await req.json()) as { items?: PreMatchOddsInput[] };
  const items = Array.isArray(body?.items) ? body.items : [];
  if (items.length === 0) {
    return NextResponse.json({ ok: true, upserted: 0 });
  }

  const upserted = await upsertPreMatchOdds(items);
  return NextResponse.json({ ok: true, upserted });
}

export async function GET(req: any) {
  return POST(req);
}
