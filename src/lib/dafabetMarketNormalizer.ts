export type DafabetSportKey =
  | "ALL"
  | "CRICKET"
  | "FOOTBALL"
  | "TENNIS"
  | "BASKETBALL"
  | "VOLLEYBALL"
  | "BADMINTON"
  | "TABLE_TENNIS"
  | "ICE_HOCKEY";

export interface SportMarketOption {
  id: string;
  label: string;
  kind?: "2WAY" | "3WAY" | "OU" | "SCORE" | "PROP";
}

export const DAFABET_SPORT_ORDER: { id: DafabetSportKey; label: string }[] = [
  { id: "ALL", label: "ALL" },
  { id: "CRICKET", label: "Cricket" },
  { id: "FOOTBALL", label: "Football" },
  { id: "TENNIS", label: "Tennis" },
  { id: "BASKETBALL", label: "Basketball" },
  { id: "VOLLEYBALL", label: "VolleyBall" },
  { id: "BADMINTON", label: "Badminton" },
  { id: "TABLE_TENNIS", label: "Table Tennis" },
  { id: "ICE_HOCKEY", label: "Ice Hockey" },
];

export const DAFABET_SPORT_MARKETS: Record<DafabetSportKey, SportMarketOption[]> = {
  ALL: [
    { id: "HEAD_TO_HEAD", label: "Head To Head - Match", kind: "2WAY" },
    { id: "WDW_REGULAR", label: "Win/Draw/Win - Regular Time", kind: "3WAY" },
    { id: "OVER_UNDER", label: "Over/Under", kind: "OU" },
    { id: "BTTS", label: "Both Teams To Score - Regular Time", kind: "2WAY" },
  ],
  CRICKET: [
    { id: "CR_H2H_MATCH", label: "Head To Head - Match", kind: "2WAY" },
    { id: "CR_WDW_MATCH", label: "Win/Draw/Win - Match", kind: "3WAY" },
    { id: "CR_1ST_INN_TOTAL_RUNS", label: "First Innings Total Runs - 1st Innings", kind: "OU" },
  ],
  FOOTBALL: [
    { id: "FB_WDW_REGULAR", label: "Win/Draw/Win - Regular Time", kind: "3WAY" },
    { id: "FB_OU_REGULAR", label: "Over/Under - Regular Time", kind: "OU" },
    { id: "FB_BTTS_REGULAR", label: "Both Teams To Score - Regular Time", kind: "2WAY" },
    { id: "FB_WDW_FIRST_HALF", label: "Win/Draw/Win - First Half", kind: "3WAY" },
    { id: "FB_DOUBLE_CHANCE_REGULAR", label: "Double Chance - Regular Time", kind: "3WAY" },
  ],
  TENNIS: [
    { id: "TN_H2H_MATCH", label: "Head To Head - Match", kind: "2WAY" },
    { id: "TN_EXACT_SETS_MATCH", label: "Exact number of sets - Match", kind: "PROP" },
    { id: "TN_OU_GAMES_MATCH", label: "Over/Under Games - Match", kind: "OU" },
  ],
  BASKETBALL: [
    { id: "BK_H2H_MATCH", label: "Head To Head - Match", kind: "2WAY" },
    { id: "BK_OU_MATCH", label: "Over/Under - Match", kind: "OU" },
    { id: "BK_H2H_FIRST_HALF", label: "Head To Head - 1st Half", kind: "2WAY" },
  ],
  VOLLEYBALL: [
    { id: "VB_H2H_MATCH", label: "Head To Head - Match", kind: "2WAY" },
    { id: "VB_OU_POINTS_MATCH", label: "Over/Under Points - Match", kind: "OU" },
    { id: "VB_CORRECT_SCORE_MATCH", label: "Correct Score - Match", kind: "SCORE" },
    { id: "VB_EXACT_SETS_MATCH", label: "Exact number of sets - Match", kind: "PROP" },
  ],
  BADMINTON: [
    { id: "BD_H2H_MATCH", label: "Head To Head - Match", kind: "2WAY" },
    { id: "BD_OU_POINTS_MATCH", label: "Over/Under - Points - Match", kind: "OU" },
    { id: "BD_H2H_FIRST_GAME", label: "Head To Head - 1st Game", kind: "2WAY" },
  ],
  TABLE_TENNIS: [
    { id: "TT_H2H_MATCH", label: "Head To Head - Match", kind: "2WAY" },
    { id: "TT_OU_POINTS_MATCH", label: "Over/Under Points - Match", kind: "OU" },
    { id: "TT_CORRECT_SCORE_MATCH", label: "Correct Score - Match", kind: "SCORE" },
    { id: "TT_GAME_EXTRA_POINTS_1ST_GAME", label: "Game Extra Points - 1st Game", kind: "2WAY" },
  ],
  ICE_HOCKEY: [
    { id: "IH_WDW_REGULAR", label: "Win/Draw/Win - Regular Time", kind: "3WAY" },
    { id: "IH_H2H_REGULAR", label: "Head To Head - Regular Time", kind: "2WAY" },
    { id: "IH_BTTS_REGULAR", label: "Both Teams To Score - Regular Time", kind: "2WAY" },
    { id: "IH_OU_TOTAL_GOALS_MATCH", label: "Over/Under Total Goals - Match", kind: "OU" },
  ],
};

