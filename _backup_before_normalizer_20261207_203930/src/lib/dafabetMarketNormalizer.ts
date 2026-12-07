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
}

export const DAFABET_SPORT_ORDER: { id: DafabetSportKey; label: string }[] = [
  { id: "ALL", label: "All Sports" },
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
    { id: "HEAD_TO_HEAD", label: "Head To Head" },
    { id: "OVER_UNDER", label: "Over / Under" },
    { id: "WDW_REGULAR", label: "Win/Draw/Win - Regular Time" },
    { id: "CORRECT_SCORE", label: "Correct Score" },
  ],
  CRICKET: [
    { id: "CR_H2H_MATCH", label: "Head To Head - Match" },
    { id: "CR_TOTAL_SPREADS_1ST_INN", label: "Total Spreads - 1st Innings*" },
    { id: "CR_AFTER_1ST_INN_WINNER", label: "After First innings winner - Match" },
  ],
  FOOTBALL: [
    { id: "FB_WDW_REGULAR", label: "Win/Draw/Win - Regular Time" },
    { id: "FB_WDW_FIRST_HALF", label: "Win/Draw/Win - First Half" },
    { id: "FB_OU_REGULAR", label: "Over/Under - Regular Time" },
    { id: "FB_DOUBLE_CHANCE_REGULAR", label: "Double Chance - Regular Time" },
    { id: "FB_BTTS_REGULAR", label: "Both Teams To Score - Regular Time" },
  ],
  TENNIS: [
    { id: "TN_H2H_MATCH", label: "Head To Head - Match" },
    { id: "TN_EXACT_SETS_MATCH", label: "Exact number of sets - Match" },
    { id: "TN_OU_GAMES_MATCH", label: "Over/Under Games - Match" },
    { id: "TN_CORRECT_SCORE_MATCH", label: "Correct Score - Match" },
  ],
  BASKETBALL: [
    { id: "BK_H2H_MATCH", label: "Head To Head - Match" },
    { id: "BK_OU_MATCH", label: "Over/Under - Match" },
  ],
  VOLLEYBALL: [
    { id: "VB_H2H_MATCH", label: "Head To Head - Match" },
    { id: "VB_OU_POINTS_MATCH", label: "Over/Under Points - Match" },
  ],
  BADMINTON: [
    { id: "BD_H2H_MATCH", label: "Head To Head - Match" },
    { id: "BD_OU_POINTS_MATCH", label: "Over/Under - Points - Match" },
    { id: "BD_NUM_GAMES_MATCH", label: "Number of games played - Match" },
  ],
  TABLE_TENNIS: [
    { id: "TT_H2H_MATCH", label: "Head To Head - Match" },
    { id: "TT_OU_POINTS_MATCH", label: "Over/Under Points - Match" },
    { id: "TT_CORRECT_SCORE_MATCH", label: "Correct Score - Match" },
  ],
  ICE_HOCKEY: [
    { id: "IH_H2H_REGULAR", label: "Head To Head - Regular Time" },
    { id: "IH_OU_TOTAL_GOALS_MATCH", label: "Over/Under Total Goals - Match" },
  ],
};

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
    if (up === "CR_H2H_MATCH" || (/HEAD_TO_HEAD|H2H|MATCH_WINNER/.test(up) && !/1ST|FIRST|INN|TOSS/.test(up))) {
      return { allowed: true, sportKey, marketKey: "CR_H2H_MATCH", marketLabel: "Head To Head - Match" };
    }
    if (up === "CR_TOTAL_SPREADS_1ST_INN" || (/(TOTAL_SPREAD|SPREAD|TOTAL_RUNS|1ST_INN|FIRST_INN)/.test(up) && !/WINNER|AFTER/.test(up))) {
      return { allowed: true, sportKey, marketKey: "CR_TOTAL_SPREADS_1ST_INN", marketLabel: "Total Spreads - 1st Innings*" };
    }
    if (up === "CR_AFTER_1ST_INN_WINNER" || /(AFTER_FIRST_INN|AFTER_1ST_INN|POST_1ST_INN).*WINNER/.test(up)) {
      return { allowed: true, sportKey, marketKey: "CR_AFTER_1ST_INN_WINNER", marketLabel: "After First innings winner - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "FOOTBALL") {
    if (up === "FB_WDW_FIRST_HALF" || (/(WIN_DRAW_WIN|WDW|1X2)/.test(up) && /(FIRST_HALF|1ST_HALF|1H|HT)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "FB_WDW_FIRST_HALF", marketLabel: "Win/Draw/Win - First Half" };
    }
    if (up === "FB_WDW_REGULAR" || (/(WIN_DRAW_WIN|WDW|1X2)/.test(up) && !/(HALF|1H|2H|HT)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "FB_WDW_REGULAR", marketLabel: "Win/Draw/Win - Regular Time" };
    }
    if (up === "FB_OU_REGULAR" || (/^(OVER_UNDER|OU|TOTAL_GOALS)/.test(up) && !/(HALF|1H|2H|HT|CORNER|CARD|TEAM)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "FB_OU_REGULAR", marketLabel: "Over/Under - Regular Time" };
    }
    if (up === "FB_DOUBLE_CHANCE_REGULAR" || (/DOUBLE_CHANCE/.test(up) && !/(HALF|1H|2H|HT)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "FB_DOUBLE_CHANCE_REGULAR", marketLabel: "Double Chance - Regular Time" };
    }
    if (up === "FB_BTTS_REGULAR" || (/BOTH_TEAMS_TO_SCORE|BTTS/.test(up) && !/(HALF|1H|2H|HT)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "FB_BTTS_REGULAR", marketLabel: "Both Teams To Score - Regular Time" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "TENNIS") {
    if (up === "TN_H2H_MATCH" || (/HEAD_TO_HEAD|H2H|MATCH_WINNER/.test(up) && !/SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "TN_H2H_MATCH", marketLabel: "Head To Head - Match" };
    }
    if (up === "TN_EXACT_SETS_MATCH" || /EXACT_NUMBER_OF_SETS|EXACT_SETS/.test(up)) {
      return { allowed: true, sportKey, marketKey: "TN_EXACT_SETS_MATCH", marketLabel: "Exact number of sets - Match" };
    }
    if (up === "TN_OU_GAMES_MATCH" || (/(OVER_UNDER|OU|TOTAL).*GAME/.test(up) && !/SET_1|SET1|1ST_SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "TN_OU_GAMES_MATCH", marketLabel: "Over/Under Games - Match" };
    }
    if (up === "TN_CORRECT_SCORE_MATCH" || (/CORRECT_SCORE|SET_SCORE/.test(up) && !/SET_1|SET1/.test(up))) {
      return { allowed: true, sportKey, marketKey: "TN_CORRECT_SCORE_MATCH", marketLabel: "Correct Score - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "BASKETBALL") {
    if (up === "BK_H2H_MATCH" || (/HEAD_TO_HEAD|H2H|MATCH_WINNER|MONEYLINE/.test(up) && !/(HALF|1H|2H|QTR|QUARTER)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "BK_H2H_MATCH", marketLabel: "Head To Head - Match" };
    }
    if (up === "BK_OU_MATCH" || (/^(OVER_UNDER|OU|TOTAL_POINTS|TOTALS)/.test(up) && !/(HALF|1H|2H|QTR|QUARTER|TEAM)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "BK_OU_MATCH", marketLabel: "Over/Under - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "VOLLEYBALL") {
    if (up === "VB_H2H_MATCH" || (/HEAD_TO_HEAD|H2H|MATCH_WINNER/.test(up) && !/SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "VB_H2H_MATCH", marketLabel: "Head To Head - Match" };
    }
    if (up === "VB_OU_POINTS_MATCH" || (/(OVER_UNDER|OU|TOTAL).*POINT/.test(up) && !/SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "VB_OU_POINTS_MATCH", marketLabel: "Over/Under Points - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "BADMINTON") {
    if (up === "BD_H2H_MATCH" || (/HEAD_TO_HEAD|H2H|MATCH_WINNER/.test(up) && !/GAME|SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "BD_H2H_MATCH", marketLabel: "Head To Head - Match" };
    }
    if (up === "BD_OU_POINTS_MATCH" || (/(OVER_UNDER|OU|TOTAL).*POINT/.test(up) && !/GAME|SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "BD_OU_POINTS_MATCH", marketLabel: "Over/Under - Points - Match" };
    }
    if (up === "BD_NUM_GAMES_MATCH" || /NUMBER_OF_GAMES|NUM_GAMES|EXACT_GAMES|TOTAL_GAMES_PLAYED/.test(up)) {
      return { allowed: true, sportKey, marketKey: "BD_NUM_GAMES_MATCH", marketLabel: "Number of games played - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "TABLE_TENNIS") {
    if (up === "TT_H2H_MATCH" || (/HEAD_TO_HEAD|H2H|MATCH_WINNER/.test(up) && !/GAME|SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "TT_H2H_MATCH", marketLabel: "Head To Head - Match" };
    }
    if (up === "TT_OU_POINTS_MATCH" || (/(OVER_UNDER|OU|TOTAL).*POINT/.test(up) && !/GAME|SET/.test(up))) {
      return { allowed: true, sportKey, marketKey: "TT_OU_POINTS_MATCH", marketLabel: "Over/Under Points - Match" };
    }
    if (up === "TT_CORRECT_SCORE_MATCH" || /CORRECT_SCORE|MATCH_SCORE|EXACT_SCORE/.test(up)) {
      return { allowed: true, sportKey, marketKey: "TT_CORRECT_SCORE_MATCH", marketLabel: "Correct Score - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  if (sportKey === "ICE_HOCKEY") {
    if (up === "IH_H2H_REGULAR" || (/(HEAD_TO_HEAD|H2H|1X2|WIN_DRAW_WIN)/.test(up) && !/(PERIOD|1P|2P|3P|OT)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "IH_H2H_REGULAR", marketLabel: "Head To Head - Regular Time" };
    }
    if (up === "IH_OU_TOTAL_GOALS_MATCH" || (/(OVER_UNDER|OU|TOTAL).*GOAL/.test(up) && !/(PERIOD|1P|2P|3P|TEAM)/.test(up))) {
      return { allowed: true, sportKey, marketKey: "IH_OU_TOTAL_GOALS_MATCH", marketLabel: "Over/Under Total Goals - Match" };
    }
    return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
  }

  return { allowed: false, sportKey, marketKey: up, marketLabel: raw };
}
