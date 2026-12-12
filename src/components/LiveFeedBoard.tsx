import React, { useMemo, useState } from "react";
import type { MatchMarketInsight } from "@/lib/dafabetMarketNormalizer";
import type { LiveFeedModel, LiveGame, LiveGameMarket, LiveLane } from "@/lib/liveFeedModel";

const LANES: { key: LiveLane; label: string }[] = [
  { key: "PRE_MATCH", label: "Pre-Match" },
  { key: "LIVE", label: "Live now" },
  { key: "AWAITING", label: "Awaiting result" },
  { key: "SETTLED", label: "Settled" },
  { key: "GRADED", label: "Graded" },
];

const pretty = (s: string) => s.replace(/_/g, " ");

const SPORT_STRIP_META: Record<string, { icon: string; badge: string }> = {
  CRICKET: { icon: "🏏", badge: "border-amber-200 hover:border-amber-300" },
  FOOTBALL: { icon: "⚽", badge: "border-emerald-200 hover:border-emerald-300" },
  TENNIS: { icon: "🎾", badge: "border-lime-200 hover:border-lime-300" },
  BASKETBALL: { icon: "🏀", badge: "border-orange-200 hover:border-orange-300" },
  VOLLEYBALL: { icon: "🏐", badge: "border-sky-200 hover:border-sky-300" },
  BADMINTON: { icon: "🏸", badge: "border-teal-200 hover:border-teal-300" },
  TABLE_TENNIS: { icon: "🏓", badge: "border-rose-200 hover:border-rose-300" },
  ICE_HOCKEY: { icon: "🏒", badge: "border-indigo-200 hover:border-indigo-300" },
  HANDBALL: { icon: "🤾", badge: "border-cyan-200 hover:border-cyan-300" },
  BASEBALL: { icon: "⚾", badge: "border-red-200 hover:border-red-300" },
  RUGBY: { icon: "🏉", badge: "border-amber-200 hover:border-amber-300" },
  FUTSAL: { icon: "⚽", badge: "border-emerald-200 hover:border-emerald-300" },
  AMERICAN_FOOTBALL: { icon: "🏈", badge: "border-amber-200 hover:border-amber-300" },
  SNOOKER: { icon: "🎱", badge: "border-emerald-200 hover:border-emerald-300" },
  DARTS: { icon: "🎯", badge: "border-rose-200 hover:border-rose-300" },
  WATER_POLO: { icon: "🤽", badge: "border-sky-200 hover:border-sky-300" },
};
function getSportMeta(sportKey: string) {
  const k = String(sportKey || "").toUpperCase().replace(/\s+/g, "_");
  return SPORT_STRIP_META[k] ?? { icon: "🌐", badge: "border-slate-200 hover:border-slate-300" };
}

function getLaneButtonClass(key: LiveLane, active: boolean, count: number) {
  if (key === "PRE_MATCH") {
    return active
      ? "bg-indigo-600 text-white border border-indigo-400 shadow-2xs"
      : "bg-slate-800/90 text-indigo-200 border border-indigo-500/50 hover:bg-slate-700/90";
  }
  if (key === "HALFTIME") {
    return active
      ? "bg-amber-500 text-slate-950 border border-amber-300 shadow-2xs"
      : "bg-amber-950/80 text-amber-200 border border-amber-500/65 hover:bg-amber-900/85";
  }
  if (key === "AWAITING") {
    return active
      ? "bg-orange-600 text-white border border-orange-400 shadow-2xs"
      : "bg-orange-950/85 text-orange-200 border border-orange-500/70 hover:bg-orange-900/90";
  }
  if (key === "LIVE") {
    return active
      ? "bg-emerald-600 text-white border border-emerald-400 shadow-2xs"
      : count > 0
      ? "bg-emerald-950/85 text-emerald-200 border border-emerald-500/65 hover:bg-emerald-900/90"
      : "bg-slate-800/80 text-emerald-300 border border-emerald-500/40 hover:bg-slate-700/80";
  }
  if (key === "SETTLED") {
    return active
      ? "bg-emerald-700 text-white border border-emerald-500 shadow-2xs"
      : "bg-emerald-950/75 text-emerald-200 border border-emerald-500/50 hover:bg-emerald-900/85";
  }
  return active
    ? "bg-sky-600 text-white border border-sky-400 shadow-2xs"
    : "bg-sky-950/80 text-sky-200 border border-sky-500/60 hover:bg-sky-900/85";
}

