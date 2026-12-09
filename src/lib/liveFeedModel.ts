import { isSrlMatch } from "./srlFilter";
import { estimateLivePattern, type LivePatternEstimate, type LivePatternIndex } from "./livePatternModel";

/** Minimal shapes. The page's own types are structurally compatible and are cast where needed. */
export interface LiveOddsLine {
  key?: string;
  match_id?: string | number | null;
  sport?: string | null;
  league?: string | null;
  home_team: string;
  away_team: string;
  outcome_name: string;
  point?: number | null;
  curr_odds: number;
  float_move_pct?: number | null;
  last_tick_at?: string | null;
  sparkline?: number[] | null;
  market_type?: string | null;
  market_key?: string | null;
}

export interface LiveScoreLike {
  id: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: string;
  awayScore: string;
  totalGoals: number;
  statusDetail: string;
  state: "pre" | "in" | "post";
  isLive: boolean;
  isCompleted: boolean;
  leagueName: string;
  sport?: string;
}

export interface AwaitingRow {
  match_id: string;
  home_team: string | null;
  away_team: string | null;
  sport: string | null;
  last_tick_at: string;
  last_minute: number | null;
  home_goals: number | null;
  away_goals: number | null;
}

export interface SettledRow {
  match_id: string;
  home_team: string | null;
  away_team: string | null;
  sport: string | null;
  last_tick_at: string;
  home_goals: number | null;
  away_goals: number | null;
  total_goals: number | null;
  learned: boolean;
  markets: { label: string; odds: number; won: boolean | null }[] | null;
}

export type LiveLane = "PRE_MATCH" | "LIVE" | "HALFTIME" | "AWAITING" | "SETTLED" | "GRADED";

export interface LiveGameMarket {
  key: string;
  label: string;
  side: "Over" | "Under";
  point: number | null;
  odds: number;
  fromOdds: number | null;
  movePct: number | null;
  spark: number[];
  pattern: LivePatternEstimate | null;
}

export interface LiveGame {
  id: string;
  sport: string;
  league: string;
  home: string;
  away: string;
  lane: LiveLane;
  clock: string;
  minute: number | null;
  score: string | null;
  goals: number | null;
  source: "BOTH" | "ODDS_ONLY" | "SCORE_ONLY";
  lastOddsAgeSec: number | null;
  markets: LiveGameMarket[];
  mover: LiveGameMarket | null;
  steamCount: number;
  bestPattern: LiveGameMarket | null;
  learned?: boolean;
  settledMarkets?: { label: string; odds: number; won: boolean | null }[];
}

export interface LiveFeedModel {
  games: LiveGame[];
  counts: Record<LiveLane, number> & { oddsOnly: number };
  oddsAgeSec: number | null;
}

export const LIVE_TICK_FRESH_MIN = 10;

const norm = (s?: string | null) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const stripPrefix = (id: string) => id.replace(/^dafabet_/, "");

function sameTeam(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 4 && long.includes(short);
}

function parseMinute(text: string | null | undefined): number | null {
  const m = String(text ?? "").match(/(\d{1,3})/);
  return m ? Number(m[1]) : null;
}

function isFootball(sport: string): boolean {
  const s = sport.toLowerCase();
  return s.startsWith("foot") || s.startsWith("soc");
}

