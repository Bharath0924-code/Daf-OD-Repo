import React, { useEffect, useMemo, useRef, useState } from "react";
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

function suggestStake(winProbPct: number, odds: number, bankroll: number): number {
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
    <svg width={width} height={height} className="overflow-visible shrink-0" aria-hidden="true">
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
    typeof nextSyncSeconds === "number" ? Math.max(0, Math.round(nextSyncSeconds)) : localCountdown;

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
            animationDuration: events.length > 1 ? `${Math.max(22, events.length * 5)}s` : undefined,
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
                <span className="font-semibold text-neutral-900">{ev.label}</span>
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
              document.getElementById("dq-prediction-slip")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-[#cbd5e1] px-2 py-0.5 hover:border-neutral-900 transition cursor-pointer shrink-0"
          >
            <span className={`px-1.5 py-0.2 rounded border text-[9px] font-bold ${badgeClass(ev.kind)}`}>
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
  if (!Number.isFinite(bankroll) || bankroll <= 0) return { stakes, rawTotal: 0, total: 0, slateCap, scaled: false };
  let rawTotal = 0;
  const raw: Record<string, number> = {};
  for (const p of picks) {
    if (p.recommendation !== "BACK") continue;
    const pLowPct = ((p.evLcbPct / 100 + 1) / p.odds) * 100;
    const s = Math.min(suggestStake(pLowPct, p.odds, bankroll), bankroll * PER_MATCH_CAP_PCT);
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

function UpcomingPickCard({
  pick,
  stake,
  selected,
  onSelectLine,
}: {
  pick: DayBoardPick;
  stake: number;
  selected: boolean;
  onSelectLine: (lineKey: string) => void;
}) {
  const [whyOpen, setWhyOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const recBadge =
    pick.recommendation === "BACK"
      ? "bg-emerald-600 text-white"
      : pick.recommendation === "WATCH"
      ? "bg-amber-100 text-amber-950 border border-amber-300"
      : "bg-neutral-200 text-neutral-700";
  const flagBadge =
    pick.dataFlag === "CHECK"
      ? "bg-rose-100 text-rose-900 border border-rose-300"
      : pick.dataFlag === "THIN"
      ? "bg-amber-50 text-amber-900 border border-amber-300"
      : "";
  const gapPts = Number((pick.winProbPct - pick.noVigProbPct).toFixed(1));

  const matchPrefix = `${pick.home} vs ${pick.away}`;
  const cleanSide = (() => {
    const raw = String(pick.side || "").trim();
    if (!raw) return "";
    const lowerRaw = raw.toLowerCase();
    const lowerPrefix = matchPrefix.toLowerCase();
    if (lowerRaw.startsWith(lowerPrefix)) {
      let rest = raw.slice(matchPrefix.length).trim();
      while (rest.startsWith("?") || rest.startsWith("?") || rest.startsWith("-")) {
        rest = rest.slice(1).trim();
      }
      return rest || raw;
    }
    return raw;
  })();
  const pointDisplay = pick.point !== null && pick.point !== undefined && String(pick.point) !== "" ? ` ${pick.point}` : "";

  return (
    <div
      className={`rounded-xl bg-white dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 border-[#cbd5e1] dark:border-slate-700/80 p-2.5 space-y-2 transition ${
        selected ? "border-neutral-900 ring-1 ring-neutral-900" : "border-[#cbd5e1] hover:border-neutral-400"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-neutral-600">
            <span className="font-bold text-neutral-800">{pick.sport}</span>
            <span aria-hidden="true">?</span>
            <span className="truncate max-w-[180px]">{pick.league}</span>
            <span className="px-1.5 py-0.5 rounded bg-neutral-100 border border-neutral-200 font-mono font-semibold text-neutral-800">
              {pick.kickoffLabel}
            </span>
          </div>
          <div className="text-sm font-extrabold text-neutral-950 truncate mt-0.5">
            {pick.home} vs {pick.away}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {flagBadge && (
            <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold ${flagBadge}`}>
              {pick.dataFlag === "CHECK" ? "CHECK DATA" : "LOW DATA"}
            </span>
          )}
          <span className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-bold ${recBadge}`}>
            {pick.recommendation}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 rounded-lg bg-[#f8fafc] border border-[#e2e8f0] px-2.5 py-1.5 font-mono">
        <span className="text-sm font-extrabold text-neutral-900 tabular-nums truncate">
          {cleanSide}{pointDisplay} @ {pick.odds.toFixed(2)}
        </span>
        <span className="text-right leading-tight">
          <span className={`block text-sm font-bold ${pick.evPct >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
            EV {pick.evPct >= 0 ? "+" : ""}
            {pick.evPct}%
          </span>
          <span className="block text-[11px] text-neutral-600">
            conservative {pick.evLcbPct >= 0 ? "+" : ""}
            {pick.evLcbPct}%
          </span>
        </span>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-mono text-neutral-700 tabular-nums">
          <span>
            Model <b>{pick.winProbPct}%</b> ? Market <b>{pick.noVigProbPct}%</b>
          </span>
          <span className={gapPts >= 3 ? "text-emerald-700 font-bold" : "text-neutral-700"}>
            Edge {gapPts >= 0 ? "+" : ""}
            {gapPts} pts
          </span>
        </div>
        <div
          className="relative h-2 w-full rounded-full bg-neutral-200"
          role="img"
          aria-label={`Model probability ${pick.winProbPct} percent, market probability ${pick.noVigProbPct} percent`}
        >
          <div
            className="h-full bg-emerald-600 rounded-full"
            style={{ width: `${Math.min(100, Math.max(6, pick.winProbPct))}%` }}
          />
          <div
            className="absolute -top-1 h-4 w-[3px] bg-amber-500 rounded"
            style={{ left: `${Math.min(99, Math.max(1, pick.noVigProbPct))}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] font-mono text-neutral-600 tabular-nums">
          <span>
            Conf <b>{pick.confidence}</b> ? Sample <b>{pick.sampleSize}</b>
          </span>
          <span>
            Fair <b>{pick.fairOdds.toFixed(2)}</b>
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <Sparkline values={pick.sparkline} />
        <div className="text-xs font-mono text-neutral-800 text-right">
          {stake > 0 ? (
            <span>
              Stake <b>{formatInr(stake)}</b>{" "}
              <span className="text-emerald-700 font-bold">
                (+{formatInr(Math.round(stake * (pick.odds - 1)))})
              </span>
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded bg-neutral-100 border border-neutral-200 text-[10px] font-bold text-neutral-600">
              WATCH ONLY
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 pt-1.5 border-t border-[#f1f5f9]">
        <button
          type="button"
          onClick={() => setWhyOpen((v) => !v)}
          aria-expanded={whyOpen}
          className="flex-1 rounded-lg bg-neutral-900 text-white px-2.5 py-1.5 text-xs font-bold hover:bg-neutral-700 cursor-pointer"
        >
          {whyOpen ? "Hide Analysis" : "Edge Breakdown"}
        </button>
        <button
          type="button"
          onClick={() => {
            const summary = `${pick.home} vs ${pick.away} ? ${pick.side} ${pick.point} @ ${pick.odds.toFixed(2)} (Win ${pick.winProbPct}%, Fair ${pick.fairOdds.toFixed(2)}, EV ${pick.evPct >= 0 ? "+" : ""}${pick.evPct}%)`;
            void navigator.clipboard?.writeText(summary);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="rounded-lg bg-[#f8fafc] border border-[#cbd5e1] px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:bg-neutral-100 cursor-pointer"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>

      {whyOpen && (
        <div className="rounded-lg bg-[#f8fafc] border border-[#e2e8f0] p-2.5 text-xs text-neutral-700">
          {pick.decisionScore && (
            <div className="mb-2 grid grid-cols-2 gap-1 rounded-lg bg-white dark:bg-slate-950/80 border border-[#cbd5e1] dark:border-slate-700/80 p-2 font-mono text-[11px] text-neutral-800 dark:text-slate-200">
              <span>Score {pick.decisionScore.totalScore}/100</span>
              <span>Value: {pick.decisionScore.valueScore}/35</span>
              <span>Momentum: {pick.decisionScore.momentumScore}/25</span>
              <span>Calib: {pick.decisionScore.calibrationScore}/25</span>
              <span>Quality: {pick.decisionScore.qualityScore}/15</span>
            </div>
          )}
          <ul className="space-y-0.5 list-disc pl-4">
            {pick.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

type BoardMode = "UPCOMING" | "LIVE" | "PRE_ACCA" | "LIVE_ACCA";
type SortKey = "CONF" | "EV_LCB" | "KICKOFF";

export function DayBoard({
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
        (p) => selectedSport === "ALL" || p.sport.toUpperCase() === selectedSport.toUpperCase()
      ),
    [prePicks, selectedSport]
  );

  const countFor = (h: BoardWindowHours) =>
    sportFilteredPre.filter((p) => (p.hoursToKickoff ?? 0) <= h).length;

  const shownPre = useMemo(() => {
    const filtered = sportFilteredPre.filter((p) => {
      if ((p.hoursToKickoff ?? 0) > windowHours) return false;
      if (p.confidence < minConfidence) return false;
      const hasHistoricalBacking = p.sampleSize >= 5 && p.dataFlag !== "THIN";
      if (!showWatch && !hasHistoricalBacking && p.recommendation !== "BACK") return false;
      return true;
    });
    const sorted = [...filtered];
    if (sortKey === "EV_LCB") sorted.sort((a, b) => b.evLcbPct - a.evLcbPct);
    else if (sortKey === "KICKOFF") sorted.sort((a, b) => (a.hoursToKickoff ?? 99) - (b.hoursToKickoff ?? 99));
    return sorted;
  }, [sportFilteredPre, windowHours, minConfidence, showWatch, sortKey]);

  const shownLive = useMemo(
    () =>
      livePicks.filter(
        (p) =>
          (selectedSport === "ALL" || p.sport.toUpperCase() === selectedSport.toUpperCase()) &&
          p.confidence >= minConfidence
      ),
    [livePicks, selectedSport, minConfidence]
  );

  const nextBestWindow = WINDOW_HOURS.find((h) => h > windowHours && countFor(h) > 0);

  const slate = useMemo(() => allocateSlateStakes(shownPre, bankroll), [shownPre, bankroll]);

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
      kickoffAt: new Date(Date.now() + (p.hoursToKickoff ?? 1) * 3600 * 1000).toISOString(),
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

  const modeBtn = (m: BoardMode, label: string) => (
    <button
      key={m}
      type="button"
      onClick={() => setMode(m)}
      className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
        mode === m
          ? "bg-neutral-900 dark:bg-emerald-600 text-white border-neutral-900 dark:border-emerald-500"
          : "bg-white dark:bg-slate-900 text-neutral-800 dark:text-slate-200 border-[#cbd5e1] dark:border-slate-700 hover:bg-neutral-100 dark:hover:bg-slate-800"
      }`}
    >
      {label}
    </button>
  );

  const showWindowRow = mode === "UPCOMING" || mode === "PRE_ACCA";
  const noHistory = health.settledRows === 0;

  return (
    <div className="space-y-2 font-sans">
      {topSportStrip && <div className="px-1">{topSportStrip}</div>}
      {(() => {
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
                    kind: (pk.recommendation === "BACK" ? "PICK" : "STEAM") as "PICK" | "STEAM",
                    label: `${pk.home} vs ${pk.away}`,
                    detail: `${clean} ${pk.point ?? ""} @ ${pk.odds.toFixed(2)}`,
                  };
                }),
              ];

        return (
          <>
            {effectivePulseEvents.length > 0 && (
              <div className="px-1">
                <PulseTicker events={effectivePulseEvents} onSelectLine={onSelectLine} onRefresh={onRefreshPulse} nextSyncSeconds={nextSyncSeconds} loading={loading} />
              </div>
            )}
            <div className="rounded-2xl bg-[#f8fafc] border border-[#cbd5e1] p-3 space-y-2.5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {modeBtn("UPCOMING", `Upcoming picks (${dedupedPre.length})`)}
            {modeBtn("LIVE", `Live predictions (${shownLive.length})`)}
            <span className="w-px h-5 bg-[#cbd5e1] mx-1" aria-hidden="true" />
            {modeBtn("PRE_ACCA", "Pre-match accas")}
            {modeBtn("LIVE_ACCA", "Live accas")}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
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
                <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${cls}`}>
                  {label}
                </span>
              );
            })()}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#e2e8f0]">
          {showWindowRow ? (
            <div className="flex flex-wrap items-center gap-1">
              {WINDOW_HOURS.map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setWindowHours(h)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border transition cursor-pointer ${
                    windowHours === h
                      ? "bg-emerald-700 text-white border-emerald-700"
                      : "bg-white dark:bg-slate-900 text-neutral-800 dark:text-slate-200 border-[#cbd5e1] dark:border-slate-700 hover:bg-neutral-100 dark:hover:bg-slate-800"
                  }`}
                >
                  Next {h}H ({countFor(h)})
                </button>
              ))}
            </div>
          ) : (
            <span className="text-[11px] font-mono text-neutral-600">
              Live tick freshness guard: &le;10m ENTER · &gt;10m STALE · &gt;45m hidden · price &gt; 8.00 avoided
            </span>
          )}

          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            {[0, 55, 70, 80].map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setMinConfidence(c)}
                className={`px-2 py-1 rounded-lg border font-bold cursor-pointer ${
                  minConfidence === c
                    ? "bg-neutral-900 dark:bg-emerald-600 text-white border-neutral-900 dark:border-emerald-500"
                    : "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-[#cbd5e1] dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                {c === 0 ? "Any conf" : `${c}+`}
              </button>
            ))}
            {mode === "UPCOMING" && (
              <>
                <label className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border border-[#cbd5e1] dark:border-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showWatch}
                    onChange={(e) => setShowWatch(e.target.checked)}
                    className="accent-neutral-900"
                  />
                  <span>Include Unmatched</span>
                </label>
                <label className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border border-[#cbd5e1] dark:border-slate-700">
                  <span className="text-neutral-600">Sort</span>
                  <select
                    value={sortKey}
                    onChange={(e) => setSortKey(e.target.value as SortKey)}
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
        </div>

        {noHistory && (
          <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-[11px] font-mono text-sky-950">
            No usable settled history yet ({health.missingClosingOdds} rows lack pre-match odds). Predictions use market prices only, so BACK picks stay rare until history builds.
          </div>
        )}

        {mode === "UPCOMING" && slate.scaled && (
          <div className="rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 text-[11px] font-mono text-amber-950 flex flex-wrap items-center justify-between gap-2">
            <span>
              Stakes scaled to fit the {Math.round(SLATE_CAP_PCT * 100)}% window cap: {formatInr(slate.total)} of {formatInr(slate.slateCap)} used
              (unscaled would be {formatInr(slate.rawTotal)}).
            </span>
            <span className="font-bold">Stakes are upper limits</span>
          </div>
        )}

        {!marketSupported ? (
          <div className="rounded-xl bg-white dark:bg-slate-900/90 border border-[#cbd5e1] dark:border-slate-700/80 p-6 text-center text-xs text-neutral-600 dark:text-slate-300">
            Day Board signals focus on Over/Under totals markets. Switch market filter to <strong>All Markets</strong> or <strong>Over / Under</strong> to view picks.
          </div>
        ) : loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-36 rounded-xl bg-white dark:bg-slate-900/80 border border-[#e2e8f0] dark:border-slate-800 animate-pulse" />
            ))}
          </div>
        ) : mode === "PRE_ACCA" ? (
          <DayBoardAccumulators mode="pre-match" prePicks={shownPre} livePicks={shownLive} bankroll={bankroll} settledRows={health.settledRows} onSelectLine={onSelectLine} />
        ) : mode === "LIVE_ACCA" ? (
          <DayBoardAccumulators mode="live" prePicks={shownPre} livePicks={shownLive} bankroll={bankroll} settledRows={health.settledRows} onSelectLine={onSelectLine} />
        ) : mode === "UPCOMING" ? (
          dedupedPre.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {dedupedPre.map((pick) => (
                <UpcomingPickCard
                  key={pick.id}
                  pick={pick}
                  stake={slate.stakes[pick.id] ?? 0}
                  selected={selectedLineKey === pick.lineKey}
                  onSelectLine={onSelectLine}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-xl bg-white dark:bg-slate-900/90 border border-[#cbd5e1] dark:border-slate-700/80 p-6 text-center space-y-2">
              <p className="text-xs font-bold text-neutral-900">
                No pre-match or in-play fixtures matched stored winning odds in the Next {windowHours}H window yet.
              </p>
              <p className="text-[11px] font-mono text-neutral-600">
                Pipeline active: Live Feed &amp; In-Play stream into Results &amp; Settled ({health.settledRows} settled rows) — predictions appear automatically on winning-odds match.
              </p>
              {nextBestWindow && (
                <button
                  type="button"
                  onClick={() => setWindowHours(nextBestWindow)}
                  className="px-3 py-1 rounded-lg bg-neutral-900 text-white text-[11px] font-bold cursor-pointer"
                >
                  Jump to Next {nextBestWindow}H ({countFor(nextBestWindow)} picks)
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
                  selectedLineKey === lp.lineKey ? "border-neutral-900 ring-1 ring-neutral-900" : "border-[#cbd5e1]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-extrabold text-neutral-950 truncate">{lp.fixture}</div>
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
                  <span className={lp.evPct >= 0 ? "text-emerald-700 font-bold" : "text-rose-700"}>
                    EV {lp.evPct >= 0 ? "+" : ""}
                    {lp.evPct}%
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-neutral-600">
                  <span>Conf {lp.confidence} · Prob {lp.winProbPct}%</span>
                  <span>{lp.ageMinutes !== null ? `tick ${lp.ageMinutes}m ago` : "Live"}</span>
                </div>
                {lp.reasons[0] && <div className="text-[11px] text-neutral-700">{lp.reasons[0]}</div>}
                <button
                  type="button"
                  onClick={() => {
                    onSelectLine(lp.lineKey);
                    document.getElementById("dq-prediction-slip")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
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
            <span>Missing pre-match odds: {health.missingClosingOdds}</span>
            {frozenSummary && (
              <span>
                Frozen ledger: {frozenSummary.totalFrozen} picks ({frozenSummary.wins}W-{frozenSummary.losses}L
                {frozenSummary.hitRatePct !== null ? ` · ${frozenSummary.hitRatePct}%` : ""}
                {frozenSummary.avgClvPct !== null ? ` · CLV ${frozenSummary.avgClvPct >= 0 ? "+" : ""}${frozenSummary.avgClvPct}%` : ""})
              </span>
            )}
            {wfBaseline && wfBaseline.sampleSize > 0 && (
              <span>
                WF Baseline (n={wfBaseline.sampleSize}):{" "}
                {wfBaseline.overallHitRatePct !== null ? `${wfBaseline.overallHitRatePct}%` : "N/A"}
                {wfBaseline.avgBrierScore !== null ? ` · Brier ${wfBaseline.avgBrierScore}` : ""}
              </span>
            )}
          </div>
          <span>
            Feed age: {health.feedAgeMinutes === null ? "unknown" : `${health.feedAgeMinutes} min`}
          </span>
        </div>
            </div>
          </>
        );
      })()}
    </div>
  );
}
