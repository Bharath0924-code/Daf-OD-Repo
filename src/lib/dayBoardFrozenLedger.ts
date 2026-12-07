import fs from "node:fs";
import path from "node:path";
import { serverSupabase } from "./sharedFeedStore";

export type DayBoardWindowBucket = "3H" | "6H" | "12H" | "24H";
export type FrozenGradeStatus = "PENDING" | "WIN" | "LOSS" | "PUSH" | "VOID";

export interface FrozenDayBoardPick {
  pickId: string;
  matchId: string;
  sport: string;
  league: string;
  fixture: string;
  kickoffAt: string;
  windowBucket: DayBoardWindowBucket;
  marketKey: string;
  selection: string;
  line: number | null;
  // Frozen snapshot at signal capture time (never overwritten by later ticks)
  capturedAt: string;
  entryOdds: number;
  fairOdds: number | null;
  noVigProb: number | null;
  edgePct: number;
  modelWinProb: number;
  tier: string;
  signalReason: string;
  // Closing odds & CLV tracked up to kickoff
  closingOdds: number | null;
  closingCapturedAt: string | null;
  clvPct: number | null;
  // Deterministic settlement state (stake treated as upper limit cap)
  gradeStatus: FrozenGradeStatus;
  settledAt: string | null;
  actualScore: string | null;
  pnlUnitsAtMaxCap: number | null;
}

export interface DayBoardGradingSummary {
  totalFrozen: number;
  pending: number;
  wins: number;
  losses: number;
  pushes: number;
  voids: number;
  hitRatePct: number | null;
  netUnitsAtMaxCap: number;
  avgClvPct: number | null;
  byWindow: Record<
    DayBoardWindowBucket,
    { settled: number; wins: number; hitRatePct: number | null; netUnits: number }
  >;
}

const LOCAL_LEDGER_FILE = path.join(process.cwd(), "data", "day-board-frozen-picks.json");
const TABLE_NAME = "day_board_frozen_picks";

function readLocalLedger(): FrozenDayBoardPick[] {
  try {
    if (!fs.existsSync(LOCAL_LEDGER_FILE)) return [];
    const raw = fs.readFileSync(LOCAL_LEDGER_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FrozenDayBoardPick[]) : [];
  } catch {
    return [];
  }
}

function writeLocalLedger(rows: FrozenDayBoardPick[]): void {
  fs.mkdirSync(path.dirname(LOCAL_LEDGER_FILE), { recursive: true });
  fs.writeFileSync(LOCAL_LEDGER_FILE, JSON.stringify(rows, null, 2), "utf-8");
}

export function classifyWindowBucket(kickoffAtIso: string, nowMs = Date.now()): DayBoardWindowBucket {
  const kickoffMs = new Date(kickoffAtIso).getTime();
  if (!Number.isFinite(kickoffMs)) return "24H";
  const hoursToKickoff = (kickoffMs - nowMs) / (3600 * 1000);
  if (hoursToKickoff <= 3) return "3H";
  if (hoursToKickoff <= 6) return "6H";
  if (hoursToKickoff <= 12) return "12H";
  return "24H";
}

export function buildFrozenPickId(input: {
  matchId: string;
  marketKey: string;
  selection: string;
  line: number | null;
  windowBucket: DayBoardWindowBucket;
}): string {
  const linePart = input.line === null || input.line === undefined ? "NONE" : String(input.line);
  return `${input.matchId}::${input.marketKey}::${input.selection}::${linePart}::${input.windowBucket}`;
}

export function computeClvPct(entryOdds: number, closingOdds: number | null): number | null {
  if (!Number.isFinite(entryOdds) || entryOdds <= 1) return null;
  if (closingOdds === null || !Number.isFinite(closingOdds) || closingOdds <= 1) return null;
  // Positive CLV when entry price beats closing price in implied probability terms
  const entryImplied = 1 / entryOdds;
  const closeImplied = 1 / closingOdds;
  return Number((((closeImplied - entryImplied) / closeImplied) * 100).toFixed(2));
}

