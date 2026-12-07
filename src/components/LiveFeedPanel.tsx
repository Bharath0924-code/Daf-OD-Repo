"use client";

import React, { useMemo, useState } from "react";
import { useLiveFeedService } from "@/services/feedServices";
import { SlipJotSelection, SportTabsBar } from "./SportTabsBar";

interface LiveFeedPanelProps {
  onJotToSlip: (pick: SlipJotSelection) => void;
}

export function LiveFeedPanel({ onJotToSlip }: LiveFeedPanelProps) {
  const {
    selectedSport,
    setSelectedSport,
    matches,
    settledWinners,
    fetchedAt,
    source,
    loading,
    error,
    refresh,
  } = useLiveFeedService();

  const [panelVisible, setPanelVisible] = useState(true);
  const [collapsedLeagues, setCollapsedLeagues] = useState<Record<string, boolean>>({});

  const countsBySport = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of matches) {
      const key = m.sport.toLowerCase();
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  }, [matches]);

  const groupedByLeague = useMemo(() => {
    const map = new Map<string, typeof matches>();
    for (const m of matches) {
      const list = map.get(m.league) ?? [];
      list.push(m);
      map.set(m.league, list);
    }
    return Array.from(map.entries());
  }, [matches]);

  const setAllCollapsed = (collapsed: boolean) => {
    const next: Record<string, boolean> = {};
    for (const [league] of groupedByLeague) {
      next[league] = collapsed;
    }
    setCollapsedLeagues(next);
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
      {/* Header + Show/Hide + Collapse/Expand Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-50 border-b border-slate-200">
        <div className="flex items-center gap-2">
          <span className="inline-block w-2 h-2 rounded-full bg-sky-500" />
          <h2 className="text-sm font-bold text-slate-900 tracking-tight">
            LIVE FEED STREAM (Pre-Match, Live &amp; Results)
          </h2>
          <span className="text-[11px] px-2 py-0.5 rounded bg-slate-200/70 text-slate-700 font-mono">
            {source.toUpperCase()} {fetchedAt ? `• ${new Date(fetchedAt).toLocaleTimeString()}` : ""}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {panelVisible && (
            <>
              <button
                type="button"
                onClick={() => setAllCollapsed(false)}
                className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700"
              >
                Expand All
              </button>
              <button
                type="button"
                onClick={() => setAllCollapsed(true)}
                className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700"
              >
                Collapse All
              </button>
              <button
                type="button"
                onClick={() => void refresh()}
                className="px-2 py-1 text-[11px] font-medium rounded border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-700"
              >
                Sync
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setPanelVisible((v) => !v)}
            className="px-2.5 py-1 text-[11px] font-semibold rounded bg-slate-800 text-white hover:bg-slate-700"
          >
            {panelVisible ? "Hide Feed" : "Show Feed"}
          </button>
        </div>
      </div>

      {panelVisible && (
        <div className="p-4 space-y-3">
          {/* Independent Top Sport Bar for Live Feed */}
          <SportTabsBar
            selectedSport={selectedSport}
            onSelectSport={setSelectedSport}
            countsBySport={countsBySport}
            accent="sky"
          />

          {error && (
            <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
              Feed sync warning ({error}) — showing cached data.
            </div>
          )}

          {loading && matches.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500">
              Loading pre-match, live, and settled feed...
            </div>
          ) : groupedByLeague.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              No fixtures queued for <span className="font-semibold uppercase">{selectedSport}</span>.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
              {groupedByLeague.map(([league, leagueMatches]) => {
                const isCollapsed = Boolean(collapsedLeagues[league]);
                return (
                  <div key={league} className="border border-slate-200 rounded-lg overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedLeagues((prev) => ({ ...prev, [league]: !prev[league] }))
                      }
                      className="w-full flex items-center justify-between px-3 py-2 bg-slate-50 hover:bg-slate-100 text-left"
                    >
                      <span className="text-xs font-semibold text-slate-800">{league}</span>
                      <span className="text-[11px] text-slate-500">
                        {leagueMatches.length} matches {isCollapsed ? "▸" : "▾"}
                      </span>
                    </button>

                    {!isCollapsed && (
                      <div className="divide-y divide-slate-100">
                        {leagueMatches.map((m) => (
                          <div
                            key={m.id}
                            className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50/70"
                          >
                            <div className="min-w-[200px]">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                                    m.status === "LIVE" || m.status === "HT"
                                      ? "bg-emerald-100 text-emerald-800"
                                      : m.status === "FT"
                                      ? "bg-slate-200 text-slate-700"
                                      : "bg-sky-100 text-sky-800"
                                  }`}
                                >
                                  {m.status === "LIVE" ? m.matchClock || "LIVE" : m.status}
                                </span>
                                <span className="font-semibold text-slate-900">
                                  {m.homeTeam} vs {m.awayTeam}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                Score: {m.homeScore} - {m.awayScore}
                                {m.htHomeScore !== null ? ` (HT ${m.htHomeScore}-${m.htAwayScore})` : ""}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {m.markets.slice(0, 4).map((mkt) => (
                                <button
                                  key={`${mkt.marketKey}-${mkt.selection}-${mkt.line ?? ""}`}
                                  type="button"
                                  onClick={() =>
                                    onJotToSlip({
                                      matchId: m.id,
                                      sport: m.sport,
                                      league: m.league,
                                      fixture: `${m.homeTeam} vs ${m.awayTeam}`,
                                      sourceService: "live-feed",
                                      marketKey: mkt.marketKey,
                                      selection: mkt.selection,
                                      line: mkt.line,
                                      liveOdds: mkt.liveOdds,
                                      preMatchOdds: mkt.preMatchOdds,
                                      driftPct: mkt.driftPct,
                                      matchClock: m.matchClock,
                                      scoreSnapshot: `${m.homeScore}-${m.awayScore}`, dbWinRate: null, modelWinProb: 0, winningRatio: mkt.liveOdds, edgePct: 0, tier: "Hold" })
                                  }
                                  className="px-2 py-1 rounded border border-slate-200 bg-white hover:border-sky-400 text-[11px]"
                                >
                                  <span className="text-slate-500 mr-1">
                                    {mkt.marketKey} {mkt.selection}
                                    {mkt.line !== null ? ` ${mkt.line}` : ""}:
                                  </span>
                                  <span className="font-bold text-slate-900">
                                    {mkt.liveOdds.toFixed(2)}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Settled Winning Markets Strip */}
          {settledWinners.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <div className="text-[11px] font-semibold text-slate-600 mb-1.5">
                Recently Settled Winning Markets ({settledWinners.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {settledWinners.slice(0, 8).map((w, i) => (
                  <span
                    key={String(w.id ?? i)}
                    className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900"
                  >
                    {String(w.market_key)} • {String(w.winning_selection)} @{" "}
                    <strong>{Number(w.winning_odds ?? 0).toFixed(2)}</strong> ({String(w.final_score)})
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

