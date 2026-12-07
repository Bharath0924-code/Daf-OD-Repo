"use client";

import React from "react";

export interface SportTabItem {
  id: string;
  label: string;
  icon: string;
}

export const TERMINAL_SPORTS: SportTabItem[] = [
  { id: "all", label: "All Games", icon: "🌐" },
  { id: "football", label: "Football", icon: "⚽" },
  { id: "cricket", label: "Cricket", icon: "🏏" },
  { id: "tennis", label: "Tennis", icon: "🎾" },
  { id: "basketball", label: "Basketball", icon: "🏀" },
  { id: "esports", label: "Esports", icon: "🎮" },
];

export interface SlipJotSelection {
  matchId: string;
  sport: string;
  league: string;
  fixture: string;
  sourceService: "live-feed" | "in-play";
  marketKey: string;
  selection: string;
  line: number | null;
  liveOdds: number;
  preMatchOdds: number | null;
  driftPct: number;
  dbWinRate: number | null;
  modelWinProb: number;
  winningRatio: number;
  edgePct: number;
  tier: "Strong" | "Value" | "Hold" | "Avoid";
  matchClock: string | null;
  scoreSnapshot: string;
}

interface SportTabsBarProps {
  selectedSport: string;
  onSelectSport: (sportId: string) => void;
  countsBySport?: Record<string, number>;
  accent?: "emerald" | "sky";
}

export function SportTabsBar({
  selectedSport,
  onSelectSport,
  countsBySport = {},
  accent = "sky",
}: SportTabsBarProps) {
  const activeClasses =
    accent === "emerald"
      ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
      : "bg-sky-600 text-white border-sky-600 shadow-xs";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {TERMINAL_SPORTS.map((tab) => {
        const isActive = selectedSport.toLowerCase() === tab.id;
        const count =
          tab.id === "all"
            ? Object.values(countsBySport).reduce((a, b) => a + b, 0)
            : countsBySport[tab.id] ?? 0;

        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onSelectSport(tab.id)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition ${
              isActive
                ? activeClasses
                : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
            }`}
          >
            <span>{tab.icon}</span>
            <span>{tab.label}</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                isActive ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
              }`}
            >
              {count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