function evaluatePickOutcome(
  pick: FrozenDayBoardPick,
  match: {
    status: string;
    home_score: number;
    away_score: number;
    ht_home_score: number | null;
    ht_away_score: number | null;
  }
): { status: FrozenGradeStatus; pnlUnits: number } {
  if (match.status === "VOID" || match.status === "CANC") {
    return { status: "VOID", pnlUnits: 0 };
  }
  if (match.status !== "FT") {
    return { status: "PENDING", pnlUnits: 0 };
  }

  const sel = pick.selection.toUpperCase();
  const mkt = pick.marketKey.toUpperCase();
  const totalGoals = Number(match.home_score ?? 0) + Number(match.away_score ?? 0);
  const homeGoals = Number(match.home_score ?? 0);
  const awayGoals = Number(match.away_score ?? 0);

  // Over / Under handling (supports whole lines as PUSH when exact match)
  if (mkt.startsWith("OU_") || mkt.startsWith("HT_OU_") || sel === "OVER" || sel === "UNDER") {
    const isHalfTime = mkt.startsWith("HT_OU_");
    const scoreTotal = isHalfTime
      ? Number(match.ht_home_score ?? 0) + Number(match.ht_away_score ?? 0)
      : totalGoals;
    const lineVal = pick.line ?? 2.5;

    if (scoreTotal === lineVal && Number.isInteger(lineVal)) {
      return { status: "PUSH", pnlUnits: 0 };
    }
    const won = sel === "OVER" ? scoreTotal > lineVal : scoreTotal < lineVal;
    return won
      ? { status: "WIN", pnlUnits: Number((pick.entryOdds - 1).toFixed(3)) }
      : { status: "LOSS", pnlUnits: -1 };
  }

  // BTTS handling
  if (mkt === "BTTS" || sel === "BTTS YES" || sel === "BTTS NO" || sel === "YES" || sel === "NO") {
    const bttsYes = homeGoals > 0 && awayGoals > 0;
    const wantsYes = sel.includes("YES") || sel === "BTTS_YES";
    const won = wantsYes ? bttsYes : !bttsYes;
    return won
      ? { status: "WIN", pnlUnits: Number((pick.entryOdds - 1).toFixed(3)) }
      : { status: "LOSS", pnlUnits: -1 };
  }

  // 1X2 / Match Winner handling
  if (mkt === "1X2" || mkt === "MATCH_WINNER" || mkt === "DRAW") {
    const actualWinner =
      homeGoals > awayGoals ? "HOME" : awayGoals > homeGoals ? "AWAY" : "DRAW";
    const normalizedSel =
      sel.includes("HOME") || sel === "1"
        ? "HOME"
        : sel.includes("AWAY") || sel === "2"
        ? "AWAY"
        : sel.includes("DRAW") || sel === "X"
        ? "DRAW"
        : sel;

    if (normalizedSel === "DRAW" && actualWinner !== "DRAW") {
      return { status: "LOSS", pnlUnits: -1 };
    }
    const won = normalizedSel === actualWinner;
    return won
      ? { status: "WIN", pnlUnits: Number((pick.entryOdds - 1).toFixed(3)) }
      : { status: "LOSS", pnlUnits: -1 };
  }

  return { status: "PENDING", pnlUnits: 0 };
}

export async function freezeDayBoardPicks(
  candidates: Array<{
    matchId: string;
    sport: string;
    league: string;
    fixture: string;
    kickoffAt: string;
    marketKey: string;
    selection: string;
    line: number | null;
    liveOdds: number;
    fairOdds?: number | null;
    noVigProb?: number | null;
    edgePct: number;
    modelWinProb: number;
    tier: string;
    signalReason: string;
  }>,
  nowMs = Date.now()
): Promise<FrozenDayBoardPick[]> {
  const nowIso = new Date(nowMs).toISOString();
  const existing = readLocalLedger();
  const byId = new Map<string, FrozenDayBoardPick>(existing.map((r) => [r.pickId, r]));

  for (const c of candidates) {
    if (!Number.isFinite(c.liveOdds) || c.liveOdds <= 1) continue;
    const windowBucket = classifyWindowBucket(c.kickoffAt, nowMs);
    const pickId = buildFrozenPickId({
      matchId: c.matchId,
      marketKey: c.marketKey,
      selection: c.selection,
      line: c.line,
      windowBucket,
    });

    const prev = byId.get(pickId);
    if (!prev) {
      // Freeze initial entry snapshot permanently once recorded
      byId.set(pickId, {
        pickId,
        matchId: c.matchId,
        sport: c.sport,
        league: c.league,
        fixture: c.fixture,
        kickoffAt: c.kickoffAt,
        windowBucket,
        marketKey: c.marketKey,
        selection: c.selection,
        line: c.line,
        capturedAt: nowIso,
        entryOdds: Number(c.liveOdds.toFixed(3)),
        fairOdds: c.fairOdds !== undefined && c.fairOdds !== null ? Number(c.fairOdds.toFixed(3)) : null,
        noVigProb:
          c.noVigProb !== undefined && c.noVigProb !== null ? Number(c.noVigProb.toFixed(4)) : null,
        edgePct: Number(c.edgePct.toFixed(2)),
        modelWinProb: Number(c.modelWinProb.toFixed(4)),
        tier: c.tier,
        signalReason: c.signalReason,
        closingOdds: null,
        closingCapturedAt: null,
        clvPct: null,
        gradeStatus: "PENDING",
        settledAt: null,
        actualScore: null,
        pnlUnitsAtMaxCap: null,
      });
    } else if (prev.gradeStatus === "PENDING") {
      // Update closing odds up to kickoff without altering frozen entryOdds or edgePct
      const kickoffMs = new Date(prev.kickoffAt).getTime();
      if (!Number.isFinite(kickoffMs) || nowMs <= kickoffMs + 5 * 60 * 1000) {
        const closingOdds = Number(c.liveOdds.toFixed(3));
        byId.set(pickId, {
          ...prev,
          closingOdds,
          closingCapturedAt: nowIso,
          clvPct: computeClvPct(prev.entryOdds, closingOdds),
        });
      }
    }
  }

  const allRows = Array.from(byId.values());
  writeLocalLedger(allRows);

  if (serverSupabase && allRows.length > 0) {
    try {
      await serverSupabase.from(TABLE_NAME).upsert(allRows, { onConflict: "pickId" });
    } catch {
      // Local ledger remains intact if table is not created yet in Supabase
    }
  }

  return allRows;
}

