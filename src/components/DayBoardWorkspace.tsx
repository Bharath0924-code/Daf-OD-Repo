"use client";

import { DAFABET_SPORT_MARKETS, canonicalDafabetSport } from "@/lib/dafabetMarketNormalizer";

import React, { useCallback, useEffect, useState } from "react";
import type { BuiltAccumulator } from "@/lib/accumulatorEngine";
import type { TickerNotification } from "@/app/api/day-board/route";
import { SlipJotSelection, SportTabsBar } from "./SportTabsBar";
import { LiveFeedPanel } from "./LiveFeedPanel";
import { InPlayWorkspace } from "./InPlayWorkspace";

interface DayBoardPick {
  matchId: string;
  sport: string;
  league: string;
  fixture: string;
  kickoffAt: string;
  status: string;
  matchClock: string | null;
  scoreSnapshot: string;
  marketKey: string;
  selection: string;
  line: number | null;
  preMatchOdds: number | null;
  liveOdds: number;
  driftPct: number;
  dbWinRate: number | null;
  modelWinProb: number;
  winningProbPct?: number;
  winningChancesPct?: number;
  winningRatio: number;
  edgePct: number;
  tier: "Strong" | "Value" | "Hold" | "Avoid";
  signalReason: string;
}

interface DayBoardWorkspaceProps {
  onJotToSlip: (pick: SlipJotSelection) => void;
  onJotBatchToSlip?: (picks: SlipJotSelection[]) => void;
}

const TIME_WINDOWS = ["3H", "6H", "12H", "24H"] as const;
const ACCA_ODDS_PRESETS = [5, 10, 25, 100, 1000] as const;


function __dedupedPrimaryMarketPicks<T extends Record<string, any>>(items: T[]): T[] {
  const bestByMatchAndMarket = new Map<string, T>();
  for (const item of items) {
    const matchId = String(item.matchId ?? item.match_id ?? item.id ?? "");
    const market = String(item.marketKey ?? item.market_key ?? item.marketType ?? item.market ?? "DEFAULT").toUpperCase();
    const isTotal = /TOTAL|OVER_UNDER|GOALS|POINTS|RUNS|GAMES|SETS/.test(market);
    const key = isTotal ? `${matchId}::${market}` : `${matchId}::${market}::${String(item.selection ?? item.outcomeName ?? "")}`;
    const prev = bestByMatchAndMarket.get(key);
    if (!prev) {
      bestByMatchAndMarket.set(key, item);
    } else {
      const prevOddsDiff = Math.abs(Number(prev.odds ?? prev.liveOdds ?? 2) - 1.92);
      const currOddsDiff = Math.abs(Number(item.odds ?? item.liveOdds ?? 2) - 1.92);
      const prevEv = Number(prev.ev ?? prev.evPct ?? -999);
      const currEv = Number(item.ev ?? item.evPct ?? -999);
      if (currEv > prevEv + 0.01 || (Math.abs(currEv - prevEv) <= 0.01 && currOddsDiff < prevOddsDiff)) {
        bestByMatchAndMarket.set(key, item);
      }
    }
  }
  return Array.from(bestByMatchAndMarket.values());
}

