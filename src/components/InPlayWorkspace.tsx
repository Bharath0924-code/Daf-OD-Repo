"use client";

import React, { useMemo, useState } from "react";
import { buildTargetAccumulator } from "@/lib/accumulatorEngine";
import { useInPlayService } from "@/services/feedServices";
import { SlipJotSelection, SportTabsBar } from "./SportTabsBar";

interface InPlayWorkspaceProps {
  onJotToSlip: (pick: SlipJotSelection) => void;
}

const TIER_STYLES: Record<string, string> = {
  Strong: "bg-emerald-600 text-white",
  Value: "bg-sky-600 text-white",
  Hold: "bg-amber-100 text-amber-900",
  Avoid: "bg-rose-100 text-rose-800",
};

export function InPlayWorkspace({ onJotToSlip }: InPlayWorkspaceProps) {
  const [liveAccaTarget, setLiveAccaTarget] = useState<number>(5);
  const [showLiveAcca, setShowLiveAcca] = useState<boolean>(false);
  const {
    selectedSport,
    setSelectedSport,
    matches,
    fetchedAt,
    loading,
    error,
    refresh,
  } = useInPlayService();

  const liveAcca = useMemo(
    () =>
      buildTargetAccumulator({
        matches,
        targetOdds: liveAccaTarget,
        mode: "in-play",
        maxLegs: 10,
      }),
    [matches, liveAccaTarget]
  );

  const countsBySport = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of matches) {
      const key = m.sport.toLowerCase();
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  }, [matches]);

  return (
    <section className="rounded-xl border border-emerald-200 bg-white shadow-xs overflow-hidden">
      {/* Independent In-Play Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-emerald-50/70 border-b border-emerald-200">
        <div className="flex items-center gap-2">
          <span className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
          <h2 className="text-sm font-bold text-slate-900 tracking-tight">
            IN-PLAY LIVE ENGINE (3-Source Prediction &amp; Quick Jot)
          </h2>
          <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 font-semibold">
            {matches.length} Live
          </span>
        </div>

        <div className="flex items-center gap-2">
          {fetchedAt && (
            <span className="text-[11px] font-mono text-slate-500">
              Tick: {new Date(fetchedAt).toLocaleTimeString()}
            </span>
          )}
          <button
            type="button"
            onClick={() => void refresh()}
            className="px-2.5 py-1 text-[11px] font-semibold rounded bg-emerald-600 text-white hover:bg-emerald-700"
          >
            Refresh Live
          </button>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* Independent Top Sport Bar for In-Play */}
        <SportTabsBar
          selectedSport={selectedSport}
          onSelectSport={setSelectedSport}
          countsBySport={countsBySport}
          accent="emerald"
        />

        {/* 1xBet-Style Live In-Play Accumulator Builder */}
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-emerald-950">
                ? Live Accumulator (1xBet-Style):
              </span>
              {[2, 3, 5, 10, 25].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setLiveAccaTarget(preset);
                    setShowLiveAcca(true);
                  }}
                  className={`px-2 py-0.5 rounded text-xs font-bold border ${
                    liveAccaTarget === preset && showLiveAcca
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : "bg-white text-emerald-900 border-emerald-200 hover:bg-emerald-100"
                  }`}
                >
                  {preset}x
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              {liveAcca.legCount > 0 && (
                <span className="text-xs font-semibold text-emerald-950">
                  {liveAcca.legCount} Live Legs ? Combined:{" "}
                  <strong>{liveAcca.combinedOdds}x</strong>
                </span>
              )}
              <button
                type="button"
                onClick={() => setShowLiveAcca((v) => !v)}
                className="px-2 py-0.5 rounded bg-slate-900 text-white text-[11px] font-semibold"
              >
                {showLiveAcca ? "Hide Combo" : "View Live Combo"}
              </button>
            </div>
          </div>

          {showLiveAcca && (
            <div className="space-y-1.5 pt-1 border-t border-emerald-200/70">
              {liveAcca.legs.length === 0 ? (
                <div className="text-[11px] text-slate-600">
                  Waiting for enough active non-suspended live matches to reach {liveAccaTarget}x.
                </div>
              ) : (
                liveAcca.legs.map((leg, i) => (
                  <div
                    key={`${leg.matchId}-${leg.marketKey}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-white border border-emerald-100 text-xs"
                  >
                    <div>
                      <span className="font-bold text-emerald-700 mr-1">#{i + 1}</span>
                      <span className="font-semibold text-slate-900">{leg.fixture}</span>
                      <span className="text-[11px] text-slate-500 ml-1.5">
                        ({leg.scoreSnapshot} ? {leg.matchClock || "LIVE"})
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-slate-700">
                        {leg.marketKey} {leg.selection}
                        {leg.line !== null ? ` (${leg.line})` : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onJotToSlip({
                            matchId: leg.matchId,
                            sport: leg.sport,
                            league: leg.league,
                            fixture: leg.fixture,
                            sourceService: "in-play",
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
                          })
                        }
                        className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                      >
                        Jot @ {leg.odds.toFixed(2)}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {error && (
          <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
            In-Play tick warning ({error}) — holding last verified prices.
          </div>
        )}

        {/* Middle Space: Only LIVE Running Matches with Time, Score & 3-Source Predictions */}
        {loading && matches.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            Scanning live in-play matches and 3-source odds models...
          </div>
        ) : matches.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
            No live running matches right now for{" "}
            <span className="font-semibold uppercase">{selectedSport}</span>.
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            {matches.map((m) => (
              <div
                key={m.id}
                className="rounded-lg border border-slate-200 bg-slate-50/40 p-3 space-y-2.5 hover:border-emerald-300 transition"
              >
                {/* Live Clock, League & Scoreline */}
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-medium text-slate-500">{m.league}</div>
                    <div className="text-sm font-bold text-slate-900">
                      {m.homeTeam}{" "}
                      <span className="px-1.5 py-0.5 mx-1 rounded bg-slate-900 text-white font-mono text-xs">
                        {m.homeScore} - {m.awayScore}
                      </span>{" "}
                      {m.awayTeam}
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-[11px] font-bold font-mono">
                      ⏱ {m.matchClock || m.status}
                    </span>
                    {m.htHomeScore !== null && (
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        HT: {m.htHomeScore}-{m.htAwayScore}
                      </div>
                    )}
                  </div>
                </div>

                {/* Required Markets with Pre/Live/DB Prediction Telemetry + One-Click Jot */}
                <div className="space-y-1.5">
                  {m.markets.length === 0 ? (
                    <div className="text-[11px] text-slate-400 italic">
                      Awaiting active market lines...
                    </div>
                  ) : (
                    m.markets.map((mkt) => {
                      const p = mkt.prediction;
                      return (
                        <div
                          key={`${mkt.marketKey}-${mkt.selection}-${mkt.line ?? ""}`}
                          className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-md bg-white border border-slate-200"
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-slate-900">
                                {mkt.marketKey} • {mkt.selection}
                                {mkt.line !== null ? ` (${mkt.line})` : ""}
                              </span>
                              <span
                                className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                                  p?.tier ? (TIER_STYLES[p.tier] ?? "bg-slate-100 text-slate-700") : "bg-slate-100 text-slate-700"
                                }`}
                              >
                                {p?.tier ?? "Hold"}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-2.5">
                              <span>
                                Pre:{" "}
                                <strong>
                                  {mkt.preMatchOdds ? mkt.preMatchOdds.toFixed(2) : "—"}
                                </strong>
                              </span>
                              <span>
                                Win Prob: <strong>{((p?.modelWinProb ?? 0) * 100).toFixed(1)}%</strong>
                              </span>
                              <span>
                                Ratio: <strong>{(p?.winningRatio ?? 1).toFixed(2)}x</strong>
                              </span>
                              <span
                                className={
                                  (p?.edgePct ?? 0) >= 0
                                    ? "text-emerald-700 font-semibold"
                                    : "text-rose-600"
                                }
                              >
                                Edge: {(p?.edgePct ?? 0) >= 0 ? `+${(p?.edgePct ?? 0).toFixed(1)}%` : `${(p?.edgePct ?? 0).toFixed(1)}%`}
                              </span>
                              {p?.dbHistoricalWinRate != null && (
                                <span>
                                  DB Hit: {((p?.dbHistoricalWinRate ?? 0) * 100).toFixed(0)}% ({(p?.dbSampleSize ?? 0)})
                                </span>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={Boolean(p?.isStale)}
                            onClick={() =>
                              onJotToSlip({
                                matchId: m.id,
                                sport: m.sport,
                                league: m.league,
                                fixture: `${m.homeTeam} vs ${m.awayTeam}`,
                                sourceService: "in-play",
                                marketKey: mkt.marketKey,
                                selection: mkt.selection,
                                line: mkt.line,
                                liveOdds: mkt.liveOdds,
                                preMatchOdds: mkt.preMatchOdds,
                                driftPct: mkt.driftPct,
                                dbWinRate: p?.dbHistoricalWinRate ?? null,
                                modelWinProb: p?.modelWinProb ?? 0,
                                winningRatio: p?.winningRatio ?? 1,
                                edgePct: p?.edgePct ?? 0,
                                tier: p?.tier ?? "Hold",
                                matchClock: m.matchClock,
                                scoreSnapshot: `${m.homeScore}-${m.awayScore}`,
                              })
                            }
                            className="px-3 py-1.5 rounded-md bg-slate-900 hover:bg-emerald-600 disabled:bg-slate-300 text-white text-xs font-bold transition"
                          >
                            Jot @ {mkt.liveOdds.toFixed(2)}
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
