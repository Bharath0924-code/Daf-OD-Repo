import { computeNoVigProb } from "@/lib/predictionEngine";
import { serverSupabase } from "@/lib/sharedFeedStore";

export interface PreMatchOddsInput {
  matchId: string;
  sport: string;
  marketKey: string;
  selection: string;
  line?: number | null;
  odds: number;
  siblingOdds?: number[];
  kickoffAt?: string | null;
  matchStatus?: string;
}

export async function upsertPreMatchOdds(items: PreMatchOddsInput[]): Promise<number> {
  if (!serverSupabase || items.length === 0) return 0;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let written = 0;

  for (const item of items) {
    const sport = item.sport.toLowerCase();
    const lineVal = item.line !== undefined && item.line !== null ? Number(item.line) : null;
    if (!Number.isFinite(item.odds) || item.odds <= 1.01) continue;

    const status = (item.matchStatus ?? "NS").toUpperCase();
    const kickoffMs = item.kickoffAt ? new Date(item.kickoffAt).getTime() : NaN;
    const isBeforeKickoff = status === "NS" && (!Number.isFinite(kickoffMs) || nowMs < kickoffMs);

    const { data: existing } = await serverSupabase
      .from("pre_match_odds")
      .select("opening_odds, closing_odds")
      .eq("match_id", item.matchId)
      .eq("market_key", item.marketKey)
      .eq("selection", item.selection)
      .is("line", lineVal)
      .maybeSingle();

    const prob = computeNoVigProb(item.odds, item.siblingOdds);

    if (!existing) {
      await serverSupabase.from("pre_match_odds").insert({
        match_id: item.matchId,
        sport,
        market_key: item.marketKey,
        selection: item.selection,
        line: lineVal,
        opening_odds: item.odds,
        closing_odds: item.odds,
        no_vig_prob: prob,
        updated_at: nowIso,
      });
      written += 1;
    } else if (isBeforeKickoff) {
      const opening =
        existing.opening_odds && Number(existing.opening_odds) > 1
          ? Number(existing.opening_odds)
          : item.odds;
      await serverSupabase
        .from("pre_match_odds")
        .update({
          opening_odds: opening,
          closing_odds: item.odds,
          no_vig_prob: prob,
          updated_at: nowIso,
        })
        .eq("match_id", item.matchId)
        .eq("market_key", item.marketKey)
        .eq("selection", item.selection)
        .is("line", lineVal);
      written += 1;
    }
  }

  return written;
}

export async function ensurePreMatchBaseline(items: PreMatchOddsInput[]): Promise<number> {
  if (!serverSupabase || items.length === 0) return 0;

  const nowIso = new Date().toISOString();
  let backfilled = 0;

  for (const item of items) {
    const sport = item.sport.toLowerCase();
    const lineVal = item.line !== undefined && item.line !== null ? Number(item.line) : null;
    if (!Number.isFinite(item.odds) || item.odds <= 1.01) continue;

    const { data: existing } = await serverSupabase
      .from("pre_match_odds")
      .select("match_id")
      .eq("match_id", item.matchId)
      .eq("market_key", item.marketKey)
      .eq("selection", item.selection)
      .is("line", lineVal)
      .maybeSingle();

    if (!existing) {
      await serverSupabase.from("pre_match_odds").insert({
        match_id: item.matchId,
        sport,
        market_key: item.marketKey,
        selection: item.selection,
        line: lineVal,
        opening_odds: item.odds,
        closing_odds: item.odds,
        no_vig_prob: computeNoVigProb(item.odds, item.siblingOdds),
        updated_at: nowIso,
      });
      backfilled += 1;
    }
  }

  return backfilled;
}

export async function hydratePreMatchFromStoredOdds(matchIds?: string[]): Promise<{
  scannedMatches: number;
  hydratedRows: number;
}> {
  if (!serverSupabase) return { scannedMatches: 0, hydratedRows: 0 };

  let matchQuery = serverSupabase.from("matches").select("id, sport, status, kickoff_at").limit(500);
  if (matchIds && matchIds.length > 0) {
    matchQuery = matchQuery.in("id", matchIds);
  }

  const { data: matches } = await matchQuery;
  const targetMatches = matches ?? [];
  if (targetMatches.length === 0) return { scannedMatches: 0, hydratedRows: 0 };

  const ids = targetMatches.map((m) => String(m.id));
  const [preRes, ticksRes] = await Promise.all([
    serverSupabase.from("pre_match_odds").select("*").in("match_id", ids),
    serverSupabase
      .from("live_odds_ticks")
      .select("*")
      .in("match_id", ids)
      .order("recorded_at", { ascending: true })
      .limit(5000),
  ]);

  const existingPreSet = new Set(
    (preRes.data ?? []).map(
      (r) => `${r.match_id}|${r.market_key}|${r.selection}|${r.line ?? ""}`
    )
  );

  const earliestTickMap = new Map<string, Record<string, unknown>>();
  for (const tick of ticksRes.data ?? []) {
    const key = `${tick.match_id}|${tick.market_key}|${tick.selection}|${tick.line ?? ""}`;
    if (!earliestTickMap.has(key)) {
      earliestTickMap.set(key, tick);
    }
  }

  const toInsert: Record<string, unknown>[] = [];
  const nowIso = new Date().toISOString();

  for (const [key, tick] of earliestTickMap.entries()) {
    if (existingPreSet.has(key)) continue;
    const odds = Number(tick.live_odds);
    if (!Number.isFinite(odds) || odds <= 1.01) continue;

    toInsert.push({
      match_id: String(tick.match_id),
      sport: String(tick.sport || "football").toLowerCase(),
      market_key: String(tick.market_key),
      selection: String(tick.selection),
      line: tick.line !== null && tick.line !== undefined ? Number(tick.line) : null,
      opening_odds: odds,
      closing_odds: odds,
      no_vig_prob: tick.no_vig_prob ?? computeNoVigProb(odds),
      updated_at: nowIso,
    });
  }

  if (toInsert.length > 0) {
    await serverSupabase
      .from("pre_match_odds")
      .upsert(toInsert, { onConflict: "match_id,market_key,selection,line" });
  }

  return {
    scannedMatches: targetMatches.length,
    hydratedRows: toInsert.length,
  };
}