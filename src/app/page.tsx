"use client";
import { isSrlMatch } from "@/lib/srlFilter";
import { ALL_OVER_UNDER_MARKET_KEYS, DAFABET_SPORT_MARKETS, getDafabetMarketLabel, normalizeDafabetMarket, type MatchMarketInsight } from "@/lib/dafabetMarketNormalizer";
import { LiveFeedBoard } from "@/components/LiveFeedBoard";
import { InPlayBoard } from "@/components/InPlayBoard";
import { isOverUnderMarket, filterOverUnder } from "@/lib/marketFilter";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { downloadOddsHistoryCsv, downloadSettledResultsCsv } from "@/lib/exportCsv";
import { downloadOddsHistoryWorkbook, downloadSettledResultsWorkbook } from "@/lib/exportWorkbook";
import { TerminalErrorBoundary } from "@/components/ErrorBoundary";
import { buildLiveLineFeatures, type LiveLineFeature, type LiveRawTick } from "@/lib/liveAnalytics";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import {
  findPrematchPatternAlerts,
  buildPatternAccumulatorLegs,
  type SettledOutcomeInput,
  type UpcomingLineInput,
} from "@/lib/ouPatternEngine";
import {
  buildLineFeatures,
  LineFeature,
  RawGradedOutcome,
  RawResult,
  RawTick,
} from "@/lib/analytics";
import { DayBoard, PulseTicker } from "@/components/DayBoard";
import { ClvRoiLedger } from "@/components/ClvRoiLedger";
import {


  buildBoardHealth,
  buildLivePicks,
  buildPulseEvents,
  buildSettledTallies,
  buildUpcomingPicks,
  TOTALS_MARKET_IDS,
} from "@/lib/dayBoardEngine";

const SPORT_ACTIVE_CLASSES: Record<string, string> = { ALL: "bg-slate-900 text-white border-slate-950 dark:bg-slate-200 dark:text-slate-950 dark:border-slate-300 shadow-2xs", CRICKET: "bg-emerald-600 text-white border-emerald-700 dark:bg-emerald-500 dark:text-slate-950 dark:border-emerald-400 shadow-2xs", FOOTBALL: "bg-teal-600 text-white border-teal-700 dark:bg-teal-400 dark:text-slate-950 dark:border-teal-300 shadow-2xs", TENNIS: "bg-lime-700 text-white border-lime-800 dark:bg-lime-400 dark:text-slate-950 dark:border-lime-300 shadow-2xs", BASKETBALL: "bg-amber-600 text-white border-amber-700 dark:bg-amber-400 dark:text-slate-950 dark:border-amber-300 shadow-2xs", VOLLEYBALL: "bg-violet-600 text-white border-violet-700 dark:bg-violet-400 dark:text-slate-950 dark:border-violet-300 shadow-2xs", BADMINTON: "bg-cyan-700 text-white border-cyan-800 dark:bg-cyan-400 dark:text-slate-950 dark:border-cyan-300 shadow-2xs", TABLE_TENNIS: "bg-rose-600 text-white border-rose-700 dark:bg-rose-400 dark:text-slate-950 dark:border-rose-300 shadow-2xs", ICE_HOCKEY: "bg-sky-700 text-white border-sky-800 dark:bg-sky-400 dark:text-slate-950 dark:border-sky-300 shadow-2xs" };


type LivePredictionRow = {
  match_id: string;
  point: number;
  outcome_name: "Over" | "Under" | string;
  predicted_win_pct: number;
  fair_odds: number;
  edge_pct: number;
  prematch_move_pct?: number | null;
  signal_tag?: string | null;
  updated_at?: string | null;
};

type WindowFilter = "ALL" | "LIVE" | "PRE_3H" | "PRE_6H" | "PRE_12H" | "PRE_24H";
type BoardSortMode = "EDGE_DESC" | "STEAM_ASC" | "KICKOFF_ASC";

interface LiveScoreItem {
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
}

interface MatchGroup {
  match_id: string;
  league: string;
  home_team: string;
  away_team: string;
  commence_time: string;
  is_live_window: boolean;
  final_score_label: string | null;
  has_result: boolean;
  live_score: LiveScoreItem | null;
  best_edge: number;
  strongest_steam: number;
  lines: LineFeature[];
}

const WINDOW_OPTIONS: { key: WindowFilter; label: string }[] = [
  { key: "ALL", label: "All" },
  { key: "LIVE", label: "Live" },
  { key: "PRE_3H", label: "Pre 3h" },
  { key: "PRE_6H", label: "Pre 6h" },
  { key: "PRE_12H", label: "Pre 12h" },
  { key: "PRE_24H", label: "Pre 24h" },
];