function ageText(sec: number | null | undefined): string {
  const n = Number(sec);
  if (!Number.isFinite(n) || n < 0) return "--";
  if (n < 60) return `${Math.floor(n)}s`;
  const min = Math.floor(n / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  return `${hr}h`;
}

function freshness(sec: number | null): { cls: string; label: string } {
  if (sec === null) return { cls: "bg-rose-50 text-rose-800 border-rose-300", label: "No data" };
  if (sec <= 120) return { cls: "bg-emerald-50 text-emerald-800 border-emerald-300", label: `${ageText(sec)} ago` };
  if (sec <= 600) return { cls: "bg-amber-50 text-amber-900 border-amber-300", label: `${ageText(sec)} ago` };
  return { cls: "bg-rose-50 text-rose-800 border-rose-300", label: `${ageText(sec)} ago` };
}

function Spark({ values, down }: { values: number[]; down: boolean }) {
  if (values.length < 2) return <span className="w-20 inline-block" aria-hidden="true" />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 78 + 1},${24 - ((v - min) / span) * 22}`).join(" ");
  return (
    <svg viewBox="0 0 80 26" className="w-20 h-6" role="img" aria-label="Odds movement">
      <polyline points={pts} fill="none" stroke={down ? "#047857" : "#be123c"} strokeWidth="2.5" />
    </svg>
  );
}

function MoveText({ m }: { m: LiveGameMarket }) {
  if (m.movePct === null) return <span className="text-neutral-500">no move data</span>;
  const down = m.movePct < 0;
  return (
    <span className={down ? "text-emerald-700 font-bold" : "text-rose-700 font-bold"}>
      {m.fromOdds !== null ? `${m.fromOdds.toFixed(2)} → ` : ""}
      {m.odds.toFixed(2)} ({m.movePct > 0 ? "+" : ""}
      {m.movePct.toFixed(1)}%)
    </span>
  );
}

function PatternBadge({ m }: { m: LiveGameMarket | null }) {
  if (!m || !m.pattern) {
    return <span className="px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600 text-[10px] font-bold">no similar state yet</span>;
  }
  const p = m.pattern;
  const tone =
    p.trust === "SOLID"
      ? "bg-emerald-100 text-emerald-900"
      : p.trust === "BUILDING"
      ? "bg-sky-100 text-sky-900"
      : "bg-amber-100 text-amber-900";
  return (
    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${tone}`}>
      {m.label}: {p.blendedPct}% · n={p.samples}
    </span>
  );
}

function Ladder({ game }: { game: LiveGame }) {
  if (game.markets.length === 0) {
    return <div className="px-4 py-3 text-xs text-neutral-600 bg-[#f8fafc] border-t border-[#e5e9ef]">No odds lines from the odds source for this game.</div>;
  }
  return (
    <div className="px-4 pb-4 bg-[#f8fafc] border-t border-[#e5e9ef] overflow-x-auto">
      <div className="min-w-[520px]">
        <div className="grid grid-cols-[1.2fr_.7fr_1.4fr_1.6fr_.9fr] gap-1.5 py-1 text-[10px] font-extrabold tracking-wide text-neutral-600">
          <span>MARKET</span>
          <span>ODDS</span>
          <span>MOVE</span>
          <span>SIMILAR PAST STATES</span>
          <span>EDGE</span>
        </div>
        {game.markets.map((m, idx) => {
          const p = m.pattern;
          return (
            <div key={`${game.id}-${m.key || m.label || "mkt"}-${idx}`} className="grid grid-cols-[1.2fr_.7fr_1.4fr_1.6fr_.9fr] gap-1.5 py-1 border-t border-[#e5e9ef] text-[11px] items-center font-mono">
              <b className="font-sans">{m.label}</b>
              <span className="font-bold">{m.odds.toFixed(2)}</span>
              <MoveText m={m} />
              <span>
                {p ? (
                  <>
                    {p.hitRatePct}% won of {p.samples}
                    <span className="text-neutral-500"> (range {p.lowPct}–{p.highPct}%)</span>
                  </>
                ) : (
                  <span className="text-neutral-500">too few results</span>
                )}
              </span>
              <b className={p ? (p.edgePts >= 0 ? "text-emerald-700" : "text-rose-700") : "text-neutral-500"}>
                {p ? `${p.edgePts >= 0 ? "+" : ""}${p.edgePts} pts` : "—"}
              </b>
            </div>
          );
        })}
        <div className="pt-2 text-[11px] text-neutral-600">
          Similar states use the same market, minute window, goals so far and odds band from finished matches. Probabilities blend history with the market price, so a few results cannot produce a high number on their own.
        </div>
      </div>
    </div>
  );
}

function getLanePillStyle(l: LiveLane, active: boolean): string {
  if (!active) {
    return "bg-slate-200/80 text-slate-700 border border-slate-300/80 hover:bg-slate-300/70 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:bg-slate-700";
  }
  switch (l) {
    case "PRE_MATCH":
      return "bg-indigo-600 text-white border border-indigo-700 dark:bg-indigo-500 dark:text-slate-950 dark:border-indigo-400";
    case "LIVE":
      return "bg-emerald-600 text-white border border-emerald-700 dark:bg-emerald-500 dark:text-slate-950 dark:border-emerald-400";
    case "HALFTIME":
      return "bg-amber-600 text-white border border-amber-700 dark:bg-amber-500 dark:text-slate-950 dark:border-amber-400";
    case "AWAITING":
      return "bg-amber-700 text-white border border-amber-800 dark:bg-amber-500 dark:text-slate-950 dark:border-amber-400";
    case "SETTLED":
      return "bg-emerald-700 text-white border border-emerald-800 dark:bg-emerald-500 dark:text-slate-950 dark:border-emerald-400";
    case "GRADED":
      return "bg-sky-600 text-white border border-sky-700 dark:bg-sky-500 dark:text-slate-950 dark:border-sky-400";
  }
}

