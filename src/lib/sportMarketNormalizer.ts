export interface SportMarketDefinition {
  id: string;
  label: string;
  kind: "H2H" | "TOTAL" | "SPECIAL";
}

export const SPORT_MARKET_CATALOG: Record<string, SportMarketDefinition[]> = {
  CRICKET: [
    { id: "CR_H2H_MATCH", label: "Head To Head - Match", kind: "H2H" },
    { id: "CR_TOTAL_SPREADS_1ST_INN", label: "Total Spreads - 1st Innings*", kind: "TOTAL" },
    { id: "CR_AFTER_1ST_INN_WINNER", label: "After First innings winner- Match", kind: "H2H" },
  ],
  FOOTBALL: [
    { id: "FB_WDW_REGULAR", label: "Win/Draw/Win - Regular Time", kind: "H2H" },
    { id: "FB_WDW_FIRST_HALF", label: "Win/Draw/Win - First Half", kind: "H2H" },
    { id: "FB_OU_REGULAR", label: "Over/Under - Regular Time", kind: "TOTAL" },
    { id: "FB_DOUBLE_CHANCE_REGULAR", label: "Double Chance - Regular Time", kind: "SPECIAL" },
    { id: "FB_BTTS_REGULAR", label: "Both Teams To Score - Regular Time", kind: "SPECIAL" },
  ],
  TENNIS: [
    { id: "TN_H2H_MATCH", label: "Head To Head - Match", kind: "H2H" },
    { id: "TN_EXACT_SETS_MATCH", label: "Exact number of sets - Match", kind: "SPECIAL" },
    { id: "TN_OU_GAMES_MATCH", label: "Over/Under Games - Match", kind: "TOTAL" },
    { id: "TN_CORRECT_SCORE_MATCH", label: "Correct Score - Match", kind: "SPECIAL" },
  ],
  BASKETBALL: [
    { id: "BK_H2H_MATCH", label: "Head to Head - Match", kind: "H2H" },
    { id: "BK_OU_MATCH", label: "Over/Under - Match", kind: "TOTAL" },
  ],
  VOLLEYBALL: [
    { id: "VB_H2H_MATCH", label: "Head To Head - Match", kind: "H2H" },
    { id: "VB_OU_POINTS_MATCH", label: "Over/Under Points - Match", kind: "TOTAL" },
  ],
  BADMINTON: [
    { id: "BD_H2H_MATCH", label: "Head To Head - Match", kind: "H2H" },
    { id: "BD_OU_POINTS_MATCH", label: "Over/Under - Points - Match", kind: "TOTAL" },
    { id: "BD_NUM_GAMES_MATCH", label: "Number of games played - Match", kind: "SPECIAL" },
  ],
  TABLE_TENNIS: [
    { id: "TT_H2H_MATCH", label: "Head To Head - Match", kind: "H2H" },
    { id: "TT_OU_POINTS_MATCH", label: "Over/Under Points - Match", kind: "TOTAL" },
    { id: "TT_CORRECT_SCORE_MATCH", label: "Correct Score - Match", kind: "SPECIAL" },
  ],
  ICE_HOCKEY: [
    { id: "IH_H2H_REGULAR", label: "Head To Head - Regular Time", kind: "H2H" },
    { id: "IH_OU_TOTAL_GOALS_MATCH", label: "Over/Under Total Goals - Match", kind: "TOTAL" },
  ],
};

