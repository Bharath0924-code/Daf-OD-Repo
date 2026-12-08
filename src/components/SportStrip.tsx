"use client";

import React from "react";

interface SportStripProps {
  counts: [string, number][];
  totalCount: number;
  selectedSport: string;
  onSelect: (sport: string) => void;
}

interface SportTheme {
  label: string;
  iconBg: string;
  iconBorder: string;
  iconColor: string;
  activeBg: string;
  activeBorder: string;
  activeText: string;
  badgeText: string;
}

const SPORT_THEMES: Record<string, SportTheme> = {
  all: {
    label: "All Sports",
    iconBg: "bg-emerald-500/15",
    iconBorder: "border-emerald-500/40",
    iconColor: "text-emerald-400",
    activeBg: "bg-emerald-950/90",
    activeBorder: "border-emerald-400",
    activeText: "text-emerald-200",
    badgeText: "text-emerald-400",
  },
  tennis: {
    label: "Tennis",
    iconBg: "bg-lime-500/15",
    iconBorder: "border-lime-500/40",
    iconColor: "text-lime-400",
    activeBg: "bg-lime-950/80",
    activeBorder: "border-lime-400",
    activeText: "text-lime-200",
    badgeText: "text-lime-400",
  },
  table_tennis: {
    label: "Table Tennis",
    iconBg: "bg-rose-500/15",
    iconBorder: "border-rose-500/40",
    iconColor: "text-rose-400",
    activeBg: "bg-rose-950/80",
    activeBorder: "border-rose-400",
    activeText: "text-rose-200",
    badgeText: "text-rose-400",
  },
  cricket: {
    label: "Cricket",
    iconBg: "bg-amber-500/15",
    iconBorder: "border-amber-500/40",
    iconColor: "text-amber-400",
    activeBg: "bg-amber-950/80",
    activeBorder: "border-amber-400",
    activeText: "text-amber-200",
    badgeText: "text-amber-400",
  },
  basketball: {
    label: "Basketball",
    iconBg: "bg-orange-500/15",
    iconBorder: "border-orange-500/40",
    iconColor: "text-orange-400",
    activeBg: "bg-orange-950/80",
    activeBorder: "border-orange-400",
    activeText: "text-orange-200",
    badgeText: "text-orange-400",
  },
  football: {
    label: "Football",
    iconBg: "bg-sky-500/15",
    iconBorder: "border-sky-500/40",
    iconColor: "text-sky-400",
    activeBg: "bg-sky-950/80",
    activeBorder: "border-sky-400",
    activeText: "text-sky-200",
    badgeText: "text-sky-400",
  },
  soccer: {
    label: "Football",
    iconBg: "bg-sky-500/15",
    iconBorder: "border-sky-500/40",
    iconColor: "text-sky-400",
    activeBg: "bg-sky-950/80",
    activeBorder: "border-sky-400",
    activeText: "text-sky-200",
    badgeText: "text-sky-400",
  },
  volleyball: {
    label: "Volleyball",
    iconBg: "bg-violet-500/15",
    iconBorder: "border-violet-500/40",
    iconColor: "text-violet-400",
    activeBg: "bg-violet-950/80",
    activeBorder: "border-violet-400",
    activeText: "text-violet-200",
    badgeText: "text-violet-400",
  },
  badminton: {
    label: "Badminton",
    iconBg: "bg-teal-500/15",
    iconBorder: "border-teal-500/40",
    iconColor: "text-teal-400",
    activeBg: "bg-teal-950/80",
    activeBorder: "border-teal-400",
    activeText: "text-teal-200",
    badgeText: "text-teal-400",
  },
  ice_hockey: {
    label: "Ice Hockey",
    iconBg: "bg-cyan-500/15",
    iconBorder: "border-cyan-500/40",
    iconColor: "text-cyan-400",
    activeBg: "bg-cyan-950/80",
    activeBorder: "border-cyan-400",
    activeText: "text-cyan-200",
    badgeText: "text-cyan-400",
  },
  esports: {
    label: "Esports",
    iconBg: "bg-fuchsia-500/15",
    iconBorder: "border-fuchsia-500/40",
    iconColor: "text-fuchsia-400",
    activeBg: "bg-fuchsia-950/80",
    activeBorder: "border-fuchsia-400",
    activeText: "text-fuchsia-200",
    badgeText: "text-fuchsia-400",
  },
};

export function getSportTheme(raw: string): SportTheme {
  const key = (raw || "").toLowerCase();
  if (SPORT_THEMES[key]) return SPORT_THEMES[key];
  const label = key
    .split("_")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
    .join(" ");
  return {
    label: label || "Other",
    iconBg: "bg-indigo-500/15",
    iconBorder: "border-indigo-500/40",
    iconColor: "text-indigo-400",
    activeBg: "bg-indigo-950/80",
    activeBorder: "border-indigo-400",
    activeText: "text-indigo-200",
    badgeText: "text-indigo-400",
  };
}

export function formatSportName(raw: string): string {
  return getSportTheme(raw).label;
}