export const ALL_OVER_UNDER_MARKET_KEYS = new Set<string>([
  "TOTALS",
  "OU_1.5",
  "OU_2.5",
  "OU_3.5",
  "OU_LADDER",
  "TOTAL_POINTS",
  "TOTAL_GAMES",
  "1ST_INN_TOTAL_RUNS",
  "CR_1ST_INN_TOTAL_RUNS",
  "FB_OU_REGULAR",
  "TN_OU_GAMES_MATCH",
  "BK_OU_MATCH",
  "VB_OU_POINTS_MATCH",
  "BD_OU_POINTS_MATCH",
  "TT_OU_POINTS_MATCH",
]);

export function canonicalDafabetSport(sportRaw: string | null | undefined): DafabetSportKey | null {
  const s = String(sportRaw ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  if (s.includes("CRICKET")) return "CRICKET";
  if (s.includes("FOOTBALL") || s.includes("SOCCER")) return "FOOTBALL";
  if (s.includes("TABLE_TENNIS") || s.includes("TABLETENNIS")) return "TABLE_TENNIS";
  if (s.includes("TENNIS")) return "TENNIS";
  if (s.includes("BASKETBALL")) return "BASKETBALL";
  if (s.includes("VOLLEYBALL") || s.includes("VOLLEY")) return "VOLLEYBALL";
  if (s.includes("BADMINTON")) return "BADMINTON";
  if (s.includes("ICE_HOCKEY") || s.includes("HOCKEY")) return "ICE_HOCKEY";
  return null;
}

export function normalizeDafabetMarket(
  rawMarket: string | null | undefined,
  sportRaw?: string | null
): {
  allowed: boolean;
  sportKey: DafabetSportKey | null;
  marketKey: string;
  marketLabel: string;
} {
  const sportKey = canonicalDafabetSport(sportRaw);
  const raw = String(rawMarket ?? "").trim();
  const up = raw.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");

  if (!sportKey || !up) {
    return { allowed: false, sportKey, marketKey: up || "UNKNOWN", marketLabel: raw || "Unknown" };
  }

  if (sportKey === "CRICKET") {
    if (up === "CR_WDW_MATCH" || up === "WIN_DRAW_WIN" || up === "1X2") {
      return { allowed: true, sportKey, marketKey: "CR_WDW_MATCH", marketLabel: "Win/Draw/Win - Match" };
    }
    if (up === "CR_H2H_MATCH" || up === "MATCH_WINNER" || (/HEAD_TO_HEAD|H2H/.test(up) && !/1ST|FIRST|INN|TOSS/.test(up))) {
      return { allowed: true, sportKey, marketKey: "CR_H2H_MATCH", marketLabel: "Head To Head - Match" };
    }
    if (
      up === "CR_1ST_INN_TOTAL_RUNS" ||
      up === "1ST_INN_TOTAL_RUNS" ||
      up === "CR_TOTAL_SPREADS_1ST_INN" ||
      (/(FIRST_INNINGS_TOTAL_RUNS|1ST_INNINGS_TOTAL_RUNS|1ST_INN_TOTAL|TOTAL_RUNS_1ST|TOTAL_SPREADS_1ST)/.test(up) && !/WINNER|AFTER/.test(up))
    ) {
      return { allowed: true, sportKey, marketKey: "CR_1ST_INN_TOTAL_RUNS", marketLabel: "First Innings Total Runs - 1st Innings" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "FOOTBALL") {
    if (up === "FB_WDW_FIRST_HALF" || (/(WIN_DRAW_WIN|WDW|1X2)/.test(up) && /(FIRST_HALF|1ST_HALF|1H|HT)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "FB_WDW_FIRST_HALF", marketLabel: "Win/Draw/Win - First Half" };
    }
    if (up === "FB_WDW_REGULAR" || up === "1X2" || (/(WIN_DRAW_WIN|WDW|1X2|FULL_TIME_RESULT|MATCH_ODDS)/.test(up) && !/(HALF|1H|2H|HT)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "FB_WDW_REGULAR", marketLabel: "Win/Draw/Win - Regular Time" };
    }
    if (up === "FB_OU_REGULAR" || up === "TOTALS" || up === "TOTAL_GOALS" || (/^(OVER_UNDER|OU|TOTAL_GOALS|GOAL_LINE)/.test(up) && !/(HALF|1H|2H|HT|CORNER|CARD|TEAM)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "FB_OU_REGULAR", marketLabel: "Over/Under - Regular Time" };
    }
    if (up === "FB_DOUBLE_CHANCE_REGULAR" || up === "DOUBLE_CHANCE" || (/DOUBLE_CHANCE/.test(up) && !/(HALF|1H|2H|HT)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "FB_DOUBLE_CHANCE_REGULAR", marketLabel: "Double Chance - Regular Time" };
    }
    if (up === "FB_BTTS_REGULAR" || up === "BTTS" || (/BOTH_TEAMS_TO_SCORE|BTTS/.test(up) && !/(HALF|1H|2H|HT)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "FB_BTTS_REGULAR", marketLabel: "Both Teams To Score - Regular Time" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "TENNIS") {
    if (up === "TN_H2H_MATCH" || up === "MATCH_WINNER" || (/HEAD_TO_HEAD|H2H/.test(up) && !/SET|GAME/.test(up))) {
      return { allowed: true, sportKey, marketKey: "TN_H2H_MATCH", marketLabel: "Head To Head - Match" };
    }
    if (up === "TN_EXACT_SETS_MATCH" || /EXACT_NUMBER_OF_SETS|EXACT_SETS/.test(up)) {
      return { allowed: true, sportKey, marketKey: "TN_EXACT_SETS_MATCH", marketLabel: "Exact number of sets - Match" };
    }
    if (up === "TN_OU_GAMES_MATCH" || up === "TOTAL_GAMES" || (/(OVER_UNDER|OU|TOTAL).*GAME/.test(up) && !/SET_1|SET1|1ST_SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "TN_OU_GAMES_MATCH", marketLabel: "Over/Under Games - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "BASKETBALL") {
    if (up === "BK_H2H_FIRST_HALF" || (/(HEAD_TO_HEAD|H2H|MONEYLINE|WINNER)/.test(up) && /(1ST_HALF|FIRST_HALF|1H|HT)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "BK_H2H_FIRST_HALF", marketLabel: "Head To Head - 1st Half" };
    }
    if (up === "BK_H2H_MATCH" || up === "MATCH_WINNER" || (/HEAD_TO_HEAD|H2H|MONEYLINE/.test(up) && !/(HALF|1H|2H|QTR|QUARTER)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "BK_H2H_MATCH", marketLabel: "Head To Head - Match" };
    }
    if (up === "BK_OU_MATCH" || up === "TOTAL_POINTS" || up === "TOTALS" || (/^(OVER_UNDER|OU|TOTAL_POINTS|TOTALS)/.test(up) && !/(HALF|1H|2H|QTR|QUARTER|TEAM)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "BK_OU_MATCH", marketLabel: "Over/Under - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "VOLLEYBALL") {
    if (up === "VB_H2H_MATCH" || up === "MATCH_WINNER" || (/HEAD_TO_HEAD|H2H/.test(up) && !/SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "VB_H2H_MATCH", marketLabel: "Head To Head - Match" };
    }
    if (up === "VB_OU_POINTS_MATCH" || up === "TOTAL_POINTS" || (/(OVER_UNDER|OU|TOTAL).*POINT/.test(up) && !/SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "VB_OU_POINTS_MATCH", marketLabel: "Over/Under Points - Match" };
    }
    if (up === "VB_CORRECT_SCORE_MATCH" || /CORRECT_SCORE|SET_SCORE/.test(up)) {
      return { allowed: true, sportKey, marketKey: "VB_CORRECT_SCORE_MATCH", marketLabel: "Correct Score - Match" };
    }
    if (up === "VB_EXACT_SETS_MATCH" || /EXACT_NUMBER_OF_SETS|EXACT_SETS/.test(up)) {
      return { allowed: true, sportKey, marketKey: "VB_EXACT_SETS_MATCH", marketLabel: "Exact number of sets - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "BADMINTON") {
    if (up === "BD_H2H_FIRST_GAME" || (/(HEAD_TO_HEAD|H2H|WINNER)/.test(up) && /(1ST_GAME|FIRST_GAME|GAME_1)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "BD_H2H_FIRST_GAME", marketLabel: "Head To Head - 1st Game" };
    }
    if (up === "BD_H2H_MATCH" || up === "MATCH_WINNER" || (/HEAD_TO_HEAD|H2H/.test(up) && !/GAME|SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "BD_H2H_MATCH", marketLabel: "Head To Head - Match" };
    }
    if (up === "BD_OU_POINTS_MATCH" || up === "TOTAL_POINTS" || (/(OVER_UNDER|OU|TOTAL).*POINT/.test(up) && !/GAME|SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "BD_OU_POINTS_MATCH", marketLabel: "Over/Under - Points - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "TABLE_TENNIS") {
    if (up === "TT_GAME_EXTRA_POINTS_1ST_GAME" || (/EXTRA_POINTS/.test(up) && /(1ST_GAME|FIRST_GAME|GAME_1)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "TT_GAME_EXTRA_POINTS_1ST_GAME", marketLabel: "Game Extra Points - 1st Game" };
    }
    if (up === "TT_H2H_MATCH" || up === "MATCH_WINNER" || (/HEAD_TO_HEAD|H2H/.test(up) && !/GAME|SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "TT_H2H_MATCH", marketLabel: "Head To Head - Match" };
    }
    if (up === "TT_OU_POINTS_MATCH" || up === "TOTAL_POINTS" || (/(OVER_UNDER|OU|TOTAL).*POINT/.test(up) && !/GAME|SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "TT_OU_POINTS_MATCH", marketLabel: "Over/Under Points - Match" };
    }
    if (up === "TT_CORRECT_SCORE_MATCH" || /CORRECT_SCORE|MATCH_SCORE|EXACT_SCORE/.test(up)) {
      return { allowed: true, sportKey, marketKey: "TT_CORRECT_SCORE_MATCH", marketLabel: "Correct Score - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "ICE_HOCKEY") {
    if (up === "IH_WDW_REGULAR" || up === "1X2" || (/(WIN_DRAW_WIN|WDW|1X2|3_WAY)/.test(up) && !/(PERIOD|1P|2P|3P|OT)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "IH_WDW_REGULAR", marketLabel: "Win/Draw/Win - Regular Time" };
    }
    if (up === "IH_H2H_REGULAR" || up === "MATCH_WINNER" || (/(HEAD_TO_HEAD|H2H|MONEYLINE)/.test(up) && !/(PERIOD|1P|2P|3P)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "IH_H2H_REGULAR", marketLabel: "Head To Head - Regular Time" };
    }
    if (up === "IH_BTTS_REGULAR" || up === "BTTS" || (/BOTH_TEAMS_TO_SCORE|BTTS/.test(up) && !/(PERIOD|1P|2P|3P)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "IH_BTTS_REGULAR", marketLabel: "Both Teams To Score - Regular Time" };
    }
    if (up === "IH_OU_TOTAL_GOALS_MATCH" || (/(OVER_UNDER|OU|TOTAL).*GOAL/.test(up) && !/(PERIOD|1P|2P|3P|TEAM)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "IH_OU_TOTAL_GOALS_MATCH", marketLabel: "Over/Under Total Goals - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
}


export interface CricketLifecycleSnapshot {
  phase: "PREMATCH" | "AFTER_TOSS" | "AFTER_1ST_INN";
  prematch?: { side_a?: number | null; side_b?: number | null; captured_at?: string } | null;
  after_toss?: { side_a?: number | null; side_b?: number | null; shift_a_pct?: number; captured_at?: string } | null;
  after_1st_inn?: { side_a?: number | null; side_b?: number | null; inn1_score?: string; captured_at?: string } | null;
}

export interface HistoricalWinPctStat {
  win_pct: number;
  wins: number;
  total: number;
  band: string;
}

export interface MatchMarketInsight {
  cricketLifecycle?: CricketLifecycleSnapshot | null;
  historicalWinPct?: HistoricalWinPctStat | null;
  marketLabel?: string;
}

const MARKET_ID_TO_LABEL: Record<string, string> = Object.fromEntries(
  Object.values(DAFABET_SPORT_MARKETS)
    .flat()
    .map((m) => [m.id, m.label])
);

export function getDafabetMarketLabel(marketKey: string | null | undefined): string {
  const k = String(marketKey || "").toUpperCase();
  if (MARKET_ID_TO_LABEL[k]) return MARKET_ID_TO_LABEL[k];
  if (k === "MATCH_WINNER" || k === "HEAD_TO_HEAD_MATCH") return "Head To Head - Match";
  if (k === "1X2" || k === "WDW_REGULAR") return "Win/Draw/Win - Regular Time";
  if (k === "BTTS" || k === "BTTS_REGULAR") return "Both Teams To Score - Regular Time";
  if (k === "DOUBLE_CHANCE" || k === "DOUBLE_CHANCE_REGULAR") return "Double Chance - Regular Time";
  if (k === "OU_LADDER" || k === "OVER_UNDER_REGULAR" || k === "TOTALS") return "Over/Under - Regular Time";
  return k.replace(/_/g, " ");
}