export function DayBoardWorkspace({ onJotToSlip, onJotBatchToSlip }: DayBoardWorkspaceProps) {
  const [selectedSport, setSelectedSport] = useState<string>("all");
  const [selectedWindow, setSelectedWindow] = useState<string>("12H");
  const [targetOdds, setTargetOdds] = useState<number>(10);
  const [customOddsInput, setCustomOddsInput] = useState<string>("10");
  const [tickerPaused, setTickerPaused] = useState<boolean>(false);
  const [activeRow4Tab, setActiveRow4Tab] = useState<"GRID" | "ACCA" | "DB_EDGE" | "LIVE_FEED" | "IN_PLAY" | "IMPROVEMENTS">("GRID");

  const [tickerItems, setTickerItems] = useState<TickerNotification[]>([]);
  const [accuratePicks, setAccuratePicks] = useState<DayBoardPick[]>([]);
  const [preMatchAcca, setPreMatchAcca] = useState<BuiltAccumulator | null>(null);
  const [calibrationStats, setCalibrationStats] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const fetchDayBoard = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/day-board?sport=${encodeURIComponent(selectedSport)}&window=${encodeURIComponent(
          selectedWindow
        )}&targetOdds=${encodeURIComponent(String(targetOdds))}`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const data = await res.json();
      setTickerItems(data.tickerItems ?? []);
      setAccuratePicks(data.accuratePicks ?? []);
      setPreMatchAcca(data.preMatchAcca ?? null);
      setCalibrationStats(data.calibrationStats ?? []);
    } finally {
      clearTimeout(timer);
      setLoading(false);
    }
  }, [selectedSport, selectedWindow, targetOdds]);

  useEffect(() => {
    setLoading(true);
    void fetchDayBoard();
    const timer = setInterval(() => void fetchDayBoard(), 10000);
    return () => clearInterval(timer);
  }, [fetchDayBoard]);

  const countsBySport = React.useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of accuratePicks) {
      const k = p.sport.toLowerCase();
      map[k] = (map[k] ?? 0) + 1;
    }
    return map;
  }, [accuratePicks]);

  const handleJotAcca = () => {
    if (!preMatchAcca || preMatchAcca.legs.length === 0) return;
    const mapped: SlipJotSelection[] = preMatchAcca.legs.map((leg) => ({
      matchId: leg.matchId,
      sport: leg.sport,
      league: leg.league,
      fixture: leg.fixture,
      sourceService: "live-feed",
      marketKey: leg.marketKey,
      selection: leg.selection,
      line: leg.line,
      liveOdds: leg.odds,
      preMatchOdds: leg.preMatchOdds,
      driftPct: 0,
      dbWinRate: null,
      modelWinProb: leg.modelWinProb,
      winningRatio: leg.odds,
      edgePct: leg.edgePct,
      tier: leg.tier,
      matchClock: leg.matchClock,
      scoreSnapshot: leg.scoreSnapshot,
    }));

    if (onJotBatchToSlip) {
      onJotBatchToSlip(mapped);
    } else if (mapped[0]) {
      onJotToSlip(mapped[0]);
    }
  };

  return (
    <section className="rounded-xl border border-indigo-200 bg-white shadow-xs overflow-hidden">

      {/* ROW 1: Single-Line Live Passing Updates & Notifications */}
      <div className="mb-2.5 overflow-hidden rounded-xl border border-slate-200 bg-slate-900 text-slate-100 px-3 py-1.5 flex items-center gap-2.5">
        <span className="shrink-0 inline-flex items-center gap-1.5 rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
          Live Updates
        </span>
        <div className="overflow-hidden whitespace-nowrap flex-1 text-xs">
          <div className="ovrline-marquee gap-8">
            {[
              ...(accuratePicks.slice(0, 8).map((item: any, idx: number) =>
                `[${String(item?.sport || "SPORT").toUpperCase()}] ${item?.homeTeam || item?.home_team || "Home"} vs ${item?.awayTeam || item?.away_team || "Away"} • ${item?.marketKey || item?.market_key || "Market"} ${item?.selection || ""} @ ${Number(item?.odds || 0).toFixed(2)} (${String(item?.status || "PRE")})`
              )),
              "Pre-match & live odds synced across 3H / 6H / 12H / 24H windows",
              "Select a sport in Row 2 to filter high-accuracy picks across all markets",
            ].concat(
              ...(accuratePicks.slice(0, 8).map((item: any) =>
                `[${String(item?.sport || "SPORT").toUpperCase()}] ${item?.homeTeam || item?.home_team || "Home"} vs ${item?.awayTeam || item?.away_team || "Away"} • ${item?.marketKey || item?.market_key || "Market"} ${item?.selection || ""} @ ${Number(item?.odds || 0).toFixed(2)} (${String(item?.status || "PRE")})`
              )),
              ["Pre-match & live odds synced across 3H / 6H / 12H / 24H windows", "Select a sport in Row 2 to filter high-accuracy picks across all markets"]
            ).map((msg: string, i: number) => (
              <span key={i} className="inline-block mr-8 text-slate-200">
                {msg}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* ROW 1: Single-Line Moving Live Updates & Notification Ticker          */}
      {/* ===================================================================== */}
      <div className="flex items-center gap-2 px-3 py-2 bg-slate-900 text-white border-b border-slate-800 overflow-hidden">
        <span className="shrink-0 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-indigo-600 text-[10px] font-bold uppercase tracking-wider">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
          DAY BOARD LIVE
        </span>

        <div
          className="relative flex-1 overflow-hidden whitespace-nowrap"
          onMouseEnter={() => setTickerPaused(true)}
          onMouseLeave={() => setTickerPaused(false)}
        >
          <div
            className="inline-flex items-center gap-8 text-xs"
            style={{
              animation: tickerItems.length > 0 ? "ovrlineMarquee 32s linear infinite" : "none",
              animationPlayState: tickerPaused ? "paused" : "running",
            }}
          >
            {tickerItems.length === 0 ? (
              <span className="text-slate-300">
                Monitoring Dafabet pre-match &amp; live odds + SofaScore/ESPN results across all sports...
              </span>
            ) : (
              [...tickerItems, ...tickerItems].map((item, idx) => (
                <span key={`${item.id}-${idx}`} className="inline-flex items-center gap-1.5">
                  <span
                    className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                      item.tag === "SETTLED"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : item.tag === "DRIFT"
                        ? "bg-amber-500/20 text-amber-300"
                        : "bg-sky-500/20 text-sky-300"
                    }`}
                  >
                    {item.tag}
                  </span>
                  <span className="text-slate-100">{item.text}</span>
                </span>
              ))
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setTickerPaused((p) => !p)}
          className="shrink-0 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300"
        >
          {tickerPaused ? "Play" : "Pause"}
        </button>
      </div>

      <style jsx>{`
        @keyframes ovrlineMarquee {
          0% {
            transform: translateX(0%);
          }
          100% {
            transform: translateX(-50%);
          }
        }
      `}</style>

      <div className="p-4 space-y-3.5">
        {/* =================================================================== */}
        {/* ROW 2: Independent Sport Tabs Bar (All, Football, Cricket, etc.)    */}
        {/* =================================================================== */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SportTabsBar
            selectedSport={selectedSport}
            onSelectSport={setSelectedSport}
            countsBySport={countsBySport}
            accent="sky"
          />
          <span className="text-[11px] font-medium text-slate-500">
            Scope: <strong className="uppercase text-slate-800">{selectedSport}</strong>
          </span>
        </div>

        {/* =================================================================== */}
        {/* ROW 2B: Pre-Match Target-Odds Accumulator Builder (5x, 10x, 1000x)  */}
        {/* =================================================================== */}
        <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-indigo-950 mr-1">
                🎯 Pre-Match Target Accumulator:
              </span>
              {ACCA_ODDS_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setTargetOdds(preset);
                    setCustomOddsInput(String(preset));
                    setActiveRow4Tab("ACCA");
                  }}
                  className={`px-2 py-0.5 rounded text-xs font-bold border transition ${
                    targetOdds === preset
                      ? "bg-indigo-600 text-white border-indigo-600"
                      : "bg-white text-indigo-900 border-indigo-200 hover:bg-indigo-100"
                  }`}
                >
                  {preset}x
                </button>
              ))}
              <div className="inline-flex items-center gap-1 ml-1">
                <input
                  type="number"
                  min={2}
                  max={5000}
                  value={customOddsInput}
                  onChange={(e) => setCustomOddsInput(e.target.value)}
                  className="w-16 px-2 py-0.5 text-xs rounded border border-indigo-200 bg-white text-slate-900 font-mono"
                  placeholder="Odds"
                />
                <button
                  type="button"
                  onClick={() => {
                    const parsed = Number(customOddsInput);
                    if (Number.isFinite(parsed) && parsed >= 1.5) {
                      setTargetOdds(parsed);
                      setActiveRow4Tab("ACCA");
                    }
                  }}
                  className="px-2 py-0.5 rounded bg-slate-900 text-white text-xs font-semibold hover:bg-indigo-700"
                >
                  Build
                </button>
              </div>
            </div>

            {preMatchAcca && preMatchAcca.legCount > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-indigo-950">
                  {preMatchAcca.legCount} Legs • Total:{" "}
                  <strong className="text-emerald-700">{preMatchAcca.combinedOdds}x</strong> (Win{" "}
                  {preMatchAcca.combinedWinProbPct}%)
                </span>
                <button
                  type="button"
                  onClick={handleJotAcca}
                  className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                >
                  Jot Acca to Slip
                </button>
              </div>
            )}
          </div>

          {preMatchAcca?.systemSuggestion && (
            <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2.5 py-1">
              {preMatchAcca.systemSuggestion}
            </div>
          )}
        </div>

        {/* =================================================================== */}
        {/* ROW 3: Timeframe Selector (3H, 6H, 12H, 24H) + Row 4 Mode Switch    */}
        {/* =================================================================== */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-slate-700 mr-1">Time Window:</span>
            {TIME_WINDOWS.map((win) => (
              <button
                key={win}
                type="button"
                onClick={() => setSelectedWindow(win)}
                className={`px-2.5 py-1 rounded-md text-xs font-bold border transition ${
                  selectedWindow === win
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                }`}
              >
                {win}
              </button>
            ))}
          </div>

          {/* Row 4 View Switcher */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveRow4Tab("GRID")}
              className={`px-2.5 py-1 rounded text-xs font-semibold ${
                activeRow4Tab === "GRID" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
              }`}
            >
              High-Accuracy Picks ({accuratePicks.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveRow4Tab("LIVE_FEED")}
              className={`px-2.5 py-1 rounded text-xs font-semibold ${
                activeRow4Tab === "LIVE_FEED" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
              }`}
            >
              Live Feed
            </button>
            <button
              type="button"
              onClick={() => setActiveRow4Tab("IN_PLAY")}
              className={`px-2.5 py-1 rounded text-xs font-semibold ${
                activeRow4Tab === "IN_PLAY" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
              }`}
            >
              In-Play
            </button>
            <button
              type="button"
              onClick={() => setActiveRow4Tab("IMPROVEMENTS")}
              className={`px-2.5 py-1 rounded text-xs font-semibold ${
                activeRow4Tab === "IMPROVEMENTS" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
              }`}
            >
              App Improvements
            </button>
            <button
              type="button"
              onClick={() => setActiveRow4Tab("IN_PLAY")}
              className={`px-2.5 py-1 rounded text-xs font-semibold ${
                activeRow4Tab === "IN_PLAY" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
              }`}
            >
              In-Play
            </button>
          </div>
        </div>

        {/* =================================================================== */}
        {/* ROW 4: High-Accuracy Picks / Target Accumulator / DB Edge Matrix    */}
        {/* =================================================================== */}
        {loading && accuratePicks.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            Computing high-accuracy Day Board predictions across {selectedWindow}...
          </div>
        ) : activeRow4Tab === "GRID" ? (
          accuratePicks.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              No positive-edge fixtures in the next {selectedWindow} for{" "}
              <strong className="uppercase">{selectedSport}</strong>.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 max-h-[420px] overflow-y-auto pr-1">
              {accuratePicks.map((pick) => (
                <div
                  key={`${pick.matchId}-${pick.marketKey}-${pick.selection}-${pick.line ?? ""}`}
                  className="rounded-lg border border-slate-200 p-3 bg-slate-50/40 hover:border-indigo-300 flex flex-col justify-between gap-2"
                >
                  <div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span className="font-semibold uppercase">{pick.sport} • {pick.league}</span>
                      <span>{new Date(pick.kickoffAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                    </div>
                    <div className="text-xs font-bold text-slate-900 mt-0.5">{pick.fixture}</div>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-900 text-xs font-bold">
                        {pick.marketKey} • {pick.selection}
                        {pick.line !== null ? ` (${pick.line})` : ""}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          pick.tier === "Strong"
                            ? "bg-emerald-600 text-white"
                            : "bg-sky-600 text-white"
                        }`}
                      >
                        {pick.tier}
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between gap-2">
                    <div className="text-[11px] text-slate-600">
                      Win <strong>{(pick.modelWinProb * 100).toFixed(1)}%</strong> • Edge{" "}
                      <strong className="text-emerald-700">+{pick.edgePct.toFixed(1)}%</strong>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onJotToSlip({
                          matchId: pick.matchId,
                          sport: pick.sport,
                          league: pick.league,
                          fixture: pick.fixture,
                          sourceService: "live-feed",
                          marketKey: pick.marketKey,
                          selection: pick.selection,
                          line: pick.line,
                          liveOdds: pick.liveOdds,
                          preMatchOdds: pick.preMatchOdds,
                          driftPct: pick.driftPct,
                          dbWinRate: pick.dbWinRate,
                          modelWinProb: pick.modelWinProb,
                          winningRatio: pick.winningRatio,
                          edgePct: pick.edgePct,
                          tier: pick.tier,
                          matchClock: pick.matchClock,
                          scoreSnapshot: pick.scoreSnapshot,
                        })
                      }
                      className="px-2.5 py-1 rounded bg-slate-900 hover:bg-indigo-600 text-white text-xs font-bold"
                    >
                      Jot @ {pick.liveOdds.toFixed(2)}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : activeRow4Tab === "ACCA" ? (
          <div className="space-y-2">
            {!preMatchAcca || preMatchAcca.legs.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                Not enough positive-edge pre-match fixtures in {selectedWindow} to build a {targetOdds}x accumulator.
              </div>
            ) : (
              preMatchAcca.legs.map((leg, idx) => (
                <div
                  key={`${leg.matchId}-${leg.marketKey}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50/60 text-xs"
                >
                  <div>
                    <span className="font-bold text-indigo-700 mr-1.5">#{idx + 1}</span>
                    <span className="font-semibold text-slate-900">{leg.fixture}</span>
                    <span className="text-slate-500 ml-2">({leg.sport.toUpperCase()} • {leg.league})</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-bold text-slate-800">
                      {leg.marketKey} {leg.selection}
                      {leg.line !== null ? ` (${leg.line})` : ""}
                    </span>
                    <span className="text-emerald-700 font-semibold">
                      Win {(leg.modelWinProb * 100).toFixed(0)}% (+{leg.edgePct.toFixed(1)}%)
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-mono font-bold">
                      {leg.odds.toFixed(2)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {calibrationStats.length === 0 ? (
              <div className="col-span-full py-6 text-center text-xs text-slate-500">
                Settled market calibration stats will populate automatically as matches finish.
              </div>
            ) : (
              calibrationStats.map((row, idx) => (
                <div
                  key={String(row.id ?? idx)}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-bold text-slate-900 uppercase">
                      {String(row.sport)} • {String(row.market_key)} ({String(row.selection)})
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Odds Band: {String(row.odds_band)} • Sample: {String(row.sample_size)} matches
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-emerald-700">
                      Hit Rate: {(Number(row.historical_win_rate ?? 0) * 100).toFixed(1)}%
                    </div>
                    <div className="text-[11px] text-slate-600">
                      ROI: {(Number(row.realized_roi ?? 0) * 100).toFixed(1)}%
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
        {activeRow4Tab === "LIVE_FEED" ? (
          <LiveFeedPanel onJotToSlip={onJotToSlip} />
        ) : activeRow4Tab === "IN_PLAY" ? (
          <InPlayWorkspace onJotToSlip={onJotToSlip} />
        ) : activeRow4Tab === "IMPROVEMENTS" ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-bold text-slate-900">1. Live Odds Drift & Steam Alerts</div>
              <p className="mt-1 text-xs text-slate-600">
                Compare consecutive collector snapshots to highlight sharp line drops and push high-edge movers straight into Row 1 & Row 3.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-bold text-slate-900">2. Market & Timeframe Hit-Rate Ledger</div>
              <p className="mt-1 text-xs text-slate-600">
                Track settled accuracy and ROI per sport, market (O/U, BTTS, 1X2, Winner), and window (3H, 6H, 12H, 24H) to rank truly sure picks.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-bold text-slate-900">3. Smart Acca Builder & Exposure Guard</div>
              <p className="mt-1 text-xs text-slate-600">
                Assemble target accumulators from filtered Row 3 picks while blocking duplicate fixtures or correlated legs on the same match.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-bold text-slate-900">4. Per-Sport Collector Telemetry</div>
              <p className="mt-1 text-xs text-slate-600">
                Display fresh-feed timestamps and match counts per sport so stale feeds are spotted immediately before placing selections.
              </p>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}


