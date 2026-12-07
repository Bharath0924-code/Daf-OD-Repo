import { isSrlMatch } from "./srlFilter";
import { upsertPreMatchOdds, type PreMatchOddsInput } from "./preMatchOddsStore";
import { serverSupabase } from "./sharedFeedStore";

export interface RawCollectedOddsItem {
  matchId: string;
  sport: string;
  league?: string;
  homeTeam: string;
  awayTeam: string;
  kickoffAt?: string | null;
  isLive: boolean;
  clock?: string | null;
  marketKey: string;
  selection: string;
  line?: number | null;
  odds: number;
  recordedAt?: string | null;
}

export async function collectPreMatchAndInPlayOdds(rawItems: RawCollectedOddsItem[]): Promise<{
  preMatchUpserted: number;
  liveTicksInserted: number;
  skippedSrl: number;
}> {
  let skippedSrl = 0;
  const preMatchBatch: PreMatchOddsInput[] = [];
  const liveTickBatch: Record<string, unknown>[] = [];
  const nowIso = new Date().toISOString();

  for (const item of rawItems) {
    if (!item || !item.matchId || !Number.isFinite(Number(item.odds)) || Number(item.odds) <= 1) {
      continue;
    }
    if (isSrlMatch({ homeTeam: item.homeTeam, awayTeam: item.awayTeam, league: item.league })) {
      skippedSrl += 1;
      continue;
    }

    const sport = String(item.sport || "football").toLowerCase();
    const lineVal = item.line === undefined || item.line === null ? null : Number(item.line);
    const oddsVal = Number(item.odds);

    if (!item.isLive) {
      preMatchBatch.push({
        matchId: String(item.matchId),
        sport,
        marketKey: String(item.marketKey),
        selection: String(item.selection),
        line: lineVal,
        odds: oddsVal,
      });
    } else {
      liveTickBatch.push({
        match_id: String(item.matchId),
        sport,
        market_key: String(item.marketKey),
        selection: String(item.selection),
        line: lineVal,
        odds: oddsVal,
        match_clock: item.clock ?? null,
        recorded_at: item.recordedAt ?? nowIso,
      });
    }
  }

  const preMatchUpserted = preMatchBatch.length > 0 ? await upsertPreMatchOdds(preMatchBatch.slice(0, 200)) : 0;

  let liveTicksInserted = 0;
  if (serverSupabase && liveTickBatch.length > 0) {
    const cappedLive = liveTickBatch.slice(0, 200);
    const chunkSize = 50;
    for (let i = 0; i < cappedLive.length; i += chunkSize) {
      const chunk = cappedLive.slice(i, i + chunkSize);
      const { error } = await serverSupabase.from("live_odds_ticks").insert(chunk);
      if (!error) {
        liveTicksInserted += chunk.length;
      }
    }
  }

  return { preMatchUpserted, liveTicksInserted, skippedSrl };
}