function getLaneLabelBadge(l: LiveLane): string {
  switch (l) {
    case "PRE_MATCH":
      return "text-indigo-700 bg-indigo-50 border-indigo-200 dark:text-indigo-300 dark:bg-indigo-950/70 dark:border-indigo-800";
    case "LIVE":
      return "text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/70 dark:border-emerald-800";
    case "HALFTIME":
      return "text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-950/70 dark:border-amber-800";
    case "AWAITING":
      return "text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-950/70 dark:border-amber-800";
    case "SETTLED":
      return "text-emerald-800 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/70 dark:border-emerald-800";
    case "GRADED":
      return "text-sky-700 bg-sky-50 border-sky-200 dark:text-sky-300 dark:bg-sky-950/70 dark:border-sky-800";
  }
}

function GreenSignalBars() {
  return (
    <span className="inline-flex items-end gap-[1.5px] h-2.5 px-1 py-0.5 rounded bg-emerald-50 border border-emerald-200 dark:bg-emerald-950/70 dark:border-emerald-800 align-middle" title="Live feed active">
      <span className="w-[2px] h-1 rounded-[0.5px] bg-emerald-600 dark:bg-emerald-400" />
      <span className="w-[2px] h-1.5 rounded-[0.5px] bg-emerald-600 dark:bg-emerald-400" />
      <span className="w-[2px] h-2 rounded-[0.5px] bg-emerald-600 dark:bg-emerald-400 animate-pulse" />
    </span>
  );
}

function SportSymbol({ sport }: { sport: string }) {
  const s = String(sport || "").toUpperCase();
  const icon =
    s.includes("FOOTBALL") || s.includes("SOCCER") ? "\u26bd" :
    s.includes("CRICKET") ? "\🏏" :
    s.includes("TENNIS") ? "\🎾" :
    s.includes("BASKETBALL") ? "\🏀" :
    s.includes("VOLLEYBALL") ? "\🏐" :
    s.includes("BADMINTON") ? "\🏸" :
    s.includes("TABLE") ? "\🏓" :
    s.includes("HOCKEY") ? "\🏒" : "\U0001f310";
  return <span className="text-sm leading-none inline-block align-middle" aria-hidden="true">{icon}</span>;
}

function getAutoPillStyle(l: LiveLane, sec: number, active: boolean): string {
  if (sec === 0) {
    return active
      ? "bg-rose-500 text-white border border-rose-600 dark:bg-rose-500 dark:text-slate-950 dark:border-rose-400"
      : "bg-rose-100/90 text-rose-700 border border-rose-200 hover:bg-rose-200/80 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800/80 dark:hover:bg-rose-900/80";
  }
  if (!active) {
    return "bg-slate-200/80 text-slate-700 border border-slate-300/80 hover:bg-slate-300/70 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:bg-slate-700";
  }
  return getLanePillStyle(l, true);
}

function getLaneTabSurface(l: LiveLane, active: boolean): string {
  if (!active) {
    return "bg-white text-slate-700 border border-slate-300/90 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 dark:hover:bg-slate-700";
  }
  switch (l) {
    case "PRE_MATCH":
      return "bg-indigo-600 text-white border border-indigo-700 dark:bg-indigo-500 dark:text-slate-950 dark:border-indigo-400";
    case "LIVE":
      return "bg-emerald-600 text-white border border-emerald-700 dark:bg-emerald-500 dark:text-slate-950 dark:border-emerald-400";
    case "HALFTIME":
      return "bg-amber-600 text-white border border-amber-700 dark:bg-amber-500 dark:text-slate-950 dark:border-amber-400";
    case "AWAITING":
      return "bg-amber-700 text-white border border-amber-800 dark:bg-amber-500 dark:text-slate-950 dark:border-amber-400";
    case "SETTLED":
      return "bg-emerald-700 text-white border border-emerald-800 dark:bg-emerald-500 dark:text-slate-950 dark:border-emerald-400";
    case "GRADED":
      return "bg-sky-600 text-white border border-sky-700 dark:bg-sky-500 dark:text-slate-950 dark:border-sky-400";
  }
}

