import * as XLSX from "xlsx";
import { getSupabaseBrowserClient } from "@/lib/supabase";

export interface ExportDateRange {
  fromDate?: string; // YYYY-MM-DD
  toDate?: string;   // YYYY-MM-DD
}

type RowRecord = Record<string, unknown>;

const DATE_CANDIDATE_KEYS = [
  "fetched_at",
  "graded_at",
  "commence_time",
  "kickoff_at",
  "match_date",
  "event_date",
  "created_at",
  "updated_at",
];

const GAME_ID_KEYS = [
  "match_id",
  "event_id",
  "fixture_id",
  "game_id",
  "eventId",
  "matchId",
];

const GAME_LABEL_KEYS = [
  "match_name",
  "event_name",
  "fixture_name",
  "matchup",
  "game_label",
  "event",
  "match",
];

const LEAGUE_KEYS = ["league_name", "league", "competition", "tournament"];
const SPORT_KEYS = ["sport", "sport_key", "sport_title", "sport_name", "category"];

function extractIsoDate(val: unknown): string | null {
  if (typeof val !== "string" || !val.trim()) return null;
  const trimmed = val.trim();
  const ymdMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (ymdMatch) return ymdMatch[1];
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

export function filterRowsByDateRange(
  rows: RowRecord[],
  range?: ExportDateRange,
  preferredKeys: string[] = []
): RowRecord[] {
  const from = range?.fromDate?.trim() || "";
  const to = range?.toDate?.trim() || "";
  if (!from && !to) return rows;

  const keysToCheck = Array.from(new Set([...preferredKeys, ...DATE_CANDIDATE_KEYS]));

  return rows.filter((row) => {
    let rowDate: string | null = null;
    for (const k of keysToCheck) {
      if (k in row) {
        rowDate = extractIsoDate(row[k]);
        if (rowDate) break;
      }
    }
    if (!rowDate) return true;
    if (from && rowDate < from) return false;
    if (to && rowDate > to) return false;
    return true;
  });
}

function pickFirstString(row: RowRecord, keys: string[]): string {
  for (const k of keys) {
    const v = row[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number") return String(v);
  }
  return "";
}

function detectSportLabel(row: RowRecord, league: string, gameTitle: string): string {
  const rawSport = pickFirstString(row, SPORT_KEYS).toLowerCase();
  const combined = `${rawSport} ${league} ${gameTitle}`.toLowerCase();

  if (rawSport.includes("cricket") || /\b(ipl|bbl|wbbl|t20|odi|test|hallyburton|vijay hazare|cricket)\b/.test(combined)) {
    return "Cricket";
  }
  if (rawSport.includes("tennis") || /\b(atp|wta|itf|grand slam|wimbledon|roland garros|us open|australian open|tennis)\b/.test(combined)) {
    return "Tennis";
  }
  if (
    rawSport.includes("soccer") ||
    rawSport.includes("football") ||
    /\b(fc|cf|sc|cd|united|city|athletic|atletico|laliga|premier league|serie a|bundesliga|ligue 1|colombia|football|soccer)\b/.test(
      combined
    )
  ) {
    return "FootBall";
  }
  if (rawSport.includes("basketball") || /\b(nba|wnba|euroleague|basketball)\b/.test(combined)) {
    return "Basketball";
  }
  if (rawSport.includes("hockey") || /\b(nhl|hockey)\b/.test(combined)) {
    return "Ice Hockey";
  }
  if (rawSport.includes("volleyball") || /\b(volleyball)\b/.test(combined)) {
    return "Volleyball";
  }
  if (rawSport.includes("badminton") || /\b(bwf|badminton)\b/.test(combined)) {
    return "Badminton";
  }
  if (rawSport.includes("esport") || /\b(cs2|dota|lol|valorant|esports)\b/.test(combined)) {
    return "Esports";
  }

  if (rawSport) {
    return rawSport
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return "FootBall";
}

export function getGameKeyAndTitle(row: RowRecord, index: number): { key: string; title: string } {
  const idVal = pickFirstString(row, GAME_ID_KEYS);
  const labelVal = pickFirstString(row, GAME_LABEL_KEYS);

  const home = pickFirstString(row, ["home_team", "homeTeam", "team_home", "home"]);
  const away = pickFirstString(row, ["away_team", "awayTeam", "team_away", "away"]);
  const teamsLabel = home && away ? `${home} vs ${away}` : home || away;

  const title = labelVal || teamsLabel || (idVal ? `Game ${idVal}` : `Game ${index + 1}`);
  const key = idVal || title;
  return { key, title };
}

function sanitizeExcelCell(val: unknown): string | number | boolean {
  if (val === null || val === undefined) return "";
  if (typeof val === "number" || typeof val === "boolean") return val;
  const raw = typeof val === "object" ? JSON.stringify(val) : String(val);
  if (/^[=+\-@\t\r]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

function sanitizeSheetName(rawTitle: string, usedNames: Set<string>): string {
  const cleaned = rawTitle
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "Game";
  const base = cleaned.slice(0, 31);

  if (!usedNames.has(base.toLowerCase())) {
    usedNames.add(base.toLowerCase());
    return base;
  }

  let counter = 2;
  while (true) {
    const suffix = ` (${counter})`;
    const candidate = `${cleaned.slice(0, Math.max(1, 31 - suffix.length))}${suffix}`;
    if (!usedNames.has(candidate.toLowerCase())) {
      usedNames.add(candidate.toLowerCase());
      return candidate;
    }
    counter += 1;
  }
}

function buildRangeSuffix(range?: ExportDateRange): string {
  const from = range?.fromDate?.trim() || "";
  const to = range?.toDate?.trim() || "";
  const today = new Date().toISOString().slice(0, 10);
  if (from && to) return `${from}_to_${to}`;
  if (from) return `from_${from}`;
  if (to) return `to_${to}`;
  return today;
}

function extractNumericOdds(row: RowRecord): number[] {
  const nums: number[] = [];
  for (const [key, val] of Object.entries(row)) {
    if (!/odd|price|line|total|handicap|fair/i.test(key)) continue;
    const n = typeof val === "number" ? val : Number(val);
    if (Number.isFinite(n) && n > 0) nums.push(n);
  }
  return nums;
}

function setAutoColumnWidths(
  ws: XLSX.WorkSheet,
  rows: Record<string, string | number | boolean>[]
): void {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  ws["!cols"] = keys.map((key) => {
    let maxLen = String(key).length;
    for (const r of rows) {
      const cellStr = String(r[key] ?? "");
      if (cellStr.length > maxLen) maxLen = cellStr.length;
    }
    return { wch: Math.min(Math.max(maxLen + 3, 12), 42) };
  });
}

function buildPerGameWorkbook(
  mode: "odds" | "results",
  rows: RowRecord[],
  range?: ExportDateRange
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set<string>();

  const grouped = new Map<
    string,
    { title: string; sport: string; league: string; latestDate: string; rows: RowRecord[] }
  >();

  rows.forEach((row, idx) => {
    const { key, title } = getGameKeyAndTitle(row, idx);
    const league = pickFirstString(row, LEAGUE_KEYS) || "General";
    const sport = detectSportLabel(row, league, title);
    const rowDate =
      extractIsoDate(
        mode === "odds"
          ? row.fetched_at ?? row.commence_time ?? row.created_at
          : row.graded_at ?? row.commence_time ?? row.created_at
      ) || "";

    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {
        title,
        sport,
        league,
        latestDate: rowDate,
        rows: [row],
      });
    } else {
      existing.rows.push(row);
      if (rowDate && (!existing.latestDate || rowDate > existing.latestDate)) {
        existing.latestDate = rowDate;
      }
    }
  });

  const overviewRows: Record<string, string | number | boolean>[] = [];
  const gameSheets: { sheetName: string; rows: Record<string, string | number | boolean>[] }[] = [];

  Array.from(grouped.values()).forEach((group, groupIdx) => {
    const sheetName = sanitizeSheetName(group.title, usedSheetNames);
    const allOddsVals = group.rows.flatMap(extractNumericOdds);
    const minOdd = allOddsVals.length ? Math.min(...allOddsVals) : "";
    const maxOdd = allOddsVals.length ? Math.max(...allOddsVals) : "";

    const summary: Record<string, string | number | boolean> = {
      "#": groupIdx + 1,
      Sport: sanitizeExcelCell(group.sport),
      Game: sanitizeExcelCell(group.title),
      "Excel Tab": sanitizeExcelCell(sheetName),
      League: sanitizeExcelCell(group.league),
      Date: sanitizeExcelCell(group.latestDate),
      Records: group.rows.length,
      "Min Odds/Line": minOdd,
      "Max Odds/Line": maxOdd,
    };

    if (mode === "results") {
      let wins = 0;
      let losses = 0;
      let pushes = 0;
      for (const r of group.rows) {
        const outcome = String(r.outcome ?? r.result ?? r.status ?? "").toUpperCase();
        if (outcome.startsWith("W") || outcome === "WIN" || outcome === "WON") wins += 1;
        else if (outcome.startsWith("L") || outcome === "LOSS" || outcome === "LOST") losses += 1;
        else if (outcome.includes("PUSH") || outcome === "VOID") pushes += 1;
      }
      summary.Wins = wins;
      summary.Losses = losses;
      summary.Pushes = pushes;
    }

    overviewRows.push(summary);

    const formattedGameRows = group.rows.map((r) => {
      const cleanRow: Record<string, string | number | boolean> = {
        Sport: sanitizeExcelCell(group.sport),
        Game: sanitizeExcelCell(group.title),
        Date: sanitizeExcelCell(group.latestDate),
      };
      for (const [k, v] of Object.entries(r)) {
        cleanRow[k] = sanitizeExcelCell(v);
      }
      return cleanRow;
    });

    gameSheets.push({ sheetName, rows: formattedGameRows });
  });

  const overviewSheetName = sanitizeSheetName("Overview", usedSheetNames);
  const finalOverviewRows = overviewRows.length
    ? overviewRows
    : [
        {
          Status: "No records matched the selected date range",
          From: range?.fromDate || "Any",
          To: range?.toDate || "Any",
        },
      ];
  const overviewWs = XLSX.utils.json_to_sheet(finalOverviewRows);
  setAutoColumnWidths(overviewWs, finalOverviewRows);
  XLSX.utils.book_append_sheet(wb, overviewWs, overviewSheetName);

  for (const gs of gameSheets) {
    const ws = XLSX.utils.json_to_sheet(gs.rows);
    setAutoColumnWidths(ws, gs.rows);
    XLSX.utils.book_append_sheet(wb, ws, gs.sheetName);
  }

  return wb;
}

export async function downloadOddsHistoryWorkbook(range?: ExportDateRange): Promise<number> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return 0;

  const { data, error } = await supabase
    .from("prematch_totals")
    .select("*")
    .order("fetched_at", { ascending: false })
    .limit(10000);

  if (error) throw error;
  const filtered = filterRowsByDateRange((data ?? []) as RowRecord[], range, [
    "fetched_at",
    "commence_time",
    "match_date",
  ]);
  const wb = buildPerGameWorkbook("odds", filtered, range);
  const suffix = buildRangeSuffix(range);
  XLSX.writeFile(wb, `ovrline_odds_by_game_${suffix}.xlsx`);
  return filtered.length;
}

export async function downloadSettledResultsWorkbook(range?: ExportDateRange): Promise<number> {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) return 0;

  const { data, error } = await supabase
    .from("graded_line_outcomes")
    .select("*")
    .order("graded_at", { ascending: false })
    .limit(10000);

  if (error) throw error;
  const filtered = filterRowsByDateRange((data ?? []) as RowRecord[], range, [
    "graded_at",
    "commence_time",
    "match_date",
  ]);
  const wb = buildPerGameWorkbook("results", filtered, range);
  const suffix = buildRangeSuffix(range);
  XLSX.writeFile(wb, `ovrline_results_by_game_${suffix}.xlsx`);
  return filtered.length;
}