export function normalizeSportKey(rawSport?: string | null): string {
  const s = String(rawSport || "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (s.includes("CRICKET")) return "CRICKET";
  if (s.includes("FOOTBALL") || s.includes("SOCCER")) return "FOOTBALL";
  if (s.includes("TABLE_TENNIS") || s.includes("PING_PONG")) return "TABLE_TENNIS";
  if (s.includes("TENNIS")) return "TENNIS";
  if (s.includes("BASKETBALL")) return "BASKETBALL";
  if (s.includes("VOLLEYBALL")) return "VOLLEYBALL";
  if (s.includes("BADMINTON")) return "BADMINTON";
  if (s.includes("ICE_HOCKEY") || s.includes("HOCKEY")) return "ICE_HOCKEY";
  return s || "FOOTBALL";
}

export function resolveSportMarket(params: {
  sport?: string | null;
  rawMarket?: string | null;
  side: string;
  homeTeam: string;
  awayTeam: string;
}): {
  sportKey: string;
  marketId: string;
  marketLabel: string;
  displaySide: string;
  kind: "H2H" | "TOTAL" | "SPECIAL";
} {
  const sportKey = normalizeSportKey(params.sport);
  const catalog = SPORT_MARKET_CATALOG[sportKey] || SPORT_MARKET_CATALOG.FOOTBALL;
  const primary = catalog[0];
  const rawUpper = String(params.rawMarket || "").trim().toUpperCase();
  const sideUp = String(params.side || "").trim().toUpperCase();
  const isTotalSide = sideUp === "OVER" || sideUp === "UNDER" || sideUp.startsWith("OVER ") || sideUp.startsWith("UNDER ");

  let marketId = catalog.some((m) => m.id === rawUpper) ? rawUpper : "";
  if (!marketId) {
    if (sportKey === "CRICKET") {
      if (sideUp.includes("1ST INN") || sideUp.includes("INNINGS")) {
        marketId = isTotalSide ? "CR_TOTAL_SPREADS_1ST_INN" : "CR_AFTER_1ST_INN_WINNER";
      } else {
        marketId = "CR_H2H_MATCH";
      }
    } else if (sportKey === "FOOTBALL") {
      if (["YES", "NO", "BTTS YES", "BTTS NO", "GG", "NG"].includes(sideUp)) {
        marketId = "FB_BTTS_REGULAR";
      } else if (["1X", "X2", "12", "HOME/DRAW", "DRAW/AWAY", "HOME/AWAY"].includes(sideUp)) {
        marketId = "FB_DOUBLE_CHANCE_REGULAR";
      } else if (sideUp.startsWith("1H ") || sideUp.includes("FIRST HALF")) {
        marketId = "FB_WDW_FIRST_HALF";
      } else if (isTotalSide) {
        marketId = "FB_OU_REGULAR";
      } else {
        marketId = "FB_WDW_REGULAR";
      }
    } else if (sportKey === "TENNIS") {
      if (/^\d+-\d+$/.test(sideUp)) {
        marketId = "TN_CORRECT_SCORE_MATCH";
      } else if (sideUp.includes("SET")) {
        marketId = "TN_EXACT_SETS_MATCH";
      } else if (isTotalSide || sideUp.includes("GAME")) {
        marketId = "TN_OU_GAMES_MATCH";
      } else {
        marketId = "TN_H2H_MATCH";
      }
    } else if (sportKey === "BASKETBALL") {
      marketId = isTotalSide ? "BK_OU_MATCH" : "BK_H2H_MATCH";
    } else if (sportKey === "VOLLEYBALL") {
      marketId = isTotalSide ? "VB_OU_POINTS_MATCH" : "VB_H2H_MATCH";
    } else if (sportKey === "BADMINTON") {
      if (sideUp.includes("GAME")) {
        marketId = "BD_NUM_GAMES_MATCH";
      } else if (isTotalSide) {
        marketId = "BD_OU_POINTS_MATCH";
      } else {
        marketId = "BD_H2H_MATCH";
      }
    } else if (sportKey === "TABLE_TENNIS") {
      if (/^\d+-\d+$/.test(sideUp)) {
        marketId = "TT_CORRECT_SCORE_MATCH";
      } else if (isTotalSide) {
        marketId = "TT_OU_POINTS_MATCH";
      } else {
        marketId = "TT_H2H_MATCH";
      }
    } else if (sportKey === "ICE_HOCKEY") {
      marketId = isTotalSide ? "IH_OU_TOTAL_GOALS_MATCH" : "IH_H2H_REGULAR";
    } else {
      marketId = primary.id;
    }
  }

  const def = catalog.find((m) => m.id === marketId) || primary;
  const home = String(params.homeTeam || "Team A").trim();
  const away = String(params.awayTeam || "Team B").trim();
  let displaySide = params.side;
  if (def.kind === "H2H") {
    if (sideUp === "OVER" || sideUp === "HOME" || sideUp === "1") {
      displaySide = home + " vs " + away + " (" + home + ")";
    } else if (sideUp === "UNDER" || sideUp === "AWAY" || sideUp === "2") {
      displaySide = home + " vs " + away + " (" + away + ")";
    } else if (sideUp === "DRAW" || sideUp === "X") {
      displaySide = home + " vs " + away + " (Draw)";
    } else {
      displaySide = home + " vs " + away + " · " + params.side;
    }
  }

  return {
    sportKey,
    marketId: def.id,
    marketLabel: def.label,
    displaySide,
    kind: def.kind,
  };
}