function GameRow({ game, insight, open, onToggle }: { game: LiveGame; insight?: MatchMarketInsight; open: boolean; onToggle: () => void }) {
  const live = game.lane === "LIVE" || game.lane === "HALFTIME";
  const f = freshness(game.lastOddsAgeSec);
  return (
    <div className="border-t border-slate-500 dark:border-slate-600">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full text-left flex flex-wrap md:flex-nowrap items-center gap-2 px-3 py-1 hover:bg-[#f8fafc] cursor-pointer"
      >
        <div className="w-14 shrink-0 flex flex-col items-center justify-center">
          {game.lane === "LIVE" && (<span className="inline-flex items-center gap-1"><GreenSignalBars /><span className="text-[9px] font-mono font-extrabold tracking-wider text-emerald-700 dark:text-emerald-400">LIVE</span></span>)}
          {game.lane === "HALFTIME" && <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[9px] font-bold tracking-wide">HALF-TIME</span>}
          {game.lane === "AWAITING" && <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[9px] font-bold tracking-wide animate-pulse">AWAITING</span>}
          {game.lane === "SETTLED" && <span className="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-[9px] font-bold tracking-wide">SETTLED</span>}
          {game.lane === "GRADED" && <span className="px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-900 text-[9px] font-bold tracking-wide">GRADED</span>}
          {game.clock && !["LIVE", "AWAITING", "HALFTIME", "HALF-TIME", "SETTLED", "GRADED"].includes(String(game.clock).toUpperCase()) && (<div className="text-[9.5px] font-mono text-neutral-600 dark:text-slate-400 mt-0.5">{game.clock}</div>)}
        </div>
        <div className="w-16 shrink-0 flex flex-col items-center justify-center text-center leading-tight tabular-nums">
          {game.score && game.score.includes("(") ? (
            <>
              <span className="text-[11px] font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                {game.score.split("(")[0].trim()}
              </span>
              <span className="text-[9px] font-mono font-medium text-neutral-500 dark:text-slate-400 whitespace-nowrap">
                ({game.score.split("(")[1]}
              </span>
            </>
          ) : (
            <span className="text-[11px] font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
              {game.score ?? "– : –"}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1 flex items-center gap-2">
          <div className="shrink-0 flex items-center justify-center">
            <SportSymbol sport={game.sport} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[9.5px] font-mono text-neutral-500 dark:text-slate-400 truncate leading-tight">
              {game.league ? (<>{game.league} <span className="font-black text-xs leading-none text-emerald-600 dark:text-emerald-400 mx-0.5">&bull;</span> </>) : ""}{game.markets.length} markets
              {game.source === "ODDS_ONLY" && live ? " · score source has no match" : ""}
              {game.source === "SCORE_ONLY" ? " · no odds from the odds source" : ""}
            </div>
            <div className="text-[11px] font-extrabold truncate leading-tight mt-0.5 text-slate-900 dark:text-slate-100">{game.home} vs {game.away}</div>
            {(insight?.cricketLifecycle || insight?.historicalWinPct) && (
              <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[9px] font-mono">
                {insight.cricketLifecycle && (
                  <span className="px-1.5 py-0.2 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border border-amber-300/70">
                    PRE {insight.cricketLifecycle.prematch?.side_a ?? "--"} | TOSS {insight.cricketLifecycle.after_toss?.side_a ?? "WAIT"} | 1INN {insight.cricketLifecycle.after_1st_inn?.side_a ?? "WAIT"}
                  </span>
                )}
                {insight.historicalWinPct && (
                  <span className="px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border border-emerald-300/70 font-bold">
                    HIST {insight.historicalWinPct.win_pct}% ({insight.historicalWinPct.wins}/{insight.historicalWinPct.total})
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
        {live && (
          <div className="flex items-center gap-2 shrink-0 ml-auto">
            {game.mover ? (
              <>
                <div className="w-36 shrink-0 text-[11px] font-mono hidden lg:block leading-tight">
                  <div className="font-bold text-neutral-900 dark:text-slate-100 truncate">{game.mover.label}</div>
                  <MoveText m={game.mover} />
                </div>
                <div className="hidden xl:block shrink-0"><Spark values={game.mover?.spark ?? []} down={(game.mover?.movePct ?? 0) < 0} /></div>
              </>
            ) : (
              <span className="text-[10.5px] font-mono whitespace-nowrap shrink-0 text-neutral-400 dark:text-slate-500 hidden sm:inline">no big move</span>
            )}
            <div className="w-auto shrink-0 hidden md:block"><PatternBadge m={game.bestPattern} /></div>
            <span className={`px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-bold whitespace-nowrap shrink-0 leading-none ${f.cls}`} title="Age of the newest odds tick">
              {f.label}
            </span>
          </div>
        )}
        {game.lane === "AWAITING" && (
          <span className="ml-auto pl-3 inline-flex items-center gap-2 text-[10px] font-mono text-amber-900 whitespace-nowrap shrink-0 tabular-nums"><span className="w-32 text-left shrink-0">last odds {ageText(game.lastOddsAgeSec)} ago</span><span className="w-44 text-left shrink-0">&middot; waiting for the final result</span></span>
        )}
        {(game.lane === "SETTLED" || game.lane === "GRADED") && (
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${game.learned ? "bg-sky-100 text-sky-900" : "bg-neutral-100 text-neutral-700"}`}>
              {game.learned ? "Graded & learned" : "Not learned yet"}
            </span>
          )}
      </button>
      {open && live && <Ladder game={game} />}
      {open && (game.lane === "SETTLED" || game.lane === "GRADED") && (
        <div className="px-4 pb-3 bg-[#f8fafc] border-t border-[#e5e9ef] flex flex-wrap gap-1.5 pt-3">
          {(game.settledMarkets ?? []).length === 0 && <span className="text-xs text-neutral-600">No stored live markets for this game.</span>}
          {(game.settledMarkets ?? []).map((m) => (
            <span
              key={m.label}
              className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-bold ${
                m.won === true ? "bg-emerald-100 text-emerald-900" : m.won === false ? "bg-rose-100 text-rose-900" : "bg-neutral-100 text-neutral-700"
              }`}
            >
              {m.label} @ {Number(m.odds).toFixed(2)} {m.won === true ? "✓ won" : m.won === false ? "✗ lost" : "push"}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function LiveFeedBoard({
  model,
  scoresLoaded,
  patternRows,
  learnedMatches,
  loading = false,
  marketInsightsByMatch = {},
}: {
  model: LiveFeedModel;
  scoresLoaded: number;
  patternRows: number;
  learnedMatches: number;
  loading?: boolean;
  marketInsightsByMatch?: Record<string, MatchMarketInsight>;
}) {
  const [lane, setLane] = useState<LiveLane>("LIVE");
  const [sport, setSport] = useState<string>("ALL");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [expandAll, setExpandAll] = useState<boolean>(false);
  const [showAllGames, setShowAllGames] = useState<boolean>(true);
  const [windowFilter, setWindowFilter] = useState<"ALL" | "30M" | "1H" | "2H" | "3H" | "6H" | "12H">("ALL");
  const [refreshSec, setRefreshSec] = useState<number>(60);
  React.useEffect(() => {
    if (!refreshSec || refreshSec <= 0) return;
    const id = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      window.dispatchEvent(new CustomEvent("ovrline:live-feed-tick"));
    }, refreshSec * 1000);
    return () => window.clearInterval(id);
  }, [refreshSec]);

  const isHiddenSport = (sp: string, textBlob = "") => {
    const u = String(sp || "").toUpperCase().trim();
    if (!u || u === "OTHER" || u === "OTHERS") return true;
    const blob = `${u} ${textBlob.toUpperCase()}`;
    return /(ESPORTS?|E-SPORTS?|E-SOCCER|ESOCCER|E-BASKETBALL|EBASKETBALL|E-TENNIS|ETENNIS|E-HOCKEY|EHOCKEY|CYBER|CS2|CS:GO|COUNTER-STRIKE|DOTA\s*2?|LEAGUE OF LEGENDS|VALORANT|OVERWATCH|ROCKET LEAGUE|CALL OF DUTY|FIFA|EA SPORTS FC|NBA\s*2K)/.test(blob);
  };

  const sportCounts = useMemo(() => {
    const baseSports = [
      "CRICKET",
      "FOOTBALL",
      "TENNIS",
      "BASKETBALL",
      "VOLLEYBALL",
      "BADMINTON",
      "TABLE_TENNIS",
      "ICE_HOCKEY",
    ];
    const c: Record<string, number> = {};
    for (const sp of baseSports) c[sp] = 0;
    for (const g of model.games) {
      if (g.lane !== lane) continue;
      if (isHiddenSport(g.sport, `${g.league ?? ""} ${g.home ?? ""} ${g.away ?? ""}`)) continue;
      const key = String(g.sport || "").toUpperCase().replace(/\s+/g, "_");
      c[key] = (c[key] ?? 0) + 1;
    }
    return Object.fromEntries(Object.entries(c).sort((a, b) => b[1] - a[1]));
  }, [model.games, lane]);

  const windowMaxSec = useMemo(() => {
    switch (windowFilter) {
      case "30M": return 30 * 60;
      case "1H": return 60 * 60;
      case "2H": return 2 * 3600;
      case "3H": return 3 * 3600;
      case "6H": return 6 * 3600;
      case "12H": return 12 * 3600;
      default: return null;
    }
  }, [windowFilter]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const seen = new Set<string>();
    return model.games.filter((g) => {
      if (g.lane !== lane) return false;
      if (isHiddenSport(g.sport, `${g.league ?? ""} ${g.home ?? ""} ${g.away ?? ""}`)) return false;
      if (sport !== "ALL" && g.sport !== sport) return false;
      if (windowMaxSec !== null && typeof g.lastOddsAgeSec === "number" && Number.isFinite(g.lastOddsAgeSec) && g.lastOddsAgeSec > windowMaxSec) {
        return false;
      }
      const h = String(g.home || "").trim();
      const a = String(g.away || "").trim();
      const lg = String(g.league || "").trim();
      if (!h && !a && !lg) return false;
      const dedupKey = `${g.lane}|${g.sport}|${h.toLowerCase()}|${a.toLowerCase()}|${lg.toLowerCase()}`;
      if (seen.has(dedupKey)) return false;
      seen.add(dedupKey);
      if (!q) return true;
      return `${h} ${a} ${lg}`.toLowerCase().includes(q);
    });
  }, [model.games, lane, sport, windowFilter, windowMaxSec, query]);

  const settlementStats = useMemo(() => {
    let won = 0;
    let lost = 0;
    let push = 0;
    let netUnits = 0;
    for (const g of model.games) {
      for (const m of g.settledMarkets ?? []) {
        if (m.won === true) {
          won += 1;
          netUnits += Math.max(0, Number(m.odds || 1) - 1);
        } else if (m.won === false) {
          lost += 1;
          netUnits -= 1;
        } else {
          push += 1;
        }
      }
    }
    const decided = won + lost;
    const hitRate = decided > 0 ? ((won / decided) * 100).toFixed(1) : "0.0";
    return { won, lost, push, decided, hitRate, netUnits };
  }, [model.games]);

  const alerts = useMemo(() => {
    const out: { tag: string; cls: string; text: string; key: string }[] = [];
    for (const g of model.games) {
      if (g.lane !== "LIVE" && g.lane !== "HALFTIME") continue;
      for (const m of g.markets) {
        if ((m.movePct ?? 0) <= -2) {
          out.push({ tag: "STEAM", cls: "bg-emerald-100 text-emerald-900", text: `${g.home} vs ${g.away}: ${m.label} ${m.movePct?.toFixed(1)}%`, key: `${g.id}-${m.key}` });
        }
      }
      if (g.source === "ODDS_ONLY") out.push({ tag: "NO SCORE", cls: "bg-amber-100 text-amber-900", text: `${g.home} vs ${g.away}: odds arriving, score source has no match`, key: `${g.id}-ns` });
      if (g.source === "SCORE_ONLY") out.push({ tag: "NO ODDS", cls: "bg-amber-100 text-amber-900", text: `${g.home} vs ${g.away}: live but no odds recorded`, key: `${g.id}-no` });
    }
    return out.slice(0, 8);
  }, [model.games]);

  const fresh = freshness(model.oddsAgeSec);
  const funnel = [
    { label: "Live", n: model.counts.LIVE, bar: "bg-rose-700" },
    { label: "Awaiting result", n: model.counts.AWAITING, bar: "bg-amber-500" },
    { label: "Settled", n: model.counts.SETTLED, bar: "bg-emerald-600" },
    { label: "Learned", n: model.games.filter((g) => g.learned).length, bar: "bg-sky-700" },
  ];
  const maxN = Math.max(1, ...funnel.map((f) => f.n));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[235px_minmax(0,1fr)_265px] 2xl:grid-cols-[270px_minmax(0,1fr)_300px] gap-3 items-start font-sans">
      {/* left: filters + sources */}
      <div className="space-y-3">
        <div className="rounded-2xl bg-white border border-[#cbd5e1] p-4 space-y-3">
          <div className="min-w-0 flex items-center justify-between">
            <span className="inline-flex items-center gap-2">
              <b className="text-sm font-extrabold tracking-wide">LIVE FEED</b>
              <span
                title={loading || refreshSec > 0 ? "Fetching live telemetry" : "Live feed ready"}
                className={`inline-block w-2 h-2 rounded-full bg-emerald-500 ${loading || (model.counts.LIVE) > 0 ? "animate-ping" : "animate-pulse"}`}
              />
            </span>
            <span className="text-xs font-mono font-semibold text-emerald-700">{model.counts.LIVE} live</span>
          </div>
                              <div className="space-y-1.5">
            <button
              type="button"
              aria-pressed={sport === "ALL"}
              onClick={() => setSport("ALL")}
              className={`w-full px-3 py-2 rounded-full border text-xs font-bold flex items-center justify-between transition cursor-pointer ${
                sport === "ALL"
                  ? "bg-emerald-600 text-white border-emerald-400 shadow-2xs"
                  : "bg-slate-800/95 text-slate-100 border-slate-600 hover:bg-slate-700"
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <span>🌐</span>
                <span>All Sports</span>
              </span>
              <span className="font-mono font-semibold opacity-90">({shownCount(sportCounts)})</span>
            </button>
            <div className="grid grid-cols-1 gap-1.5">
              {Object.entries(sportCounts).map(([s, n]) => {
                const meta = getSportMeta(s);
                const selected = sport === s;
                return (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSport(s)}
                    className={`w-full px-3 py-1.5 rounded-full border text-xs font-bold flex items-center justify-between gap-2 transition cursor-pointer ${
                      selected
                        ? "bg-emerald-600 text-white border-emerald-400 shadow-2xs"
                        : `bg-slate-800/90 text-slate-100 ${meta.badge} hover:bg-slate-700/90`
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <span>{meta.icon}</span>
                      <span>{pretty(s)}</span>
                    </span>
                    <span className="font-mono text-[11px] font-semibold opacity-85">({n})</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="text-[11px] text-neutral-600">Over/Under (totals) markets only, all sports. Sports with no games in this lane are hidden.</div>
          <label className="block">
            <span className="sr-only">Search team or league</span>
            <input id="livefeed-query" name="query" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search team or league" className="w-full min-h-[44px] rounded-xl border border-[#cbd5e1] bg-white px-3 text-sm" />
          </label>
        </div>

        <div className="rounded-2xl bg-white border border-[#cbd5e1] p-4 space-y-2.5">
          <div className="text-[11px] font-extrabold tracking-wide text-neutral-600">DATA SOURCES</div>
          <div className="min-w-0 flex items-center justify-between text-sm">
            <span>Odds feed</span>
            <span className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-bold ${fresh.cls}`}>● {fresh.label}</span>
          </div>
          <div className="min-w-0 flex items-center justify-between text-sm">
            <span>Score feed</span>
            <span className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-bold ${scoresLoaded > 0 ? "bg-emerald-50 text-emerald-800 border-emerald-300" : "bg-amber-50 text-amber-900 border-amber-300"}`}>
              ● {scoresLoaded} games
            </span>
          </div>
          {model.counts.oddsOnly > 0 && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-950">
              {model.counts.oddsOnly} live game(s) have odds but no match in the score feed, so score and clock are missing for them. Check team-name matching.
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white border border-[#cbd5e1] p-4 space-y-2">
          <div className="text-[11px] font-extrabold tracking-wide text-neutral-600">LIVE LEARNING</div>
          <div className="grid grid-cols-2 gap-2 font-mono">
            <div className="rounded-lg bg-[#f1f4f8] p-2.5"><div className="text-[11px] text-neutral-600">States stored</div><b className="text-lg">{patternRows}</b></div>
            <div className="rounded-lg bg-[#f1f4f8] p-2.5"><div className="text-[11px] text-neutral-600">Learned games</div><b className="text-lg">{learnedMatches}</b></div>
          </div>
          {patternRows === 0 && <div className="text-[11px] text-neutral-600">Nothing learned yet. Run the live learning SQL and schedule it every 10 minutes.</div>}
        </div>
      </div>

      {/* centre: lanes */}
      <div className="min-w-0 rounded-2xl bg-white border border-[#cbd5e1] overflow-hidden">
        <div className="flex flex-wrap xl:flex-nowrap items-center gap-1 px-2 py-1 bg-white dark:bg-slate-950 whitespace-nowrap overflow-x-auto">
          {LANES.map((l) => (
            <button
              key={l.key}
              type="button"
              aria-pressed={lane === l.key}
              onClick={() => { setLane(l.key); setSport("ALL"); setOpenId(null); setExpandAll(false); }}
              className={`h-5 px-1.5 rounded text-[10px] font-bold inline-flex items-center gap-1 transition cursor-pointer shrink-0 ${getLaneTabSurface(l.key, lane === l.key)}`}
            >
              {l.key === "LIVE" && <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />}
              {l.label} <span className="font-mono">{model.counts[l.key]}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-1 px-2 py-1 whitespace-nowrap bg-slate-50/70 dark:bg-slate-900/60 border-y border-[#e5e9ef] dark:border-slate-800 overflow-x-auto">
          <div className="flex flex-wrap items-center gap-1">
            <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-extrabold uppercase tracking-wider mr-0.5 ${getLaneLabelBadge(lane)}`}>WINDOW:</span>
            {([
              { id: "ALL", label: "All" },
              { id: "30M", label: "30mins" },
              { id: "1H", label: "1hr" },
              { id: "2H", label: "2hrs" },
              { id: "3H", label: "3hrs" },
              { id: "6H", label: "6hrs" },
              { id: "12H", label: "12hrs" },
            ] as const).map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setWindowFilter(w.id)}
                className={`h-6 px-2.5 rounded-md text-[11px] font-semibold transition cursor-pointer ${windowFilter === w.id ? "bg-indigo-700 text-white" : "bg-slate-200/80 text-slate-700 border border-slate-300/80 hover:bg-slate-300/70 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:bg-slate-700"}`}
              >
                {w.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (showAllGames) {
                  setShowAllGames(false);
                } else {
                  setSport("ALL");
                  setWindowFilter("ALL");
                  setQuery("");
                  setShowAllGames(true);
                }
              }}
              aria-pressed={showAllGames}
              className={`h-6 px-2.5 rounded-md text-[11px] font-bold transition cursor-pointer border ${
                showAllGames
                  ? "bg-emerald-600 text-white border-emerald-700 shadow-2xs"
                  : "bg-rose-100 text-rose-800 border-rose-300 hover:bg-rose-200/80 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-800"
              }`}
              title="Show or hide all games across all sports"
            >
              {showAllGames ? `Hide All (${shown.length})` : `Show All (${shown.length})`}
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !expandAll;
                setExpandAll(next);
                if (!next) setOpenId(null);
              }}
              className={`h-6 px-2.5 rounded-md text-[11px] font-bold transition cursor-pointer border ${
                expandAll
                  ? "bg-indigo-700 text-white border-indigo-800 shadow-2xs"
                  : "bg-slate-200/80 text-slate-800 border-slate-300 hover:bg-slate-300/70 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700"
              }`}
              title="Expand or collapse market ladders for all visible games"
            >
              {expandAll ? "Collapse All" : "Expand All"}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-extrabold uppercase tracking-wider mr-0.5 ${getLaneLabelBadge(lane)}`}>AUTO:</span>
            {[0, 15, 30, 60].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setRefreshSec(s)}
                className={`h-6 px-2 rounded-md text-[11px] font-mono font-semibold transition cursor-pointer ${s === 0 ? (refreshSec === 0 ? "bg-rose-600 text-white border border-rose-700 dark:bg-rose-500 dark:text-slate-950 dark:border-rose-400" : "bg-rose-100/90 text-rose-700 border border-rose-200 hover:bg-rose-200/80 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800/80 dark:hover:bg-rose-900/80") : (refreshSec === s ? "bg-emerald-700 text-white border border-emerald-800 dark:bg-emerald-500 dark:text-slate-950 dark:border-emerald-400" : "bg-slate-200/80 text-slate-700 border border-slate-300/80 hover:bg-slate-300/70 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:bg-slate-700")}`}
              >
                {s === 0 ? "OFF" : `${s}s`}
              </button>
            ))}
          </div>
        </div>
        {loading && model.games.length === 0 ? (
          <div className="p-6 space-y-2">{[1, 2, 3].map((n) => <div key={n} className="h-14 rounded-xl bg-neutral-100 animate-pulse" />)}</div>
        ) : !showAllGames ? (<div className="p-6 text-center text-xs font-mono text-neutral-600 border-t border-[#e5e9ef]">All games hidden ({shown.length} available). Click <b>Show All ({shown.length})</b> above to display.</div>) : shown.length > 0 ? (
          shown.map((g) => <GameRow key={`${g.lane}-${g.id}`} game={g} open={expandAll || openId === g.id} onToggle={() => { if (expandAll) { setExpandAll(false); setOpenId(null); } else { setOpenId(openId === g.id ? null : g.id); } }} />)
        ) : (
          <div className="p-8 text-center text-sm text-neutral-700 border-t border-[#e5e9ef]">
            {lane === "LIVE"
              ? "No games are live right now. The odds feed shows fresh ticks only for games in play."
              : lane === "AWAITING"
              ? "No finished games are waiting for a result."
              : lane === "PRE_MATCH"
              ? "No pre-match games in this window right now."
              : lane === "SETTLED"
              ? "No settled games with stored live odds yet."
              : lane === "GRADED"
              ? "No graded games yet."
              : "No games at half-time."}
          </div>
        )}
        {(lane === "SETTLED" || lane === "GRADED" || lane === "AWAITING") && (
          <div className="px-4 py-2.5 bg-[#f8fafc] border-t border-[#e5e9ef] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-sans font-extrabold uppercase tracking-wider text-neutral-600">Settlement Intel:</span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 font-bold">{settlementStats.won}W</span>
              <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-900 font-bold">{settlementStats.lost}L</span>
              {settlementStats.push > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-neutral-200 text-neutral-800 font-bold">{settlementStats.push}P</span>
              )}
              <span className="text-neutral-700">Hit: <b>{settlementStats.hitRate}%</b></span>
              <span className={settlementStats.netUnits >= 0 ? "text-emerald-700 font-bold" : "text-rose-700 font-bold"}>
                Net: {settlementStats.netUnits >= 0 ? "+" : ""}{settlementStats.netUnits.toFixed(2)}u
              </span>
            </div>
            <span className="font-sans text-neutral-600">
              {lane === "AWAITING"
                ? "Matches awaiting FT score reconciliation or market grading."
                : "Winning and losing live markets are saved after the result and feed live learning."}
            </span>
          </div>
        )}
      </div>

      {/* right: lifecycle + alerts */}
      <div className="space-y-3 lg:col-span-2 xl:col-span-1">
        <div className="rounded-2xl bg-white border border-[#cbd5e1] p-4 space-y-2.5">
          <div className="text-[11px] font-extrabold tracking-wide text-neutral-600">MATCH LIFECYCLE</div>
          {funnel.map((f) => (
            <div key={f.label}>
              <div className="flex justify-between text-sm"><span>{f.label}</span><b className="font-mono">{f.n}</b></div>
              <div className="h-2 rounded bg-neutral-200"><div className={`h-2 rounded ${f.bar}`} style={{ width: `${Math.max(3, (f.n / maxN) * 100)}%` }} /></div>
            </div>
          ))}
        </div>
        <div className="rounded-2xl bg-white border border-[#cbd5e1] p-4">
          <div className="text-[11px] font-extrabold tracking-wide text-neutral-600 mb-1">LIVE ALERTS</div>
          {alerts.length === 0 && <div className="text-xs text-neutral-600 py-2">No alerts right now.</div>}
          {alerts.map((a) => (
            <div key={a.key} className="flex items-start gap-2 py-2 border-t border-[#e5e9ef] first:border-t-0">
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${a.cls}`}>{a.tag}</span>
              <span className="text-xs text-neutral-800">{a.text}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function shownCount(c: Record<string, number>): number {
  return Object.values(c).reduce((a, b) => a + b, 0);
}