export function SportIcon({
  sport,
  className = "w-4 h-4",
  colored = true,
}: {
  sport: string;
  className?: string;
  colored?: boolean;
}) {
  const s = (sport || "").toLowerCase();
  const colorClass = colored ? getSportTheme(s).iconColor : "";
  const merged = `${className} ${colorClass}`.trim();

  switch (s) {
    case "all":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" className={merged}>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </svg>
      );
    case "football":
    case "soccer":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={merged}>
          <circle cx="12" cy="12" r="9" />
          <polygon points="12 7.5 15.8 10.3 14.3 14.8 9.7 14.8 8.2 10.3" fill="currentColor" fillOpacity="0.22" />
          <line x1="12" y1="3" x2="12" y2="7.5" />
          <line x1="20.5" y1="9" x2="15.8" y2="10.3" />
          <line x1="17.5" y1="19" x2="14.3" y2="14.8" />
          <line x1="6.5" y1="19" x2="9.7" y2="14.8" />
          <line x1="3.5" y1="9" x2="8.2" y2="10.3" />
        </svg>
      );
    case "cricket":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={merged}>
          <path d="M14.5 3.5L20.5 9.5L9.5 20.5L3.5 14.5L14.5 3.5Z" fill="currentColor" fillOpacity="0.2" />
          <line x1="6.5" y1="17.5" x2="3" y2="21" />
          <circle cx="18.5" cy="18.5" r="2.5" fill="currentColor" fillOpacity="0.35" />
        </svg>
      );
    case "tennis":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={merged}>
          <circle cx="12" cy="12" r="9" fill="currentColor" fillOpacity="0.16" />
          <path d="M6.2 5.2C9.5 8.5 9.5 15.5 6.2 18.8" />
          <path d="M17.8 5.2C14.5 8.5 14.5 15.5 17.8 18.8" />
        </svg>
      );
    case "table_tennis":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={merged}>
          <path d="M14.5 4.5a6 6 0 0 1 5 9.3l-4.8 4.8a6 6 0 0 1-8.5-8.5l4.8-4.8a6 6 0 0 1 3.5-.8Z" fill="currentColor" fillOpacity="0.22" />
          <line x1="7.5" y1="16.5" x2="3.5" y2="20.5" />
          <circle cx="18.5" cy="18.5" r="2" fill="currentColor" fillOpacity="0.4" />
        </svg>
      );
    case "basketball":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={merged}>
          <circle cx="12" cy="12" r="9" fill="currentColor" fillOpacity="0.18" />
          <line x1="3" y1="12" x2="21" y2="12" />
          <line x1="12" y1="3" x2="12" y2="21" />
          <path d="M5.6 5.6C9 9 9 15 5.6 18.4" />
          <path d="M18.4 5.6C15 9 15 15 18.4 18.4" />
        </svg>
      );
    case "badminton":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={merged}>
          <path d="M5 16l3 3" />
          <path d="M7 14l7-9 5 5-9 7-3-3Z" fill="currentColor" fillOpacity="0.22" />
          <line x1="11" y1="9" x2="15" y2="13" />
        </svg>
      );
    case "volleyball":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={merged}>
          <circle cx="12" cy="12" r="9" fill="currentColor" fillOpacity="0.16" />
          <path d="M12 12V3" />
          <path d="M12 12l7.8 4.5" />
          <path d="M12 12l-7.8 4.5" />
          <path d="M7.5 4.2C10 7.5 10.5 10 12 12" />
        </svg>
      );
    case "ice_hockey":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={merged}>
          <path d="M4 17h7l6-12" />
          <path d="M4 17v3h7l1.5-3" fill="currentColor" fillOpacity="0.25" />
          <ellipse cx="17.5" cy="18.5" rx="3.5" ry="1.8" fill="currentColor" fillOpacity="0.3" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={merged}>
          <circle cx="12" cy="12" r="8" fill="currentColor" fillOpacity="0.18" />
          <circle cx="12" cy="12" r="2.5" />
        </svg>
      );
  }
}

export default function SportStrip({
  counts,
  totalCount,
  selectedSport,
  onSelect,
}: SportStripProps) {
  const items: [string, number][] = [["all", totalCount], ...counts];

  return (
    <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2.5 items-stretch">
      {items.map(([sp, count]) => {
        const active = selectedSport === sp;
        const theme = getSportTheme(sp);
        return (
          <button
            type="button"
            key={sp}
            onClick={() => onSelect(sp)}
            className={`group flex items-center gap-2.5 px-2.5 py-2 rounded-lg border transition-all text-left min-w-0 h-full ${
              active
                ? `${theme.activeBg} ${theme.activeBorder} ${theme.activeText} shadow-sm`
                : "bg-zinc-950/90 border-zinc-800/90 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900"
            }`}
          >
            <div
              className={`w-7 h-7 shrink-0 inline-flex items-center justify-center rounded-md border ${theme.iconBg} ${theme.iconBorder}`}
            >
              <SportIcon sport={sp} className="w-4 h-4 shrink-0" />
            </div>
            <div className="min-w-0 flex-1 flex flex-col justify-center">
              <div className="text-xs font-semibold tracking-tight leading-snug truncate">
                {theme.label}
              </div>
              <div
                className={`text-xs font-mono font-bold tabular-nums leading-snug mt-0.5 ${
                  active ? theme.badgeText : "text-zinc-400"
                }`}
              >
                {count}
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}