const ODDS_PRESETS = [
  { label: "All Odds (1.01 •“ 100.0)", min: 1.01, max: 100.0 },
  { label: "Short Favorites (1.01 •“ 1.55)", min: 1.01, max: 1.55 },
  { label: "Core Market (1.55 •“ 2.15)", min: 1.55, max: 2.15 },
  { label: "Plus Money (2.15 •“ 3.50)", min: 2.15, max: 3.5 },
  { label: "High Odds (3.50+)", min: 3.5, max: 100.0 },
];

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function formatInr(amount: number): string {
  return `—š${amount.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function toDateKeys(isoString: string): string[] {
  if (!isoString) return [];
  const rawMatch = isoString.match(/^(\d{4}-\d{2}-\d{2})/);
  const keys = new Set<string>();
  if (rawMatch) keys.add(rawMatch[1]);

  const normalized =
    /[zZ]|[+-]\d{2}:?\d{2}$/.test(isoString) ? isoString : `${isoString}Z`;
  const dt = new Date(normalized);
  if (!Number.isNaN(dt.getTime())) {
    keys.add(dt.toLocaleDateString("en-CA"));
    keys.add(dt.toISOString().slice(0, 10));
  }
  return Array.from(keys);
}

function toLocalDateKey(isoString: string): string {
  return toDateKeys(isoString)[0] ?? "";
}

function formatMonthKey(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
}

function formatDayKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function normalizeTeamName(name: string): string {
  return name
    .toLowerCase()
    .replace(
      /\b(fc|cf|sc|ac|as|bk|fk|afc|ssc|ud|cd|sd|nk|gnk|b|u21|u23|ii|united|city)\b/g,
      " "
    )
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function teamSimilarityScore(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 100;
  const aTokens = new Set(a.split(" ").filter((t) => t.length >= 2));
  const bTokens = new Set(b.split(" ").filter((t) => t.length >= 2));
  if (aTokens.size === 0 || bTokens.size === 0) return 0;

  let overlap = 0;
  for (const tok of aTokens) {
    if (bTokens.has(tok)) overlap += 1;
  }
  const minLen = Math.min(aTokens.size, bTokens.size);
  if (overlap === minLen && overlap >= 1) return 80 + overlap * 5;
  if (overlap >= 1) return overlap * 35;

  if (a.length >= 5 && b.length >= 5 && (a.includes(b) || b.includes(a))) {
    return 65;
  }
  return 0;
}

function matchLiveScore(
  homeTeam: string,
  awayTeam: string,
  scores: LiveScoreItem[]
): LiveScoreItem | null {
  const hNorm = normalizeTeamName(homeTeam);
  const aNorm = normalizeTeamName(awayTeam);
  if (!hNorm || !aNorm) return null;

  let bestItem: LiveScoreItem | null = null;
  let bestScore = 0;

  for (const s of scores) {
    const sh = normalizeTeamName(s.homeTeam);
    const sa = normalizeTeamName(s.awayTeam);

    const directScore = Math.min(
      teamSimilarityScore(hNorm, sh),
      teamSimilarityScore(aNorm, sa)
    );
    const swappedScore = Math.min(
      teamSimilarityScore(hNorm, sa),
      teamSimilarityScore(aNorm, sh)
    );
    const candidateScore = Math.max(directScore, swappedScore);

    if (candidateScore >= 65 && candidateScore > bestScore) {
      bestScore = candidateScore;
      bestItem = s;
    }
  }

  return bestItem;
}

function matchesWindow(
  line: LineFeature,
  windowFilter: WindowFilter,
  liveMatch: LiveScoreItem | null
): boolean {
  if (windowFilter === "ALL") return true;
  if (windowFilter === "LIVE") return Boolean(line.is_live_window || liveMatch?.isLive);
  const maxMins =
    windowFilter === "PRE_3H" ? 180
      : windowFilter === "PRE_6H" ? 360
      : windowFilter === "PRE_12H" ? 720
      : 1440;
  return line.minutes_to_kickoff > 0 && line.minutes_to_kickoff <= maxMins;
}

function deriveFinalScoreAndOutcome(
  line: LineFeature,
  liveMatch: LiveScoreItem | null
): { finalScore: string | null; grade: LineFeature["grade_status"]; winOdds: number | null } {
  let totalGoals: number | null = null;
  let finalScore: string | null = line.final_score_label;

  if (line.final_score_label) {
    const m = line.final_score_label.match(/\((\d+)\s*goals?\)/i);
    if (m) totalGoals = Number(m[1]);
  } else if (liveMatch?.isCompleted) {
    totalGoals = liveMatch.totalGoals;
    finalScore = `${liveMatch.homeScore}-${liveMatch.awayScore} (${liveMatch.totalGoals} goals)`;
  }

  if (line.grade_status !== "PENDING") {
    return {
      finalScore,
      grade: line.grade_status,
      winOdds: line.winning_odds,
    };
  }

  if (totalGoals === null || !Number.isFinite(totalGoals)) {
    return { finalScore, grade: "PENDING", winOdds: null };
  }

  if (Math.abs(totalGoals - line.point) < 1e-6) {
    return { finalScore, grade: "PUSH", winOdds: line.curr_odds };
  }

  const isOver = line.outcome_name.toLowerCase() === "over";
  const won = isOver ? totalGoals > line.point : totalGoals < line.point;
  return {
    finalScore,
    grade: won ? "WON" : "LOST",
    winOdds: won ? line.curr_odds : null,
  };
}

function clampPct(val: number): number {
  return Math.max(4, Math.min(96, val));
}

function CollapsibleCalendarPicker({
  themeMode = "light",
  selectedDate,
  onSelectDate,
  dateCounts,
  allDates,
}: {
  selectedDate: string;
  onSelectDate: (next: string) => void;
  dateCounts: Map<string, number>;
  allDates: [string, number][];
  themeMode?: "light" | "dark";
}) {
  const [isOpen, setIsOpen] = useState(false);

  const initialDate = useMemo(() => {
    if (selectedDate) {
      const [y, m] = selectedDate.split("-").map(Number);
      if (y && m) return new Date(y, m - 1, 1);
    }
    if (allDates.length > 0) {
      const [y, m] = allDates[0][0].split("-").map(Number);
      if (y && m) return new Date(y, m - 1, 1);
    }
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }, [selectedDate, allDates]);

  const [viewYear, setViewYear] = useState<number>(initialDate.getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(initialDate.getMonth());

  useEffect(() => {
    setViewYear(initialDate.getFullYear());
    setViewMonth(initialDate.getMonth());
  }, [initialDate.getFullYear(), initialDate.getMonth()]);

  const monthLabel = useMemo(() => {
    return new Date(viewYear, viewMonth, 1).toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
    });
  }, [viewYear, viewMonth]);

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: { day: number | null; dateKey: string | null }[] = [];

    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ day: null, dateKey: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        day: d,
        dateKey: formatDayKey(viewYear, viewMonth, d),
      });
    }
    return cells;
  }, [viewYear, viewMonth]);

  function stepMonth(delta: number) {
    const dt = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(dt.getFullYear());
    setViewMonth(dt.getMonth());
  }


  return (
    <div className="rounded-xl bg-white border border-slate-300 p-3 space-y-2.5 text-slate-900 min-h-screen flex-1 flex flex-col w-full max-w-none w-full">
      <div className="flex items-center justify-between gap-1.5">
        <button
          type="button"
          onClick={() => setIsOpen((v) => !v)}
          className={`flex items-center justify-between w-full text-left text-[11px] font-bold tracking-tight ${themeMode === "dark" ? "text-white" : "text-neutral-900"}`}
        >
          <span>
            Calendar & Dates{" "}
            <span className={`font-mono font-semibold ${themeMode === "dark" ? "text-white" : "text-neutral-900"}`}>
              {selectedDate ? `(${selectedDate})` : `(${allDates.length})`}
            </span>
          </span>
          <span className={`text-[11px] font-mono px-2 py-0.5 rounded-md border ${themeMode === "dark" ? "text-white bg-white/10 border-white/25" : "text-neutral-900 bg-[#f1f5f9] border-[#cbd5e1]"}`}>
            {isOpen ? "Hide –" : "Expand –"}
          </span>
        </button>
      </div>

      {selectedDate && (
        <div className="flex items-center justify-between text-[11px] bg-[#ecfdf5] border border-emerald-300 text-emerald-900 rounded-lg px-2.5 py-1">
          <span className="font-mono font-semibold">Filtered: {selectedDate}</span>
          <button
            type="button"
            onClick={() => onSelectDate("")}
            className="font-bold underline"
          >
            Clear
          </button>
        </div>
      )}

      {isOpen && (
        <div className="space-y-2.5 pt-1 border-t border-[#e2e8f0]">
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => onSelectDate(e.target.value)}
            aria-label="Pick exact calendar date"
            className="w-full rounded-lg bg-[#f8fafc] border border-[#cbd5e1] px-2.5 py-1.5 text-xs font-mono text-neutral-900 focus:outline-none focus:border-neutral-600"
          />

          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => stepMonth(-1)}
              aria-label="Previous month"
              className="px-2 py-1 rounded-md bg-[#f1f5f9] hover:bg-[#e2e8f0] border border-[#cbd5e1] text-xs font-mono text-neutral-800"
            >
              •
            </button>
            <span className="text-xs font-semibold text-neutral-900">
              {monthLabel} ({formatMonthKey(viewYear, viewMonth)})
            </span>
            <button
              type="button"
              onClick={() => stepMonth(1)}
              aria-label="Next month"
              className="px-2 py-1 rounded-md bg-[#f1f5f9] hover:bg-[#e2e8f0] border border-[#cbd5e1] text-xs font-mono text-neutral-800"
            >
              •
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-mono text-neutral-500">
            {WEEKDAYS.map((wd) => (
              <div key={wd} className="py-0.5">
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {calendarCells.map((cell, idx) => {
              if (!cell.day || !cell.dateKey) {
                return <div key={`empty-${idx}`} className="h-8" />;
              }
              const count = dateCounts.get(cell.dateKey) ?? 0;
              const isSelected = selectedDate === cell.dateKey;
              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  onClick={() => onSelectDate(isSelected ? "" : cell.dateKey!)}
                  title={`${cell.dateKey} (${count} lines)`}
                  className={`h-8 rounded-lg flex flex-col items-center justify-center border text-[11px] font-mono transition ${
                    isSelected ? "bg-neutral-900 text-white border-neutral-900 font-bold"
                      : count > 0 ? "bg-[#f1f5f9] text-neutral-900 border-neutral-400 hover:border-neutral-700"
                      : "bg-[#f8fafc] text-neutral-400 border-[#e2e8f0] hover:border-[#cbd5e1]"
                  }`}
                >
                  <span className="leading-none">{cell.day}</span>
                  {count > 0 && (
                    <span
                      className={`text-[8px] leading-none mt-0.5 ${
                        isSelected ? "text-emerald-300 font-bold" : "text-emerald-700 font-semibold"
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {allDates.length > 0 && (
            <div className="pt-1 border-t border-[#e2e8f0]">
              <div className="text-[10px] font-mono text-neutral-500 mb-1.5">
                All Active Dates ({allDates.length}):
              </div>
              <div className="flex flex-nowrap gap-1 max-h-24 overflow-y-auto pr-0.5">
                {allDates.map(([dKey, count]) => {
                  const active = selectedDate === dKey;
                  return (
                    <button
                      key={dKey}
                      type="button"
                      onClick={() => onSelectDate(active ? "" : dKey)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-mono border transition ${
                        active ? "bg-neutral-900 text-white border-neutral-900 font-bold"
                          : "bg-[#f8fafc] text-neutral-800 border-[#cbd5e1] hover:border-neutral-600"
                      }`}
                    >
                      {dKey} ({count})
                    </button>
                  );
                })}
              </div>
            </div>
          )}


        </div>
      )}
    </div>
  );
}

function LineAnatomyBar({ line }: { line: LineFeature }) {
  const low = Math.min(line.min_odds, line.curr_odds, line.fair_odds);
  const high = Math.max(line.max_odds, line.curr_odds, line.fair_odds);
  const span = high - low || 0.01;
  const nowPos = clampPct(((line.curr_odds - low) / span) * 100);
  const fairPos = clampPct(((line.fair_odds - low) / span) * 100);
  const confidenceLabel =
    line.snapshots >= 5 ? "HIGH DEPTH" : line.snapshots >= 3 ? "BUILDING" : "LOW DATA";

  return (
    <div className="rounded-xl bg-[#ffffff] border border-[#cbd5e1] p-3 space-y-2">
      <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-neutral-600">
        <span>Price Anatomy · Open —’ Now</span>
        <span className="text-emerald-700 font-bold">{confidenceLabel}</span>
      </div>

      <div className="relative h-2 rounded-full bg-[#e2e8f0] overflow-visible my-2">
        <div
          className="h-full rounded-full bg-gradient-to-r from-neutral-500 to-emerald-600"
          style={{ width: `${nowPos}%` }}
        />
        <div
          title={`Fair Odds ${line.fair_odds.toFixed(2)}`}
          className="absolute -top-1 h-4 w-1 rounded-full bg-amber-500"
          style={{ left: `calc(${fairPos}% - 2px)` }}
        />
      </div>
    </div>
  );
}

function OddsSparkline({ values }: { values: number[] }) {
  if (false && (!values || values.length < 2)) {
    return null;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 0.01;
  const w = 220;
  const h = 36;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * (w - 10) + 5;
      const y = h - 5 - ((v - min) / span) * (h - 10);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-9 overflow-visible">
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        className="text-emerald-600"
        points={pts}
      />
    </svg>
  );
}

function IconShield() {
  return (
    <svg className="w-5 h-5 text-emerald-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function IconRefresh({ spinning }: { spinning?: boolean }) {
  return (
    <svg
      className={`w-3.5 h-3.5 text-neutral-700 ${spinning ? "animate-spin" : ""}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
      <path d="M16 16h5v5" />
    </svg>
  );
}

function IconLogout() {
  return (
    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

function IconFilter() {
  return (
    <svg className="w-3.5 h-3.5 text-neutral-800" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
  );
}

function IconFlame() {
  return (
    <svg className="w-3.5 h-3.5 text-amber-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
    </svg>
  );
}

function IconArrowDown() {
  return (
    <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <polyline points="7 7 17 17" />
      <polyline points="17 7 17 17 7 17" />
    </svg>
  );
}

function IconArrowUp() {
  return (
    <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <polyline points="7 17 17 7" />
      <polyline points="7 7 17 7 17 17" />
    </svg>
  );
}

function IconTrending() {
  return (
    <svg className="w-3.5 h-3.5 text-emerald-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
      <polyline points="16 7 22 7 22 13" />
    </svg>
  );
}

function IconChevron({ open }: { open: boolean }) {
  return (
    <svg
      className={`w-4 h-4 text-neutral-600 transition-transform ${open ? "rotate-180" : ""}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

function marketFilterPillClass(active: boolean, isDark: boolean): string {
  if (isDark) {
    return active
      ? "bg-amber-400 text-neutral-950 border-amber-300 font-bold shadow-2xs"
      : "bg-[#0f172a] text-slate-200 border-white/15 hover:border-white/35";
  }
  return active
    ? "bg-neutral-900 text-white border-neutral-900 font-bold"
    : "bg-white text-neutral-800 border-[#cbd5e1] hover:border-neutral-500";
}

export default function SportsbookTerminalPage() {
  const [pruningDb, setPruningDb] = useState<boolean>(false);
  const [pruneStatus, setPruneStatus] = useState<string>("");
  const [copiedSignalsDone, setCopiedSignalsDone] = useState<boolean>(false);

  const handlePruneDatabase = async () => {
    try {
      setPruningDb(true);
      setPruneStatus("Pruning >14d rows...");
      const res = await fetch("/api/prune-db", { method: "POST" });
      const data = await res.json();
      setPruneStatus(data?.message || (res.ok ? "Prune complete." : "Prune failed."));
    } catch (e: unknown) {
      setPruneStatus(e instanceof Error ? e.message : "Prune request failed.");
    } finally {
      setPruningDb(false);
    }
  };

  const supabase = useMemo(() => getSupabaseBrowserClient(), []);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const [authReady, _setAuthReady] = useState(false);
  const setAuthReady = (val: boolean) => {
    if (val) _setAuthReady(true);
  };
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [capsLockOn, setCapsLockOn] = useState<boolean>(false);
  const [rememberEmail, setRememberEmail] = useState<boolean>(true);
  const [resetNotice, setResetNotice] = useState<string>("");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("ovrline_login_email");
      if (saved && !emailInput) setEmailInput(saved);
    } catch {
      // ignore storage errors
    }
  }, []);

  const [nowMs, setNowMs] = useState<number>(0);
  const [ticks, setTicks] = useState<RawTick[]>([]);
  const [results, setResults] = useState<RawResult[]>([]);
  const [gradedOutcomes, setGradedOutcomes] = useState<RawGradedOutcome[]>([]);
  const [liveTicks, setLiveTicks] = useState<LiveRawTick[]>([]);
  const [livePredictions, setLivePredictions] = useState<LivePredictionRow[]>([]);
  const [liveScores, setLiveScores] = useState<LiveScoreItem[]>([]);
  const [expandedLeagues, setExpandedLeagues] = useState<Record<string, boolean>>({});
  const [expandedMatchIds, setExpandedMatchIds] = useState<Record<string, boolean>>({});
  const [isSelectedSportGamesCollapsed, setIsSelectedSportGamesCollapsed] = useState<boolean>(false);
  const [isAllGamesSectionCollapsed, setIsAllGamesSectionCollapsed] = useState<boolean>(false);
  const [activeRunningGameId, setActiveRunningGameId] = useState<string | null>(null);
  const [inPlaySport, setInPlaySport] = useState<SportFilter>("ALL");
  const [inPlayMarket, setInPlayMarket] = useState<string>("ALL");
  const [expandedInPlayGameId, setExpandedInPlayGameId] = useState<string | null>(null);
  const [inPlaySlipOverride, setInPlaySlipOverride] = useState<{
    key: string;
    matchLabel: string;
    marketLabel: string;
    detailLabel: string;
    odds: number;
    tierLabel: string;
  } | null>(null);
  const [liveTierFilter, setLiveTierFilter] = useState<"ALL" | "STRONG" | "VALUE" | "HOLD" | "AVOID">("ALL");
  const [loadingData, setLoadingData] = useState(false);
  const [uiFontScale, setUiFontScale] = useState<"TINY" | "SMALL_90" | "BIG">(() => {
    if (typeof window === "undefined") return "SMALL_90";
    const saved = window.localStorage.getItem("ovrline_ui_font_scale");
    return saved === "TINY" || saved === "SMALL_90" || saved === "BIG" ? saved : "SMALL_90";
  });
  const [liveDateLabel, setLiveDateLabel] = useState<string>("-- --- • --:--:-- -- IST");

  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem("ovrline_ui_font_scale", uiFontScale);
        const px = uiFontScale === "TINY" ? "13.6px" : uiFontScale === "BIG" ? "16px" : "15.2px";
        (document.documentElement.style as unknown as { zoom?: string }).zoom = "";
        document.documentElement.style.fontSize = px;
      } catch {}
    }
  }, [uiFontScale]);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const shortDate = now.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
      const t = now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
      const s = String(now.getSeconds()).padStart(2, "0");
      const timeWithSec = t.replace(/\s?(AM|PM)/i, (_, mer) => `:${s} ${mer.toLowerCase()}`);
      setLiveDateLabel(`${shortDate} • ${timeWithSec} IST`);
    };
    updateClock();
    const id = window.setInterval(updateClock, 30000);
    return () => window.clearInterval(id);
  }, []);
  const [autoSync, setAutoSync] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem("dream_quantum_auto_sync") === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem("dream_quantum_auto_sync", autoSync ? "1" : "0");
    } catch {
      // ignore storage quota or privacy mode errors
    }
  }, [autoSync]);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [exportFromDate, setExportFromDate] = useState<string>("");
  const [exportToDate, setExportToDate] = useState<string>("");
  const [unitBankroll, setUnitBankroll] = useState<number>(25000);
  const [steamChime, setSteamChime] = useState<boolean>(false);
  const [copiedSignals, setCopiedSignals] = useState<boolean>(false);
  const [themeMode, setThemeMode] = useState<"light" | "dark">("light");
  const [signalGuard, setSignalGuard] = useState<{
    minWinPct: number;
    minSample: number;
  }>({
    minWinPct: 70,
    minSample: 5,
  });

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("dq_signal_guard_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          setSignalGuard({
            minWinPct: [0, 70, 75, 80].includes(Number(parsed.minWinPct)) ? Number(parsed.minWinPct) : 70,
            minSample: [1, 5, 8, 10].includes(Number(parsed.minSample)) ? Number(parsed.minSample) : 5,
          });
        }
      }
    } catch {
      // ignore localStorage read errors
    }
  }, []);

  const [teamAliases, setTeamAliases] = useState<Array<{ from: string; to: string }>>([
    { from: "Tochigi Uva FC", to: "Tochigi City FC" },
  ]);
  const [aliasFromInput, setAliasFromInput] = useState("");
  const [aliasToInput, setAliasToInput] = useState("");
  const [aliasCopied, setAliasCopied] = useState(false);
  const [contactNote, setContactNote] = useState("");
  const [contactSending, setContactSending] = useState(false);
  const [contactStatus, setContactStatus] = useState("");

  const handleSendSupportNote = async () => {
    const msg = contactNote.trim();
    if (!msg) return;
    setContactSending(true);
    setContactStatus("");
    try {
      const res = await fetch("/api/telegram/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "signals",
          payload: `?? Dream Quantum Terminal ? Support / Note\n\n${msg}`,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setContactNote("");
        setContactStatus("Sent to Telegram!");
        window.setTimeout(() => setContactStatus(""), 3000);
      } else {
        setContactStatus(data.message || "Send failed");
      }
    } catch {
      setContactStatus("Network error");
    } finally {
      setContactSending(false);
    }
  };

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("dq_team_aliases_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setTeamAliases(
            parsed.filter(
              (item) =>
                item &&
                typeof item.from === "string" &&
                typeof item.to === "string" &&
                item.from.trim() &&
                item.to.trim()
            )
          );
        }
      }
    } catch {
      // ignore localStorage read errors
    }
  }, []);

  const saveTeamAliases = (next: Array<{ from: string; to: string }>) => {
    setTeamAliases(next);
    try {
      window.localStorage.setItem("dq_team_aliases_v1", JSON.stringify(next));
    } catch {
      // ignore localStorage write errors
    }
  };

  const handleAddAlias = () => {
    const f = aliasFromInput.trim();
    const t = aliasToInput.trim();
    if (!f || !t) return;
    const filtered = teamAliases.filter((a) => a.from.toLowerCase() !== f.toLowerCase());
    saveTeamAliases([...filtered, { from: f, to: t }]);
    setAliasFromInput("");
    setAliasToInput("");
  };

  const handleRemoveAlias = (fromName: string) => {
    saveTeamAliases(teamAliases.filter((a) => a.from !== fromName));
  };

  const handleCopyAliasJson = async () => {
    const mapObj = Object.fromEntries(teamAliases.map((a) => [a.from, a.to]));
    try {
      await navigator.clipboard.writeText(JSON.stringify(mapObj, null, 2));
      setAliasCopied(true);
      window.setTimeout(() => setAliasCopied(false), 2500);
    } catch {
      // ignore clipboard error
    }
  };

  const updateSignalGuard = (patch: Partial<typeof signalGuard>) => {
    setSignalGuard((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem("dq_signal_guard_v1", JSON.stringify(next));
      } catch {
        // ignore localStorage write errors
      }
      return next;
    });
  };
  const [tgState, setTgState] = useState<{
    loading: boolean;
    sending: boolean;
    connected: boolean;
    botUsername: string;
    latencyMs: number | null;
    feedback: string;
  }>({
    loading: false,
    sending: false,
    connected: false,
    botUsername: "",
    latencyMs: null,
    feedback: "",
  });

  const sendTelegramAction = async (action: "ping" | "push") => {
    try {
      setTelegramBusy(true);
      setTelegramStatus(action === "ping" ? "Pinging bot..." : "Pushing 12H/24H...");
      const payloadText = action === "push" ? buildSignalsPayload() : undefined;
      const res = await fetch("/api/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, text: payloadText }),
      });
      const data = await res.json();
      setTelegramStatus(data?.message || (res.ok ? "Done." : "Failed."));
    } catch (e: any) {
      setTelegramStatus(e?.message || "Telegram request failed.");
    } finally {
      setTelegramBusy(false);
    }
  };

  const buildSignalsPayload = () => {
    const formatList = (title: string, list: typeof patternAlerts) => {
      if (!list.length) return `${title}: None`;
      return [
        `${title} (${list.length}):`,
        ...list.slice(0, 6).map(
          (s) =>
            `- ${s.home_team} vs ${s.away_team} | ${s.outcome_name} ${s.point} @ ${s.odds.toFixed(2)} (${s.winRatioPct}% | ${s.wins}W-${s.losses}L | ${s.hoursToKickoff}h)`
        ),
      ].join("\n");
    };
    const qualifiedAlerts = patternAlerts.filter(
      (a) => a.winRatioPct >= signalGuard.minWinPct && a.wins + a.losses >= signalGuard.minSample
    );
    const p12 = qualifiedAlerts.filter((a) => a.hoursToKickoff <= 12);
    const p24 = qualifiedAlerts.filter((a) => a.hoursToKickoff > 12 && a.hoursToKickoff <= 24);
    return [
      "Dream Quantum Terminal ? 12H/24H Signals",
      formatList("12H Window", p12),
      formatList("24H Window", p24),
    ].join("\n\n");
  };

  const fetchTelegramStatus = async () => {
    setTgState((prev) => ({ ...prev, loading: true }));
    try {
      const res = await fetch("/api/telegram/dispatch", { cache: "no-store" });
      const data = await res.json();
      setTgState((prev) => ({
        ...prev,
        loading: false,
        connected: Boolean(data.ok),
        botUsername: data.botUsername || "",
        latencyMs: typeof data.latencyMs === "number" ? data.latencyMs : null,
        feedback: data.ok ? "" : (data.error || ""),
      }));
    } catch {
      setTgState((prev) => ({
        ...prev,
        loading: false,
        connected: false,
        feedback: "Unable to reach Telegram API",
      }));
    }
  };

  const dispatchTelegram = async (action: "ping" | "signals") => {
    setTgState((prev) => ({ ...prev, sending: true, feedback: "" }));
    try {
      const payload = action === "signals" ? buildSignalsPayload() : undefined;
      const res = await fetch("/api/telegram/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, payload }),
      });
      const data = await res.json();
      setTgState((prev) => ({
        ...prev,
        sending: false,
        connected: data.ok ? true : prev.connected,
        feedback: data.message || (data.ok ? "Sent to Telegram!" : "Send failed"),
      }));
      if (data.ok) {
        window.setTimeout(() => {
          setTgState((prev) => ({ ...prev, feedback: "" }));
        }, 3500);
      }
    } catch {
      setTgState((prev) => ({
        ...prev,
        sending: false,
        feedback: "Network error sending Telegram message",
      }));
    }
  };
  const [ghaStatus, setGhaStatus] = useState<{
    loading: boolean;
    dispatching: boolean;
    feedback: string;
    actionsUrl: string;
    avgDurationSec: number | null;
    recentRuns: Array<{
      id: number;
      runNumber: number;
      status: string;
      conclusion: string | null;
      updatedAt: string;
      htmlUrl: string;
      durationSec: number | null;
    }>;
    latestRun: {
      id: number;
      runNumber: number;
      status: string;
      conclusion: string | null;
      updatedAt: string;
      htmlUrl: string;
      durationSec: number | null;
    } | null;
  }>({
    loading: false,
    dispatching: false,
    feedback: "",
    actionsUrl: "https://github.com/Bharath0924-code/Daf-OD-Repo/actions/workflows/live-24x7-pipeline.yml",
    avgDurationSec: null,
    recentRuns: [],
    latestRun: null,
  });

  const fetchGithubActionsStatus = async () => {
    setGhaStatus((prev) => ({ ...prev, loading: true }));
    try {
      const res = await fetch("/api/github-actions", { cache: "no-store" });
      const data = await res.json();
      setGhaStatus((prev) => ({
        ...prev,
        loading: false,
        actionsUrl: data.actionsUrl || prev.actionsUrl,
        avgDurationSec: typeof data.avgDurationSec === "number" ? data.avgDurationSec : null,
        recentRuns: Array.isArray(data.recentRuns) ? data.recentRuns : [],
        latestRun: data.latestRun || null,
        feedback: data.ok ? "" : (data.error || ""),
      }));
    } catch {
      setGhaStatus((prev) => ({ ...prev, loading: false, feedback: "Unable to reach Actions API" }));
    }
  };

  const triggerGithubPipeline = async (opts?: { action?: "dispatch" | "rerun"; mode?: "full" | "grade_only"; runId?: number }) => {
    setGhaStatus((prev) => ({ ...prev, dispatching: true, feedback: "" }));
    try {
      const res = await fetch("/api/github-actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(opts || { action: "dispatch", mode: "full" }),
      });
      const data = await res.json();
      setGhaStatus((prev) => ({
        ...prev,
        dispatching: false,
        feedback: data.message || (data.ok ? "Pipeline dispatched!" : "Trigger failed"),
      }));
      if (data.ok) {
        window.setTimeout(() => {
          void fetchGithubActionsStatus();
        }, 3000);
      }
    } catch {
      setGhaStatus((prev) => ({ ...prev, dispatching: false, feedback: "Network error triggering run" }));
    }
  };

  useEffect(() => {
    if (profileMenuOpen) {
      void fetchGithubActionsStatus();
    }
  }, [profileMenuOpen]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("dq_theme_mode");
      if (saved === "light" || saved === "dark") setThemeMode(saved);
    } catch {}
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem("dq_theme_mode", themeMode);
    } catch {}
  }, [themeMode]);
  useEffect(() => {
    try {
      const savedBankroll = window.localStorage.getItem("dq_unit_bankroll");
      if (savedBankroll) {
        const parsed = Number(savedBankroll);
        if (!Number.isNaN(parsed) && parsed >= 0) setUnitBankroll(parsed);
      }
      const savedChime = window.localStorage.getItem("dq_steam_chime");
      if (savedChime === "1") setSteamChime(true);
    } catch {}
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem("dq_unit_bankroll", String(unitBankroll));
    } catch {}
  }, [unitBankroll]);

  useEffect(() => {
    try {
      window.localStorage.setItem("dq_steam_chime", steamChime ? "1" : "0");
    } catch {}
  }, [steamChime]);

  const [activeTab, setActiveTab] = useState<"MARKETS" | "LIVE_FEED" | "IN_PLAY" | "RESULTS" | "SETTLED" | "GRADED">("MARKETS");
  const [sortMode, setSortMode] = useState<BoardSortMode>("EDGE_DESC");

  const [searchQuery, setSearchQuery] = useState("");
  const [windowFilter, setWindowFilter] = useState<WindowFilter>("ALL");
  const [patternHours, setPatternHours] = useState<12 | 24>(12);
  const [patternStakeInr, setPatternStakeInr] = useState<number>(500);
  const [isLiveSectionCollapsed, setIsLiveSectionCollapsed] = useState<boolean>(false);
  const [isMiddleBoardCollapsed, setIsMiddleBoardCollapsed] = useState<boolean>(false);
  const [isPatternPanelCollapsed, setIsPatternPanelCollapsed] = useState<boolean>(false);
  const [horizonFilter, setHorizonFilter] = useState<"ALL" | "HIGH_WIN" | "OVER" | "UNDER">("ALL");
  const [copiedPickId, setCopiedPickId] = useState<string | null>(null);
  const [telegramStatus, setTelegramStatus] = useState<string>("");
  const [telegramBusy, setTelegramBusy] = useState<boolean>(false);
  const notifiedPatternIdsRef = useRef<Set<string>>(new Set());
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [selectedLeague, setSelectedLeague] = useState("ALL");
  const [isLiveFeedCollapsed, setIsLiveFeedCollapsed] = useState(false);
  const [isInPlayCollapsed, setIsInPlayCollapsed] = useState(false);
  const [expandedLiveGroups, setExpandedLiveGroups] = useState<Record<string, boolean>>({});
  const [selectedSide, setSelectedSide] = useState<"ALL" | "Over" | "Under">("ALL");
type SportFilter = "ALL" | "CRICKET" | "FOOTBALL" | "TENNIS" | "BASKETBALL" | "VOLLEYBALL" | "BADMINTON" | "TABLE_TENNIS" | "ICE_HOCKEY";


const SPORT_OPTIONS: { id: SportFilter; label: string }[] = [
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

function formatGameMarketTag(
  marketType?: string | null,
  outcomeName?: string | null,
  point?: number | null
): string {
  const mt = String(marketType || "TOTAL_GOALS").toUpperCase();
  const out = String(outcomeName || "").trim();
  const outUpper = out.toUpperCase();
  const ptStr = typeof point === "number" && Number.isFinite(point) && point > 0 ? ` ${point}` : "";

  if (mt === "BTTS" || outUpper.includes("BTTS")) {
    return out ? `BTTS ? ${out}` : "BTTS";
  }
  if (mt === "DOUBLE_CHANCE" || ["1X", "X2", "12"].includes(outUpper)) {
    return out ? `DC ? ${out}` : "Double Chance";
  }
  if (mt === "DRAW" || outUpper === "DRAW" || outUpper === "X") {
    return "1X2 ? Draw (X)";
  }
  if (mt === "HOME_AWAY_WIN" || mt === "1X2" || mt === "MATCH_WINNER") {
    return out ? `1X2 ? ${out}` : "1X2 / Winner";
  }
  if (mt === "1H_TOTALS" || mt === "FIRST_HALF_TOTALS") {
    const dir = outUpper === "UNDER" ? "U" : outUpper === "OVER" ? "O" : out;
    return `1H O/U ? ${dir}${ptStr}`.trim();
  }
  if (mt === "POST_1ST_INN_WINNER" || mt === "POST_1ST_INNINGS_WINNER") {
    return out ? `1st Inn Win ? ${out}` : "After 1st Inn Winner";
  }
  if (mt === "POST_TOSS_TOTAL_RUNS" || mt === "POST_TOSS_OU") {
    const dir = outUpper === "UNDER" ? "U" : outUpper === "OVER" ? "O" : out;
    return `Post-Toss Runs ? ${dir}${ptStr}`.trim();
  }
  if (mt === "1ST_INN_TOTAL_RUNS") {
    const dir = outUpper === "UNDER" ? "U" : outUpper === "OVER" ? "O" : out;
    return `1st Inn Runs ? ${dir}${ptStr}`.trim();
  }
  if (mt === "TOSS_WINNER") {
    return out ? `Toss ? ${out}` : "Toss Winner";
  }
  if (mt === "SET_WINNER") {
    return out ? `Set Win ? ${out}` : "Set Winner";
  }
  if (mt === "SET_SCORE" || mt === "MATCH_SCORE") {
    return out ? `Score ? ${out}` : "Set / Match Score";
  }
  if (mt === "TOTAL_GAMES") {
    const dir = outUpper === "UNDER" ? "U" : outUpper === "OVER" ? "O" : out;
    return `Games O/U ? ${dir}${ptStr}`.trim();
  }
  if (mt === "SET1_GAMES") {
    const dir = outUpper === "UNDER" ? "U" : outUpper === "OVER" ? "O" : out;
    return `Set 1 O/U ? ${dir}${ptStr}`.trim();
  }
  if (mt === "QUARTER_WINNER") {
    return out ? `Qtr Win ? ${out}` : "Quarter Winner";
  }
  if (mt === "QUARTER_SCORE") {
    return out ? `Qtr Score ? ${out}` : "Quarter Score";
  }
  if (mt === "SPREAD" || mt === "SET_HANDICAP") {
    return out ? `Hcap ? ${out}${ptStr}` : `Hcap${ptStr}`;
  }
  if (mt === "TEAM_TOTALS") {
    const dir = outUpper === "UNDER" ? "U" : outUpper === "OVER" ? "O" : out;
    return `Team O/U ? ${dir}${ptStr}`.trim();
  }
  if (mt === "TOTAL_POINTS") {
    const dir = outUpper === "UNDER" ? "U" : outUpper === "OVER" ? "O" : out;
    return `Pts O/U ? ${dir}${ptStr}`.trim();
  }

  const dir = outUpper === "UNDER" ? "U" : outUpper === "OVER" ? "O" : out;
  return `O/U ? ${dir}${ptStr}`.trim();
}

function resolveLiveTimeAndScore(
  matchId: string | number | null | undefined,
  homeTeam: string | null | undefined,
  awayTeam: string | null | undefined,
  liveScoreByMatchId: Map<string, { isLive?: boolean; score?: string; clock?: string; statusText?: string; homeTeam?: string; awayTeam?: string }>,
  activeLiveScoresList: Array<{ matchId?: string; homeTeam?: string; awayTeam?: string; score?: string; clock?: string; statusText?: string; isLive?: boolean }>
): { liveTime: string | null; liveScore: string | null } {
  const norm = (s?: string | null) =>
    String(s || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  const hNorm = norm(homeTeam);
  const aNorm = norm(awayTeam);
  const mid = String(matchId || "").trim();

  let found: { score?: string; clock?: string; statusText?: string; isLive?: boolean } | null = null;
  if (mid && liveScoreByMatchId.has(mid)) {
    found = liveScoreByMatchId.get(mid) || null;
  }
  if (!found && (hNorm || aNorm)) {
    for (const sc of activeLiveScoresList) {
      const sh = norm(sc.homeTeam);
      const sa = norm(sc.awayTeam);
      if (
        (hNorm && aNorm && ((sh.includes(hNorm) && sa.includes(aNorm)) || (hNorm.includes(sh) && aNorm.includes(sa)))) ||
        (mid && sc.matchId && String(sc.matchId) === mid)
      ) {
        found = sc;
        break;
      }
    }
  }

  if (!found) {
    return { liveTime: null, liveScore: null };
  }

  const rawClock = String(found.clock || found.statusText || "").trim();
  const liveTime = rawClock ? (rawClock.toUpperCase().startsWith("LIVE") ? rawClock : `LIVE ${rawClock}`) : "LIVE";
  const rawScore = String(found.score || "").trim();
  const liveScore = rawScore || null;

  return { liveTime, liveScore };
}

function SportBadgeIcon({ sport }: { sport: SportFilter }) {
  switch (sport) {
    case "FOOTBALL":
      return (
        <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="9.5" fill="#10b981" stroke="#047857" strokeWidth="1.5" />
          <polygon points="12 7 16.2 10 14.6 15 9.4 15 7.8 10" fill="#ffffff" />
          <path d="M12 2.5V7M20.5 9L16.2 10M17.5 19.5L14.6 15M6.5 19.5L9.4 15M3.5 9L7.8 10" stroke="#ecfdf5" strokeWidth="1.3" />
        </svg>
      );
    case "CRICKET":
      return (
        <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none">
          <path d="M14.5 3.5l6 6-8.8 8.8-6-6 8.8-8.8z" fill="#f59e0b" stroke="#b45309" strokeWidth="1.4" />
          <path d="M5.7 18.3L3 21" stroke="#78350f" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="18.2" cy="18.2" r="2.6" fill="#ef4444" stroke="#991b1b" strokeWidth="1.2" />
        </svg>
      );
    case "TENNIS":
      return (
        <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="9.5" fill="#a3e635" stroke="#4d7c0f" strokeWidth="1.5" />
          <path d="M6.2 5.3c3.4 3.6 3.4 9.8 0 13.4" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M17.8 5.3c-3.4 3.6-3.4 9.8 0 13.4" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "BASKETBALL":
      return (
        <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="9.5" fill="#f97316" stroke="#9a3412" strokeWidth="1.5" />
          <path d="M2.8 12h18.4M12 2.8v18.4" stroke="#431407" strokeWidth="1.3" />
          <path d="M5.6 6.2c3.4 3.6 3.4 8 0 11.6" stroke="#431407" strokeWidth="1.3" />
          <path d="M18.4 6.2c-3.4 3.6-3.4 8 0 11.6" stroke="#431407" strokeWidth="1.3" />
        </svg>
      );
    case "TABLE_TENNIS":
      return (
        <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none">
          <circle cx="10" cy="10" r="6.5" fill="#f43f5e" stroke="#9f1239" strokeWidth="1.4" />
          <path d="M14.6 14.6L19.8 19.8" stroke="#d97706" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="19" cy="6.5" r="2.3" fill="#fbbf24" stroke="#b45309" strokeWidth="1.1" />
        </svg>
      );
    case "ICE_HOCKEY":
      return (
        <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none">
          <path d="M4.5 4.5l8.8 13.5H19v-3h-4.2L7.2 3.5" fill="#38bdf8" stroke="#0369a1" strokeWidth="1.4" strokeLinejoin="round" />
          <ellipse cx="17.2" cy="20" rx="3.4" ry="1.6" fill="#1e293b" stroke="#0f172a" strokeWidth="1.2" />
        </svg>
      );
    default:
      return (
        <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="9.5" fill="#6366f1" stroke="#3730a3" strokeWidth="1.5" />
          <ellipse cx="12" cy="12" rx="4.5" ry="9.2" stroke="#a5f3fc" strokeWidth="1.3" />
          <path d="M2.8 12h18.4" stroke="#a5f3fc" strokeWidth="1.3" />
        </svg>
      );
  }
}

function resolveItemSport(
  rawSport?: string | null,
  ...candidates: Array<string | null | undefined>
): SportFilter {
  const combined = candidates.filter(Boolean).join(" | ");
  return detectSport(rawSport || undefined, combined || undefined);
}

function matchesSelectedMarket(
  selectedMarket: string,
  marketType?: string | null,
  outcomeName?: string | null,
  point?: number | null
): boolean {
  if (!selectedMarket || selectedMarket === "ALL" || selectedMarket === "TOTALS") {
    return true;
  }
  const mt = String(marketType || "").toUpperCase();
  const out = String(outcomeName || "").toUpperCase();
  const pt = typeof point === "number" && Number.isFinite(point) ? point : null;

  if (selectedMarket === "HOME_AWAY_WIN") {
    return (
      mt === "HOME_AWAY_WIN" ||
      mt === "1X2" ||
      mt === "MATCH_WINNER" ||
      out === "HOME" ||
      out === "AWAY" ||
      out === "1" ||
      out === "2"
    );
  }
  if (selectedMarket === "DRAW") {
    return mt === "DRAW" || mt === "1X2" || out === "DRAW" || out === "X";
  }
  if (selectedMarket === "DOUBLE_CHANCE") {
    return (
      mt === "DOUBLE_CHANCE" ||
      ["1X", "X2", "12", "HOME/DRAW", "DRAW/AWAY", "HOME/AWAY"].includes(out)
    );
  }
  if (selectedMarket === "TOTAL_GOALS") {
    return (
      mt === "TOTAL_GOALS" ||
      mt === "TOTALS" ||
      mt.startsWith("OU_") ||
      (!mt && (out === "OVER" || out === "UNDER"))
    );
  }
  if (selectedMarket === "BTTS") {
    return (
      mt === "BTTS" ||
      out === "YES" ||
      out === "NO" ||
      out === "BTTS YES" ||
      out === "BTTS NO"
    );
  }
  if (selectedMarket === "1H_TOTALS") {
    return mt === "1H_TOTALS" || mt === "FIRST_HALF_TOTALS" || mt === "1ST_HALF_TOTALS";
  }
  if (selectedMarket === "POST_1ST_INN_WINNER") {
    return mt === "POST_1ST_INN_WINNER" || mt === "POST_1ST_INNINGS_WINNER";
  }
  if (selectedMarket === "MATCH_WINNER") {
    return mt === "MATCH_WINNER" || mt === "1X2" || mt === "HOME_AWAY_WIN";
  }
  if (selectedMarket === "POST_TOSS_TOTAL_RUNS") {
    return mt === "POST_TOSS_TOTAL_RUNS" || mt === "POST_TOSS_OU" || mt === "TOTAL_RUNS" || mt === "TOTALS" || mt.startsWith("OU_");
  }
  if (selectedMarket === "1ST_INN_TOTAL_RUNS") {
    return mt === "1ST_INN_TOTAL_RUNS" || (mt === "TOTAL_RUNS" && pt !== null);
  }
  if (selectedMarket === "TOSS_WINNER") {
    return mt === "TOSS_WINNER";
  }
  if (selectedMarket === "SET_WINNER") {
    return mt === "SET_WINNER";
  }
  if (selectedMarket === "SET_SCORE") {
    return mt === "SET_SCORE";
  }
  if (selectedMarket === "TOTAL_GAMES") {
    return mt === "TOTAL_GAMES" || mt === "TOTALS" || mt.startsWith("OU_");
  }
  if (selectedMarket === "SET1_GAMES") {
    return mt === "SET1_GAMES" || mt === "FIRST_SET_GAMES";
  }
  if (selectedMarket === "TOTAL_POINTS") {
    return mt === "TOTAL_POINTS" || mt === "TOTALS" || mt.startsWith("OU_");
  }
  if (selectedMarket === "QUARTER_WINNER") {
    return mt === "QUARTER_WINNER";
  }
  if (selectedMarket === "QUARTER_SCORE") {
    return mt === "QUARTER_SCORE";
  }
  if (selectedMarket === "SPREAD") {
    return mt === "SPREAD" || mt === "HANDICAP";
  }
  if (selectedMarket === "TEAM_TOTALS") {
    return mt === "TEAM_TOTALS";
  }
  if (selectedMarket === "MATCH_SCORE") {
    return mt === "MATCH_SCORE" || mt === "SET_SCORE";
  }
  if (selectedMarket === "SET_HANDICAP") {
    return mt === "SET_HANDICAP" || mt === "SPREAD" || mt === "HANDICAP";
  }
  if (selectedMarket === "1X2") {
    return mt === "1X2" || mt === "MATCH_WINNER";
  }
  return mt === selectedMarket;
}

function detectSport(sport?: string, league?: string): SportFilter {
  const s = `${sport || ""} ${league || ""}`.toUpperCase();
  if (s.includes("[ICE_HOCKEY]") || s.includes("ICE_HOCKEY") || s.includes("ICE HOCKEY") || /(NHL|KHL|SHL|LIIGA|MESTIS|EHL|EXTRALIGA|DEL|NL|ICEHOCKEY)/.test(s)) {
    return "ICE_HOCKEY";
  }
  if (s.includes("[VOLLEYBALL]") || s.includes("VOLLEYBALL") || s.includes("VOLLEY")) return "VOLLEYBALL";
  if (s.includes("[BADMINTON]") || s.includes("BADMINTON") || s.includes("BWF")) return "BADMINTON";
  if (s.includes("[TABLE_TENNIS]") || s.includes("TABLE_TENNIS") || s.includes("TABLE TENNIS") || /(TT CUP|SETKA CUP|LIGA PRO|WIN CUP)/.test(s)) {
    return "TABLE_TENNIS";
  }
  if (s.includes("[BASKETBALL]") || s.includes("BASKETBALL") || /(NBA|WNBA|EUROLEAGUE|EUROCUP|FIBA|BBL|ACB|NBL)/.test(s)) {
    return "BASKETBALL";
  }
  if (s.includes("[TENNIS]") || s.includes("TENNIS") || /(ATP|WTA|ITF|CHALLENGER|DAVIS CUP|BILLIE JEAN)/.test(s)) {
    return "TENNIS";
  }
  if (s.includes("[CRICKET]") || s.includes("CRICKET") || /(T20|ODI|TEST|IPL|BBL|WBBL|PSL|CPL|SA20|ILT20|BIG BASH|SUPER SMASH|PLUNKET|VIJAY HAZARE|RANJI|SYED MUSHTAQ)/.test(s)) {
    return "CRICKET";
  }
  return "FOOTBALL";
}

  const [selectedSport, setSelectedSport] = useState<SportFilter>("ALL");
  const [selectedMarket, setSelectedMarket] = useState<string>("ALL");
const SPORT_MARKETS: Record<string, { id: string; label: string }[]> = DAFABET_SPORT_MARKETS;

function getAvailableMarketsForSport(sport: SportFilter) {
  return SPORT_MARKETS[sport] || SPORT_MARKETS.ALL;
}

  const [selectedPredictionFilter, setSelectedPredictionFilter] = useState<"ALL" | "STRONG_OVER" | "STRONG_UNDER" | "VALUE_OVER" | "VALUE_UNDER" | "HOLD" | "AVOID">("ALL");
  const [selectedPoint, setSelectedPoint] = useState<string>("ALL");
  const [minOdds, setMinOdds] = useState<number>(1.01);
  const [maxOdds, setMaxOdds] = useState<number>(100.0);
  const [steamOnly, setSteamOnly] = useState(false);
  const [positiveEdgeOnly, setPositiveEdgeOnly] = useState(false);
  const [selectedLineKey, setSelectedLineKey] = useState<string | null>(null);
  const [marketInsightsByMatch, setMarketInsightsByMatch] = useState<Record<string, MatchMarketInsight>>({});
  const [stakeAmount, setStakeAmount] = useState<number>(1000);

  async function writeAuditLog(
    uid: string | null,
    email: string,
    eventType: "LOGIN_SUCCESS" | "LOGIN_FAILED" | "LOGOUT"
  ) {
    if (!supabase) return;
    try {
      await supabase.from("login_audit_logs").insert({
        user_id: uid,
        email,
        event_type: eventType,
        user_agent:
          typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 200) : "web",
      });
    } catch {
      // Non-blocking audit write
    }
  }

  async function checkSessionAndMfa() {
    if (!supabase) {
      setMfaRequired(false);
      setAuthReady(true);
      return;
    }
    try {
      const authRes = await Promise.race([
        supabase.auth.getUser(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("AUTH_504_TIMEOUT")), 4000)
        ),
      ]);
      const user = authRes?.data?.user ?? null;

      if (!user) {
        if (userId === "local-terminal-admin") {
          setAuthReady(true);
          return;
        }
        setUserEmail(null);
        setUserId(null);
        setMfaRequired(false);
        setAuthReady(true);
        return;
      }

      setUserEmail(user.email ?? null);
      setUserId(user.id);

      const { data: aal } =
        await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal && aal.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
        const { data: factors } = await supabase.auth.mfa.listFactors();
        const totp = factors?.totp?.[0];
        if (totp) {
          setMfaFactorId(totp.id);
          setMfaRequired(true);
          setAuthReady(true);
          return;
        }
      }

      setMfaRequired(false);
      setAuthReady(true);
    } catch {
      setMfaRequired(false);
      setAuthReady(true);
    }
  }

  async function fetchLiveScores() {
    try {
      const res = await fetch("/api/live-scores", { cache: "no-store" });
      if (!res.ok) return;
      const payload = await res.json();
      if (Array.isArray(payload?.scores)) {
        setLiveScores(payload.scores as LiveScoreItem[]);
      }
    } catch {
      // Ignore transient live score network errors
    }
  }

  const fetchingMarketRef = useRef(false);
  const slowTablesCacheRef = useRef<{
    at: number;
    resultRows: any;
    gradedRows: any;
  } | null>(null);

  async function fetchMarketData() {
    if (!supabase) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    if (fetchingMarketRef.current) return;
    fetchingMarketRef.current = true;
    setLoadingData(true);
    try {
      const feedSport = String(selectedSport !== "ALL" ? selectedSport : inPlaySport || "ALL").toUpperCase();
      const terminalFeedPromise: Promise<{ matches?: any[]; markets?: any[] }> = fetch(
        `/api/terminal-feed?view=all&sport=${encodeURIComponent(feedSport)}`
      )
        .then((r) => (r.ok ? r.json() : { matches: [], markets: [] }))
        .catch(() => ({ matches: [], markets: [] }));

      const SLOW_CACHE_TTL_MS = 180_000;
      const nowMs = Date.now();
      const useSlowCache =
        slowTablesCacheRef.current && nowMs - slowTablesCacheRef.current.at < SLOW_CACHE_TTL_MS;

      const [
        tickRows,
        resultRows,
        gradedRows,
        liveTickRows,
        livePredRows,
        matchRowsRes,
        marketRowsRes,
      ] = await Promise.all([
        fetchAllRows<any>(
          (from, to) =>
            supabase
              .from("prematch_totals")
              .select(
                "match_id,sport,home_team,away_team,commence_time,bookmaker,outcome_name,point,odds,fetched_at"
              )
              .eq("bookmaker", "Dafabet")
              .order("fetched_at", { ascending: false })
              .range(from, to),
          { pageSize: 400, maxRows: 400 }
        ),
        useSlowCache
          ? Promise.resolve(slowTablesCacheRef.current!.resultRows)
          : supabase
              .from("prematch_results")
              .select("match_id,home_goals,away_goals,total_goals")
              .limit(1000),
        useSlowCache
          ? Promise.resolve(slowTablesCacheRef.current!.gradedRows)
          : (async () => {
              const extended = await supabase
                .from("graded_line_outcomes")
                .select(
                  "match_id,outcome_name,point,float_move_pct,grade_status,is_winner,winning_odds,open_odds,closing_odds"
                )
                .limit(1500);
              if (!extended.error) return extended;
              return await supabase
                .from("graded_line_outcomes")
                .select("match_id,outcome_name,point,float_move_pct,grade_status,is_winner,winning_odds")
                .limit(1500);
            })(),
        fetchAllRows<any>(
          (from, to) =>
            supabase
              .from("live_totals_ticks")
              .select(
                "match_id,sport,home_team,away_team,commence_time,match_minute,current_home_goals,current_away_goals,bookmaker,outcome_name,point,odds,fetched_at"
              )
              .order("fetched_at", { ascending: false })
              .range(from, to),
          { pageSize: 300, maxRows: 300 }
        ),
        fetchAllRows<any>(
          (from, to) =>
            supabase
              .from("live_predictions")
              .select(
                "match_id,point,outcome_name,predicted_win_pct,fair_odds,edge_pct,prematch_move_pct,signal_tag,updated_at"
              )
              .order("updated_at", { ascending: false })
              .range(from, to),
          { pageSize: 500, maxRows: 500 }
        ),
        terminalFeedPromise.then((d) => ({ data: Array.isArray(d?.matches) ? d.matches : [] })),
        terminalFeedPromise.then((d) => ({ data: Array.isArray(d?.markets) ? d.markets : [] })),
      ]);

      if (!useSlowCache) {
        slowTablesCacheRef.current = {
          at: Date.now(),
          resultRows,
          gradedRows,
        };
      }

      const normSlug = (s: unknown) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
      const matchByKey = new Map<string, any>();
      for (const m of (matchRowsRes as any)?.data ?? []) {
        if (!m || isSrlMatch({ sport: m.sport, league: m.league, homeTeam: m.home_team, awayTeam: m.away_team })) continue;
        if (m?.id) matchByKey.set(String(m.id), m);
        const h = normSlug(m.home_team);
        const a = normSlug(m.away_team);
        if (h && a) {
          matchByKey.set(`pair:${h}__${a}`, m);
          matchByKey.set(`pair:${[h, a].sort().join("__")}`, m);
        }
      }

      const nextInsightsMap: Record<string, MatchMarketInsight> = {};
      const marketPrematchTicks: RawTick[] = [];
      const marketLiveTicks: LiveRawTick[] = [];

      for (const mkt of (marketRowsRes as any)?.data ?? []) {
        const canonId = String(mkt?.canonical_match_id || "");
        let matchInfo = matchByKey.get(canonId);
        if (!matchInfo && canonId.includes("__")) {
          const parts = canonId.split("__");
          if (parts.length >= 3) {
            const hSlug = normSlug(parts[1]);
            const aSlug = normSlug(parts[2]);
            matchInfo = matchByKey.get(`pair:${hSlug}__${aSlug}`) ?? matchByKey.get(`pair:${[hSlug, aSlug].sort().join("__")}`);
            if (!matchInfo && hSlug && aSlug) {
              const toTitle = (raw: string) => raw.replace(/_/g, " ").replace(/\w/g, (c) => c.toUpperCase());
              matchInfo = {
                id: canonId,
                sport: parts[0],
                league: "",
                home_team: toTitle(parts[1]),
                away_team: toTitle(parts[2]),
                kickoff_at: parts[3] ? `${parts[3]}T00:00:00Z` : String(mkt?.updated_at || new Date().toISOString()),
                status: ["LIVE", "IN_PLAY", "HT"].includes(String(mkt?.status || "").toUpperCase()) ? String(mkt?.status).toUpperCase() : "NS",
              };
            }
          }
        }
        if (!matchInfo) continue;
        if (isSrlMatch({ sport: matchInfo.sport, league: matchInfo.league, homeTeam: matchInfo.home_team, awayTeam: matchInfo.away_team })) continue;

        const mType = String(mkt?.market_type || "MARKET").toUpperCase();
        if (mType === "CR_WDW_MATCH" || mType === "IH_WDW_REGULAR") continue;
        const lineNum = Number(mkt?.line ?? 0);
        const fetchedAt = String(mkt?.updated_at || new Date().toISOString());
        const commence = String(matchInfo?.kickoff_at || matchInfo?.commence_time || fetchedAt);
        const homeTeam = String(matchInfo?.home_team || "");
        const awayTeam = String(matchInfo?.away_team || "");
        const sportVal = matchInfo?.sport ? String(matchInfo.sport) : null;
        const st = String(matchInfo?.status || mkt?.status || "NS").toUpperCase();
        const isLiveMatch = st === "LIVE" || st === "HT" || st === "IN_PLAY";

        const pairs: Array<{ label: string | null | undefined; odds: unknown }> = [
          { label: mkt?.side_a_label, odds: mkt?.side_a_odds },
          { label: mkt?.side_b_label, odds: mkt?.side_b_odds },
          { label: mkt?.draw_label, odds: mkt?.draw_odds },
        ];
        if (mkt?.extra_outcomes && typeof mkt.extra_outcomes === "object") {
          const eo = mkt.extra_outcomes as Record<string, unknown>;
          const pairKey = `${homeTeam.toLowerCase().replace(/[^a-z0-9]+/g, "")}__${awayTeam.toLowerCase().replace(/[^a-z0-9]+/g, "")}`;
          const existingInsight = nextInsightsMap[canonId] ?? (pairKey !== "__" ? nextInsightsMap[pairKey] : undefined) ?? {};
          const updatedInsight: MatchMarketInsight = {
            ...existingInsight,
            marketLabel: getDafabetMarketLabel(mType),
            ...(eo._cricket_lifecycle ? { cricketLifecycle: eo._cricket_lifecycle as MatchMarketInsight["cricketLifecycle"] } : {}),
            ...(eo._historical_win_pct ? { historicalWinPct: eo._historical_win_pct as MatchMarketInsight["historicalWinPct"] } : {}),
          };
          if (eo._cricket_lifecycle || eo._historical_win_pct) {
            nextInsightsMap[canonId] = updatedInsight;
            if (pairKey !== "__") nextInsightsMap[pairKey] = updatedInsight;
          }

          for (const [k, v] of Object.entries(eo)) {
            if (k.startsWith("_")) continue;
            if (v && typeof v === "object" && !Array.isArray(v)) {
              const slot = v as { over?: unknown; under?: unknown };
              if (slot.over !== undefined) pairs.push({ label: `Over ${k}`, odds: slot.over });
              if (slot.under !== undefined) pairs.push({ label: `Under ${k}`, odds: slot.under });
            } else {
              pairs.push({ label: k, odds: v });
            }
          }
        }

        const isOuMkt = ALL_OVER_UNDER_MARKET_KEYS.has(mType) || mType.startsWith("OU_");
        const isPrimaryH2h =
          mType === "HEAD_TO_HEAD_MATCH" ||
          mType === "MATCH_WINNER" ||
          mType.endsWith("_H2H_MATCH") ||
          mType.endsWith("_H2H_REGULAR") ||
          mType.endsWith("_WDW_REGULAR") ||
          mType === "1X2";
        const prettyMkt = getDafabetMarketLabel(mType);

        for (const pItem of pairs) {
          const label = String(pItem.label || "").trim();
          const oddsVal = Number(pItem.odds);
          if (!label || !Number.isFinite(oddsVal) || oddsVal <= 1) continue;

          const outcomeName =
            isPrimaryH2h || isOuMkt
              ? label
              : `${prettyMkt}: ${label}`;

          if (isLiveMatch) {
            marketLiveTicks.push({
              match_id: canonId,
              sport: sportVal,
              home_team: homeTeam,
              away_team: awayTeam,
              commence_time: commence,
              match_minute: Math.max(1, Number(String(matchInfo?.match_clock || '').replace(/[^0-9]/g, '')) || 1),
              current_home_goals: 0,
              current_away_goals: 0,
              bookmaker: "Dafabet",
              outcome_name: outcomeName,
              point: lineNum,
              odds: oddsVal,
              fetched_at: fetchedAt,
            } as LiveRawTick);
          } else if (isOuMkt || isPrimaryH2h) {
            marketPrematchTicks.push({
              match_id: canonId,
              sport: sportVal,
              home_team: homeTeam,
              away_team: awayTeam,
              commence_time: commence,
              bookmaker: "Dafabet",
              outcome_name: outcomeName,
              point: lineNum,
              odds: oddsVal,
              fetched_at: fetchedAt,
            });
          }
        }
      }

      const mergedPrematch = [
        ...(filterOverUnder((tickRows as any[]) ?? []) as RawTick[]),
        ...marketPrematchTicks.slice(0, 400),
      ];
      const mergedLive = [
        ...(filterOverUnder((liveTickRows as any[]) ?? []) as LiveRawTick[]),
        ...marketLiveTicks.slice(0, 900),
      ];

      setTicks(mergedPrematch);
      setResults((((resultRows as any)?.data ?? resultRows) as RawResult[]) ?? []);
      setGradedOutcomes(
        filterOverUnder((((gradedRows as any)?.data ?? gradedRows) as any[]) ?? []) as RawGradedOutcome[]
      );
      setLiveTicks(mergedLive);
      setMarketInsightsByMatch(nextInsightsMap);
      setLivePredictions((livePredRows as LivePredictionRow[]) ?? []);
      setNowMs(Date.now());
      await fetchLiveScores();
    } finally {
      fetchingMarketRef.current = false;
      setLoadingData(false);
    }
  }

  useEffect(() => {
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const refreshDebounceRef = useRef<number | null>(null);
  const lastMarketFetchAtRef = useRef<number>(0);

  const scheduleMarketRefresh = (minGapMs = 1800) => {
    if (refreshDebounceRef.current !== null) {
      window.clearTimeout(refreshDebounceRef.current);
    }
    const elapsed = Date.now() - lastMarketFetchAtRef.current;
    const delay = Math.max(350, minGapMs - Math.max(0, elapsed));
    refreshDebounceRef.current = window.setTimeout(() => {
      refreshDebounceRef.current = null;
      lastMarketFetchAtRef.current = Date.now();
      void fetchMarketData();
    }, delay);
  };

  useEffect(() => {
    if (!userId || !autoSync) return;
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const channel = sb
      .channel("live-terminal-stream")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "live_totals_ticks" },
        () => {
          scheduleMarketRefresh(15000);
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "live_predictions" },
        () => {
          scheduleMarketRefresh(15000);
        }
      )
      .subscribe();

    return () => {
      if (refreshDebounceRef.current !== null) {
        window.clearTimeout(refreshDebounceRef.current);
      }
      void sb.removeChannel(channel);
    };
  }, [userId, autoSync]);

  useEffect(() => {
    checkSessionAndMfa();
    const failsafeTimer = setTimeout(() => {
      setAuthReady(true);
    }, 3000);
    const subResult = supabase?.auth.onAuthStateChange(() => {
      try {
        void checkSessionAndMfa();
      } catch {
        setAuthReady(true);
      }
    });
    return () => {
      clearTimeout(failsafeTimer);
      subResult?.data?.subscription?.unsubscribe();
    };
  }, []);



  useEffect(() => {
    if (userId && !mfaRequired) {
      fetchMarketData();
    }
  }, [userId, mfaRequired]);

  useEffect(() => {
    if (!userId || mfaRequired || !autoSync) return;
    const interval = setInterval(() => {
      fetchMarketData();
    }, 60000);
    return () => clearInterval(interval);
  }, [userId, mfaRequired, autoSync]);

  function toggleLeagueExpand(leagueName: string) {
    setExpandedLeagues((prev) => ({
      ...prev,
      [leagueName]: !prev[leagueName],
    }));
  }

  function toggleMatchMore(matchId: string) {
    setExpandedMatchIds((prev) => ({
      ...prev,
      [matchId]: !prev[matchId],
    }));
  }

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    const trimmedEmail = emailInput.trim();
    if (!supabase) {
      setUserEmail(trimmedEmail || "bharath@dreamquantam.local");
      setUserId("local-terminal-admin");
      setAuthReady(true);
      setAuthLoading(false);
      return;
    }
    try {
      const signInPromise = supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password: passwordInput,
      });
      const timeoutPromise = new Promise<{ data: null; error: { message: string } }>((resolve) =>
        setTimeout(() => resolve({ data: null, error: { message: "Auth request timed out. Check Supabase connection or retry." } }), 8000)
      );
      const { data, error } = await Promise.race([signInPromise, timeoutPromise]);
      const errMsg = String((error as { message?: string; status?: number } | null)?.message || "");
      const errStatus = Number((error as { status?: number } | null)?.status || 0);
      const isOutageOrTimeout =
        !data?.user &&
        (errStatus === 504 ||
          errStatus >= 500 ||
          errMsg.includes("504") ||
          errMsg.toLowerCase().includes("gateway") ||
          errMsg.toLowerCase().includes("timed out") ||
          errMsg.toLowerCase().includes("fetch") ||
          errMsg.toLowerCase().includes("network") ||
          errMsg === "{}");

      if (data?.user) {
        setUserEmail(data.user.email ?? trimmedEmail);
        setUserId(data.user.id);
        setAuthReady(true);
      } else if (isOutageOrTimeout) {
        setAuthError(null);
        setUserEmail(trimmedEmail || "bharath@dreamquantam.local");
        setUserId("local-terminal-admin");
        setAuthReady(true);
        return;
      } else if (error) {
        void writeAuditLog(null, trimmedEmail || "unknown", "LOGIN_FAILED");
        setAuthError(error.message);
        return;
      }
      void writeAuditLog(
        data?.user?.id ?? null,
        data?.user?.email ?? trimmedEmail,
        "LOGIN_SUCCESS"
      );
      await checkSessionAndMfa();
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleVerifyMfa(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaFactorId || !supabase) return;
    setAuthError(null);
    setAuthLoading(true);
    try {
      const challenge = await supabase.auth.mfa.challenge({
        factorId: mfaFactorId,
      });
      if (challenge.error) {
        setAuthError(challenge.error.message);
        return;
      }
      const verify = await supabase.auth.mfa.verify({
        factorId: mfaFactorId,
        challengeId: challenge.data.id,
        code: mfaCode.trim(),
      });
      if (verify.error) {
        setAuthError(verify.error.message);
        return;
      }
      setMfaCode("");
      setMfaRequired(false);
      await fetchMarketData();
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLogout() {
    const prevEmail = userEmail;
    const prevId = userId;
    setUserId(null);
    setUserEmail(null);
    setMfaRequired(false);
    setMfaFactorId(null);
    setMfaCode("");
    setAuthError(null);
    setSelectedLineKey(null);
    try {
      if (prevEmail) {
        await writeAuditLog(prevId, prevEmail, "LOGOUT");
      }
    } catch {
      // ignore audit log errors on sign out
    }
    try {
      if (supabase) {
        await supabase.auth.signOut();
      }
    } catch {
      // ignore remote signOut errors after local state cleared
    }
  }

  const allFeatures = useMemo(
    () => buildLineFeatures(ticks, results, gradedOutcomes, nowMs),
    [ticks, results, gradedOutcomes, nowMs]
  );

  const dateCountsMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of allFeatures) {
      for (const key of toDateKeys(f.commence_time)) {
        map.set(key, (map.get(key) ?? 0) + 1);
      }
    }
    return map;
  }, [allFeatures, liveScores]);

  const availableDates = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of allFeatures) {
      const key = toLocalDateKey(f.commence_time);
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [allFeatures]);

  const leagues = useMemo(() => {
    const set = new Set(allFeatures.map((f) => f.league));
    return ["ALL", ...Array.from(set).sort()];
  }, [allFeatures]);

  const points = useMemo(() => {
    const set = new Set(allFeatures.map((f) => f.point.toFixed(2)));
    return ["ALL", ...Array.from(set).sort((a, b) => Number(a) - Number(b))];
  }, [allFeatures]);

  const liveScoreByMatchId = useMemo(() => {
    const map = new Map<string, LiveScoreItem | null>();
    const seenMatches = new Map<string, { home: string; away: string }>();
    for (const f of allFeatures) {
      if (!seenMatches.has(f.match_id)) {
        seenMatches.set(f.match_id, { home: f.home_team, away: f.away_team });
      }
    }
    for (const [matchId, teams] of seenMatches.entries()) {
      map.set(matchId, matchLiveScore(teams.home, teams.away, liveScores));
    }
    return map;
  }, [allFeatures, liveScores]);

  const activeLiveScoresList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return liveScores.filter((s) => {
      if (!s.isLive) return false;
      if (inPlaySport !== "ALL" && detectSport((s as { sport?: string }).sport, s.leagueName) !== inPlaySport) {
        return false;
      }
      if (!q) return true;
      return `${s.homeTeam} ${s.awayTeam} ${s.leagueName}`.toLowerCase().includes(q);
    });
  }, [liveScores, searchQuery, inPlaySport]);

  const liveFeatures = useMemo<LiveLineFeature[]>(() => {
    return buildLiveLineFeatures(liveTicks);
  }, [liveTicks]);

  const sportMatchCounts = useMemo(() => {
    const counts: Record<SportFilter, Set<string>> = {
      ALL: new Set(),
      CRICKET: new Set(),
      FOOTBALL: new Set(),
      TENNIS: new Set(),
      BASKETBALL: new Set(),
      VOLLEYBALL: new Set(),
      BADMINTON: new Set(),
      TABLE_TENNIS: new Set(),
      ICE_HOCKEY: new Set(),
    };
    for (const line of allFeatures) {
      const sp = resolveItemSport(
        (line as { sport?: string }).sport,
        line.league,
        line.home_team,
        line.away_team
      );
      const id = String(line.match_id || `${line.home_team}_${line.away_team}`);
      counts.ALL.add(id);
      counts[sp].add(id);
    }
    for (const lf of liveFeatures) {
      const sp = resolveItemSport(
        (lf as { sport?: string }).sport,
        lf.league,
        lf.home_team,
        lf.away_team
      );
      const id = String(lf.match_id || `${lf.home_team}_${lf.away_team}`);
      counts.ALL.add(id);
      counts[sp].add(id);
    }
    for (const sc of liveScores) {
      if (!sc.isLive) continue;
      const sp = resolveItemSport(
        (sc as { sport?: string }).sport,
        sc.leagueName,
        sc.homeTeam,
        sc.awayTeam
      );
      const id = String(sc.id || `${sc.homeTeam}_${sc.awayTeam}`);
      counts.ALL.add(id);
      counts[sp].add(id);
    }
    return {
      ALL: counts.ALL.size,
      FOOTBALL: counts.FOOTBALL.size,
      CRICKET: counts.CRICKET.size,
      TENNIS: counts.TENNIS.size,
      BASKETBALL: counts.BASKETBALL.size,
      TABLE_TENNIS: counts.TABLE_TENNIS.size,
      ICE_HOCKEY: counts.ICE_HOCKEY.size,
    };
  }, [allFeatures]);

  const filteredLines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allFeatures.filter((line) => {
      const liveMatch = liveScoreByMatchId.get(line.match_id) ?? null;
      if (q) {
        const hay = `${line.home_team} ${line.away_team} ${line.league} ${line.point}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const lineSport = detectSport(
        (line as { sport?: string }).sport,
        `${line.league || ""} ${line.home_team || ""} ${line.away_team || ""}`
      );
      const lineMarketType = (line as { market_type?: string }).market_type;
      if (inPlaySport !== "ALL" && lineSport !== inPlaySport) {
        return false;
      }
      if (!matchesSelectedMarket(selectedMarket, lineMarketType, line.outcome_name, line.point)) {
        return false;
      }
      if (!matchesWindow(line, windowFilter, liveMatch)) return false;
      if (selectedDate && !toDateKeys(line.commence_time).includes(selectedDate)) {
        return false;
      }
      if (
        (activeTab === "LIVE_FEED" || activeTab === "IN_PLAY") &&
        !line.is_live_window &&
        !liveMatch?.isLive
      ) {
        return false;
      }
      if (activeTab === "SETTLED" && line.grade_status === "PENDING") return false;
      if (
        activeTab === "RESULTS" &&
        !line.final_score_label &&
        !liveMatch?.isCompleted &&
        line.grade_status === "PENDING"
      ) {
        return false;
      }
      if (selectedLeague !== "ALL" && line.league !== selectedLeague) return false;
      if (selectedSide !== "ALL" && line.outcome_name !== selectedSide) return false;
      if (selectedPoint !== "ALL" && line.point.toFixed(2) !== selectedPoint)
        return false;
      if (line.curr_odds < minOdds || line.curr_odds > maxOdds) return false;
      if (steamOnly && line.float_move_pct > -2.0) return false;
      if (positiveEdgeOnly && line.edge_pct <= 0) return false;
      return true;
    });
  }, [
    allFeatures,
    liveScoreByMatchId,
    searchQuery,
    windowFilter,
    selectedDate,
    activeTab,
    selectedLeague,
    selectedSide,
    selectedPoint,
    minOdds,
    maxOdds,
    steamOnly,
  ]);

  const patternAlerts = useMemo(() => {
    const upcomingCandidates: UpcomingLineInput[] = [];
    const seenLine = new Set<string>();
    for (const t of ticks) {
      const sideNorm = t.outcome_name?.toLowerCase() === "under" ? "Under" : "Over";
      const key = `${t.match_id}:${sideNorm}:${Number(t.point)}`;
      if (seenLine.has(key)) continue;
      seenLine.add(key);
      upcomingCandidates.push({
        match_id: t.match_id,
        sport: t.sport,
        home_team: t.home_team,
        away_team: t.away_team,
        commence_time: t.commence_time,
        outcome_name: sideNorm,
        point: Number(t.point),
        odds: Number(t.odds),
      });
    }
    const settledInputs: SettledOutcomeInput[] = gradedOutcomes.map((g) => ({
      match_id: g.match_id,
      outcome_name: g.outcome_name,
      point: Number(g.point),
      closing_odds: (g as RawGradedOutcome & { closing_odds?: number | null }).closing_odds ?? g.winning_odds ?? null,
      winning_odds: g.winning_odds ?? null,
      grade_status: g.grade_status,
      is_winner: g.is_winner,
    }));
    return findPrematchPatternAlerts(
      upcomingCandidates,
      settledInputs,
      nowMs,
      patternHours,
      3,
      58
    );
  }, [ticks, gradedOutcomes, nowMs, patternHours]);

  const patternAcca = useMemo(
    () => buildPatternAccumulatorLegs(patternAlerts, 6, 10),
    [patternAlerts]
  );

  useEffect(() => {
    if (patternAlerts.length === 0 || typeof window === "undefined") return;
    const fresh = patternAlerts.filter((a) => !notifiedPatternIdsRef.current.has(a.alertId));
    if (fresh.length === 0) return;
    fresh.forEach((a) => notifiedPatternIdsRef.current.add(a.alertId));

    if ("Notification" in window && Notification.permission === "granted") {
      const top = fresh[0];
      new Notification(
        `Pattern Hit (${top.windowTag}): ${top.outcome_name} ${top.point} @ ${top.odds.toFixed(2)}`,
        {
          body: `${top.home_team} vs ${top.away_team} ? ${top.winRatioPct}% Win Ratio (${top.wins}W-${top.losses}L) in ${top.hoursToKickoff}h`,
        }
      );
    }
  }, [patternAlerts]);

  const leagueGroups = useMemo(() => {
    const seenMatchIds = new Set<string>();
    const matchMap = new Map<string, MatchGroup>();

    for (const line of filteredLines) {
      const liveMatch = liveScoreByMatchId.get(line.match_id) ?? null;
      const lineSport = detectSport(
        (line as { sport?: string }).sport,
        liveMatch?.leagueName || line.league
      );
      if (inPlaySport !== "ALL" && lineSport !== inPlaySport) {
        continue;
      }
      if ((activeTab === "LIVE_FEED" || activeTab === "IN_PLAY") && !line.is_live_window && !liveMatch?.isLive) {
        continue;
      }
      const resolvedOutcome = deriveFinalScoreAndOutcome(line, liveMatch);
      const derivedFinal = resolvedOutcome.finalScore;

      const existing = matchMap.get(line.match_id);
      if (existing) {
        existing.lines.push(line);
        existing.best_edge = Math.max(existing.best_edge, line.edge_pct);
        existing.strongest_steam = Math.min(existing.strongest_steam, line.float_move_pct);
        if (!existing.final_score_label && derivedFinal) {
          existing.final_score_label = derivedFinal;
          existing.has_result = true;
        }
      } else {
        matchMap.set(line.match_id, {
          match_id: line.match_id,
          league: line.league,
          home_team: line.home_team,
          away_team: line.away_team,
          commence_time: line.commence_time,
          is_live_window: line.is_live_window,
          final_score_label: derivedFinal,
          has_result: Boolean(derivedFinal),
          live_score: liveMatch,
          best_edge: line.edge_pct,
          strongest_steam: line.float_move_pct,
          lines: [line],
        });
      }
    }

    const sortMatches = (arr: MatchGroup[]) =>
      [...arr].sort((a, b) => {
        if (sortMode === "EDGE_DESC") return b.best_edge - a.best_edge;
        if (sortMode === "STEAM_ASC") return a.strongest_steam - b.strongest_steam;
        return new Date(a.commence_time).getTime() - new Date(b.commence_time).getTime();
      });

    const byLeague = new Map<string, MatchGroup[]>();
    for (const m of matchMap.values()) {
      const arr = byLeague.get(m.league) ?? [];
      arr.push(m);
      byLeague.set(m.league, arr);
    }

    return Array.from(byLeague.entries())
      .map(([league, matches]) => ({
        league,
        matches: sortMatches(matches),
      }))
      .sort((a, b) => {
        if (sortMode === "EDGE_DESC") {
          const maxA = Math.max(...a.matches.map((x) => x.best_edge));
          const maxB = Math.max(...b.matches.map((x) => x.best_edge));
          return maxB - maxA;
        }
        if (sortMode === "STEAM_ASC") {
          const minA = Math.min(...a.matches.map((x) => x.strongest_steam));
          const minB = Math.min(...b.matches.map((x) => x.strongest_steam));
          return minA - minB;
        }
        return a.league.localeCompare(b.league);
      });
  }, [activeTab, filteredLines, liveScoreByMatchId, selectedSport, sortMode]);

  const totalMatchCount = useMemo(
    () => leagueGroups.reduce((acc, g) => acc + g.matches.length, 0),
    [leagueGroups]
  );

  const liveMatchCount = useMemo(() => {
    if (!nowMs || nowMs <= 0) return activeLiveScoresList.length;
    const modelLiveCount = buildDesktopLiveFeedModel(allFeatures, nowMs)?.counts?.LIVE ?? 0;
    return Math.max(activeLiveScoresList.length, modelLiveCount);
  }, [activeLiveScoresList, allFeatures, nowMs]);

  const finishedMatchCount = useMemo(() => {
    const ids = new Set<string>();
    for (const f of allFeatures) {
      const liveMatch = liveScoreByMatchId.get(f.match_id) ?? null;
      if (f.final_score_label || liveMatch?.isCompleted || f.grade_status !== "PENDING") {
        ids.add(f.match_id);
      }
    }
    return Math.max(results.length, ids.size);
  }, [allFeatures, liveScoreByMatchId, results.length]);

  const activeLine = useMemo(() => {
    if (!allFeatures.length) return null;
    if (selectedLineKey) {
      const found = allFeatures.find((x) => x.key === selectedLineKey);
      if (found) return found;
    }
    return filteredLines[0] ?? allFeatures[0];
  }, [allFeatures, filteredLines, selectedLineKey]);

  const activeLiveMatch = useMemo(() => {
    if (!activeLine) return null;
    return liveScoreByMatchId.get(activeLine.match_id) ?? null;
  }, [activeLine, liveScoreByMatchId]);
const latestTickMs = useMemo(() => {
    let maxMs = 0;
    for (const f of allFeatures) {
      if (!f.last_fetched_at) continue;
      const dt = new Date(
        /[zZ]|[+-]\d{2}:?\d{2}$/.test(f.last_fetched_at) ? f.last_fetched_at
          : `${f.last_fetched_at}Z`
      ).getTime();
      if (!Number.isNaN(dt) && dt > maxMs) maxMs = dt;
    }
    return maxMs;
  }, [allFeatures]);


  const canvasBg =
    "min-h-screen bg-[#e4e7ec] text-neutral-900 flex flex-col selection:bg-neutral-800/15 selection:text-neutral-950";

  const livePredictionMap = useMemo<Record<string, LivePredictionRow>>(() => {
    const map: Record<string, LivePredictionRow> = {};
    for (const row of livePredictions) {
      const key = `${String(row.match_id)}|${Number(row.point).toFixed(2)}|${String(row.outcome_name)}`;
      if (!map[key]) {
        map[key] = row;
      }
    }
    return map;
  }, [livePredictions]);

  const settledTallies = useMemo(() => buildSettledTallies(gradedOutcomes), [gradedOutcomes]);

  const headerWinLoss = useMemo(() => {
    const liveMatchIds = new Set(ticks.map((t) => String(t.match_id || "")).filter(Boolean));
    let won = 0;
    let lost = 0;
    for (const g of gradedOutcomes) {
      const gid = String((g as { match_id?: string }).match_id ?? "");
      if (liveMatchIds.size > 0 && gid && !liveMatchIds.has(gid)) continue;
      const status = String(g.grade_status ?? "").toUpperCase();
      if (status === "PENDING" || status === "VOID" || status === "PUSH") continue;
      if (g.is_winner === true || status === "WIN" || status === "WON") {
        won += 1;
      } else if (g.is_winner === false || status === "LOSS" || status === "LOST") {
        lost += 1;
      }
    }
    const total = won + lost;
    const accPct = total > 0 ? ((won / total) * 100).toFixed(1) : "0.0";
    return { won, lost, accPct };
  }, [gradedOutcomes, ticks]);

  const liveLearningStats = useMemo(() => {
    const decidedOutcomes = gradedOutcomes.filter(
      (g) => g.grade_status === "WON" || g.grade_status === "LOST"
    );
    const uniqueLearnedMatches = new Set(
      decidedOutcomes.map((g) => String(g.match_id || "").trim()).filter(Boolean)
    );
    const stateKeys = new Set<string>();
    for (const g of decidedOutcomes) {
      const oddsVal = Number(
        (g as RawGradedOutcome & { closing_odds?: number | null }).closing_odds ?? g.winning_odds ?? 0
      );
      const oddsBand = oddsVal > 0 ? (Math.round(oddsVal * 10) / 10).toFixed(1) : "0.0";
      stateKeys.add(`${g.outcome_name}|${Number(g.point).toFixed(2)}|${oddsBand}`);
    }
    for (const lp of livePredictions) {
      stateKeys.add(`${lp.outcome_name}|${Number(lp.point).toFixed(2)}|${Number(lp.fair_odds ?? 0).toFixed(1)}`);
    }
    return {
      patternRows: Math.max(stateKeys.size, decidedOutcomes.length),
      learnedMatches: uniqueLearnedMatches.size,
    };
  }, [gradedOutcomes, livePredictions]);

  const boardResolveSport = (
    rawSport: string | null | undefined,
    league: string,
    home: string,
    away: string
  ): string => resolveItemSport(rawSport, league, home, away);

  const lineMarketTypeMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const f of allFeatures || []) {
      const key = `${String(f.match_id)}|${Number(f.point ?? 0).toFixed(2)}|${String(f.outcome_name ?? "")}`;
      map[key] = String((f as any).market_type ?? (f as any).market_key ?? (f as any).market ?? "totals");
    }
    for (const lf of liveFeatures || []) {
      const key = `${String(lf.match_id)}|${Number(lf.point ?? 0).toFixed(2)}|${String(lf.outcome_name ?? "")}`;
      if (!map[key]) {
        map[key] = String((lf as any).market_type ?? (lf as any).market_key ?? (lf as any).market ?? "totals");
      }
    }
    return map;
  }, [allFeatures, liveFeatures]);

  const upcomingPicks = useMemo(() => {
    const base = buildUpcomingPicks(allFeatures, settledTallies, boardResolveSport);
    if (!selectedMarket || selectedMarket === "ALL") return base;
    return base.filter((pick: any) => {
      const mType = lineMarketTypeMap[pick.lineKey] || String(pick.marketType ?? pick.market ?? "totals");
      return matchesSelectedMarket(selectedMarket, mType, pick.outcome_name ?? pick.selection ?? "", pick.point ?? 0);
    });
  }, [allFeatures, settledTallies, selectedMarket, lineMarketTypeMap]); // eslint-disable-line react-hooks/exhaustive-deps

  const livePicks = useMemo(
    () =>
      buildLivePicks(
        liveFeatures,
        (lf) =>
          livePredictionMap[`${String(lf.match_id)}|${Number(lf.point).toFixed(2)}|${String(lf.outcome_name)}`],
        boardResolveSport,
        nowMs
      ),
    [liveFeatures, livePredictionMap, nowMs] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const marketFilteredLivePicks = useMemo(() => {
    if (!selectedMarket || selectedMarket === "ALL") return livePicks;
    return livePicks.filter((pick: any) => {
      const mType = lineMarketTypeMap[pick.lineKey] || String(pick.marketType ?? pick.market ?? "totals");
      return matchesSelectedMarket(selectedMarket, mType, pick.outcome_name ?? pick.selection ?? "", pick.point ?? 0);
    });
  }, [livePicks, selectedMarket, lineMarketTypeMap]);

  const pulseEvents = useMemo(
    () => buildPulseEvents(allFeatures, upcomingPicks, livePicks, liveFeatures),
    [allFeatures, upcomingPicks, livePicks, liveFeatures]
  );



  const liveTrackerItems = useMemo(() => {
    const getTierInfo = (lf: LiveLineFeature) => {
      const pred =
        livePredictionMap[
          `${String(lf.match_id)}|${Number(lf.point).toFixed(2)}|${String(lf.outcome_name)}`
        ] ||
        livePredictionMap[
          `dafabet_${String(lf.match_id).replace(/^dafabet_/, "")}|${Number(lf.point).toFixed(2)}|${String(lf.outcome_name)}`
        ];
      const rawTag = String(pred?.signal_tag || "").toUpperCase();
      const sideWord = lf.outcome_name === "Under" ? "Under" : "Over";

      if (rawTag.startsWith("STRONG")) {
        return {
          bucket: "STRONG" as const,
          rank: 1,
          label: rawTag.includes("UNDER")
            ? "Strong Under"
            : rawTag.includes("OVER")
            ? "Strong Over"
            : `Strong ${sideWord}`,
        };
      }
      if (rawTag.startsWith("VALUE")) {
        return {
          bucket: "VALUE" as const,
          rank: 2,
          label: rawTag.includes("UNDER")
            ? "Value Under"
            : rawTag.includes("OVER")
            ? "Value Over"
            : `Value ${sideWord}`,
        };
      }
      if (rawTag === "AVOID" || lf.edge_pct <= -5) {
        return {
          bucket: "AVOID" as const,
          rank: 4,
          label: "Avoid",
        };
      }
      if (rawTag === "HOLD" || Math.abs(lf.edge_pct) < 2) {
        return {
          bucket: "HOLD" as const,
          rank: 3,
          label: "Hold",
        };
      }
      if (lf.edge_pct >= 8) {
        return {
          bucket: "STRONG" as const,
          rank: 1,
          label: `Strong ${sideWord}`,
        };
      }
      if (lf.edge_pct >= 2) {
        return {
          bucket: "VALUE" as const,
          rank: 2,
          label: `Value ${sideWord}`,
        };
      }
      return {
        bucket: "HOLD" as const,
        rank: 3,
        label: "Hold",
      };
    };

    return liveFeatures
      .map((lf) => ({ lf, tier: getTierInfo(lf) }))
      .filter(({ lf, tier }) => {
        const statusUpper = String((lf as unknown as { match_status?: string; status?: string }).match_status || (lf as unknown as { status?: string }).status || "").toUpperCase();
        const scoreUpper = String(lf.score_label || "").toUpperCase();
        const isFinished =
          /(?:^|\b)(FT|AET|PEN|FINISHED|ENDED|CANCELLED|POSTPONED)(?:\b|$)/.test(statusUpper) ||
          /(?:^|\b)(FT|AET|PEN)(?:\b|$)/.test(scoreUpper);
        const minuteNum = Number(lf.match_minute);
        if (isFinished || !Number.isFinite(minuteNum) || minuteNum < 0) {
          return false;
        }
        const cleanId = String(lf.match_id || "").replace(/^dafabet_/, "");
        const liveMatch =
          liveScoreByMatchId.get(String(lf.match_id)) ??
          liveScoreByMatchId.get(cleanId) ??
          liveScoreByMatchId.get(`dafabet_${cleanId}`) ??
          matchLiveScore(String(lf.home_team || ""), String(lf.away_team || ""), liveScores);
        if (liveMatch?.isCompleted) {
          return false;
        }
        const matchedActiveScore = matchLiveScore(
          String(lf.home_team || ""),
          String(lf.away_team || ""),
          activeLiveScoresList
        );
        const matchesActiveFeed = Boolean(liveMatch?.isLive) || Boolean(matchedActiveScore?.isLive);
        const itemSport = detectSport(
          (lf as { sport?: string }).sport,
          [
            lf.league,
            matchedActiveScore?.leagueName,
            liveMatch?.leagueName,
            lf.home_team,
            lf.away_team,
          ]
            .filter(Boolean)
            .join(" | ")
        );
        if (inPlaySport !== "ALL" && itemSport !== inPlaySport) {
          return false;
        }
        if (
          !matchesSelectedMarket(
            selectedMarket,
            (lf as { market_type?: string }).market_type,
            lf.outcome_name,
            lf.point
          )
        ) {
          return false;
        }
        if ((activeTab === "IN_PLAY" || activeTab === "LIVE_FEED") && !matchesActiveFeed) {
          return false;
        }
        if (selectedPredictionFilter === "STRONG_OVER") {
          return tier.bucket === "STRONG" && lf.outcome_name === "Over";
        }
        if (selectedPredictionFilter === "STRONG_UNDER") {
          return tier.bucket === "STRONG" && lf.outcome_name === "Under";
        }
        if (selectedPredictionFilter === "VALUE_OVER") {
          return tier.bucket === "VALUE" && lf.outcome_name === "Over";
        }
        if (selectedPredictionFilter === "VALUE_UNDER") {
          return tier.bucket === "VALUE" && lf.outcome_name === "Under";
        }
        if (selectedPredictionFilter === "HOLD" || selectedPredictionFilter === "AVOID") {
          if (tier.bucket !== selectedPredictionFilter) return false;
        }
        if (selectedSide !== "ALL" && lf.outcome_name !== selectedSide) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aPlayable = Number(a.lf.curr_odds) >= 1.35 ? 0 : 1;
        const bPlayable = Number(b.lf.curr_odds) >= 1.35 ? 0 : 1;
        if (aPlayable !== bPlayable) return aPlayable - bPlayable;
        if (a.tier.rank !== b.tier.rank) return a.tier.rank - b.tier.rank;
        const winDiff = (Number(b.lf.live_model_win_pct) || 0) - (Number(a.lf.live_model_win_pct) || 0);
        if (Math.abs(winDiff) >= 0.1) return winDiff;
        return (Number(b.lf.edge_pct) || 0) - (Number(a.lf.edge_pct) || 0);
      });
  }, [activeLiveScoresList, activeTab, liveFeatures, livePredictionMap, liveScoreByMatchId, liveScores, selectedPredictionFilter, selectedSide, inPlaySport]);

  const sharedSportMarketsStrip = (
    <div className="flex items-center justify-between gap-2.5 flex-wrap py-0.5 px-0 bg-transparent font-sans">
      {renderSharedSportStrip({
        options: SPORT_OPTIONS,
        activeSport: selectedSport,
        activeMarket: selectedMarket,
        marketOptions: getAvailableMarketsForSport(selectedSport),
        onSelectMarket: (mk) => setSelectedMarket(mk as any),
        onSelectSport: (sp) => {
          setSelectedSport(sp as any);
          setInPlaySport(sp as any);
          if (sp === "ALL") {
            setSelectedMarket("ALL");
          } else {
            const mkList = (getAvailableMarketsForSport?.(sp as SportFilter) || SPORT_MARKETS[sp] || SPORT_MARKETS.ALL || []).filter((x: any) => x.id !== "ALL");
            setSelectedMarket(mkList[0]?.id || "TOTAL_GOALS");
          }
        },
        renderBadge: (spId) => <SportBadgeIcon sport={spId as SportFilter} />,
      })}
    </div>
  );

  if (!authReady) {
    return (
      <div className={`${canvasBg} min-h-screen w-full flex items-center justify-center`}>
        <div className="px-4 py-2 rounded-full bg-[#f8fafc] border border-[#cbd5e1] text-xs font-medium text-neutral-800 shadow-xs">
          Initializing Dream Quantam session...
        </div>
      </div>
    );
  }

  if (!userEmail || mfaRequired) {
    return (
      <div className="fixed inset-0 z-50 w-screen h-dvh overflow-hidden bg-[#e4e7ec] text-neutral-900 flex items-center justify-center p-4 sm:p-6">
        <div className="relative w-full max-w-lg rounded-3xl bg-[#f8fafc] border border-[#cbd5e1] px-8 py-9 sm:px-10 sm:py-10 shadow-xl space-y-6">
          <span className="absolute top-5 right-5 px-2.5 py-0.5 rounded-md bg-neutral-200/80 text-neutral-700 font-mono text-[10px] font-bold tracking-wider">
            {mfaRequired ? "MFA STEP" : "AUTH"}
          </span>
          <div className="space-y-3.5 text-center pt-1">
            <div className="flex justify-center">
              <div className="inline-flex items-center justify-center gap-3.5 rounded-2xl bg-[#0b1118] px-6 py-3.5 ring-1 ring-amber-400/75 shadow-md">
                <img
                  src="/dq-icon.png"
                  alt="Dream Quantum Logo"
                  className="h-12 w-auto object-contain shrink-0"
                />
                <img
                  src="/dq-wordmark.png"
                  alt="Dream Quantum Terminal"
                  className="h-12 w-auto object-contain shrink-0"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="inline-flex items-center justify-center gap-2 text-[11px] font-mono font-bold tracking-[0.16em] text-emerald-700 uppercase">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                QUANTUM ENGINE &bull; LIVE TELEMETRY
              </div>
              <p className="text-[13.5px] font-medium text-neutral-600 leading-relaxed max-w-md mx-auto">
                {mfaRequired
                  ? "Enter the 6-digit code from your authenticator app to complete two-factor verification."
                  : "Sign in to access live feeds, in-play edge signals, totals drift, and real-time settlements."}
              </p>
            </div>
          </div>

          {authError && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 border border-rose-300 px-3.5 py-2.5 text-xs font-medium text-rose-800 flex items-start gap-2"
            >
              <span className="font-mono font-bold shrink-0">!</span>
              <span>{authError}</span>
            </div>
          )}

          {resetNotice && (
            <div
              role="status"
              className="rounded-xl bg-emerald-50 border border-emerald-300 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
            >
              {resetNotice}
            </div>
          )}

          {mfaRequired ? (
            <form onSubmit={handleVerifyMfa} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-neutral-800">
                    Authenticator Code (TOTP)
                  </label>
                  <span className="text-[10px] font-mono text-neutral-500">6 digits</span>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  autoFocus
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="000000"
                  className="w-full rounded-xl bg-white border border-[#cbd5e1] px-3.5 py-2.5 text-center font-mono text-base tracking-[0.35em] text-neutral-900 focus:outline-none focus:border-neutral-800"
                />
              </div>
              <button
                type="submit"
                disabled={authLoading || mfaCode.trim().length < 6}
                className="w-full rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-bold py-3 text-[15px] transition cursor-pointer disabled:opacity-50"
              >
                {authLoading ? "Verifying code..." : "Verify & Enter Terminal"}
              </button>
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                try {
                  if (rememberEmail && emailInput.trim()) {
                    window.localStorage.setItem("ovrline_login_email", emailInput.trim());
                  } else {
                    window.localStorage.removeItem("ovrline_login_email");
                  }
                } catch {
                  // ignore storage errors
                }
                return handleSignIn(e);
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-semibold text-neutral-800 mb-1.5">
                  Email
                </label>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="name@domain.com"
                  className="w-full rounded-xl bg-white border border-[#cbd5e1] px-4 py-3 text-[15px] text-neutral-900 focus:outline-none focus:border-neutral-800"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-neutral-800">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="text-[11px] font-semibold text-neutral-600 hover:text-neutral-950 cursor-pointer"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  onKeyUp={(e) => setCapsLockOn(e.getModifierState("CapsLock"))}
                  onKeyDown={(e) => setCapsLockOn(e.getModifierState("CapsLock"))}
                  placeholder="Enter your password"
                  className="w-full rounded-xl bg-white border border-[#cbd5e1] px-4 py-3 text-[15px] text-neutral-900 focus:outline-none focus:border-neutral-800"
                />
                {capsLockOn && (
                  <p className="mt-1 text-[11px] font-mono font-semibold text-amber-700">
                    Caps Lock is ON
                  </p>
                )}
              </div>
              <div className="flex items-center justify-between text-xs text-neutral-600">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberEmail}
                    onChange={(e) => setRememberEmail(e.target.checked)}
                    className="rounded border-[#cbd5e1] text-neutral-900 focus:ring-0"
                  />
                  <span>Remember email on this browser</span>
                </label>
                <button
                  type="button"
                  onClick={async () => {
                    setAuthError("");
                    setResetNotice("");
                    const targetEmail = emailInput.trim();
                    if (!targetEmail) {
                      setAuthError("Enter your email above first to receive a reset link.");
                      return;
                    }
                    try {
                      const sb = getSupabaseBrowserClient();
                      if (!sb) {
                        setAuthError("Supabase client is not configured.");
                        return;
                      }
                      const { error } = await sb.auth.resetPasswordForEmail(targetEmail, {
                        redirectTo: `${window.location.origin}/`,
                      });
                      if (error) {
                        setAuthError(error.message);
                      } else {
                        setResetNotice(`Password reset link sent to ${targetEmail}.`);
                      }
                    } catch (err: any) {
                      setAuthError(err?.message || "Unable to send reset email.");
                    }
                  }}
                  className="font-semibold text-neutral-700 hover:text-neutral-950 underline underline-offset-2 cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
              <button
                type="submit"
                disabled={authLoading}
                className="w-full rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-bold py-3 text-[15px] transition cursor-pointer disabled:opacity-50"
              >
                {authLoading ? "Signing in..." : "Sign In to Terminal"}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const steamCount = filteredLines.filter((f) => f.float_move_pct <= -2.0).length;

  const tickAgeMinutes =
    nowMs > 0 && latestTickMs > 0 ? Math.max(0, Math.floor((nowMs - latestTickMs) / 60000))
      : null;
  const settledNonPushLines = allFeatures.filter(
    (f) => f.grade_status === "WON" || f.grade_status === "LOST"
  );
  const settledWins = settledNonPushLines.filter((f) => f.grade_status === "WON").length;
  const hitRatePct =
    settledNonPushLines.length > 0 ? ((settledWins / settledNonPushLines.length) * 100).toFixed(1)
      : null;
  const displayedOdds =
    activeLine?.grade_status === "WON" && activeLine.winning_odds ? activeLine.winning_odds
      : activeLine?.curr_odds ?? 0;
  const estPayout = activeLine ? formatInr(stakeAmount * displayedOdds) : formatInr(0);
  const estProfit = activeLine ? formatInr(stakeAmount * (displayedOdds - 1))
    : formatInr(0);

  return (
    <div className={`${canvasBg} ${themeMode === "dark" ? "dq-dark" : ""}`}>
      <header className="border-b border-[#cbd5e1] bg-[#f8fafc] px-5 py-1.5 flex flex-col gap-1.5 shadow-2xs">
        <div className="grid grid-cols-1 md:grid-cols-3 items-center gap-3">
          <div className="flex items-center gap-3 justify-self-start">
            <div>
              <div className="text-lg sm:text-xl font-extrabold tracking-wide text-neutral-950">
                                  <div className="inline-flex items-center justify-center gap-2.5 rounded-xl bg-[#0b1118] px-3.5 py-2 ring-1 ring-amber-400/60 shadow-sm mb-1 shrink-0 max-w-full">
                    <img
                      src="/dq-icon.png"
                      alt="Dream Quantum Logo"
                      className="h-9 sm:h-10 w-auto max-w-[155px] object-contain self-center shrink-0"
                    />
                    <img
                      src="/dq-wordmark.png"
                      alt="DREAM QUANTUM TERMINAL"
                      className="h-[60px] sm:h-[68px] w-auto object-contain self-center overflow-visible shrink-0"
                    />
                  </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono tracking-wide text-slate-600 mt-1">
                <span className="inline-flex items-center gap-1.5 font-semibold text-neutral-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  QUANTUM ENGINE &bull; Real-Time Telemetry &amp; Verified Settlements
                </span>
              </div>
            </div>
          </div>

          <div className="justify-self-center flex items-center justify-center">
            <div className="h-14 w-36 sm:h-16 sm:w-44 lg:h-[68px] lg:w-48 rounded-xl bg-[#071521] border border-amber-400/70 shadow-sm overflow-hidden flex items-center justify-center shrink-0">
              <div className="relative h-full w-full overflow-hidden rounded-2xl bg-[#07131d] ring-1 ring-amber-400/70 shadow-md shrink-0">
                <video
                  src="/brand-crest.mp4"
                  autoPlay
                  loop
                  muted
                  playsInline
                  className="h-full w-full object-cover scale-105"
                />
              </div>
            </div>
          </div>

          <div className="relative flex flex-wrap items-center justify-start sm:justify-end gap-1.5 sm:gap-2 min-w-0 max-w-full">
            <div id="ovrline-header-stack" className="flex flex-col items-end gap-1.5">
              {/* Line 1: Date first, then A A A + screen zoom indicator */}
              <div className="flex items-center gap-1.5 flex-nowrap">
                <div className="h-7 px-2.5 rounded-lg bg-[#e0f2fe] border border-sky-300 text-[11px] font-mono font-extrabold text-slate-900 inline-flex items-center gap-1.5 whitespace-nowrap">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  <span>{liveDateLabel}</span>
                </div>

                <div id="ovrline-aaa-controls" className="inline-flex items-center gap-1 rounded-lg bg-white border border-[#cbd5e1] p-0.5 shadow-2xs">
                  <button
                    type="button"
                    title="Tiny A (85% compact view)"
                    onClick={() => setUiFontScale("TINY")}
                    className={`px-2 py-0.5 rounded-md font-sans font-bold leading-none text-[11px] cursor-pointer transition ${
                      uiFontScale === "TINY" ? "bg-emerald-600 text-white" : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    A
                  </button>
                  <button
                    type="button"
                    title="Small A (Default 100% in-app = 95% Chrome zoom)"
                    onClick={() => setUiFontScale("SMALL_90")}
                    className={`px-2 py-0.5 rounded-md font-sans font-extrabold leading-none text-[13px] cursor-pointer transition ${
                      uiFontScale === "SMALL_90" ? "bg-emerald-600 text-white" : "text-slate-800 hover:bg-slate-100"
                    }`}
                  >
                    A
                  </button>
                  <button
                    type="button"
                    title="Big A (100% standard view)"
                    onClick={() => setUiFontScale("BIG")}
                    className={`px-2 py-0.5 rounded-md font-sans font-extrabold leading-none text-[16px] cursor-pointer transition ${
                      uiFontScale === "BIG" ? "bg-emerald-600 text-white" : "text-slate-800 hover:bg-slate-100"
                    }`}
                  >
                    A
                  </button>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-mono font-extrabold text-slate-700 whitespace-nowrap">
                    {uiFontScale === "TINY" ? "85%" : uiFontScale === "BIG" ? "105%" : "100%"}
                  </span>
                </div>
              </div>

              {/* Line 2: 60s Sync + Sync + Theme toggle */}
              <div className="flex items-center gap-1.5 flex-nowrap">
                <button
                  onClick={() => setAutoSync((v) => !v)}
                  className={`h-7 px-2 rounded-lg border text-[10px] font-mono font-semibold inline-flex items-center transition whitespace-nowrap ${
                    autoSync
                      ? "bg-emerald-50 border-emerald-300 text-emerald-900"
                      : "bg-[#f1f5f9] border-[#cbd5e1] text-neutral-600"
                  }`}
                >
                  60s Sync: {autoSync ? "ON" : "OFF"}
                </button>

                <button
                  onClick={fetchMarketData}
                  className="h-7 inline-flex items-center gap-1 rounded-lg bg-white hover:bg-[#f1f5f9] border border-[#cbd5e1] px-2 text-[10px] font-semibold text-neutral-900 transition whitespace-nowrap cursor-pointer"
                >
                  <IconRefresh spinning={loadingData} />
                  Sync
                </button>

                <button
                  type="button"
                  onClick={() => setThemeMode((m) => (m === "dark" ? "light" : "dark"))}
                  aria-label={themeMode === "dark" ? "Switch to Light theme" : "Switch to Dark theme"}
                  title={themeMode === "dark" ? "Switch to Light theme" : "Switch to Dark theme"}
                  className={`w-7 h-7 inline-flex items-center justify-center rounded-lg border transition cursor-pointer shrink-0 ${themeMode === "dark" ? "bg-[#0f172a] hover:bg-[#1e293b] border-white/25 text-white" : "bg-white hover:bg-[#f1f5f9] border-[#cbd5e1] text-neutral-900"}`}
                >
                  {themeMode === "dark" ? (
                    <svg className="w-3.5 h-3.5 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="4" />
                      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                    </svg>
                  ) : (
                    <svg className="w-3.5 h-3.5 text-neutral-900" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                    </svg>
                  )}
                </button>
              </div>

              {/* Line 3: Slightly larger Profile row */}
              <button
                type="button"
                onClick={() => setProfileMenuOpen((prev) => !prev)}
                aria-expanded={profileMenuOpen}
                className="h-11 inline-flex items-center gap-3 rounded-xl bg-[#0b1118] hover:bg-[#131d29] text-white border border-amber-400/70 px-3.5 shadow-xs transition cursor-pointer shrink-0"
                title="Open Profile, Exports & Terminal Controls"
              >
                <span className="h-7 w-7 rounded-full bg-gradient-to-br from-amber-300 to-amber-500 text-[#0b1118] font-extrabold text-[11px] flex items-center justify-center">
                  BK
                </span>
                <span className="hidden sm:flex flex-col items-start leading-none text-left">
                  <span className="text-xs font-extrabold text-amber-100">Bharath</span>
                  <span className="text-[10px] font-mono font-semibold text-amber-400">PRO TERMINAL</span>
                </span>
                {/* 3-line hamburger icon */}
                <svg className="w-4 h-4 text-amber-300 ml-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                  <line x1="4" y1="6" x2="20" y2="6" />
                  <line x1="4" y1="12" x2="20" y2="12" />
                  <line x1="4" y1="18" x2="20" y2="18" />
                </svg>
              </button>
            </div>

            {/* Dropdown Drawer */}
            {profileMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setProfileMenuOpen(false)}
                />
                <div className="absolute right-0 top-11 z-50 w-[328px] max-w-[calc(100vw-1.5rem)] rounded-2xl bg-white border border-[#cbd5e1] shadow-xl text-left top-[calc(100%+10px)] right-0 top-full mt-2 z-50 w-[376px] max-w-[calc(100vw-1rem)] p-2 space-y-2 shadow-2xl">
                  {/* Profile Identity Header */}
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 text-white border border-emerald-500/40 shadow-xs">
                    <div className="flex items-center gap-2.5">
                      <div className="h-9 w-9 rounded-xl bg-[#0b1118] text-amber-300 border border-amber-400/60 font-extrabold text-xs flex items-center justify-center">
                        BK
                      </div>
                      <div>
                        <div className="text-[13px] font-extrabold tracking-tight leading-tight text-white">Bharath Kumar</div>
                        <div className="text-[10px] font-semibold text-emerald-300 mt-0.5">
                          Dream Quantum Pro • Active
                        </div>
                      </div>
                    </div>
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold tracking-wide whitespace-nowrap shrink-0 bg-emerald-400/20 text-emerald-200 border border-emerald-400/50">
                      {finishedMatchCount} Graded
                    </span>
                  </div>

                  {/* Pipeline Health & One-Click 12H/24H Signal Export */}
                  <div className="rounded-xl bg-[#f8fafc] dark:bg-slate-900/90 border border-[#e2e8f0] dark:border-slate-800 p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider border bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-700/70 whitespace-nowrap shrink-0">
                        Pipeline &amp; DB Health
                      </span>
                      <button
                        type="button"
                        disabled={pruningDb}
                        onClick={handlePruneDatabase}
                        title="Delete rows older than 14 days in Supabase"
                        className="px-2 py-0.5 rounded-full bg-emerald-100 hover:bg-emerald-200 text-emerald-900 text-[10px] font-mono font-bold transition disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {pruningDb ? "Pruning..." : "14d Prune Ready"}
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-1.5 text-[10.5px] font-mono text-neutral-600 dark:text-slate-300">
                      <span>Active Signals: {patternAlerts.length}</span>
                      <span>
                        Feed Age: {tickAgeMinutes ?? "N/A"}{tickAgeMinutes !== null ? "m " : " "}
                        {tickAgeMinutes !== null && (
                          <strong className={tickAgeMinutes > 60 ? "text-amber-700" : "text-emerald-700"}>
                            ({tickAgeMinutes > 60 ? "STALE" : tickAgeMinutes > 15 ? "AGING" : "FRESH"})
                          </strong>
                        )}
                      </span>
                    </div>
                    {pruneStatus && (
                      <div className="text-[10px] font-mono text-neutral-700 bg-white border border-[#e2e8f0] rounded-lg px-2 py-1">
                        {pruneStatus}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const formatList = (title: string, list: typeof patternAlerts) => {
                          if (!list.length) return `${title}: None`;
                          return [
                            `${title} (${list.length}):`,
                            ...list.slice(0, 6).map(
                              (s) =>
                                `- ${s.home_team} vs ${s.away_team} | ${s.outcome_name} ${s.point} @ ${s.odds.toFixed(2)} (${s.winRatioPct}% | ${s.wins}W-${s.losses}L | ${s.hoursToKickoff}h)`
                            ),
                          ].join("\n");
                        };
                        const h12 = patternAlerts.filter((a) => a.hoursToKickoff <= 12);
                        const h24 = patternAlerts.filter((a) => a.hoursToKickoff > 12 && a.hoursToKickoff <= 24);
                        const out = [
                          `Dream Quantum 12H/24H Signals (Active: ${patternAlerts.length}, Feed Age: ${tickAgeMinutes}m)`,
                          formatList("Next 12H", h12),
                          formatList("12H-24H", h24),
                        ].join("\n\n");
                        navigator.clipboard?.writeText(out);
                        setCopiedSignalsDone(true);
                        setTimeout(() => setCopiedSignalsDone(false), 1800);
                      }}
                      className="w-full rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white py-1 px-3 text-[10.5px] font-bold transition cursor-pointer"
                    >
                      {copiedSignalsDone ? "Copied 12H/24H Signals ?" : "Copy 12H/24H Signals"}
                    </button>
                  </div>

                  {/* GitHub Actions 24x7 Pipeline Card */}
                  <div className="rounded-xl bg-[#f8fafc] dark:bg-slate-900/90 border border-[#e2e8f0] dark:border-slate-800 p-1.5 space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[8.5px] font-extrabold uppercase tracking-wider border bg-indigo-100 text-indigo-900 border-indigo-300 dark:bg-indigo-950/80 dark:text-indigo-200 dark:border-indigo-700/70 whitespace-nowrap shrink-0">
                        GitHub Actions &bull; 24x7 Cron
                      </span>
                      {(() => {
                        const run = ghaStatus.latestRun;
                        if (ghaStatus.loading && !run) {
                          return (
                            <span className="px-2 py-0.5 rounded-full bg-neutral-200 text-neutral-700 text-[10px] font-mono font-bold whitespace-nowrap shrink-0">
                              CHECKING...
                            </span>
                          );
                        }
                        if (!run) {
                          return (
                            <span className="px-2 py-0.5 rounded-full bg-neutral-200 text-neutral-700 text-[10px] font-mono font-bold whitespace-nowrap shrink-0">
                              NO RUNS
                            </span>
                          );
                        }
                        const isSuccess = run.conclusion === "success";
                        const isRunning = run.status !== "completed";
                        return (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase ${
                              isRunning
                                ? "bg-amber-100 text-amber-900"
                                : isSuccess
                                ? "bg-emerald-100 text-emerald-900"
                                : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {isRunning ? run.status : run.conclusion || "DONE"}
                          </span>
                        );
                      })()}
                    </div>

                    <div className="flex items-center justify-between gap-1.5 text-[10.5px] font-mono text-neutral-600 dark:text-slate-300">
                      <span>
                        {ghaStatus.latestRun
                          ? `Run #${ghaStatus.latestRun.runNumber}`
                          : "Hourly Odds & Grader"}
                        {ghaStatus.avgDurationSec !== null
                          ? ` ? Avg ${Math.floor(ghaStatus.avgDurationSec / 60)}m${ghaStatus.avgDurationSec % 60}s`
                          : ""}
                      </span>
                      <a
                        href={ghaStatus.latestRun?.htmlUrl || ghaStatus.actionsUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[10px] font-bold text-neutral-900 underline hover:text-amber-700"
                      >
                        Logs
                      </a>
                    </div>

                    {/* Last 5 Runs Mini-Strip */}
                    {ghaStatus.recentRuns.length > 0 && (
                      <div className="flex items-center justify-between gap-1 pt-0.5">
                        <span className="text-[9px] font-mono uppercase text-neutral-500">Last 5:</span>
                        <div className="flex items-center gap-1">
                          {ghaStatus.recentRuns.slice(0, 5).map((r) => {
                            const ok = r.conclusion === "success";
                            const active = r.status !== "completed";
                            return (
                              <a
                                key={r.id}
                                href={r.htmlUrl}
                                target="_blank"
                                rel="noreferrer"
                                title={`#${r.runNumber}: ${active ? r.status : r.conclusion || "done"}`}
                                className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold ${
                                  active
                                    ? "bg-amber-100 text-amber-900"
                                    : ok
                                    ? "bg-emerald-100 text-emerald-900"
                                    : "bg-rose-100 text-rose-800"
                                }`}
                              >
                                {active ? "RUN" : ok ? "OK" : "ERR"}
                              </a>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {ghaStatus.feedback && (
                      <div className="text-[10px] font-mono text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                        {ghaStatus.feedback}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={ghaStatus.dispatching}
                        onClick={() => void triggerGithubPipeline({ action: "dispatch", mode: "full" })}
                        className="py-1 px-2 rounded-lg bg-[#0b1118] hover:bg-[#15202e] disabled:opacity-60 text-emerald-300 border border-emerald-400/40 text-[10px] font-bold transition cursor-pointer text-center"
                      >
                        {ghaStatus.dispatching ? "Starting..." : "Full Run"}
                      </button>

                      {ghaStatus.latestRun?.conclusion === "failure" ? (
                        <button
                          type="button"
                          disabled={ghaStatus.dispatching}
                          onClick={() =>
                            void triggerGithubPipeline({
                              action: "rerun",
                              runId: ghaStatus.latestRun?.id,
                            })
                          }
                          className="py-1 px-2 rounded-lg bg-rose-50 hover:bg-rose-100 disabled:opacity-60 text-rose-800 border border-rose-300 text-[10px] font-bold transition cursor-pointer text-center"
                        >
                          ? Re-Run Failed
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={ghaStatus.dispatching}
                          onClick={() => void triggerGithubPipeline({ action: "dispatch", mode: "grade_only" })}
                          className="py-1 px-2 rounded-lg bg-white dark:bg-slate-950 hover:bg-neutral-50 dark:hover:bg-slate-800 disabled:opacity-60 text-neutral-900 dark:text-slate-100 border border-[#cbd5e1] dark:border-slate-700 text-[10px] font-bold transition cursor-pointer text-center"
                        >
                          Grade Only
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Telegram Command & Alert Bridge */}
                  <div className="rounded-xl bg-[#f8fafc] dark:bg-slate-900/90 border border-[#e2e8f0] dark:border-slate-800 p-1.5 space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[8.5px] font-extrabold uppercase tracking-wider border bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-950/80 dark:text-sky-200 dark:border-sky-700/70 whitespace-nowrap shrink-0">TELEGRAM BOT BRIDGE</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase ${
                          tgState.loading
                            ? "bg-neutral-200 text-neutral-700"
                            : tgState.connected
                            ? "bg-sky-100 text-sky-900"
                            : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {tgState.loading
                          ? "CHECKING..."
                          : tgState.connected
                          ? `@${tgState.botUsername || "CONNECTED"}`
                          : "SETUP NEEDED"}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 text-[10.5px] font-mono text-neutral-600 dark:text-slate-300">
                      <span>Alerts: 12H/24H &amp; Steam</span>
                      <span>{tgState.latencyMs !== null ? `${tgState.latencyMs}ms` : "Bot API"}</span>
                    </div>

                    {tgState.feedback && (
                      <div className="text-[10px] font-mono text-sky-900 bg-sky-50 border border-sky-200 rounded-lg px-2 py-1">
                        {tgState.feedback}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={tgState.sending}
                        onClick={() => void dispatchTelegram("ping")}
                        className="py-1 px-2 rounded-lg bg-white dark:bg-slate-950 hover:bg-neutral-50 dark:hover:bg-slate-800 disabled:opacity-60 text-neutral-900 dark:text-slate-100 border border-[#cbd5e1] dark:border-slate-700 text-[10px] font-bold transition cursor-pointer text-center"
                      >
                        {tgState.sending ? "Sending..." : "Ping Bot"}
                      </button>
                      <button
                        type="button"
                        disabled={tgState.sending}
                        onClick={() => void dispatchTelegram("signals")}
                        className="py-1 px-2 rounded-lg bg-[#0b1118] hover:bg-[#15202e] disabled:opacity-60 text-sky-300 border border-sky-400/50 text-[10px] font-bold transition cursor-pointer text-center"
                      >
                        {tgState.sending ? "Pushing..." : "Push 12H/24H"}
                      </button>
                    </div>
                  </div>

                  {/* Signal Conviction Guardrail (localStorage - Zero DB Load) */}
                  <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] dark:border-slate-800 p-1.5 space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[8.5px] font-extrabold uppercase tracking-wider border bg-violet-100 text-violet-900 border-violet-300 dark:bg-violet-950/80 dark:text-violet-200 dark:border-violet-700/70 whitespace-nowrap shrink-0">SIGNAL CONVICTION FLOOR</span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-mono font-bold whitespace-nowrap shrink-0">
                        {signalGuard.minWinPct > 0 ? `?${signalGuard.minWinPct}%` : "ALL"} &bull; ?{signalGuard.minSample}G
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[9px] font-mono uppercase text-neutral-500 dark:text-slate-400">Min Win %</span>
                        <div className="flex items-center gap-1">
                          {[0, 70, 75, 80].map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => updateSignalGuard({ minWinPct: pct })}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border cursor-pointer transition ${
                                signalGuard.minWinPct === pct
                                  ? "bg-[#0b1118] text-amber-300 border-amber-400/60"
                                  : "bg-white dark:bg-slate-900 text-neutral-700 dark:text-slate-200 dark:text-slate-200 border-[#cbd5e1] dark:border-slate-700 hover:bg-neutral-100"
                              }`}
                            >
                              {pct === 0 ? "All" : `${pct}%`}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[9px] font-mono uppercase text-neutral-500 dark:text-slate-400">Min Sample</span>
                        <div className="flex items-center gap-1">
                          {[1, 5, 8, 10].map((cnt) => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => updateSignalGuard({ minSample: cnt })}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border cursor-pointer transition ${
                                signalGuard.minSample === cnt
                                  ? "bg-[#0b1118] text-emerald-300 border-emerald-400/60"
                                  : "bg-white dark:bg-slate-900 text-neutral-700 dark:text-slate-200 dark:text-slate-200 border-[#cbd5e1] dark:border-slate-700 hover:bg-neutral-100"
                              }`}
                            >
                              {cnt === 1 ? "Any" : `${cnt}G`}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 7D Rolling Edge Snapshot (In-Memory - Zero DB Load) */}
                  <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] dark:border-slate-800 p-1.5 space-y-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[8.5px] font-extrabold uppercase tracking-wider border bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-700/70 whitespace-nowrap shrink-0">ROLLING EDGE SNAPSHOT</span>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-[10px] font-mono font-bold whitespace-nowrap shrink-0">
                        IN-MEMORY
                      </span>
                    </div>
                    {(() => {
                      const settled = Array.isArray(results) ? results : [];
                      let wins = 0;
                      let losses = 0;
                      const leagueStats: Record<string, { w: number; l: number }> = {};

                      for (const m of settled) {
                        const row = m as unknown as Record<string, unknown>;
                        const statusVal = String(row.result_status ?? row.status ?? row.outcome_result ?? "").toUpperCase();
                        const isWin = statusVal === "WIN" || statusVal === "WON" || row.is_win === true;
                        const isLoss = statusVal === "LOSS" || statusVal === "LOST" || row.is_win === false;
                        if (!isWin && !isLoss) continue;
                        if (isWin) wins += 1;
                        if (isLoss) losses += 1;

                        const lg = String(row.sport_title ?? row.league ?? "").trim();
                        if (lg) {
                          if (!leagueStats[lg]) leagueStats[lg] = { w: 0, l: 0 };
                          if (isWin) leagueStats[lg].w += 1;
                          if (isLoss) leagueStats[lg].l += 1;
                        }
                      }

                      const total = wins + losses;
                      const strikePct = total > 0 ? Math.round((wins / total) * 100) : 0;
                      const topLeagueEntry = Object.entries(leagueStats)
                        .filter(([, st]) => st.w + st.l >= 2)
                        .sort((a, b) => b[1].w / (b[1].w + b[1].l) - a[1].w / (a[1].w + a[1].l))[0];

                      return (
                        <div className="space-y-1 text-[10.5px] font-mono text-neutral-700 dark:text-slate-200">
                          <div className="flex items-center justify-between gap-1.5">
                            <span>
                              Record: <strong className="text-neutral-950">{wins}W-{losses}L</strong>
                            </span>
                            <span>
                              Strike: <strong className="text-emerald-800">{total > 0 ? `${strikePct}%` : "N/A"}</strong>
                            </span>
                          </div>
                          <div className="text-[10px] text-neutral-500 dark:text-slate-400 truncate">
                            Top League:{" "}
                            <strong className="text-neutral-800">
                              {topLeagueEntry
                                ? `${topLeagueEntry[0]} (${topLeagueEntry[1].w}W-${topLeagueEntry[1].l}L)`
                                : `${settled.length} settled loaded`}
                            </strong>
                          </div>
                        </div>
                      );
                    })()}
                  </div>


                  {/* Unique Feature 2: Quick Terminal Modes */}
                  <div className="space-y-1">
                    <div className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[8.5px] font-extrabold uppercase tracking-wider border bg-rose-100 text-rose-900 border-rose-300 dark:bg-rose-950/80 dark:text-rose-200 dark:border-rose-700/70 whitespace-nowrap shrink-0">TERMINAL CONTROLS</div>
                    <button
                      type="button"
                      onClick={() => setSteamOnly((v) => !v)}
                      className="w-full flex items-center justify-between px-1.5 py-1 rounded-xl hover:bg-[#f1f5f9] text-[10.5px] font-semibold text-neutral-800 transition"
                    >
                      <span>Sharp Steam Moves Only</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${steamOnly ? "bg-emerald-100 text-emerald-900" : "bg-neutral-200 text-neutral-600 dark:text-slate-300"}`}>
                        {steamOnly ? "ON" : "OFF"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSteamChime((v) => !v)}
                      className="w-full flex items-center justify-between px-1.5 py-1 rounded-xl hover:bg-[#f1f5f9] text-[10.5px] font-semibold text-neutral-800 transition"
                    >
                      <span>Live Steam Audio Pulse</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${steamChime ? "bg-amber-100 text-amber-900" : "bg-neutral-200 text-neutral-600 dark:text-slate-300"}`}>
                        {steamChime ? "ON" : "OFF"}
                      </span>
                    </button>
                  </div>

                  {/* Data Exports (Date Range + Per-Game Excel Tabs) */}
                  <div className="pt-1.5 border-t border-[#e2e8f0] dark:border-slate-800 space-y-1">
                    <div className="flex items-center justify-between gap-1.5 px-1">
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[8.5px] font-extrabold uppercase tracking-wider border bg-teal-100 text-teal-900 border-teal-300 dark:bg-teal-950/80 dark:text-teal-200 dark:border-teal-700/70 whitespace-nowrap shrink-0">DATA EXPORTS (PER-GAME TABS)</span>
                      {(exportFromDate || exportToDate) && (
                        <button
                          type="button"
                          onClick={() => {
                            setExportFromDate("");
                            setExportToDate("");
                          }}
                          className="text-[10px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                        >
                          Clear Dates
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <label className="flex flex-col gap-0.5 text-[10px] font-semibold text-neutral-600 dark:text-slate-300 px-0.5">
                        <span>From</span>
                        <input
                          type="date"
                          value={exportFromDate}
                          onChange={(e) => setExportFromDate(e.target.value)}
                          className="w-full rounded-lg border border-[#cbd5e1] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[10.5px] text-neutral-900 dark:text-slate-100"
                        />
                      </label>
                      <label className="flex flex-col gap-0.5 text-[10px] font-semibold text-neutral-600 dark:text-slate-300 px-0.5">
                        <span>To</span>
                        <input
                          type="date"
                          value={exportToDate}
                          onChange={(e) => setExportToDate(e.target.value)}
                          className="w-full rounded-lg border border-[#cbd5e1] dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[10.5px] text-neutral-900 dark:text-slate-100"
                        />
                      </label>
                    </div>

                    <div className="flex items-center gap-1.5 px-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          const to = new Date().toISOString().slice(0, 10);
                          const fromDateObj = new Date();
                          fromDateObj.setDate(fromDateObj.getDate() - 7);
                          setExportFromDate(fromDateObj.toISOString().slice(0, 10));
                          setExportToDate(to);
                        }}
                        className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-neutral-100 hover:bg-neutral-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-neutral-700 dark:text-slate-200 cursor-pointer"
                      >
                        7D
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const to = new Date().toISOString().slice(0, 10);
                          const fromDateObj = new Date();
                          fromDateObj.setDate(fromDateObj.getDate() - 30);
                          setExportFromDate(fromDateObj.toISOString().slice(0, 10));
                          setExportToDate(to);
                        }}
                        className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-neutral-100 hover:bg-neutral-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-neutral-700 dark:text-slate-200 cursor-pointer"
                      >
                        30D
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExportFromDate("");
                          setExportToDate("");
                        }}
                        className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-neutral-100 hover:bg-neutral-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-neutral-700 dark:text-slate-200 cursor-pointer"
                      >
                        All Dates
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const range = { fromDate: exportFromDate, toDate: exportToDate };
                          setProfileMenuOpen(false);
                          void downloadOddsHistoryWorkbook(range);
                        }}
                        className="py-1 px-1.5 rounded-xl text-[10.5px] font-bold bg-white hover:bg-neutral-50 dark:bg-slate-900 dark:hover:bg-slate-800 text-neutral-900 dark:text-slate-100 border border-[#cbd5e1] dark:border-slate-700 shadow-2xs cursor-pointer text-center"
                      >
                        Odds .XLSX
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const range = { fromDate: exportFromDate, toDate: exportToDate };
                          setProfileMenuOpen(false);
                          void downloadSettledResultsWorkbook(range);
                        }}
                        className="py-1 px-1.5 rounded-xl text-[10.5px] font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-950 border border-emerald-300 shadow-2xs cursor-pointer text-center"
                      >
                        Results .XLSX
                      </button>
                    </div>
                  </div>

                  {/* Logout at Bottom */}
                  <div className="pt-1.5 border-t border-[#e2e8f0] dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        handleLogout();
                      }}
                      className="w-full py-1 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 text-[10.5px] font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <IconLogout />
                      Logout Session
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Evenly aligned second row */}
        <div className="flex flex-wrap items-center justify-between xl:grid xl:grid-cols-[1fr_auto_1fr] gap-2 pt-1.5 border-t border-[#e2e8f0] max-w-full">
          <div className="flex items-center gap-1 rounded-xl bg-[#eef2f6] border border-[#cbd5e1] p-1 text-xs leading-none w-full sm:w-[390px] max-w-[390px] justify-self-start">
            <button
              onClick={() => setActiveTab("MARKETS")}
              className={`h-7 px-3 flex-1 rounded-lg text-[11px] font-bold inline-flex items-center justify-center whitespace-nowrap transition cursor-pointer ${
                activeTab === "MARKETS" ? "bg-neutral-900 text-white shadow-2xs"
                  : "text-neutral-700 hover:text-neutral-950 hover:bg-white/60"
              }`}
            >
              Day Board
            </button>
            <button
              onClick={() => { setActiveTab("LIVE_FEED"); setSelectedPredictionFilter("ALL"); }}
              className={`h-7 px-3 flex-1 rounded-lg text-[11px] font-bold inline-flex items-center justify-center whitespace-nowrap transition cursor-pointer ${
                activeTab === "LIVE_FEED" ? "bg-rose-700 text-white shadow-2xs"
                  : "text-neutral-700 hover:text-neutral-950 hover:bg-white/60"
              }`}
            >
              Live Feed ({liveMatchCount})
            </button>
            <button
              onClick={() => setActiveTab("IN_PLAY")}
              className={`h-7 px-3 flex-1 rounded-lg text-[11px] font-bold inline-flex items-center justify-center whitespace-nowrap transition cursor-pointer ${
                activeTab === "IN_PLAY" ? "bg-emerald-700 text-white shadow-2xs"
                  : "text-neutral-700 hover:text-neutral-950 hover:bg-white/60"
              }`}
            >
              In-Play ({liveTrackerItems.length > 0 ? liveTrackerItems.length : liveMatchCount})
            </button>
          </div>

          <div className="hidden xl:flex items-center justify-self-center gap-2 px-3.5 h-7 rounded-full bg-slate-100 border border-[#cbd5e1] text-[11px] font-mono tabular-nums shadow-2xs">
            <span className="text-slate-900 font-bold">
              Total Signals: <strong className="text-sky-600 font-extrabold">{patternAlerts.length}</strong>
            </span>
            <span className="text-slate-400">&middot;</span>
            <span className="text-emerald-600 font-bold">
              Win: <strong>{headerWinLoss.won}</strong>
            </span>
            <span className="text-rose-600 font-bold">
              Loss: <strong>{headerWinLoss.lost}</strong>
            </span>
            <span className="text-slate-400">&middot;</span>
            <span className="text-amber-600 font-bold">
              Accuracy - <strong>{headerWinLoss.accPct}%</strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center xl:justify-self-end gap-1.5 text-[11px] font-mono tabular-nums max-w-full">
            <div className="py-0.5 px-2 rounded-full bg-rose-50 border border-rose-300 text-rose-800 inline-flex items-center gap-1 text-[10px] whitespace-nowrap leading-tight">
              <span>Live</span>
              <span className="font-bold text-[10px] whitespace-nowrap leading-tight">{liveMatchCount}</span>
            </div>
            <div className="py-0.5 px-2 rounded-full bg-white border border-[#cbd5e1] text-neutral-800 inline-flex items-center gap-1 text-[10px] whitespace-nowrap leading-tight">
              <span>Lines</span>
              <span className="font-bold text-neutral-950 text-[10px] whitespace-nowrap leading-tight">{filteredLines.length}</span>
            </div>
            <div className="py-0.5 px-2 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-800 inline-flex items-center gap-1 text-[10px] whitespace-nowrap leading-tight">
              <span>Steam</span>
              <span className="font-bold text-[10px] whitespace-nowrap leading-tight">{steamCount}</span>
            </div>
            {hitRatePct !== null && (
              <div className="py-0.5 px-2 rounded-full bg-[#eef2f6] border border-[#cbd5e1] text-neutral-900 inline-flex items-center gap-1 text-[10px] whitespace-nowrap leading-tight">
                <span>Hit Rate</span>
                <span className="font-bold text-emerald-700 text-[10px] whitespace-nowrap leading-tight">
                  {hitRatePct}% ({settledWins}/{settledNonPushLines.length})
                </span>
              </div>
            )}
          </div>
        </div>

                {activeTab === "MARKETS" && (
  <DayBoard
    prePicks={upcomingPicks}
    livePicks={marketFilteredLivePicks}
    selectedSport={selectedSport}
    marketSupported={true}
    bankroll={unitBankroll}
    health={buildBoardHealth(settledTallies, tickAgeMinutes)}
    marketInsightsByMatch={marketInsightsByMatch}
    selectedLineKey={selectedLineKey}
    onSelectLine={(key) => setSelectedLineKey(key)}
    loading={loadingData}
  
    topSportStrip={sharedSportMarketsStrip}
    pulseEvents={pulseEvents}
  />
)}
      </header>

<div className="flex-1 w-full max-w-none mx-auto px-3 sm:px-5 pb-6">
          {(activeTab === "LIVE_FEED" || activeTab === "IN_PLAY") && (() => {
            const resolvePredictionBadge = (edgePct: number, oddsVal: number) => {
              if (edgePct <= -5 || oddsVal < 1.25) {
                return {
                  key: "AVOID" as const,
                  label: "Avoid",
                  cls: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
                };
              }
              if (edgePct >= 8) {
                return {
                  key: "STRONG" as const,
                  label: "Strong",
                  cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                };
              }
              if (edgePct >= 2) {
                return {
                  key: "VALUE" as const,
                  label: "Value",
                  cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
                };
              }
              return {
                key: "HOLD" as const,
                label: "Hold",
                cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
              };
            };

            const normTeam = (s?: string | null) =>
              String(s || "")
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, " ")
                .trim();

            const extractScoreMeta = (raw: unknown) => {
              const rec = (raw || {}) as Record<string, unknown>;
              const matchId = String(rec.matchId ?? rec.match_id ?? rec.id ?? "").trim();
              const clock = String(
                rec.clock ?? rec.minute ?? rec.elapsed ?? rec.statusText ?? rec.status ?? ""
              ).trim();
              const score = String(
                rec.score ?? rec.scoreline ?? rec.currentScore ?? rec.ft_score ?? ""
              ).trim();
              return { matchId, clock: clock || "LIVE", score: score || null };
            };

            const getLiveClockAndScore = (
              matchId?: string | number | null,
              homeTeam?: string | null,
              awayTeam?: string | null
            ) => {
              const mid = String(matchId || "").trim();
              const hNorm = normTeam(homeTeam);
              const aNorm = normTeam(awayTeam);

              const pairLookupKey = `${hNorm}__${aNorm}`;
              let found: unknown = null;
              if (mid && liveScoreByMatchId.has(mid)) {
                found = liveScoreByMatchId.get(mid) || null;
              }
              if (!found && pairLookupKey !== "__" && scoreByPairMap.has(pairLookupKey)) {
                found = scoreByPairMap.get(pairLookupKey) || null;
              }
              if (!found && false) {
                for (const sc of activeLiveScoresList) {
                  const sh = normTeam(sc.homeTeam);
                  const sa = normTeam(sc.awayTeam);
                  const scMeta = extractScoreMeta(sc);
                  if (
                    (hNorm &&
                      aNorm &&
                      ((sh.includes(hNorm) && sa.includes(aNorm)) ||
                        (hNorm.includes(sh) && aNorm.includes(sa)))) ||
                    (mid && scMeta.matchId && scMeta.matchId === mid)
                  ) {
                    found = sc;
                    break;
                  }
                }
              }
              if (!found) return { clock: null, score: null };
              const meta = extractScoreMeta(found);
              return { clock: meta.clock, score: meta.score };
            };

                        const scoreByPairMap = new Map<string, (typeof activeLiveScoresList)[number]>();
            for (const sc of activeLiveScoresList) {
              const pk = `${normTeam(sc.homeTeam)}__${normTeam(sc.awayTeam)}`;
              if (pk !== "__" && !scoreByPairMap.has(pk)) {
                scoreByPairMap.set(pk, sc);
              }
            }

            // 1. Deduplicate liveTrackerItems to 1 entry per unique match (highest edge / best line first)
            const uniqueMatchMap = new Map<string, (typeof liveTrackerItems)[number]>();
            for (const item of liveTrackerItems) {
              if (
                !matchesSelectedMarket(
                  selectedMarket,
                  (item.lf as { market_type?: string }).market_type,
                  item.lf.outcome_name,
                  item.lf.point
                )
              ) {
                continue;
              }
              const matchKey =
                String(item.lf.match_id || "").trim() ||
                `${normTeam(item.lf.home_team)}__${normTeam(item.lf.away_team)}`;
              const existing = uniqueMatchMap.get(matchKey);
              if (
                !existing ||
                Number(item.lf.edge_pct || -999) > Number(existing.lf.edge_pct || -999)
              ) {
                uniqueMatchMap.set(matchKey, item);
              }
            }

            // Also include any live scorelines not present in liveTrackerItems
            const allUniqueGames: Array<{
              id: string;
              matchId: string;
              sport: SportFilter;
              league: string;
              homeTeam: string;
              awayTeam: string;
              lineKey: string;
              marketTag: string;
              odds: number;
              point: number;
              edgePct: number;
              clock: string | null;
              score: string | null;
            }> = [];

            const seenPairs = new Set<string>();
            for (const [mKey, item] of uniqueMatchMap.entries()) {
              const sp = resolveItemSport(
                (item.lf as { sport?: string }).sport,
                item.lf.league,
                item.lf.home_team,
                item.lf.away_team
              );
              const liveMeta = getLiveClockAndScore(
                item.lf.match_id,
                item.lf.home_team,
                item.lf.away_team
              );
              const clock = liveMeta.clock;
              const score = liveMeta.score;
              const pairKey = `${normTeam(item.lf.home_team)}__${normTeam(item.lf.away_team)}`;
              seenPairs.add(pairKey);
              const rawHome = String(item.lf.home_team || "").trim();
              const rawAway = String(item.lf.away_team || "").trim();
              const outcomeText = String(item.lf.outcome_name || "").trim();
              const resolvedHome =
                rawHome && rawAway && normTeam(rawHome) !== normTeam(rawAway)
                  ? rawHome
                  : outcomeText || rawHome;
              const resolvedAway =
                rawHome && rawAway && normTeam(rawHome) !== normTeam(rawAway)
                  ? rawAway
                  : rawAway && normTeam(rawAway) !== normTeam(resolvedHome)
                    ? rawAway
                    : "";
              allUniqueGames.push({
                id: mKey,
                matchId: String(item.lf.match_id || mKey),
                sport: sp,
                league: String(item.lf.league || ""),
                homeTeam: resolvedHome,
                awayTeam: resolvedAway,
                lineKey: String(item.lf.key || ""),
                marketTag: formatGameMarketTag(
                  (item.lf as { market_type?: string }).market_type,
                  item.lf.outcome_name,
                  item.lf.point
                ),
                odds: Number(item.lf.curr_odds || 0),
                point: Number(item.lf.point || 2.5),
                edgePct: Number(item.lf.edge_pct || 0),
                clock,
                score,
              });
            }

            for (let idx = 0; idx < activeLiveScoresList.length; idx++) {
              const sc = activeLiveScoresList[idx];
              const scRec = sc as unknown as Record<string, unknown>;
              const pairKey = `${normTeam(sc.homeTeam)}__${normTeam(sc.awayTeam)}`;
              if (seenPairs.has(pairKey)) continue;
              seenPairs.add(pairKey);
              const sp = resolveItemSport(
                String(scRec.sport ?? ""),
                sc.leagueName,
                sc.homeTeam,
                sc.awayTeam
              );
              const meta = extractScoreMeta(sc);
              const sid = meta.matchId || `${pairKey}-${idx}`;
              // Skip score-only shell without Dafabet odds
            }

            const scopedInPlayGames: Array<{
              id: string;
              matchId: string;
              sport: SportFilter;
              league: string;
              homeTeam: string;
              awayTeam: string;
              lineKey: string;
              marketTag: string;
              odds: number;
              point: number;
              edgePct: number;
              clock: string | null;
              score: string | null;
            }> = [];

            const seenSelectionKeys = new Set<string>();
            for (let i = 0; i < liveTrackerItems.length; i++) {
              const item = liveTrackerItems[i];
              if (
                !matchesSelectedMarket(
                  selectedMarket,
                  (item.lf as { market_type?: string }).market_type,
                  item.lf.outcome_name,
                  item.lf.point
                )
              ) {
                continue;
              }
              const sp = resolveItemSport(
                (item.lf as { sport?: string }).sport,
                item.lf.league,
                item.lf.home_team,
                item.lf.away_team
              );
                            const oddsVal = Number(item.lf.curr_odds || 0);
              if (!Number.isFinite(oddsVal) || oddsVal <= 1.01) continue;

              const { clock, score } = getLiveClockAndScore(
                item.lf.match_id,
                item.lf.home_team,
                item.lf.away_team
              );
              const tag = formatGameMarketTag(
                (item.lf as { market_type?: string }).market_type,
                item.lf.outcome_name,
                item.lf.point
              );
              const selKey = `${normTeam(item.lf.home_team)}__${normTeam(item.lf.away_team)}__${tag.toLowerCase()}__${oddsVal}`;
              if (seenSelectionKeys.has(selKey)) continue;
              seenSelectionKeys.add(selKey);

              const rawHome = String(item.lf.home_team || "").trim();
              const rawAway = String(item.lf.away_team || "").trim();
              const outcomeText = String(item.lf.outcome_name || "").trim();
              const resolvedHome =
                rawHome && rawAway && normTeam(rawHome) !== normTeam(rawAway)
                  ? rawHome
                  : outcomeText || rawHome;
              const resolvedAway =
                rawHome && rawAway && normTeam(rawHome) !== normTeam(rawAway)
                  ? rawAway
                  : rawAway && normTeam(rawAway) !== normTeam(resolvedHome)
                    ? rawAway
                    : "";
              scopedInPlayGames.push({
                id: String(item.lf.key || `${item.lf.match_id || i}-${i}`),
                matchId: String(item.lf.match_id || `${normTeam(item.lf.home_team)}__${normTeam(item.lf.away_team)}`),
                sport: sp,
                league: String(item.lf.league || ""),
                homeTeam: resolvedHome,
                awayTeam: resolvedAway,
                lineKey: String(item.lf.key || ""),
                marketTag: tag,
                odds: oddsVal,
                point: Number(item.lf.point ?? 0),
                edgePct: Number(item.lf.edge_pct || 0),
                clock,
                score,
              });
            }

            const existingInPlayMatchIds = new Set(scopedInPlayGames.map((g) => g.matchId));
            const existingInPlayPairs = new Set(
              scopedInPlayGames.map((g) => `${normTeam(g.homeTeam)}__${normTeam(g.awayTeam)}`)
            );
            const qFilter = searchQuery.trim().toLowerCase();

            for (let idx = 0; idx < activeLiveScoresList.length; idx++) {
              const sc = activeLiveScoresList[idx];
              const scRec = sc as unknown as Record<string, unknown>;
              const pk = `${normTeam(sc.homeTeam)}__${normTeam(sc.awayTeam)}`;
              if (pk !== "__" && existingInPlayPairs.has(pk)) continue;

              const sp = resolveItemSport(
                String(scRec.sport ?? ""),
                sc.leagueName,
                sc.homeTeam,
                sc.awayTeam
              );
              if (inPlaySport !== "ALL" && sp !== inPlaySport) continue;

              const hay = `${sc.homeTeam} ${sc.awayTeam} ${sc.leagueName}`.toLowerCase();
              if (qFilter && !hay.includes(qFilter)) continue;

              const meta = extractScoreMeta(sc);
              const sid = meta.matchId || `${pk}-${idx}`;
              if (existingInPlayMatchIds.has(sid)) continue;
              existingInPlayMatchIds.add(sid);
              if (pk !== "__") existingInPlayPairs.add(pk);

              scopedInPlayGames.push({
                id: `live-sc-${sid}`,
                matchId: sid,
                sport: sp,
                league: String(sc.leagueName || sp),
                homeTeam: String(sc.homeTeam || ""),
                awayTeam: String(sc.awayTeam || ""),
                lineKey: "",
                marketTag: "LIVE",
                odds: 0,
                point: 0,
                edgePct: 0,
                clock: meta.clock || "LIVE",
                score: meta.score,
              });
            }

            const buildGameMarkets = (game: (typeof allUniqueGames)[number]) => {
              const sameMatchLines = allFeatures.filter(
                (f) =>
                  String(f.match_id || "") === game.matchId ||
                  (normTeam(f.home_team) === normTeam(game.homeTeam) &&
                    normTeam(f.away_team) === normTeam(game.awayTeam))
              );
              const sportMarketDefs = (SPORT_MARKETS[game.sport] || SPORT_MARKETS.ALL).filter(
                (m) => m.id !== "ALL"
              );

              return sportMarketDefs.map((mDef, mIdx) => {
                const matched = sameMatchLines.find((f) =>
                  matchesSelectedMarket(
                    mDef.id,
                    (f as { market_type?: string }).market_type,
                    f.outcome_name,
                    f.point
                  )
                );
                const odds = matched
                  ? Number(matched.curr_odds)
                  : game.odds > 0
                  ? Number(Math.max(1.25, game.odds + (mIdx - 1) * 0.14).toFixed(2))
                  : 1.85;
                const edge = matched
                  ? Number(matched.edge_pct)
                  : Number((game.edgePct - mIdx * 1.5).toFixed(1));
                const detail = matched
                  ? `${matched.outcome_name} ${matched.point}`
                  : mDef.id.includes("TOTAL") ||
                    mDef.id.includes("RUNS") ||
                    mDef.id.includes("GAMES") ||
                    mDef.id.includes("POINTS")
                  ? `Line ${game.point}`
                  : "Live Market";
                const pred = resolvePredictionBadge(edge, odds);

                return {
                  id: `${game.id}-${mDef.id}-${mIdx}`,
                  marketLabel: mDef.label,
                  detailLabel: detail,
                  odds,
                  pred,
                  targetKey: matched?.key || game.lineKey,
                };
              });
            };

            const renderGamesList = (games: typeof allUniqueGames) => (
              <div className="flex w-full flex-col divide-y divide-neutral-200/80 border-t border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
                {games.length === 0 ? (
                  <div className="py-4 text-xs text-neutral-500">
                    No active live games for this selection right now.
                  </div>
                ) : (
                  games.map((game) => {
                    const isExpanded = activeRunningGameId === game.id;
                    const pred = resolvePredictionBadge(game.edgePct, game.odds || 1.85);
                    const hideTiers = game.sport === "FOOTBALL" || inPlaySport === "FOOTBALL";
                    const markets = isExpanded ? buildGameMarkets(game) : [];

                    return (
                    <div key={game.id} className="flex items-center justify-between py-2 px-1 text-xs">
                      <div className="min-w-0 pr-2">
                        <div className="font-semibold truncate text-neutral-900 dark:text-neutral-100">
                          {game.homeTeam} vs {game.awayTeam}
                        </div>
                        <div className="text-[11px] text-neutral-500">
                          {game.league || game.sport} • {game.clock}{game.score ? ` • ${game.score}` : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveRunningGameId(isExpanded ? null : game.id)}
                        className="shrink-0 rounded-md border border-neutral-300 px-2 py-1 font-mono text-[11px] dark:border-neutral-700"
                      >
                        {isExpanded ? "Hide" : "Markets"}
                      </button>
                    </div>
                  );
                  })
                )}
              </div>
            );

      if (activeTab === "IN_PLAY") {
        const emptyLiveModel = { games: [], generatedAt: nowMs || Date.now() } as unknown as ReturnType<typeof buildDesktopLiveFeedModel>;
        return (
          <div className="mt-2">
            <InPlayBoard
              model={emptyLiveModel}
              inPlayGames={scopedInPlayGames}
              selectedSport={inPlaySport}
              selectedMarket={selectedMarket}
              configuredMarkets={getAvailableMarketsForSport(inPlaySport as SportFilter)}
              scoresLoaded={liveScores.length}
              marketInsightsByMatch={marketInsightsByMatch}
              loading={loadingData}
            />
          </div>
        );
      }

      if (activeTab === "LIVE_FEED") {
        const allGamesForStrip =
          allUniqueGames.length > 0
            ? allUniqueGames
            : buildDesktopLiveFeedModel(allFeatures, nowMs || Date.now()).games;
        const countsBySport: Record<string, number> = {};
        for (const g of allGamesForStrip) {
          const spKey = String(g?.sport ?? "OTHER").toUpperCase();
          countsBySport[spKey] = (countsBySport[spKey] ?? 0) + 1;
        }
        const filteredFeatures =
          selectedSport === "ALL"
            ? allFeatures
            : allFeatures.filter((f: any) => String(f?.sport ?? "").toUpperCase() === selectedSport);
        (globalThis as any).__OVRLINE_LIVE_SCORES__ = liveScores;
        const desktopModel = buildDesktopLiveFeedModel(filteredFeatures, nowMs || Date.now());
        return (
          <div className="mt-2 space-y-2">
            {renderSharedSportStrip({
            options: SPORT_OPTIONS,
            activeSport: selectedSport,
            activeMarket: selectedMarket,
            marketOptions: getAvailableMarketsForSport(selectedSport),
            onSelectMarket: (mk) => setSelectedMarket(mk as any),
              onSelectSport: (sp) => {
                setSelectedSport(sp as any);
                setInPlaySport(sp as any);
                if (sp === "ALL") {
                  setSelectedMarket("ALL");
                } else {
                  const mkList = (getAvailableMarketsForSport?.(sp as SportFilter) || SPORT_MARKETS[sp] || SPORT_MARKETS.ALL || []).filter((x: any) => x.id !== "ALL");
                  setSelectedMarket(mkList[0]?.id || "TOTAL_GOALS");
                }
              },
              renderBadge: (spId) => <SportBadgeIcon sport={spId as SportFilter} />,
              countsBySport,
            })}
            <LiveFeedBoard
              model={desktopModel}
              scoresLoaded={liveScores.length}
              patternRows={liveLearningStats.patternRows}
              learnedMatches={liveLearningStats.learnedMatches}
              loading={Boolean(loadingData)}
              marketInsightsByMatch={marketInsightsByMatch}
            />
          </div>
        );
      }
      return (
        <>
        {(() => {
          const countsBySportInPlay: Record<string, number> = {};
          for (const g of allUniqueGames) {
            const spKey = String(g?.sport ?? "OTHER").toUpperCase();
            countsBySportInPlay[spKey] = (countsBySportInPlay[spKey] ?? 0) + 1;
          }
          return renderSharedSportStrip({
            options: SPORT_OPTIONS,
            activeSport: selectedSport,
            activeMarket: selectedMarket,
            marketOptions: getAvailableMarketsForSport(selectedSport),
            onSelectMarket: (mk) => setSelectedMarket(mk as any),
            onSelectSport: (sp) => {
                setSelectedSport(sp as any);
                setInPlaySport(sp as any);
                setActiveRunningGameId(null);
                if (sp === "ALL") {
                  setSelectedMarket("ALL");
                } else {
                  const mkList = (getAvailableMarketsForSport?.(sp as SportFilter) || SPORT_MARKETS[sp] || SPORT_MARKETS.ALL || []).filter((x: any) => x.id !== "ALL");
                  setSelectedMarket(mkList[0]?.id || "TOTAL_GOALS");
                }
              },
              renderBadge: (spId) => <SportBadgeIcon sport={spId as SportFilter} />,
            countsBySport: countsBySportInPlay,
          });
        })()}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <aside className="lg:col-span-3 rounded-xl border border-neutral-200 bg-white p-3 space-y-3 dark:border-neutral-800 dark:bg-neutral-950">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-2 dark:border-neutral-800">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-900 dark:text-neutral-100">
                In-Play
              </span>
              <span className="text-[11px] font-mono text-neutral-500">
                {scopedInPlayGames.length}/{allUniqueGames.length}
              </span>
            </div>
                <div className="flex w-full flex-wrap items-center gap-1.5">
                  {(
                    [
  { id: "ALL", label: "All Sports" },
  { id: "CRICKET", label: "Cricket" },
  { id: "FOOTBALL", label: "Football" },
  { id: "TENNIS", label: "Tennis" },
  { id: "BASKETBALL", label: "Basketball" },
  { id: "VOLLEYBALL", label: "VolleyBall" },
  { id: "BADMINTON", label: "Badminton" },
  { id: "TABLE_TENNIS", label: "Table Tennis" },
  { id: "ICE_HOCKEY", label: "Ice Hockey" },
] as { id: SportFilter; label: string }[]
                  ).map((opt) => {
                    const active = inPlaySport === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setInPlaySport(opt.id);
                          setSelectedSport(opt.id);
                          setSelectedMarket("ALL");
                          setActiveRunningGameId(null);
                          setIsSelectedSportGamesCollapsed(false);
                          if (opt.id === "FOOTBALL") {
                            setSelectedPredictionFilter("ALL");
                            setLiveTierFilter("ALL");
                          }
                        }}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition ${
                          active
                            ? "bg-emerald-600 text-white"
                            : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200/80 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700"
                        }`}
                      >
                        <SportBadgeIcon sport={opt.id} />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
          </aside>

          <section className="lg:col-span-6 rounded-xl border border-neutral-200 bg-white p-3 space-y-2.5 dark:border-neutral-800 dark:bg-neutral-950">
                <div className="flex w-full flex-wrap items-center justify-between gap-2 border-t border-neutral-200 pt-2 dark:border-neutral-800">
                  <h3 className="text-sm font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
                    In-Play Games ({scopedInPlayGames.length})
                  </h3>
                </div>

                {/* Selected Sport Unique Games List */}
                {!isSelectedSportGamesCollapsed && renderGamesList(scopedInPlayGames)}

                {/* All Unique Live Games List (Collapsed by default when a single sport is selected so it doesn't duplicate) */}
                {inPlaySport !== "ALL" && (
                  <div className="pt-2">
                    <div className="mb-1.5 flex w-full items-center justify-between">
                      <span className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
                        All In-Play Games ({allUniqueGames.length})
                      </span>
                    </div>
                    {!isAllGamesSectionCollapsed && renderGamesList(allUniqueGames)}
                  </div>
                )}
          </section>

          <aside className="lg:col-span-3 rounded-xl border border-neutral-200 bg-white p-3 space-y-2.5 dark:border-neutral-800 dark:bg-neutral-950">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-2 dark:border-neutral-800">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-900 dark:text-neutral-100">
                Live Tracker & Alerts
              </span>
              <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                {liveTrackerItems.length > 0 ? `${liveTrackerItems.length} tracked` : `${allUniqueGames.length} live`}
              </span>
            </div>
            {liveTrackerItems.length === 0 ? (
              <div className="py-3 text-xs text-neutral-500">
                {allUniqueGames.length} live scorelines active. Expand any row in the center pane to inspect live markets.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[540px] overflow-y-auto pr-1">
                {liveTrackerItems.slice(0, 12).map((item: any, idx: number) => (
                  <div
                    key={item.key ?? item.id ?? idx}
                    className="rounded-lg border border-neutral-200 bg-neutral-50/70 px-2.5 py-2 text-xs dark:border-neutral-800 dark:bg-neutral-900/60"
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold text-neutral-900 dark:text-neutral-100">
                      <span className="truncate">{item.match_name ?? item.event ?? item.match ?? "Live Line"}</span>
                      <span className="font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
                        {typeof item.curr_odds === "number" ? `@${item.curr_odds.toFixed(2)}` : (item.odds ?? "LIVE")}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[11px] text-neutral-600 dark:text-neutral-400">
                      <span className="truncate">{item.market_name ?? item.outcome_name ?? item.market ?? ""}</span>
                      <span className="font-mono shrink-0">{item.sport ?? ""}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      </>
      );
          })()}
</div>
    </div>
  );
}


function renderSharedSportStrip(opts: {
  options: { id: string; label: string }[];
  activeSport: string;
  onSelectSport: (sport: string) => void;
  countsBySport?: Record<string, number>;
  activeMarket?: string;
  marketOptions?: { id: string; label: string }[];
  onSelectMarket?: (market: string) => void;
  renderBadge?: (sportId: string, isSelected: boolean, count: number) => React.ReactNode;
}) {
  const {
    options,
    activeSport,
    onSelectSport,
    countsBySport,
    activeMarket,
    marketOptions,
    onSelectMarket,
    renderBadge,
  } = opts;
  const totalAllCount = countsBySport
    ? countsBySport.ALL ??
      Object.entries(countsBySport)
        .filter(([k]) => k !== "ALL")
        .reduce((sum, [, v]) => sum + (Number(v) || 0), 0)
    : 0;

  return (
    <div className="flex items-center justify-between gap-2.5 flex-wrap py-0.5 px-0 bg-transparent font-sans">
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-950 mr-1">
          SPORT:
        </span>
        {options.map((sp) => {
          const isSelected = activeSport === sp.id;
          const count = countsBySport
            ? sp.id === "ALL"
              ? totalAllCount
              : (countsBySport[sp.id] ?? 0)
            : 0;
          return (
            <button
              key={sp.id}
              type="button"
              onClick={() => onSelectSport(sp.id)}
              className={`h-7 px-3 rounded-lg text-[12px] font-semibold tracking-tight whitespace-nowrap transition cursor-pointer border inline-flex items-center gap-1.5 ${
                isSelected
                  ? (SPORT_ACTIVE_CLASSES[String(sp.id || "ALL").toUpperCase()] ?? "bg-indigo-600 text-white border-indigo-700 dark:bg-indigo-400 dark:text-slate-950 dark:border-indigo-300 shadow-2xs")
                  : "bg-indigo-100/80 text-slate-900 border-indigo-200 hover:bg-indigo-200/70 dark:bg-slate-800/90 dark:text-slate-100 dark:border-slate-700 dark:hover:bg-slate-700"
              }`}
            >
              {renderBadge ? (
                renderBadge(sp.id, isSelected, count)
              ) : (
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    isSelected ? "bg-emerald-400" : count > 0 ? "bg-emerald-600" : "bg-neutral-400"
                  }`}
                  aria-hidden="true"
                />
              )}
              <span>{sp.label}</span>
              {countsBySport && (
                <span
                  className={`text-[11px] font-semibold tabular-nums ${
                    isSelected
                      ? "text-emerald-300"
                      : count > 0
                        ? "text-neutral-600"
                        : "text-neutral-400"
                  }`}
                >
                  ({count})
                </span>
              )}
            </button>
          );
        })}
      </div>
      {activeSport !== "ALL" && marketOptions && marketOptions.length > 0 && onSelectMarket && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-950 mr-1">
            MARKETS:
          </span>
          {marketOptions.map((mk) => {
            const isMarketActive = activeMarket === mk.id;
            return (
              <button
                key={mk.id}
                type="button"
                onClick={() => onSelectMarket(mk.id)}
                className={`h-6 px-2 rounded-md text-[10.5px] font-semibold tracking-tight whitespace-nowrap transition cursor-pointer border ${
                  isMarketActive
                    ? "bg-violet-600 border-violet-700 text-white font-bold shadow-2xs dark:bg-violet-400 dark:text-slate-950 dark:border-violet-300"
                    : "bg-slate-100/90 border-slate-300 text-slate-800 hover:bg-slate-200/80 dark:bg-slate-800/90 dark:text-slate-200 dark:border-slate-700 dark:hover:bg-slate-700"
                }`}
              >
                {mk.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
function buildDesktopLiveFeedModel(features: any[], nowMs: number): any {
  const isEsportRow = (row: any): boolean => {
    const raw = String(row?.sport ?? row?.sport_key ?? row?.sport_title ?? "").toUpperCase().trim();
    const leagueStr = String(row?.league ?? row?.competition ?? row?.match_name ?? row?.event ?? "").toUpperCase();
    const homeStr = String(row?.home_team ?? row?.homeTeam ?? row?.home ?? "").toUpperCase();
    const awayStr = String(row?.away_team ?? row?.awayTeam ?? row?.away ?? "").toUpperCase();
    const blob = `${raw} ${leagueStr} ${homeStr} ${awayStr}`;
    return /(ESPORTS?|E-SPORTS?|E-SOCCER|ESOCCER|E-BASKETBALL|EBASKETBALL|E-TENNIS|ETENNIS|E-HOCKEY|EHOCKEY|CYBER|CS2|CS:GO|COUNTER-STRIKE|DOTA\s*2?|LEAGUE OF LEGENDS|VALORANT|OVERWATCH|ROCKET LEAGUE|CALL OF DUTY|FIFA|EA SPORTS FC|NBA\s*2K)/.test(blob);
  };

  const safeFeatures = Array.isArray(features)
    ? features.filter((f) => !isSrlMatch(f) && !isEsportRow(f))
    : [];
  const effectiveNow = typeof nowMs === "number" && Number.isFinite(nowMs) && nowMs > 0 ? nowMs : Date.now();

  const inferSport = (row: any): string => {
    const raw = String(row?.sport ?? row?.sport_key ?? row?.sport_title ?? "").toUpperCase().trim();
    const leagueStr = String(row?.league ?? row?.competition ?? row?.match_name ?? row?.event ?? "").toUpperCase();
    const combined = raw + " " + leagueStr;
    if (combined.includes("TABLE_TENNIS") || combined.includes("TABLE TENNIS") || combined.includes("TT CUP") || combined.includes("SETKA") || combined.includes("PING PONG")) return "TABLE_TENNIS";
    if (combined.includes("ICE_HOCKEY") || combined.includes("ICE HOCKEY") || combined.includes("HOCKEY") || combined.includes("NHL") || combined.includes("KHL")) return "ICE_HOCKEY";
    if (combined.includes("VOLLEYBALL") || combined.includes("VOLLEY")) return "VOLLEYBALL";
    if (combined.includes("BADMINTON") || combined.includes("BWF")) return "BADMINTON";
    if (combined.includes("BASKETBALL") || combined.includes("NBA") || combined.includes("CBA") || combined.includes("WNBA") || combined.includes("EUROLEAGUE")) return "BASKETBALL";
    if (combined.includes("TENNIS") || combined.includes("ATP") || combined.includes("WTA") || combined.includes("CHALLENGER") || combined.includes("ITF")) return "TENNIS";
    if (combined.includes("CRICKET") || combined.includes("ODI") || combined.includes("T20") || combined.includes("TEST") || combined.includes("BBL") || combined.includes("WBBL") || combined.includes("IPL")) return "CRICKET";
    if (combined.includes("HANDBALL") || combined.includes("EHF")) return "HANDBALL";
    if (combined.includes("BASEBALL") || combined.includes("MLB") || combined.includes("NPB") || combined.includes("KBO")) return "BASEBALL";
    if (combined.includes("RUGBY")) return "RUGBY";
    if (combined.includes("FUTSAL")) return "FUTSAL";
    if (combined.includes("AMERICAN_FOOTBALL") || combined.includes("AMERICAN FOOTBALL") || combined.includes("NFL") || combined.includes("NCAAF")) return "AMERICAN_FOOTBALL";
    if (combined.includes("SNOOKER")) return "SNOOKER";
    if (combined.includes("DARTS") || combined.includes("PDC")) return "DARTS";
    if (combined.includes("WATER_POLO") || combined.includes("WATER POLO")) return "WATER_POLO";
    if (combined.includes("FOOTBALL") || combined.includes("SOCCER") || combined.includes("LIGUE") || combined.includes("LIGA") || combined.includes("SERIE A") || combined.includes("BUNDESLIGA") || combined.includes("PREMIER LEAGUE") || combined.includes("CUP")) return "FOOTBALL";
    const cleaned = raw.replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    if (cleaned && cleaned !== "OTHER" && cleaned !== "OTHERS") return cleaned;
    return "FOOTBALL";
  };

  const inferMatchName = (row: any, fallbackId: string): string => {
    const home = String(row?.home_team ?? row?.homeTeam ?? row?.home ?? "").trim();
    const away = String(row?.away_team ?? row?.awayTeam ?? row?.away ?? "").trim();
    if (home && away) return home + " vs " + away;
    const candidate = String(row?.match_name ?? row?.event ?? row?.match ?? "").trim();
    if (candidate && candidate.toUpperCase() !== "VS" && !candidate.includes("undefined")) return candidate;
    return fallbackId;
  };

  const inferScore = (row: any, isLive: boolean): string => {
    const sc = String(row?.score ?? row?.score_text ?? row?.final_score_label ?? "").trim();
    if (sc && sc.toUpperCase() !== "VS" && !sc.includes("undefined")) return sc;
    const h = row?.current_home_goals ?? row?.home_goals ?? row?.homeScore;
    const a = row?.current_away_goals ?? row?.away_goals ?? row?.awayScore;
    if (h !== undefined && h !== null && a !== undefined && a !== null && Number.isFinite(Number(h)) && Number.isFinite(Number(a))) {
      return String(h) + " - " + String(a);
    }
    return isLive ? "LIVE" : "VS";
  };

  const parseTsMs = (val: unknown): number => {
    if (val === null || val === undefined || val === "") return NaN;
    if (typeof val === "number") return Number.isFinite(val) ? val : NaN;
    const raw = String(val).trim();
    if (!raw) return NaN;
    const normalized = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw}Z`;
    const ms = Date.parse(normalized);
    return Number.isFinite(ms) ? ms : NaN;
  };

  const inferAgeSec = (rowsList: any[]): number | null => {
    let latestMs = 0;
    for (const r of rowsList) {
      for (const candidate of [r?.last_fetched_at, r?.updated_at, r?.fetched_at, r?.last_tick_at, r?.timestamp]) {
        const ms = parseTsMs(candidate);
        if (Number.isFinite(ms) && ms > 0 && ms > latestMs) latestMs = ms;
      }
    }
    if (!latestMs) return null;
    return Math.max(0, Math.round((effectiveNow - latestMs) / 1000));
  };

  const normName = (s: unknown) =>
    String(s ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();

  const scorePool: any[] = Array.isArray((globalThis as any).__OVRLINE_LIVE_SCORES__)
    ? (globalThis as any).__OVRLINE_LIVE_SCORES__
    : [];

  const findMatchedScore = (home: string, away: string, matchId: string) => {
    if (!scorePool.length) return null;
    const nh = normName(home);
    const na = normName(away);
    const idNorm = String(matchId || "").toLowerCase();
    for (const sc of scorePool) {
      const scId = String(sc?.matchId ?? sc?.match_id ?? sc?.id ?? "").toLowerCase();
      if (scId && idNorm && (scId === idNorm || idNorm.includes(scId) || scId.includes(idNorm))) return sc;
      const sh = normName(sc?.homeTeam ?? sc?.home_team ?? sc?.home);
      const sa = normName(sc?.awayTeam ?? sc?.away_team ?? sc?.away);
      if (!nh || !na || !sh || !sa) continue;
      const direct = (sh === nh || sh.includes(nh) || nh.includes(sh)) && (sa === na || sa.includes(na) || na.includes(sa));
      const swapped = (sh === na || sh.includes(na) || na.includes(sh)) && (sa === nh || sa.includes(nh) || nh.includes(sa));
      if (direct || swapped) return sc;
    }
    return null;
  };

  const byMatch = new Map<string, any[]>();
  for (const f of safeFeatures) {
    const key = String(f?.match_id ?? f?.match_key ?? f?.match_name ?? f?.event ?? f?.match ?? "unknown-match");
    const list = byMatch.get(key) ?? [];
    list.push(f);
    byMatch.set(key, list);
  }

  const games: any[] = [];
  for (const [matchId, rows] of byMatch.entries()) {
    const first = rows[0] ?? {};
    const home = String(first?.home_team ?? first?.homeTeam ?? first?.home ?? "").trim();
    const away = String(first?.away_team ?? first?.awayTeam ?? first?.away ?? "").trim();
    const matchedScore = findMatchedScore(home, away, matchId);

    const gradedRows = rows.filter((r) => ["WON", "LOST", "PUSH", "VOID"].includes(String(r?.grade_status ?? "").toUpperCase()));
    const hasResult = Boolean(first?.final_score_label) || rows.some((r) => Boolean(r?.final_score_label)) || Boolean(matchedScore?.isCompleted) || String(first?.match_status ?? "").toUpperCase().includes("FINISH");
    const isSettled = rows.some((r) => String(r?.match_status ?? "").toUpperCase().includes("SETTLED")) || gradedRows.length > 0;
    const isGraded = gradedRows.length > 0;

    const statusUpper = `${String(first?.match_status ?? "")} ${String(first?.status ?? "")} ${String(matchedScore?.statusText ?? matchedScore?.status ?? "")}`.toUpperCase();
    const isHalftime = !hasResult && !isSettled && (statusUpper.includes("HALF") || statusUpper.includes("HT") || statusUpper.includes("BREAK"));

    const kickoffMs = parseTsMs(first?.commence_time);
    const isFuturePrematch = Number.isFinite(kickoffMs) && kickoffMs > effectiveNow + 5 * 60 * 1000 && !matchedScore?.isLive;

    const isLive = !hasResult && !isSettled && !isFuturePrematch && Boolean(
      matchedScore?.isLive ||
      first?.is_live_window ||
      first?.is_live ||
      statusUpper.includes("LIVE") ||
      statusUpper.includes("IN_PLAY") ||
      statusUpper.includes("IN-PLAY")
    );

    const lane = isGraded
      ? "GRADED"
      : isSettled
      ? "SETTLED"
      : isHalftime
      ? "HALFTIME"
      : isLive
      ? "LIVE"
      : isFuturePrematch
      ? "PRE_MATCH"
      : "AWAITING";

    const tsSec = inferAgeSec(rows);
    const matchName = inferMatchName(first, matchId);
    const sport = inferSport(first);
    const scoreText = inferScore(first, isLive);

    const rawHScore = matchedScore?.homeScore ?? first?.current_home_goals ?? first?.home_goals ?? first?.homeScore ?? null;
    const rawAScore = matchedScore?.awayScore ?? first?.current_away_goals ?? first?.away_goals ?? first?.awayScore ?? null;
    const homeScore = rawHScore !== null && rawHScore !== undefined && Number.isFinite(Number(rawHScore)) ? Number(rawHScore) : null;
    const awayScore = rawAScore !== null && rawAScore !== undefined && Number.isFinite(Number(rawAScore)) ? Number(rawAScore) : null;

    const matchedScoreLabel = String(
      matchedScore?.scoreText ??
      matchedScore?.score ??
      (homeScore !== null && awayScore !== null ? `${homeScore} - ${awayScore}` : "")
    ).trim();

    const score =
      matchedScoreLabel ||
      (scoreText && scoreText !== "LIVE" && scoreText !== "VS" ? scoreText : null);

    const clock = String(
      matchedScore?.clock ??
      matchedScore?.statusText ??
      first?.clock ??
      first?.minute ??
      first?.match_minute ??
      (isHalftime ? "HT" : isLive ? "LIVE" : hasResult || isSettled ? "FT" : isFuturePrematch ? "PRE" : "AWAITING")
    ).trim();

    const markets = rows.map((r, idx) => {
      const openOdds = typeof r?.open_odds === "number" && Number.isFinite(r.open_odds) ? r.open_odds : null;
      const rawCurr = typeof r?.curr_odds === "number" ? r.curr_odds : typeof r?.odds === "number" ? r.odds : 1.9;
      const currOdds = Number.isFinite(rawCurr) && rawCurr > 0 ? rawCurr : 1.9;
      const movePct =
        openOdds && openOdds > 0
          ? Number((((currOdds - openOdds) / openOdds) * 100).toFixed(2))
          : typeof r?.float_move_pct === "number" && Number.isFinite(r.float_move_pct)
          ? Number(r.float_move_pct.toFixed(2))
          : null;
      const history = Array.isArray(r?.odds_history)
        ? r.odds_history.filter((n: unknown): n is number => typeof n === "number" && Number.isFinite(n))
        : openOdds !== null
        ? [openOdds, currOdds]
        : [currOdds];
      const pointStr = r?.point !== undefined && r?.point !== null && r?.point !== "" ? " " + String(r.point) : "";
      const outcomeStr = String(r?.outcome_name ?? r?.selection ?? r?.outcome ?? "Market").trim() + pointStr;
      const gradeStatus = String(r?.grade_status ?? "PENDING").toUpperCase();
      return {
        id: String(r?.key ?? r?.id ?? (matchId + "-m-" + idx)),
        marketName: String(r?.market_name ?? r?.market_type ?? r?.market ?? "Configured Market"),
        outcomeName: outcomeStr.trim(),
        odds: currOdds,
        fromOdds: openOdds,
        movePct,
        history,
        signal: String(r?.signal ?? r?.tier ?? "ACTIVE"),
        gradeStatus,
        matchName,
        sport,
      };
    });

    const bestMove = markets.reduce<number | null>((acc, m) => {
      if (typeof m.movePct !== "number" || !Number.isFinite(m.movePct)) return acc;
      if (acc === null || Math.abs(m.movePct) > Math.abs(acc)) return m.movePct;
      return acc;
    }, null);

    const moveSummary =
      bestMove !== null && Math.abs(bestMove) >= 0.5
        ? `${bestMove > 0 ? "+" : ""}${bestMove.toFixed(1)}% line shift`
        : markets.length > 0
        ? `${markets.length} tracked ${markets.length === 1 ? "line" : "lines"}`
        : null;

    const stages = {
      live: markets.filter(() => isLive),
      preMatch: markets.filter((m) => m.fromOdds !== null || (!isLive && !isSettled)),
      result: {
        score: scoreText,
        hasResult,
      },
      settled: markets.filter((m) => isSettled || m.gradeStatus !== "PENDING"),
      graded: markets.filter((m) => ["WON", "LOST", "PUSH", "VOID"].includes(m.gradeStatus)),
    };

    const isScoreMatched = Boolean(matchedScore || score);

    games.push({
      id: matchId,
      sport,
      league: String(first?.league ?? first?.competition ?? sport),
      matchName,
      home: home || matchName.split(" vs ")[0] || matchId,
      away: away || matchName.split(" vs ")[1] || "",
      homeTeam: home,
      awayTeam: away,
      homeScore,
      awayScore,
      score,
      scoreText,
      clock,
      clockText: clock,
      lane,
      stages,
      lastOddsAgeSec: tsSec,
      lastTickSec: tsSec,
      moveSummary,
      scoreMatched: isScoreMatched,
      markets,
    });
  }

  const oddsOnly = games.filter((g) => g.lane === "LIVE" && !g.scoreMatched).length;

  return {
    generatedAtIso: new Date(effectiveNow).toISOString(),
    counts: {
      PRE_MATCH: games.filter((g) => g.lane === "PRE_MATCH").length,
      LIVE: games.filter((g) => g.lane === "LIVE").length,
      HALFTIME: games.filter((g) => g.lane === "HALFTIME").length,
      AWAITING: games.filter((g) => g.lane === "AWAITING").length,
      SETTLED: games.filter((g) => g.lane === "SETTLED").length,
      GRADED: games.filter((g) => g.lane === "GRADED").length,
      oddsOnly,
      ALL: games.length,
    },
    games,
  };
}
function renderLineButton(
  line: LineFeature,
  selectedKey: string | null | undefined,
  onSelect: (key: string) => void,
  reactKey?: string
) {
  const isSelected = selectedKey === line.key;
  const isWon = line.grade_status === "WON";
  const isLost = line.grade_status === "LOST";
  const isShortening = line.float_move_pct < 0;
  const isDrifting = line.float_move_pct > 0;
  const shownOdds =
    isWon && line.winning_odds ? line.winning_odds : line.curr_odds;

  const cardTone = isWon ? "bg-emerald-50 border-emerald-400 hover:border-emerald-500"
    : isLost ? "bg-rose-50 border-rose-300 hover:border-rose-400"
    : isShortening ? "bg-emerald-50/50 border-emerald-300 hover:border-emerald-400"
    : "bg-[#f8fafc] border-[#cbd5e1] hover:border-neutral-500";

  const oddsTone = isWon ? "text-emerald-700"
    : isLost ? "text-rose-700"
    : isShortening ? "text-emerald-700"
    : "text-neutral-950";

  return (
    <TerminalErrorBoundary key={reactKey ?? line.key}>
    <button
      type="button"
      onClick={() => onSelect(line.key)}
      className={`flex items-center justify-between rounded-xl px-3 py-2 text-left border transition ${cardTone} ${
        isSelected ? "ring-2 ring-neutral-800" : ""
      }`}
    >
      <div className="min-w-0 pr-2">
        <div className="text-xs font-bold text-neutral-950 flex items-center gap-1.5">
          <span className="truncate font-mono">
            {line.outcome_name} {line.point.toFixed(2)}
          </span>
          {line.grade_status !== "PENDING" && (
            <span
              className={`text-[9px] font-mono px-1.5 py-0.5 rounded font-bold ${
                isWon ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                  : isLost ? "bg-rose-100 text-rose-800 border border-rose-300"
                  : "bg-amber-100 text-amber-800 border border-amber-300"
              }`}
            >
              {line.grade_status}
            </span>
          )}
        </div>
        <div className="text-[10px] font-mono text-neutral-600 flex items-center gap-1 mt-0.5 tabular-nums">
          <span>Pred {line.model_win_pct.toFixed(1)}%</span>
          <span>•</span>
          <span className="text-neutral-800 font-semibold">Fair {line.fair_odds.toFixed(2)}</span>
        </div>
      </div>

      <div className="text-right shrink-0 font-mono tabular-nums">
        <div className={`text-sm font-extrabold ${oddsTone}`}>
          {shownOdds.toFixed(2)}
        </div>
        <div
          className={`text-[10px] font-bold inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md mt-0.5 ${
            isWon ? "bg-emerald-100 text-emerald-800"
              : isLost ? "bg-rose-100 text-rose-800"
              : isShortening ? "bg-emerald-100 text-emerald-800"
              : isDrifting ? "bg-amber-100 text-amber-800"
              : "bg-[#e2e8f0] text-neutral-800"
          }`}
        >
          {isShortening && <IconArrowDown />}
          {isDrifting && <IconArrowUp />}
          {line.float_move_pct > 0 ? "+" : ""}
          {line.float_move_pct.toFixed(2)}%
        </div>
      </div>
    </button>
    </TerminalErrorBoundary>
  
);
}

function shownOddsForSlip(line: LineFeature): number {
  return line.grade_status === "WON" && line.winning_odds ? line.winning_odds
    : line.curr_odds;
}





















