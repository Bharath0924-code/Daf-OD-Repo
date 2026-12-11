import React, { useEffect, useMemo, useRef, useState } from "react";
import type { MatchMarketInsight } from "@/lib/dafabetMarketNormalizer";
import type {
  BoardHealth,
  BoardWindowHours,
  DayBoardPick,
  LiveBoardPick,
  PulseEvent,
} from "@/lib/dayBoardEngine";
import { DayBoardAccumulators } from "./DayBoardAccumulators";

const WINDOW_HOURS: BoardWindowHours[] = [3, 6, 12, 24];

function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString("en-IN")}`;
}

function suggestStake(
  winProbPct: number,
  odds: number,
  bankroll: number,
): number {
  if (!Number.isFinite(bankroll) || bankroll <= 0 || odds <= 1.05) return 0;
  const p = winProbPct / 100;
  const b = odds - 1;
  const kelly = (p * b - (1 - p)) / b;
  if (kelly <= 0) return 0;
  const raw = Math.min(bankroll * 0.05, bankroll * kelly * 0.25);
  return Math.max(10, Math.round(raw / 10) * 10);
}

function Sparkline({ values }: { values: number[] }) {
  if (!values || values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 0.01;
  const width = 64;
  const height = 20;
  const pts = values
    .map((v, idx) => {
      const x = (idx / (values.length - 1)) * width;
      const y = height - ((v - min) / span) * (height - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      width={width}
      height={height}
      className="overflow-visible shrink-0"
      aria-hidden="true"
    >
      <polyline
        fill="none"
        stroke="#0f172a"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
}

export function PulseTicker({
  events,
  onSelectLine,
  onRefresh,
  nextSyncSeconds,
  loading = false,
}: {
  events: PulseEvent[];
  onSelectLine: (lineKey: string) => void;
  onRefresh?: () => void;
  nextSyncSeconds?: number;
  loading?: boolean;
}) {
  const [paused, setPaused] = React.useState(false);
  const [localCountdown, setLocalCountdown] = React.useState<number>(60);

  React.useEffect(() => {
    if (typeof nextSyncSeconds === "number" && nextSyncSeconds > 0) {
      setLocalCountdown(nextSyncSeconds);
      return;
    }
    const id = window.setInterval(() => {
      setLocalCountdown((prev) => (prev <= 1 ? 60 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [nextSyncSeconds]);

  if (!events || events.length === 0) return null;

  const displaySeconds =
    typeof nextSyncSeconds === "number"
      ? Math.max(0, Math.round(nextSyncSeconds))
      : localCountdown;

  // Duplicate items once so the continuous stock-ticker track loops seamlessly
  const tapeItems = events.length > 1 ? [...events, ...events] : events;

  return (
    <div className="bg-transparent px-0 py-0.5 flex items-center gap-2 overflow-hidden select-none">
      <style>{`
        @keyframes ovrlineStockTape {
          0% { transform: translateX(0%); }
          100% { transform: translateX(-50%); }
        }
      `}</style>

      {/* Left Tape Controls: PULSE badge + Play/Pause + Timer + Fetch */}
      <div className="flex items-center gap-1.5 shrink-0">
        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-neutral-600">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              paused ? "bg-amber-500" : "bg-emerald-500 animate-pulse"
            }`}
          />
          PULSE
        </span>

        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          title={paused ? "Resume live tape" : "Pause live tape"}
          className="px-1.5 py-0.5 rounded-md bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-[10px] font-semibold transition cursor-pointer"
        >
          {paused ? "▶ Play" : "❚❚ Pause"}
        </button>

        <span
          title="Next live prediction refresh"
          className="px-1.5 py-0.5 rounded-md bg-neutral-100 text-neutral-600 text-[10px] font-mono tabular-nums"
        >
          {displaySeconds}s
        </span>

        {onRefresh && (
          <button
            type="button"
            onClick={() => {
              setLocalCountdown(60);
              onRefresh();
            }}
            disabled={loading}
            title="Fetch latest predictions now"
            className="px-1.5 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[10px] font-semibold transition disabled:opacity-50 cursor-pointer"
          >
            {loading ? "↻..." : "↻ Fetch"}
          </button>
        )}
      </div>

      {/* Seamless Stock-Market Floating Marquee */}
      <div
        className="relative flex-1 overflow-hidden"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        <div
          className="flex items-center gap-3 w-max"
          style={{
            animationName: events.length > 1 ? "ovrlineStockTape" : "none",
            animationDuration:
              events.length > 1
                ? `${Math.max(22, events.length * 5)}s`
                : undefined,
            animationTimingFunction: events.length > 1 ? "linear" : undefined,
            animationIterationCount: events.length > 1 ? "infinite" : undefined,
            animationPlayState: paused ? "paused" : "running",
          }}
        >
          {tapeItems.map((ev, idx) => {
            const isSteam = ev.kind === "STEAM";
            return (
              <button
                key={`${ev.lineKey}-${idx}`}
                type="button"
                onClick={() => onSelectLine(ev.lineKey)}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white dark:bg-slate-800/95 hover:bg-neutral-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-[11px] text-neutral-800 dark:text-slate-100 whitespace-nowrap transition cursor-pointer"
              >
                <span
                  className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase ${
                    isSteam
                      ? "bg-amber-100 text-amber-800"
                      : "bg-emerald-100 text-emerald-800"
                  }`}
                >
                  {ev.kind}
                </span>
                <span className="font-semibold text-neutral-900">
                  {ev.label}
                </span>
                <span className="font-mono text-[10.5px] text-emerald-700 font-semibold">
                  {ev.detail}
                </span>
                <span className="text-neutral-300 pl-1">•</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
  if (!events || events.length === 0) return null;

  const badgeClass = (kind: PulseEvent["kind"]) => {
    switch (kind) {
      case "PICK":
        return "bg-emerald-100 text-emerald-900 border-emerald-300";
      case "ENTER":
        return "bg-sky-100 text-sky-900 border-sky-300";
      case "SHOCK":
        return "bg-rose-100 text-rose-900 border-rose-300";
      default:
        return "bg-amber-100 text-amber-950 border-amber-300";
    }
  };

  return (
    <div className=" bg-transparent  px-3 py-1.5 overflow-hidden ">
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar whitespace-nowrap text-[11px] font-mono">
        <span className="font-extrabold uppercase tracking-wider text-neutral-500 shrink-0">
          Pulse
        </span>
        {events.map((ev) => (
          <button
            key={ev.id}
            type="button"
            onClick={() => {
              onSelectLine(ev.lineKey);
              document
                .getElementById("dq-prediction-slip")
                ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-[#cbd5e1] px-2 py-0.5 hover:border-neutral-900 transition cursor-pointer shrink-0"
          >
            <span
              className={`px-1.5 py-0.2 rounded border text-[9px] font-bold ${badgeClass(ev.kind)}`}
            >
              {ev.kind}
            </span>
            <span className="font-bold text-neutral-900">{ev.label}</span>
            <span className="text-neutral-600">{ev.detail}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const SLATE_CAP_PCT = 0.08;
const PER_MATCH_CAP_PCT = 0.02;

/** Allocates quarter-Kelly stakes on the CONSERVATIVE probability and scales them to fit the slate cap. */
function allocateSlateStakes(picks: DayBoardPick[], bankroll: number) {
  const stakes: Record<string, number> = {};
  const slateCap = Math.round(bankroll * SLATE_CAP_PCT);
  if (!Number.isFinite(bankroll) || bankroll <= 0)
    return { stakes, rawTotal: 0, total: 0, slateCap, scaled: false };
  let rawTotal = 0;
  const raw: Record<string, number> = {};
  for (const p of picks) {
    if (p.recommendation !== "BACK") continue;
    const pLowPct = ((p.evLcbPct / 100 + 1) / p.odds) * 100;
    const s = Math.min(
      suggestStake(pLowPct, p.odds, bankroll),
      bankroll * PER_MATCH_CAP_PCT,
    );
    if (s > 0) {
      raw[p.id] = s;
      rawTotal += s;
    }
  }
  const factor = rawTotal > slateCap && rawTotal > 0 ? slateCap / rawTotal : 1;
  let total = 0;
  for (const [id, s] of Object.entries(raw)) {
    const scaled = Math.floor((s * factor) / 10) * 10;
    if (scaled >= 10) {
      stakes[id] = scaled;
      total += scaled;
    }
  }
  return { stakes, rawTotal, total, slateCap, scaled: factor < 1 };
}

function sportIcon(sport: string): string {
  const s = sport.toUpperCase();
  if (s.includes("FOOTBALL") || s.includes("SOCCER")) return "⚽";
  if (s.includes("CRICKET")) return "🏏";
  if (s.includes("BASKETBALL")) return "🏀";
  if (s.includes("TABLE TENNIS")) return "🏓";
  if (s.includes("TENNIS")) return "🎾";
  if (s.includes("VOLLEY")) return "🏐";
  if (s.includes("BADMINTON")) return "🏸";
  if (s.includes("HOCKEY")) return "🏒";
  return "🏆";
}

function SignalBadge({
  tier,
  compact = false,
}: {
  tier: "PLAY" | "WATCH" | "STOP";
  compact?: boolean;
}) {
  const sizeCls = compact
    ? "w-6 h-6 rounded-md"
    : "min-w-[84px] h-7 px-2.5 gap-1.5 rounded-lg text-[10.5px] leading-none tracking-wide";

  if (tier === "PLAY") {
    return (
      <span
        title="PLAY"
        aria-label="PLAY"
        className={`inline-flex items-center justify-center bg-emerald-600 dark:bg-emerald-400 text-white dark:text-slate-950 border border-emerald-700/30 font-mono font-black shadow-xs shrink-0 ${sizeCls}`}
      >
        <svg
          viewBox="0 0 16 16"
          fill="currentColor"
          className="w-3 h-3 animate-pulse motion-reduce:animate-none shrink-0"
          aria-hidden="true"
        >
          <path d="M3.75 2.5a.75.75 0 0 1 1.15-.63l8.5 5.5a.75.75 0 0 1 0 1.26l-8.5 5.5A.75.75 0 0 1 3.75 14V2.5Z" />
        </svg>
        {!compact && <span>PLAY</span>}
      </span>
    );
  }
  if (tier === "WATCH") {
    return (
      <span
        title="WATCH"
        aria-label="WATCH"
        className={`inline-flex items-center justify-center bg-orange-200 dark:bg-orange-300/90 text-orange-950 border border-orange-300/90 font-mono font-black shadow-xs shrink-0 ${sizeCls}`}
      >
        <svg
          viewBox="0 0 20 20"
          fill="currentColor"
          className="w-3.5 h-3.5 animate-pulse motion-reduce:animate-none shrink-0"
          aria-hidden="true"
        >
          <path d="M10 4.5c-4.4 0-7.8 3.2-9 5.5 1.2 2.3 4.6 5.5 9 5.5s7.8-3.2 9-5.5c-1.2-2.3-4.6-5.5-9-5.5Zm0 8.5a3 3 0 1 1 0-6 3 3 0 0 1 0 6Zm0-4.7a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4Z" />
        </svg>
        {!compact && <span>WATCH</span>}
      </span>
    );
  }
  return (
    <span
      title="STOP"
      aria-label="STOP"
      className={`inline-flex items-center justify-center bg-rose-600 dark:bg-rose-500 text-white border border-rose-700/30 font-mono font-black shadow-xs shrink-0 ${sizeCls}`}
    >
      <svg
        viewBox="0 0 16 16"
        fill="currentColor"
        className="w-3 h-3 animate-pulse motion-reduce:animate-none shrink-0"
        aria-hidden="true"
      >
        <path d="M4.25 3.25h7.5a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1h-7.5a1 1 0 0 1-1-1v-7.5a1 1 0 0 1 1-1Z" />
      </svg>
      {!compact && <span>STOP</span>}
    </span>
  );
}

function getSignalTier(pick: DayBoardPick): "PLAY" | "WATCH" | "STOP" {
  const edgePts = pick.winProbPct - pick.noVigProbPct;
  if (
    pick.recommendation === "BACK" ||
    pick.evLcbPct > 0 ||
    (pick.evPct >= 5 && edgePts >= 4 && pick.confidence >= 55)
  ) {
    return "PLAY";
  }
  if (pick.evPct >= 1.5 || edgePts >= 2) {
    return "WATCH";
  }
  return "STOP";
}

function UpcomingPickCard({
  pick,
  insight,
  stake,
  selected,
  layoutMode = "strip",
  forceCollapsed = false,
  onSelectLine,
}: {
  pick: DayBoardPick;
  insight?: MatchMarketInsight;
  stake: number;
  selected: boolean;
  layoutMode?: "strip" | "grid";
  forceCollapsed?: boolean;
  onSelectLine: (lineKey: string) => void;
}) {
  const [whyOpen, setWhyOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (forceCollapsed) setWhyOpen(false);
  }, [forceCollapsed]);

  const gapPts = Number((pick.winProbPct - pick.noVigProbPct).toFixed(1));
  const cleanSide = (() => {
    const raw = String(pick.side ?? "").trim();
    const upper = raw.toUpperCase();
    if (
      upper.startsWith("HOME") ||
      upper.startsWith("AWAY") ||
      upper.startsWith("DRAW")
    ) {
      let rest = raw.slice(4).trim();
      if (
        rest.startsWith("-") ||
        rest.startsWith(":") ||
        rest.startsWith("/")
      ) {
        rest = rest.slice(1).trim();
      }
      return rest || raw;
    }
    return raw;
  })();
  const pointDisplay =
    pick.point !== null && pick.point !== undefined && String(pick.point) !== ""
      ? ` ${pick.point}`
      : "";

  const tier = getSignalTier(pick);
  const isStop = tier === "STOP";

  const spUp = String(pick.sport || "").toUpperCase();
  const sportAccent = isStop
    ? "border-l-4 border-l-rose-400 dark:border-l-rose-700"
    : spUp.includes("CRICKET")
      ? "border-l-4 border-l-amber-500"
      : spUp.includes("FOOTBALL") || spUp.includes("SOCCER")
        ? "border-l-4 border-l-emerald-500"
        : spUp.includes("BASKETBALL")
          ? "border-l-4 border-l-orange-500"
          : spUp.includes("TENNIS")
            ? "border-l-4 border-l-lime-500"
            : "border-l-4 border-l-indigo-500";

  const tierAccent =
    tier === "PLAY"
      ? "border-l-4 border-l-emerald-500"
      : tier === "WATCH"
        ? "border-l-4 border-l-orange-400"
        : "border-l-4 border-l-rose-500";

  const tierSelectedRing =
    tier === "PLAY"
      ? "border-emerald-500/80 dark:border-emerald-400/80 ring-1 ring-emerald-400/60"
      : tier === "WATCH"
        ? "border-orange-400/80 dark:border-orange-300/80 ring-1 ring-orange-300/60"
        : "border-rose-500/80 dark:border-rose-400/80 ring-1 ring-rose-400/60";

  const copySummary = () => {
    const summary = `${pick.home} vs ${pick.away} ? ${cleanSide}${pointDisplay} @ ${pick.odds.toFixed(2)} (Win ${pick.winProbPct}%, Fair ${pick.fairOdds.toFixed(2)}, EV ${pick.evPct >= 0 ? "+" : ""}${pick.evPct}%)`;
    void navigator.clipboard?.writeText(summary);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (layoutMode === "strip") {
    return (
      <div
        className={`rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border ${tierAccent} transition ${
          selected
            ? tierSelectedRing
            : "border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700"
        }`}
      >
        <div className="px-3 py-2.5 space-y-2">
          {/* Row 1: Signal icon, kickoff, sport icon + smaller league name, larger match name */}
          <div className="flex items-center gap-2 min-w-0">
            <SignalBadge tier={tier} compact />
            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[9.5px] font-semibold text-slate-700 dark:text-slate-300 tabular-nums shrink-0">
              {pick.kickoffLabel}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1 leading-none min-w-0">
                <span className="text-[11px] leading-none shrink-0" aria-hidden="true">
                  {sportIcon(pick.sport)}
                </span>
                <span
                  className="text-[9.5px] font-semibold text-indigo-600 dark:text-indigo-300 truncate"
                  title={`${pick.sport} ? ${pick.league}`}
                >
                  {pick.league}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onSelectLine(pick.lineKey)}
                className="text-[11.5px] font-extrabold leading-snug text-slate-950 dark:text-slate-50 hover:text-indigo-700 dark:hover:text-indigo-300 hover:underline truncate block w-full text-left cursor-pointer"
                title={`${pick.home} vs ${pick.away}`}
              >
                {pick.home} vs {pick.away}
              </button>
            </div>
          </div>

          {/* Row 2: Odds/Model, EV/Fair & Why/Copy actions */}
          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800/80 font-mono">
            <div className="min-w-0">
              <div className="text-[11px] font-extrabold text-slate-950 dark:text-slate-100 tabular-nums truncate">
                {cleanSide}
                {pointDisplay} @ {pick.odds.toFixed(2)}
              </div>
              <div className="text-[9.5px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                Mdl {pick.winProbPct}% {"·"} Mkt {pick.noVigProbPct}%
              </div>
            </div>

            <div className="text-right shrink-0">
              <div
                className={`text-[11px] font-bold tabular-nums ${
                  pick.evPct >= 0
                    ? "text-emerald-700 dark:text-emerald-300"
                    : "text-rose-700 dark:text-rose-300"
                }`}
              >
                EV {pick.evPct >= 0 ? "+" : ""}
                {pick.evPct}%
              </div>
              <div className="text-[9.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                C{pick.confidence} {"·"} Fair {pick.fairOdds.toFixed(2)}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setWhyOpen((v) => !v)}
                aria-expanded={whyOpen}
                className="rounded-md bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-950 px-2 py-0.5 text-[9.5px] font-bold hover:opacity-90 cursor-pointer"
              >
                {whyOpen ? "Close" : "Why"}
              </button>
              <button
                type="button"
                onClick={copySummary}
                className="rounded-md bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 px-2 py-0.5 text-[9.5px] font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
        </div>

        {whyOpen && (
          <div className="px-2.5 pb-2 pt-1 border-t border-slate-100 dark:border-slate-800/90 text-[10.5px] text-slate-700 dark:text-slate-300 flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5">
              <div className="font-mono text-[9.5px] text-slate-500 dark:text-slate-400">
                {stake > 0 ? `Stake ${formatInr(stake)} ? ` : ""}Cons EV{" "}
                {pick.evLcbPct >= 0 ? "+" : ""}
                {pick.evLcbPct}% ? n={pick.sampleSize} ? Edge{" "}
                {gapPts >= 0 ? "+" : ""}
                {gapPts} pts
              </div>
              {pick.reasons && pick.reasons.length > 0 && (
                <ul className="list-disc pl-4 space-y-0.5">
                  {pick.reasons.map((r, idx) => (
                    <li key={idx}>{r}</li>
                  ))}
                </ul>
              )}
            </div>
            <button
              type="button"
              onClick={() => onSelectLine(pick.lineKey)}
              className="text-[10px] font-mono font-bold text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer shrink-0"
            >
              Inspect ?
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`rounded-xl bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border ${tierAccent} p-2.5 space-y-1.5 transition ${
        selected
          ? "border-slate-900 dark:border-slate-200 ring-1 ring-slate-900/60 dark:ring-slate-200/60"
          : "border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 overflow-hidden">
          <div className="flex items-center gap-1.5 flex-wrap text-[10px] text-slate-500 dark:text-slate-400">
            <span className="text-[11px] leading-none shrink-0" aria-hidden="true">{sportIcon(pick.sport)}</span>
            <span className="text-[9.5px] font-semibold text-indigo-600 dark:text-indigo-300 truncate" title={`${pick.sport} · ${pick.league}`}>{pick.league}</span>
            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono font-semibold text-slate-700 dark:text-slate-300">
              {pick.kickoffLabel}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onSelectLine(pick.lineKey)}
            className="text-xs font-extrabold text-slate-950 dark:text-slate-50 hover:underline truncate mt-0.5 block text-left cursor-pointer"
          >
            {pick.home} vs {pick.away}
          </button>
        </div>
        <SignalBadge tier={tier} compact />
      </div>

      <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-900/90 border border-slate-200/90 dark:border-slate-800 px-2 py-1 font-mono">
        <span className="text-[11px] font-extrabold text-slate-950 dark:text-slate-100 tabular-nums truncate">
          {cleanSide}
          {pointDisplay} @ {pick.odds.toFixed(2)}
        </span>
        <div className="text-right leading-tight shrink-0">
          <span
            className={`block text-[11px] font-bold tabular-nums ${
              pick.evPct >= 0
                ? "text-emerald-700 dark:text-emerald-300"
                : "text-rose-700 dark:text-rose-300"
            }`}
          >
            EV {pick.evPct >= 0 ? "+" : ""}
            {pick.evPct}%
          </span>
          <span className="block text-[9px] text-slate-500 dark:text-slate-400 tabular-nums">
            cons {pick.evLcbPct >= 0 ? "+" : ""}
            {pick.evLcbPct}%
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
        <span>
          Mdl{" "}
          <strong className="text-slate-900 dark:text-slate-100">
            {pick.winProbPct}%
          </strong>{" "}
          ? Mkt{" "}
          <strong className="text-slate-900 dark:text-slate-100">
            {pick.noVigProbPct}%
          </strong>
        </span>
        <span>
          C{pick.confidence} ? Fair{" "}
          <strong className="text-slate-800 dark:text-slate-200">
            {pick.fairOdds.toFixed(2)}
          </strong>
        </span>
      </div>

      <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800/90">
        <span className="text-[10px] font-mono font-bold text-slate-700 dark:text-slate-300 truncate">
          {stake > 0
            ? `${formatInr(stake)} (+${formatInr(Math.round(stake * (pick.odds - 1)))})`
            : tier}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setWhyOpen((v) => !v)}
            className="rounded-md bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-950 px-2 py-0.5 text-[10px] font-bold hover:opacity-90 cursor-pointer"
          >
            {whyOpen ? "Hide" : "Why"}
          </button>
          <button
            type="button"
            onClick={copySummary}
            className="rounded-md bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 px-2 py-0.5 text-[10px] font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>

      {whyOpen && (
        <div className="rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2 text-[10.5px] text-slate-700 dark:text-slate-300">
          {pick.reasons && pick.reasons.length > 0 ? (
            <ul className="list-disc pl-4 space-y-0.5">
              {pick.reasons.map((r, idx) => (
                <li key={idx}>{r}</li>
              ))}
            </ul>
          ) : (
            <span>
              Edge {gapPts >= 0 ? "+" : ""}
              {gapPts} pts ? Sample n={pick.sampleSize}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

type BoardMode = "UPCOMING" | "LIVE" | "PRE_ACCA" | "LIVE_ACCA";
type SortKey = "CONF" | "EV_LCB" | "KICKOFF";

export function DayBoard({
  marketInsightsByMatch = {},
  prePicks,
  livePicks,
  selectedSport,
  selectedMarket = "ALL",
  marketSupported,
  bankroll,
  health,
  selectedLineKey,
  onSelectLine,
  topSportStrip,
  pulseEvents = [],
  onRefreshPulse,
  nextSyncSeconds,
  loading = false,
}: {
  marketInsightsByMatch?: Record<string, MatchMarketInsight>;
  prePicks: DayBoardPick[];
  livePicks: LiveBoardPick[];
  selectedSport: string;
  selectedMarket?: string;
  marketSupported: boolean;
  bankroll: number;
  health: BoardHealth;
  selectedLineKey: string | null;
  onSelectLine: (lineKey: string) => void;
  topSportStrip?: React.ReactNode;
  pulseEvents?: PulseEvent[];
  onRefreshPulse?: () => void;
  nextSyncSeconds?: number;
  loading?: boolean;
}) {
  const [mode, setMode] = useState<BoardMode>("UPCOMING");
  const [windowHours, setWindowHours] = useState<BoardWindowHours>(12);
  const [minConfidence, setMinConfidence] = useState<number>(0);
  const [showWatch, setShowWatch] = useState<boolean>(false);
  const [sortKey, setSortKey] = useState<SortKey>("CONF");
  const [showAllPicks, setShowAllPicks] = useState<boolean>(false);
  const [picksCollapsed, setPicksCollapsed] = useState<boolean>(false);
  const [frozenSummary, setFrozenSummary] = useState<{
    totalFrozen: number;
    wins: number;
    losses: number;
    hitRatePct: number | null;
    netUnitsAtMaxCap: number;
    avgClvPct: number | null;
  } | null>(null);
  const [wfBaseline, setWfBaseline] = useState<{
    sampleSize: number;
    overallHitRatePct: number | null;
    avgBrierScore: number | null;
  } | null>(null);
  const lastFrozenSigRef = useRef<string>("");

  const sportFilteredPre = useMemo(
    () =>
      prePicks.filter(
        (p) =>
          selectedSport === "ALL" ||
          p.sport.toUpperCase() === selectedSport.toUpperCase(),
      ),
    [prePicks, selectedSport],
  );

  const countFor = (h: BoardWindowHours) =>
    sportFilteredPre.filter((p) => (p.hoursToKickoff ?? 0) <= h).length;

  const shownPre = useMemo(() => {
    const filtered = sportFilteredPre.filter((p) => {
      if ((p.hoursToKickoff ?? 0) > windowHours) return false;
      if (p.confidence < minConfidence) return false;
      const hasHistoricalBacking = p.sampleSize >= 5 && p.dataFlag !== "THIN";
      if (!showWatch && !hasHistoricalBacking && p.recommendation !== "BACK")
        return false;
      return true;
    });
    const sorted = [...filtered];
    if (sortKey === "EV_LCB") sorted.sort((a, b) => b.evLcbPct - a.evLcbPct);
    else if (sortKey === "KICKOFF")
      sorted.sort(
        (a, b) => (a.hoursToKickoff ?? 99) - (b.hoursToKickoff ?? 99),
      );
    return sorted;
  }, [sportFilteredPre, windowHours, minConfidence, showWatch, sortKey]);

  const shownLive = useMemo(
    () =>
      livePicks.filter(
        (p) =>
          (selectedSport === "ALL" ||
            p.sport.toUpperCase() === selectedSport.toUpperCase()) &&
          p.confidence >= minConfidence,
      ),
    [livePicks, selectedSport, minConfidence],
  );

  const nextBestWindow = WINDOW_HOURS.find(
    (h) => h > windowHours && countFor(h) > 0,
  );

  const slate = useMemo(
    () => allocateSlateStakes(shownPre, bankroll),
    [shownPre, bankroll],
  );

  useEffect(() => {
    const backPicks = prePicks.filter((p) => p.recommendation === "BACK");
    if (backPicks.length === 0) return;
    const sig = backPicks.map((p) => `${p.id}:${p.odds}`).join("|");
    if (sig === lastFrozenSigRef.current) return;
    lastFrozenSigRef.current = sig;

    const payload = backPicks.map((p) => ({
      matchId: p.lineKey.split("__")[0],
      sport: p.sport,
      league: p.league,
      fixture: `${p.home} vs ${p.away}`,
      kickoffAt: new Date(
        Date.now() + (p.hoursToKickoff ?? 1) * 3600 * 1000,
      ).toISOString(),
      marketKey: `OU_${p.point}`,
      selection: p.side.toUpperCase(),
      line: p.point,
      liveOdds: p.odds,
      fairOdds: p.fairOdds,
      noVigProb: Number((p.noVigProbPct / 100).toFixed(4)),
      edgePct: p.evPct,
      modelWinProb: Number((p.winProbPct / 100).toFixed(4)),
      tier: p.recommendation,
      signalReason: p.reasons[0] ?? "DayBoard BACK",
    }));

    void fetch("/api/day-board/frozen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ picks: payload }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.summary) setFrozenSummary(data.summary);
        if (data?.walkForwardBaseline) setWfBaseline(data.walkForwardBaseline);
      })
      .catch(() => {});
  }, [prePicks]);

  const modeBtn = (
    m: "UPCOMING" | "LIVE" | "PRE_ACCA" | "LIVE_ACCA",
    label: string,
  ) => {
    const isLiveMode = m === "LIVE" || m === "LIVE_ACCA";
    const activeCls = isLiveMode
      ? "bg-emerald-600 text-white border border-emerald-700 dark:bg-emerald-500 dark:text-slate-950 dark:border-emerald-400 shadow-2xs"
      : "bg-sky-600 text-white border border-sky-700 dark:bg-sky-500 dark:text-slate-950 dark:border-sky-400 shadow-2xs";
    const idleCls = isLiveMode
      ? "bg-emerald-100/90 text-emerald-950 border border-emerald-300 hover:bg-emerald-200/80 dark:bg-emerald-950/75 dark:text-emerald-200 dark:border-emerald-700/80 dark:hover:bg-emerald-900/80"
      : "bg-sky-100/90 text-sky-950 border border-sky-300 hover:bg-sky-200/80 dark:bg-sky-950/75 dark:text-sky-200 dark:border-sky-700/80 dark:hover:bg-sky-900/80";
    return (
      <button
        key={m}
        type="button"
        onClick={() => setMode(m)}
        className={`leading-tight font-semibold transition cursor-pointer     leading-snug px-2.5 py-1 rounded-lg text-[11.5px] leading-snug ${
          mode === m ? activeCls : idleCls
        }`}
      >
        {label}
      </button>
    );
  };

  const showWindowRow = mode === "UPCOMING" || mode === "PRE_ACCA";
  const noHistory = health.settledRows === 0;

  return (
    <div className="space-y-2 font-sans">
      {topSportStrip && <div className="px-1">{topSportStrip}</div>}
      {(() => {
        const seenConfKeys = new Set<string>();
        const confBasePre = sportFilteredPre.filter((pk) => {
          if ((pk.hoursToKickoff ?? 0) > windowHours) return false;
          const hasHistoricalBacking = pk.sampleSize >= 5 && pk.dataFlag !== "THIN";
          if (!showWatch && !hasHistoricalBacking && pk.recommendation !== "BACK")
            return false;
          const normLine = pk.side
            .replace(`${pk.home} vs ${pk.away}`, "")
            .trim();
          const key = `${pk.home.toLowerCase()}|${pk.away.toLowerCase()}|${normLine.toLowerCase()}|${pk.point ?? ""}|${pk.odds.toFixed(2)}`;
          if (seenConfKeys.has(key)) return false;
          seenConfKeys.add(key);
          return true;
        });

        const seenPickKeys = new Set<string>();
        const dedupedPre = shownPre.filter((pk) => {
          const normLine = pk.side
            .replace(`${pk.home} vs ${pk.away}`, "")
            .trim();
          const key = `${pk.home.toLowerCase()}|${pk.away.toLowerCase()}|${normLine.toLowerCase()}|${pk.point ?? ""}|${pk.odds.toFixed(2)}`;
          if (seenPickKeys.has(key)) return false;
          seenPickKeys.add(key);
          return true;
        });

        const effectivePulseEvents: PulseEvent[] =
          pulseEvents.length > 0
            ? pulseEvents
            : [
                ...shownLive.slice(0, 6).map((lp) => ({
                  id: `pulse-live-${lp.id}`,
                  lineKey: lp.lineKey,
                  kind: "ENTER" as const,
                  label: lp.fixture,
                  detail: `LIVE ${lp.side} ${lp.point} @ ${lp.odds.toFixed(2)}`,
                })),
                ...dedupedPre.slice(0, 8).map((pk) => {
                  const clean = pk.side
                    .replace(`${pk.home} vs ${pk.away}`, "")
                    .trim();
                  return {
                    id: `pulse-pre-${pk.id}`,
                    lineKey: pk.lineKey,
                    kind: (pk.recommendation === "BACK" ? "PICK" : "STEAM") as
                      "PICK" | "STEAM",
                    label: `${pk.home} vs ${pk.away}`,
                    detail: `${clean} ${pk.point ?? ""} @ ${pk.odds.toFixed(2)}`,
                  };
                }),
              ];

        return (
          <>
            {effectivePulseEvents.length > 0 && (
              <div className="px-1">
                <PulseTicker
                  events={effectivePulseEvents}
                  onSelectLine={onSelectLine}
                  onRefresh={onRefreshPulse}
                  nextSyncSeconds={nextSyncSeconds}
                  loading={loading}
                />
              </div>
            )}
            <div className="rounded-2xl bg-[#f8fafc] border border-[#cbd5e1] p-3 space-y-2.5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {modeBtn("UPCOMING", `Upcoming picks (${dedupedPre.length})`)}
                  {modeBtn("LIVE", `Live predictions (${shownLive.length})`)}
                  <span
                    className="w-px h-5 bg-[#cbd5e1] mx-1"
                    aria-hidden="true"
                  />
                  {modeBtn("PRE_ACCA", "Pre-match accas")}
                  {modeBtn("LIVE_ACCA", "Live accas")}
                </div>
                {(() => {
                  const age = health.feedAgeMinutes;
                  const isStale = age !== null && age > 60;
                  const isAging = age !== null && age > 15 && age <= 60;
                  const cls = isStale
                    ? "bg-rose-50 text-rose-800 border-rose-300"
                    : isAging
                      ? "bg-amber-50 text-amber-900 border-amber-300"
                      : "bg-emerald-50 text-emerald-800 border-emerald-300";
                  const label =
                    age === null
                      ? "Watchdog: No tick"
                      : isStale
                        ? `Watchdog: Stale (${age}m)`
                        : isAging
                          ? `Watchdog: Aging (${age}m)`
                          : `Watchdog: Fresh (${age}m)`;
                  return (
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[9.5px] leading-tight font-mono font-bold shrink-0 ${cls}`}
                    >
                      {label}
                    </span>
                  );
                })()}
              </div>



              <div className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-1.5 pt-1.5 border-t border-[#e2e8f0]">
                {showWindowRow ? (
                  <div className="flex flex-wrap xl:flex-nowrap items-center gap-1 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200/90 dark:border-slate-700/80 px-1 py-0.5 shrink-0">
                    {WINDOW_HOURS.map((h) => (
                      <button
                        key={h}
                        type="button"
                        onClick={() => setWindowHours(h)}
                        className={`border font-bold cursor-pointer transition     px-2 py-0.5 rounded-md text-[10px] leading-tight whitespace-nowrap ${h === 3 ? (windowHours === 3 ? "bg-rose-600 dark:bg-rose-400 text-white dark:text-slate-950 border-rose-700 dark:border-rose-300" : "bg-rose-100/90 dark:bg-rose-950/75 text-rose-950 dark:text-rose-200 border-rose-300 dark:border-rose-700 hover:bg-rose-200/80 dark:hover:bg-rose-900/80") : h === 6 ? (windowHours === 6 ? "bg-amber-600 dark:bg-amber-400 text-white dark:text-slate-950 border-amber-700 dark:border-amber-300" : "bg-amber-100/90 dark:bg-amber-950/75 text-amber-950 dark:text-amber-200 border-amber-300 dark:border-amber-700 hover:bg-amber-200/80 dark:hover:bg-amber-900/80") : h === 12 ? (windowHours === 12 ? "bg-indigo-600 dark:bg-indigo-400 text-white dark:text-slate-950 border-indigo-700 dark:border-indigo-300" : "bg-indigo-100/90 dark:bg-indigo-950/75 text-indigo-950 dark:text-indigo-200 border-indigo-300 dark:border-indigo-700 hover:bg-indigo-200/80 dark:hover:bg-indigo-900/80") : windowHours === 24 ? "bg-cyan-700 dark:bg-cyan-400 text-white dark:text-slate-950 border-cyan-800 dark:border-cyan-300" : "bg-cyan-100/90 dark:bg-cyan-950/75 text-cyan-950 dark:text-cyan-200 border-cyan-300 dark:border-cyan-700 hover:bg-cyan-200/80 dark:hover:bg-cyan-900/80"}`}
                      >
                        Next {h}H ({countFor(h)})
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="text-[11px] font-mono text-neutral-600">
                    Live tick freshness guard: &le;10m ENTER · &gt;10m STALE ·
                    &gt;45m hidden · price &gt; 8.00 avoided
                  </span>
                )}

                <div className="flex flex-wrap xl:flex-nowrap items-center justify-center gap-1 text-[10px] font-mono rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200/90 dark:border-slate-700/80 px-1 py-0.5 shrink-0">
                  {[0, 55, 60, 70, 80].map((c) => {
                    const pool =
                      mode === "LIVE" || mode === "LIVE_ACCA"
                        ? livePicks
                        : confBasePre;
                    const tierCount = pool.filter((p) => p.confidence >= c).length;
                    const active = minConfidence === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setMinConfidence(c)}
                        title={c === 0 ? "Show all confidence levels" : `Filter to picks with ${c}%+ confidence`}
                        className={`px-2 py-0.5 rounded-md text-[10px] leading-tight whitespace-nowrap border font-bold cursor-pointer transition ${
                          c === 0
                            ? active
                              ? "bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-950 border-slate-900 dark:border-slate-300"
                              : "bg-slate-100 dark:bg-slate-800/90 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-200/80 dark:hover:bg-slate-700"
                            : c === 55
                              ? active
                                ? "bg-teal-600 dark:bg-teal-400 text-white dark:text-slate-950 border-teal-700 dark:border-teal-300"
                                : "bg-teal-100/90 dark:bg-teal-950/75 text-teal-950 dark:text-teal-200 border-teal-300 dark:border-teal-700 hover:bg-teal-200/80 dark:hover:bg-teal-900/80"
                              : c === 60
                                ? active
                                  ? "bg-emerald-600 dark:bg-emerald-400 text-white dark:text-slate-950 border-emerald-700 dark:border-emerald-300"
                                  : "bg-emerald-100/90 dark:bg-emerald-950/75 text-emerald-950 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700 hover:bg-emerald-200/80 dark:hover:bg-emerald-900/80"
                                : c === 70
                                  ? active
                                    ? "bg-sky-600 dark:bg-sky-400 text-white dark:text-slate-950 border-sky-700 dark:border-sky-300"
                                    : "bg-sky-100/90 dark:bg-sky-950/75 text-sky-950 dark:text-sky-200 border-sky-300 dark:border-sky-700 hover:bg-sky-200/80 dark:hover:bg-sky-900/80"
                                  : active
                                    ? "bg-violet-600 dark:bg-violet-400 text-white dark:text-slate-950 border-violet-700 dark:border-violet-300"
                                    : "bg-violet-100/90 dark:bg-violet-950/75 text-violet-950 dark:text-violet-200 border-violet-300 dark:border-violet-700 hover:bg-violet-200/80 dark:hover:bg-violet-900/80"
                        } ${tierCount === 0 && !active ? "opacity-55" : ""}`}
                      >
                        {c === 0 ? `Any conf (${tierCount})` : `${c}+ (${tierCount})`}
                      </button>
                    );
                  })}
                  {mode === "UPCOMING" && (
                    <>
                      <label className="inline-flex items-center gap-1    bg-fuchsia-100/90 dark:bg-fuchsia-950/75 text-fuchsia-950 dark:text-fuchsia-200 border border-fuchsia-300 dark:border-fuchsia-700 hover:bg-fuchsia-200/80 dark:hover:bg-fuchsia-900/80 cursor-pointer transition px-2.5 py-1 rounded-md text-[10.5px] leading-tight">
                        <input
                          type="checkbox"
                          checked={showWatch}
                          onChange={(e) => setShowWatch(e.target.checked)}
                          className="accent-neutral-900"
                        />
                        <span>Include Unmatched</span>
                      </label>
                      <label className="inline-flex items-center gap-1    bg-amber-100/90 dark:bg-amber-950/75 text-amber-950 dark:text-amber-200 border border-amber-300 dark:border-amber-700 hover:bg-amber-200/80 dark:hover:bg-amber-900/80 transition px-2.5 py-1 rounded-md text-[10.5px] leading-tight">
                        <span className="text-neutral-600">Sort</span>
                        <select
                          value={sortKey}
                          onChange={(e) =>
                            setSortKey(e.target.value as SortKey)
                          }
                          className="bg-transparent font-bold text-neutral-900 cursor-pointer"
                        >
                          <option value="CONF">Confidence</option>
                          <option value="EV_LCB">Conservative EV</option>
                          <option value="KICKOFF">Kickoff</option>
                        </select>
                      </label>
                    </>
                  )}
                </div>

                {mode === "UPCOMING" && dedupedPre.length > 0 ? (
                  <div className="flex flex-nowrap items-center justify-end gap-1 text-[10px] leading-tight font-mono font-bold rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200/90 dark:border-slate-700/80 px-1 py-0.5 shrink-0 whitespace-nowrap">

                      <button
                        type="button"
                        onClick={() => { setShowAllPicks((v) => { const next = !v; if (next) setPicksCollapsed(false); return next; }); }}
                        className={`px-2.5 py-1 rounded-md text-[10.5px] leading-tight border cursor-pointer transition ${
                          showAllPicks
                            ? "border-indigo-700 dark:border-indigo-400 bg-indigo-600 dark:bg-indigo-500 text-white hover:bg-indigo-700"
                            : "border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/70 text-indigo-900 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-900/80"
                        }`}
                      >
                        {showAllPicks
                          ? "Top 3 / col"
                          : `Show All (${dedupedPre.length})`}
                      </button>

                    <button
                      type="button"
                      onClick={() => setPicksCollapsed((v) => !v)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10.5px] leading-tight font-bold border shadow-xs transition cursor-pointer ${
                        picksCollapsed
                          ? "bg-emerald-600 dark:bg-emerald-500 text-white border-emerald-700 dark:border-emerald-400 hover:bg-emerald-700 dark:hover:bg-emerald-400"
                          : "bg-amber-500 dark:bg-amber-400 text-white dark:text-slate-950 border-amber-600 dark:border-amber-300 hover:bg-amber-600 dark:hover:bg-amber-300"
                      }`}
                    >
                      <svg
                        viewBox="0 0 16 16"
                        fill="currentColor"
                        className={`w-3 h-3 transition-transform ${picksCollapsed ? "rotate-180" : ""}`}
                        aria-hidden="true"
                      >
                        <path
                          fillRule="evenodd"
                          d="M3.22 9.78a.75.75 0 0 1 0-1.06l4.25-4.25a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1-1.06 1.06L8 6.06 4.28 9.78a.75.75 0 0 1-1.06 0Z"
                          clipRule="evenodd"
                        />
                      </svg>
                      <span>{picksCollapsed ? "Expand" : "Collapse"}</span>
                    </button>
                  </div>
                ) : (
                  <div className="hidden xl:block" />
                )}
              </div>

              {noHistory && (
                <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-[11px] font-mono text-sky-950">
                  No usable settled history yet ({health.missingClosingOdds}{" "}
                  rows lack pre-match odds). Predictions use market prices only,
                  so BACK picks stay rare until history builds.
                </div>
              )}

              {mode === "UPCOMING" && slate.scaled && (
                <div className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 text-[11px] font-mono text-amber-950 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Stakes scaled to fit the {Math.round(SLATE_CAP_PCT * 100)}%
                    window cap: {formatInr(slate.total)} of{" "}
                    {formatInr(slate.slateCap)} used (unscaled would be{" "}
                    {formatInr(slate.rawTotal)}).
                  </span>
                  <span className="font-bold">Stakes are upper limits</span>
                </div>
              )}

              {!marketSupported ? (
                <div className="rounded-xl bg-white dark:bg-slate-900/90 border border-[#cbd5e1] dark:border-slate-700/80 p-6 text-center text-xs text-neutral-600 dark:text-slate-300">
                  Day Board signals focus on Over/Under totals markets. Switch
                  market filter to <strong>All Markets</strong> or{" "}
                  <strong>Over / Under</strong> to view picks.
                </div>
              ) : loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[1, 2, 3, 4].map((n) => (
                    <div
                      key={n}
                      className="h-36 rounded-xl bg-white dark:bg-slate-900/80 border border-[#e2e8f0] dark:border-slate-800 animate-pulse"
                    />
                  ))}
                </div>
              ) : mode === "PRE_ACCA" ? (
                <DayBoardAccumulators
                  mode="pre-match"
                  prePicks={shownPre}
                  livePicks={shownLive}
                  bankroll={bankroll}
                  settledRows={health.settledRows}
                  onSelectLine={onSelectLine}
                />
              ) : mode === "LIVE_ACCA" ? (
                <DayBoardAccumulators
                  mode="live"
                  prePicks={shownPre}
                  livePicks={shownLive}
                  bankroll={bankroll}
                  settledRows={health.settledRows}
                  onSelectLine={onSelectLine}
                />
              ) : mode === "UPCOMING" ? (
                dedupedPre.length > 0 ? (
                  (() => {
                    const playPicks = dedupedPre.filter(
                      (pk) => getSignalTier(pk) === "PLAY",
                    );
                    const watchPicks = dedupedPre.filter(
                      (pk) => getSignalTier(pk) === "WATCH",
                    );
                    const stopPicks = dedupedPre.filter(
                      (pk) => getSignalTier(pk) === "STOP",
                    );
                    const shownPlay = showAllPicks
                      ? playPicks
                      : playPicks.slice(0, 3);
                    const shownWatch = showAllPicks
                      ? watchPicks
                      : watchPicks.slice(0, 3);
                    const shownStop = showAllPicks
                      ? stopPicks
                      : stopPicks.slice(0, 3);

                    return (
                      <div className="space-y-2">

                        {!picksCollapsed && (
                          <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5 items-start">
                            {/* Part 1: PLAY */}
                            <div className="min-w-0 rounded-xl bg-slate-50/80 dark:bg-slate-900/40 border border-emerald-300/80 dark:border-emerald-800/70 p-2 space-y-1.5">
                              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 px-2 py-1.5 rounded-lg bg-emerald-50/90 dark:bg-emerald-950/50 border border-emerald-200/80 dark:border-emerald-800/70">
                                <span aria-hidden="true" />
                                <SignalBadge tier="PLAY" />
                                <div className="flex justify-end">
                                  <span className="px-1.5 py-0.5 rounded-md bg-white/90 dark:bg-slate-900/90 border border-current/20 text-[10px] font-mono font-extrabold tabular-nums shrink-0 text-emerald-800 dark:text-emerald-300">
                                    {shownPlay.length < playPicks.length ? `${shownPlay.length}/${playPicks.length}` : playPicks.length} {playPicks.length === 1 ? "game" : "games"}
                                  </span>
                                </div>
                              </div>
                              {shownPlay.length > 0 ? (
                                <div
                                  className={
                                    "flex flex-col gap-1.5"
                                  }
                                >
                                  {shownPlay.map((pick) => (
                                    <UpcomingPickCard
                                      key={pick.id}
                                      pick={pick}
                                      stake={slate.stakes[pick.id] ?? 0}
                                      selected={
                                        selectedLineKey === pick.lineKey
                                      }
                                      layoutMode="strip"
                                      forceCollapsed={picksCollapsed}
                                      onSelectLine={onSelectLine}
                                    />
                                  ))}
                                </div>
                              ) : (
                                <div className="rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 text-center text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                  No PLAY setups in current filter.
                                </div>
                              )}
                            </div>

                            {/* Part 2: WATCH */}
                            <div className="min-w-0 rounded-xl bg-slate-50/80 dark:bg-slate-900/40 border border-amber-300/80 dark:border-amber-800/70 p-2 space-y-1.5">
                              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 px-2 py-1.5 rounded-lg bg-orange-50/90 dark:bg-orange-950/40 border border-orange-300/80 dark:border-orange-700/70">
                                <span aria-hidden="true" />
                                <SignalBadge tier="WATCH" />
                                <div className="flex justify-end">
                                  <span className="px-1.5 py-0.5 rounded-md bg-white/90 dark:bg-slate-900/90 border border-current/20 text-[10px] font-mono font-extrabold tabular-nums shrink-0 text-orange-900 dark:text-orange-300">
                                    {shownWatch.length < watchPicks.length ? `${shownWatch.length}/${watchPicks.length}` : watchPicks.length} {watchPicks.length === 1 ? "game" : "games"}
                                  </span>
                                </div>
                              </div>
                              {shownWatch.length > 0 ? (
                                <div
                                  className={
                                    "flex flex-col gap-1.5"
                                  }
                                >
                                  {shownWatch.map((pick) => (
                                    <UpcomingPickCard
                                      key={pick.id}
                                      pick={pick}
                                      stake={slate.stakes[pick.id] ?? 0}
                                      selected={
                                        selectedLineKey === pick.lineKey
                                      }
                                      layoutMode="strip"
                                      forceCollapsed={picksCollapsed}
                                      onSelectLine={onSelectLine}
                                    />
                                  ))}
                                </div>
                              ) : (
                                <div className="rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 text-center text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                  No WATCH setups in current filter.
                                </div>
                              )}
                            </div>

                            {/* Part 3: STOP */}
                            <div className="min-w-0 rounded-xl bg-slate-50/80 dark:bg-slate-900/40 border border-rose-300/80 dark:border-rose-800/70 p-2 space-y-1.5">
                              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5 px-2 py-1.5 rounded-lg bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200/80 dark:border-rose-800/70">
                                <span aria-hidden="true" />
                                <SignalBadge tier="STOP" />
                                <div className="flex justify-end">
                                  <span className="px-1.5 py-0.5 rounded-md bg-white/90 dark:bg-slate-900/90 border border-current/20 text-[10px] font-mono font-extrabold tabular-nums shrink-0 text-rose-800 dark:text-rose-300">
                                    {shownStop.length < stopPicks.length ? `${shownStop.length}/${stopPicks.length}` : stopPicks.length} {stopPicks.length === 1 ? "game" : "games"}
                                  </span>
                                </div>
                              </div>
                              {shownStop.length > 0 ? (
                                <div
                                  className={
                                    "flex flex-col gap-1.5"
                                  }
                                >
                                  {shownStop.map((pick) => (
                                    <UpcomingPickCard
                                      key={pick.id}
                                      pick={pick}
                                      stake={slate.stakes[pick.id] ?? 0}
                                      selected={
                                        selectedLineKey === pick.lineKey
                                      }
                                      layoutMode="strip"
                                      forceCollapsed={picksCollapsed}
                                      onSelectLine={onSelectLine}
                                    />
                                  ))}
                                </div>
                              ) : (
                                <div className="rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 text-center text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                  No STOP setups in current filter.
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()
                ) : (
                  <div className="rounded-xl bg-white dark:bg-slate-900/90 border border-[#cbd5e1] dark:border-slate-700/80 p-6 text-center space-y-2">
                    <p className="text-xs font-bold text-neutral-900">
                      No pre-match or in-play fixtures matched stored winning
                      odds in the Next {windowHours}H window yet.
                    </p>
                    <p className="text-[11px] font-mono text-neutral-600">
                      Pipeline active: Live Feed &amp; In-Play stream into
                      Results &amp; Settled ({health.settledRows} settled rows)
                      ? predictions appear automatically on winning-odds match.
                    </p>
                    {nextBestWindow && (
                      <button
                        type="button"
                        onClick={() => setWindowHours(nextBestWindow)}
                        className="px-3 py-1 rounded-lg bg-neutral-900 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Jump to Next {nextBestWindow}H (
                        {countFor(nextBestWindow)} picks)
                      </button>
                    )}
                  </div>
                )
              ) : shownLive.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {shownLive.map((lp) => (
                    <div
                      key={lp.id}
                      className={`rounded-xl bg-white dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 border-[#cbd5e1] dark:border-slate-700/80 p-3 space-y-2 ${
                        selectedLineKey === lp.lineKey
                          ? "border-neutral-900 ring-1 ring-neutral-900"
                          : "border-[#cbd5e1]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-sm font-extrabold text-neutral-950 truncate">
                          {lp.fixture}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-bold ${
                            lp.signal === "ENTER"
                              ? "bg-emerald-600 text-white"
                              : lp.signal === "AVOID"
                                ? "bg-rose-100 text-rose-900 border border-rose-300"
                                : "bg-neutral-900 text-white"
                          }`}
                        >
                          {lp.signal}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-sm font-mono bg-[#f8fafc] border border-[#e2e8f0] rounded-lg px-3 py-2">
                        <span className="font-bold">
                          {lp.side} {lp.point} @ {lp.odds.toFixed(2)}
                        </span>
                        <span
                          className={
                            lp.evPct >= 0
                              ? "text-emerald-700 font-bold"
                              : "text-rose-700"
                          }
                        >
                          EV {lp.evPct >= 0 ? "+" : ""}
                          {lp.evPct}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono text-neutral-600">
                        <span>
                          Conf {lp.confidence} ? Prob {lp.winProbPct}%
                        </span>
                        <span>
                          {lp.ageMinutes !== null
                            ? `tick ${lp.ageMinutes}m ago`
                            : "Live"}
                        </span>
                      </div>
                      {lp.reasons[0] && (
                        <div className="text-[11px] text-neutral-700">
                          {lp.reasons[0]}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onSelectLine(lp.lineKey);
                          document
                            .getElementById("dq-prediction-slip")
                            ?.scrollIntoView({
                              behavior: "smooth",
                              block: "nearest",
                            });
                        }}
                        className="w-full rounded-lg bg-neutral-900 text-white px-2 py-1.5 text-xs font-bold hover:bg-neutral-700 cursor-pointer"
                      >
                        Open slip
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl bg-white dark:bg-slate-900/90 border border-[#cbd5e1] dark:border-slate-700/80 p-6 text-center text-xs text-neutral-600 dark:text-slate-300">
                  No active live predictions under current filters.
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#e2e8f0] text-[11px] font-mono text-neutral-600">
                <div className="flex flex-wrap items-center gap-3">
                  <span>Settled tally rows: {health.settledRows}</span>
                  <span>
                    Missing pre-match odds: {health.missingClosingOdds}
                  </span>
                  {frozenSummary && (
                    <span>
                      Frozen ledger: {frozenSummary.totalFrozen} picks (
                      {frozenSummary.wins}W-{frozenSummary.losses}L
                      {frozenSummary.hitRatePct !== null
                        ? ` ? ${frozenSummary.hitRatePct}%`
                        : ""}
                      {frozenSummary.avgClvPct !== null
                        ? ` ? CLV ${frozenSummary.avgClvPct >= 0 ? "+" : ""}${frozenSummary.avgClvPct}%`
                        : ""}
                      )
                    </span>
                  )}
                  {wfBaseline && wfBaseline.sampleSize > 0 && (
                    <span>
                      WF Baseline (n={wfBaseline.sampleSize}):{" "}
                      {wfBaseline.overallHitRatePct !== null
                        ? `${wfBaseline.overallHitRatePct}%`
                        : "N/A"}
                      {wfBaseline.avgBrierScore !== null
                        ? ` ? Brier ${wfBaseline.avgBrierScore}`
                        : ""}
                    </span>
                  )}
                </div>
                <span>
                  Feed age:{" "}
                  {health.feedAgeMinutes === null
                    ? "unknown"
                    : `${health.feedAgeMinutes} min`}
                </span>
              </div>
              </div>
          </>
        );
      })()}
    </div>
  );
}