export function buildLiveFeedModel(input: {
  lines: LiveOddsLine[];
  scores: LiveScoreLike[];
  awaiting: AwaitingRow[];
  settled: SettledRow[];
  patternIndex: LivePatternIndex;
  nowMs: number;
  resolveSport: (raw: string | null | undefined, league: string, home: string, away: string) => string;
}): LiveFeedModel {
  const { scores: rawScores, awaiting: rawAwaiting, settled: rawSettled, patternIndex, nowMs, resolveSport } = input;
  const lines = (input.lines ?? []).filter((l) => !isSrlMatch(l));
  const scores = (rawScores ?? []).filter((sc) => !isSrlMatch(sc));
  const awaiting = (rawAwaiting ?? []).filter((aw) => !isSrlMatch(aw));
  const settled = (rawSettled ?? []).filter((st) => !isSrlMatch(st));

  // 1) group live odds lines per match
  const groups = new Map<string, LiveOddsLine[]>();
  for (const l of lines) {
    const k = l.match_id !== undefined && l.match_id !== null && String(l.match_id) !== ""
      ? stripPrefix(String(l.match_id))
      : `${norm(l.home_team)}__${norm(l.away_team)}`;
    const arr = groups.get(k) ?? [];
    arr.push(l);
    groups.set(k, arr);
  }

  const usedScoreIds = new Set<string>();
  const findScore = (id: string, home: string, away: string): LiveScoreLike | null => {
    const nh = norm(home);
    const na = norm(away);
    for (const s of scores) {
      if (stripPrefix(String(s.id)) === id) return s;
    }
    for (const s of scores) {
      if (sameTeam(norm(s.homeTeam), nh) && sameTeam(norm(s.awayTeam), na)) return s;
    }
    return null;
  };

  const games: LiveGame[] = [];
  const seenKeys = new Set<string>();

  for (const [id, ls] of groups) {
    const first = ls[0];
    const sport = resolveSport(first.sport, first.league ?? "", first.home_team, first.away_team);
    const score = findScore(id, first.home_team, first.away_team);
    if (score) usedScoreIds.add(String(score.id));

    const newest = ls
      .map((l) => (l.last_tick_at ? Date.parse(l.last_tick_at) : NaN))
      .filter((t) => Number.isFinite(t))
      .reduce((a, b) => Math.max(a, b), 0);
    const ageSec = newest > 0 ? Math.max(0, Math.round((nowMs - newest) / 1000)) : null;
    const fresh = ageSec !== null && ageSec <= LIVE_TICK_FRESH_MIN * 60;

    const detail = score?.statusDetail ?? "";
    const minute = parseMinute(detail);
    const goals = score ? Number(score.totalGoals) : null;
    const football = isFootball(sport);

    const leagueStr = String(first.league || score?.leagueName || "").trim();
    const normStr = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const leagueNorm = normStr(leagueStr);

    const isDistinctTeam = (candidate: string | null | undefined, otherNorms: Set<string>) => {
      const c = String(candidate || "").trim();
      if (!c) return false;
      const cn = normStr(c);
      if (!cn || cn === leagueNorm) return false;
      if (/^(team\s*[ab12]|home|away|draw|over|under|match winner)$/i.test(c)) return false;
      return !otherNorms.has(cn);
    };

    const distinctOutcomes: string[] = [];
    const seenOutcomeNorms = new Set<string>();
    for (const l of ls) {
      const oc = String(l.outcome_name || "").trim();
      if (!oc || /^(over|under)(\s|$)/i.test(oc) || /^match winner$/i.test(oc)) continue;
      const on = normStr(oc);
      if (!on || on === leagueNorm || seenOutcomeNorms.has(on)) continue;
      seenOutcomeNorms.add(on);
      distinctOutcomes.push(oc);
    }

    const scoreHome = String(score?.homeTeam || "").trim();
    const scoreAway = String(score?.awayTeam || "").trim();
    const rawHome = String(first.home_team || "").trim();
    const rawAway = String(first.away_team || "").trim();

    let resolvedHome = "";
    let resolvedAway = "";
    const usedTeamNorms = new Set<string>();

    if (scoreHome && scoreAway && normStr(scoreHome) !== normStr(scoreAway)) {
      resolvedHome = scoreHome;
      resolvedAway = scoreAway;
    } else if (rawHome && rawAway && normStr(rawHome) !== normStr(rawAway)) {
      resolvedHome = rawHome;
      resolvedAway = rawAway;
    } else {
      if (isDistinctTeam(scoreHome, usedTeamNorms)) {
        resolvedHome = scoreHome;
        usedTeamNorms.add(normStr(scoreHome));
      } else if (isDistinctTeam(rawHome, usedTeamNorms)) {
        resolvedHome = rawHome;
        usedTeamNorms.add(normStr(rawHome));
      } else if (distinctOutcomes[0]) {
        resolvedHome = distinctOutcomes[0];
        usedTeamNorms.add(normStr(distinctOutcomes[0]));
      } else {
        resolvedHome = rawHome || scoreHome;
      }

      if (isDistinctTeam(scoreAway, usedTeamNorms)) {
        resolvedAway = scoreAway;
        usedTeamNorms.add(normStr(scoreAway));
      } else if (isDistinctTeam(rawAway, usedTeamNorms)) {
        resolvedAway = rawAway;
        usedTeamNorms.add(normStr(rawAway));
      } else {
        const nextOutcome = distinctOutcomes.find((oc) => !usedTeamNorms.has(normStr(oc)));
        if (nextOutcome) {
          resolvedAway = nextOutcome;
          usedTeamNorms.add(normStr(nextOutcome));
        } else {
          resolvedAway = rawAway && normStr(rawAway) !== normStr(resolvedHome) ? rawAway : "";
        }
      }
    }

    const markets: LiveGameMarket[] = ls
      .map((l, mIdx) => {
        const rawOutcome = String(l.outcome_name || "").trim();
        const side: "Over" | "Under" = rawOutcome.toLowerCase().startsWith("u") ? "Under" : "Over";
        const point = l.point === undefined || l.point === null ? null : Number(l.point);
        const odds = Number(l.curr_odds);
        const mv = l.float_move_pct === undefined || l.float_move_pct === null ? null : Number(l.float_move_pct);
        const isOuOutcome = /^(over|under)(\s|$)/i.test(rawOutcome) || point !== null;
        const resolvedLabel =
          rawOutcome && !isOuOutcome && normStr(rawOutcome) !== leagueNorm
            ? rawOutcome
            : !isOuOutcome && mIdx === 0 && resolvedHome
              ? resolvedHome
              : !isOuOutcome && mIdx === 1 && resolvedAway
                ? resolvedAway
                : `${side} ${point ?? ""}`.trim();
        const pattern =
          football && point !== null && minute !== null && goals !== null && Number.isFinite(odds)
            ? estimateLivePattern(patternIndex, {
                sport: "football",
                marketKey: `OU_${point}`,
                selection: side,
                line: point,
                minute,
                goalsSoFar: goals,
                odds,
              })
            : null;
        return {
          key: l.key ?? `${id}|${side}|${point}|${mIdx}`,
          label: resolvedLabel,
          side,
          point,
          odds,
          fromOdds: mv !== null && Number.isFinite(mv) ? Number((odds / (1 + mv / 100)).toFixed(2)) : null,
          movePct: mv !== null && Number.isFinite(mv) ? mv : null,
          spark: Array.isArray(l.sparkline) ? l.sparkline : [],
          pattern,
        } satisfies LiveGameMarket;
      })
      .filter((m) => Number.isFinite(m.odds))
      .sort((a, b) => Math.abs(b.movePct ?? 0) - Math.abs(a.movePct ?? 0));

    let lane: LiveLane;
    if (score?.state === "pre") lane = "PRE_MATCH";
    else if (score?.isCompleted) lane = "AWAITING";
    else if (score?.isLive) lane = /half\s*time|^ht$|halftime/i.test(detail) ? "HALFTIME" : "LIVE";
    else if (fresh) lane = "LIVE";
    else if (ageSec !== null && ageSec <= 6 * 3600) lane = "AWAITING";
    else continue; // too old to matter

    const mover = markets.find((m) => m.movePct !== null && Math.abs(m.movePct) >= 0.5) ?? null;
    const bestPattern =
      markets.filter((m) => m.pattern).sort((a, b) => (b.pattern?.evPct ?? -99) - (a.pattern?.evPct ?? -99))[0] ?? null;

    seenKeys.add(id);
    games.push({
      id,
      sport,
      league: first.league || score?.leagueName || "",
      home: resolvedHome,
      away: resolvedAway,
      lane,
      clock: score ? (score.state === "pre" ? (detail || "PRE") : score.isCompleted ? "FT" : detail || "LIVE") : fresh ? "LIVE" : "Feed dropped",
      minute,
      score: score ? `${score.homeScore} – ${score.awayScore}` : null,
      goals,
      source: score ? "BOTH" : "ODDS_ONLY",
      lastOddsAgeSec: ageSec,
      markets,
      mover,
      steamCount: markets.filter((m) => (m.movePct ?? 0) <= -2).length,
      bestPattern,
    });
  }

  // 2) games the score source says are live but that have no odds lines at all
  for (const s of scores) {
    if (!s.isLive || usedScoreIds.has(String(s.id))) continue;
    const detail = s.statusDetail ?? "";
    games.push({
      id: stripPrefix(String(s.id)),
      sport: resolveSport(s.sport, s.leagueName, s.homeTeam, s.awayTeam),
      league: s.leagueName,
      home: s.homeTeam,
      away: s.awayTeam,
      lane: /half\s*time|^ht$|halftime/i.test(detail) ? "HALFTIME" : "LIVE",
      clock: detail || "LIVE",
      minute: parseMinute(detail),
      score: `${s.homeScore} – ${s.awayScore}`,
      goals: Number(s.totalGoals),
      source: "SCORE_ONLY",
      lastOddsAgeSec: null,
      markets: [],
      mover: null,
      steamCount: 0,
      bestPattern: null,
    });
  }

  // 3) games from the SQL views
  for (const a of awaiting) {
    const id = stripPrefix(String(a.match_id));
    if (seenKeys.has(id)) continue;
    seenKeys.add(id);
    const age = Math.max(0, Math.round((nowMs - Date.parse(a.last_tick_at)) / 1000));
    games.push({
      id,
      sport: resolveSport(a.sport, "", a.home_team ?? "", a.away_team ?? ""),
      league: "",
      home: a.home_team ?? "",
      away: a.away_team ?? "",
      lane: "AWAITING",
      clock: a.last_minute !== null ? `${a.last_minute}'` : "Feed dropped",
      minute: a.last_minute,
      score: a.home_goals !== null && a.away_goals !== null ? `${a.home_goals} – ${a.away_goals}` : null,
      goals: null,
      source: "ODDS_ONLY",
      lastOddsAgeSec: age,
      markets: [],
      mover: null,
      steamCount: 0,
      bestPattern: null,
    });
  }
  for (const r of settled) {
    const id = stripPrefix(String(r.match_id));
    if (seenKeys.has(id)) continue;
    seenKeys.add(id);
    games.push({
      id,
      sport: resolveSport(r.sport, "", r.home_team ?? "", r.away_team ?? ""),
      league: "",
      home: r.home_team ?? "",
      away: r.away_team ?? "",
      lane: r.learned ? "GRADED" : "SETTLED",
      clock: "FT",
      minute: null,
      score: r.home_goals !== null && r.away_goals !== null ? `${r.home_goals} – ${r.away_goals}` : null,
      goals: r.total_goals,
      source: "ODDS_ONLY",
      lastOddsAgeSec: null,
      markets: [],
      mover: null,
      steamCount: 0,
      bestPattern: null,
      learned: r.learned,
      settledMarkets: r.markets ?? [],
    });
  }

  const order: Record<LiveLane, number> = { PRE_MATCH: 0, LIVE: 1, HALFTIME: 2, AWAITING: 3, SETTLED: 4, GRADED: 5 };
  games.sort(
    (a, b) =>
      order[a.lane] - order[b.lane] ||
      b.steamCount - a.steamCount ||
      (b.minute ?? 0) - (a.minute ?? 0)
  );

  const counts = {
    PRE_MATCH: games.filter((g) => g.lane === "PRE_MATCH").length,
    LIVE: games.filter((g) => g.lane === "LIVE").length,
    HALFTIME: games.filter((g) => g.lane === "HALFTIME").length,
    AWAITING: games.filter((g) => g.lane === "AWAITING").length,
    SETTLED: games.filter((g) => g.lane === "SETTLED").length,
    GRADED: games.filter((g) => g.lane === "GRADED").length,
    oddsOnly: games.filter((g) => (g.lane === "LIVE" || g.lane === "HALFTIME") && g.source === "ODDS_ONLY").length,
  };
  const ages = games.map((g) => g.lastOddsAgeSec).filter((v): v is number => v !== null);
  return { games, counts, oddsAgeSec: ages.length ? Math.min(...ages) : null };
}