export async function gradeFrozenDayBoardPicks(nowMs = Date.now()): Promise<{
  picks: FrozenDayBoardPick[];
  summary: DayBoardGradingSummary;
}> {
  const rows = readLocalLedger();
  const pendingMatchIds = Array.from(
    new Set(rows.filter((r) => r.gradeStatus === "PENDING").map((r) => r.matchId))
  );

  const matchMap = new Map<
    string,
    {
      status: string;
      home_score: number;
      away_score: number;
      ht_home_score: number | null;
      ht_away_score: number | null;
    }
  >();

  if (serverSupabase && pendingMatchIds.length > 0) {
    try {
      const [{ data }, { data: preRes }] = await Promise.all([
        serverSupabase
          .from("matches")
          .select("id, status, home_score, away_score, ht_home_score, ht_away_score")
          .in("id", pendingMatchIds),
        serverSupabase
          .from("prematch_results")
          .select("match_id, home_goals, away_goals")
          .in("match_id", pendingMatchIds),
      ]);
      for (const m of data ?? []) {
        matchMap.set(String(m.id), {
          status: String(m.status ?? ""),
          home_score: Number(m.home_score ?? 0),
          away_score: Number(m.away_score ?? 0),
          ht_home_score: m.ht_home_score === null ? null : Number(m.ht_home_score),
          ht_away_score: m.ht_home_score === null ? null : Number(m.ht_away_score),
        });
      }
      for (const r of preRes ?? []) {
        const mid = String(r.match_id ?? "");
        if (!mid || matchMap.has(mid)) continue;
        matchMap.set(mid, {
          status: "FT",
          home_score: Number(r.home_goals ?? 0),
          away_score: Number(r.away_goals ?? 0),
          ht_home_score: null,
          ht_away_score: null,
        });
      }
    } catch {
      // Ignore transient query error
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  let mutated = false;

  const updated = rows.map((pick) => {
    if (pick.gradeStatus !== "PENDING") return pick;
    const m = matchMap.get(pick.matchId);
    if (!m) return pick;

    const result = evaluatePickOutcome(pick, m);
    if (result.status === "PENDING") return pick;

    mutated = true;
    return {
      ...pick,
      gradeStatus: result.status,
      settledAt: nowIso,
      actualScore: `${m.home_score}-${m.away_score}`,
      pnlUnitsAtMaxCap: result.pnlUnits,
    };
  });

  if (mutated) {
    writeLocalLedger(updated);
    if (serverSupabase) {
      try {
        await serverSupabase.from(TABLE_NAME).upsert(updated, { onConflict: "pickId" });
      } catch {
        // Keep local file updated
      }
    }
  }

  const windows: DayBoardWindowBucket[] = ["3H", "6H", "12H", "24H"];
  const byWindow = {} as DayBoardGradingSummary["byWindow"];
  for (const w of windows) {
    const wRows = updated.filter((r) => r.windowBucket === w);
    const wSettled = wRows.filter((r) => r.gradeStatus === "WIN" || r.gradeStatus === "LOSS");
    const wWins = wRows.filter((r) => r.gradeStatus === "WIN").length;
    const wNet = Number(
      wRows.reduce((acc, r) => acc + (r.pnlUnitsAtMaxCap ?? 0), 0).toFixed(3)
    );
    byWindow[w] = {
      settled: wSettled.length,
      wins: wWins,
      hitRatePct:
        wSettled.length > 0 ? Number(((wWins / wSettled.length) * 100).toFixed(1)) : null,
      netUnits: wNet,
    };
  }

  const wins = updated.filter((r) => r.gradeStatus === "WIN").length;
  const losses = updated.filter((r) => r.gradeStatus === "LOSS").length;
  const pushes = updated.filter((r) => r.gradeStatus === "PUSH").length;
  const voids = updated.filter((r) => r.gradeStatus === "VOID").length;
  const pending = updated.filter((r) => r.gradeStatus === "PENDING").length;
  const decisive = wins + losses;
  const clvSamples = updated
    .map((r) => r.clvPct)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const summary: DayBoardGradingSummary = {
    totalFrozen: updated.length,
    pending,
    wins,
    losses,
    pushes,
    voids,
    hitRatePct: decisive > 0 ? Number(((wins / decisive) * 100).toFixed(1)) : null,
    netUnitsAtMaxCap: Number(
      updated.reduce((acc, r) => acc + (r.pnlUnitsAtMaxCap ?? 0), 0).toFixed(3)
    ),
    avgClvPct:
      clvSamples.length > 0
        ? Number((clvSamples.reduce((a, b) => a + b, 0) / clvSamples.length).toFixed(2))
        : null,
    byWindow,
  };

  return { picks: updated, summary };
}
