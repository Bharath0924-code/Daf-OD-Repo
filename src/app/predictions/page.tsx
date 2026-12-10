"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import TerminalNav from "@/components/TerminalNav";
import SportStrip, { SportIcon, formatSportName, getSportTheme } from "@/components/SportStrip";

interface ValuePrediction {
  match_id?: string;
  sport?: string;
  league?: string;
  home_team?: string;
  away_team?: string;
  kickoff_at?: string;
  market_key?: string;
  line?: number | null;
  selection?: string;
  current_odds?: number;
  odds?: number;
  implied_prob?: number;
  historical_win_rate?: number;
  expected_value?: number;
  sample_size?: number;
}

interface PaperBetRow {
  id?: string | number;
  match_id?: string;
  sport?: string;
  league?: string;
  home_team?: string;
  away_team?: string;
  kickoff_at?: string;
  market_key?: string;
  line?: number | null;
  selection?: string;
  taken_odds?: number;
  expected_value?: number;
  stake_units?: number;
  profit_units?: number | null;
  bet_result?: string | null;
}

interface LedgerSummary {
  totalTracked: number;
  settledCount: number;
  wonCount: number;
  lostCount: number;
  profitUnits: number;
  roiPct: number;
}

type QuickFilter = "all" | "pos_ev" | "high_sample" | "tracked";

export default function PredictionsPage() {
  const [selectedSport, setSelectedSport] = useState<string>("all");
  const [minSamples, setMinSamples] = useState<number>(-0.15);
  const [minEdge, setMinEdge] = useState<number>(-0.15);
  const [stakeUnits, setStakeUnits] = useState<number>(1);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [compactRows, setCompactRows] = useState<boolean>(true);

  const [allPredictions, setAllPredictions] = useState<ValuePrediction[]>([]);
  const [bets, setBets] = useState<PaperBetRow[]>([]);
  const [summary, setSummary] = useState<LedgerSummary>({
    totalTracked: 0,
    settledCount: 0,
    wonCount: 0,
    lostCount: 0,
    profitUnits: 0,
    roiPct: 0,
  });

  const [lastSync, setLastSync] = useState<string>("--:--:--");
  const [loading, setLoading] = useState<boolean>(true);
  const [resyncing, setResyncing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loggingKey, setLoggingKey] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setResyncing(true);
    else setLoading(true);
    setErrorMsg(null);
    try {
      const qs = new URLSearchParams({
        sport: "all",
        minSamples: String(minSamples),
        minEdge: String(minEdge),
      });
      const [predRes, betsRes] = await Promise.all([
        fetch(`/api/predictions?${qs.toString()}`, { cache: "no-store" }),
        fetch("/api/paper-bets", { cache: "no-store" }),
      ]);

      const predJson = await predRes.json();
      if (!predRes.ok || !predJson.ok) {
        throw new Error(predJson.error || `Predictions request failed (${predRes.status})`);
      }
      setAllPredictions(Array.isArray(predJson.predictions) ? predJson.predictions : []);

      const betsJson = await betsRes.json();
      if (betsRes.ok && betsJson.ok) {
        if (betsJson.summary) setSummary(betsJson.summary);
        setBets(Array.isArray(betsJson.bets) ? betsJson.bets : []);
      }
      setLastSync(new Date().toLocaleTimeString());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load EV predictions");
    } finally {
      setLoading(false);
      setResyncing(false);
    }
  }, [minSamples, minEdge]);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  const sportCounts = useMemo(() => {
    const baseSports = [
      "football",
      "cricket",
      "tennis",
      "basketball",
      "table_tennis",
      "volleyball",
      "badminton",
      "ice_hockey",
      "esports",
    ];
    const counts: Record<string, number> = {};
    for (const s of baseSports) {
      counts[s] = 0;
    }
    for (const p of allPredictions) {
      const s = (p.sport || "other").toLowerCase();
      counts[s] = (counts[s] || 0) + 1;
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [allPredictions]);

  const trackedMatchIds = useMemo(() => {
    const s = new Set<string>();
    for (const b of bets) {
      if (b.match_id) s.add(String(b.match_id));
    }
    return s;
  }, [bets]);

  const filteredPredictions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allPredictions.filter((p) => {
      if (selectedSport !== "all" && (p.sport || "other").toLowerCase() !== selectedSport.toLowerCase()) {
        return false;
      }
      const evNum = Number(p.expected_value ?? 0);
      const samples = Number(p.sample_size ?? 0);
      if (quickFilter === "pos_ev" && evNum <= 0) return false;
      if (quickFilter === "high_sample" && samples < 20) return false;
      if (quickFilter === "tracked" && (!p.match_id || !trackedMatchIds.has(String(p.match_id)))) return false;
      if (q) {
        const hay = `${p.home_team ?? ""} ${p.away_team ?? ""} ${p.league ?? ""} ${p.sport ?? ""} ${p.market_key ?? ""} ${p.selection ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allPredictions, selectedSport, quickFilter, searchQuery, trackedMatchIds]);

  const handleLogPaperBet = async (p: ValuePrediction, idx: number) => {
    const key = `${p.match_id ?? idx}-${p.market_key ?? "mkt"}-${p.selection ?? "sel"}`;
    setLoggingKey(key);
    setToastMsg(null);
    try {
      const oddsVal = Number(p.current_odds ?? p.odds ?? 0);
      const res = await fetch("/api/paper-bets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          match_id: p.match_id ?? `match-${idx}`,
          sport: p.sport ?? "football",
          league: p.league ?? "Unknown League",
          home_team: p.home_team ?? "Home",
          away_team: p.away_team ?? "Away",
          kickoff_at: p.kickoff_at ?? new Date().toISOString(),
          market_key: p.market_key ?? "TOTALS",
          line: p.line ?? null,
          selection: p.selection ?? "Over",
          current_odds: oddsVal,
          implied_prob: p.implied_prob ?? (oddsVal > 0 ? 1 / oddsVal : 0.5),
          historical_win_rate: p.historical_win_rate ?? 0.5,
          expected_value: p.expected_value ?? 0,
          sample_size: p.sample_size ?? 0,
          stake_units: stakeUnits,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Failed to save paper bet");
      }
      setToastMsg(`Logged ${stakeUnits}u on ${p.home_team ?? "Home"} vs ${p.away_team ?? "Away"} (${p.selection ?? ""})`);
      await loadData(true);
    } catch (err) {
      setToastMsg(err instanceof Error ? err.message : "Error logging paper bet");
    } finally {
      setLoggingKey(null);
    }
  };

  const formatEv = (ev: number) => {
    if (!Number.isFinite(ev)) return "-";
    const pct = Math.abs(ev) <= 1 ? ev * 100 : ev;
    return pct >= 0 ? `+${pct.toFixed(1)}%` : `${pct.toFixed(1)}%`;
  };

  const formatWin = (wr: unknown) => {
    if (wr === undefined || wr === null) return "-";
    const num = Number(wr);
    if (!Number.isFinite(num)) return "-";
    const pct = num <= 1 ? num * 100 : num;
    return `${pct.toFixed(1)}%`;
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <TerminalNav />

      <main className="max-w-[1600px] mx-auto px-5 py-4 space-y-3.5">
        {/* Compact 2nd Row Header matching /in-play */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/90 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base md:text-lg font-bold tracking-tight text-zinc-100 leading-none">
              EV ENGINE &amp; PAPER LEDGER
            </h1>
            <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 font-mono text-xs text-amber-300 leading-none">
              SIGNALS: {filteredPredictions.length}/{allPredictions.length}
            </span>
            <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 font-mono text-xs text-zinc-400 leading-none">
              SYNC: {lastSync}
            </span>
            <span className="hidden xl:inline text-xs text-zinc-400 pl-1">
              Expected-value market edges, historical sample depth &amp; live paper ledger telemetry
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs md:text-sm font-mono">
            <button
              type="button"
              onClick={() => setCompactRows((v) => !v)}
              className={`px-3 py-1.5 rounded border transition cursor-pointer ${
                compactRows
                  ? "bg-amber-950/70 text-amber-300 border-amber-700/80 font-semibold"
                  : "bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-zinc-500"
              }`}
            >
              {compactRows ? "Dense Table" : "Signal Cards"}
            </button>
            <button
              type="button"
              onClick={() => loadData(true)}
              disabled={resyncing}
              className="px-3 py-1.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 disabled:opacity-50 cursor-pointer"
            >
              {resyncing ? "Syncing..." : "Resync"}
            </button>
          </div>
        </div>

        {/* Discovery & Sport Strip matching /in-play */}
        <section className="bg-zinc-900/80 border border-zinc-800 rounded-lg p-3.5 space-y-3">
          <SportStrip
            counts={sportCounts}
            totalCount={allPredictions.length}
            selectedSport={selectedSport}
            onSelect={setSelectedSport}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-2 text-xs md:text-sm font-mono">
              {(
                [
                  ["all", "All Signals"],
                  ["pos_ev", "+EV Only"],
                  ["high_sample", "20+ Samples"],
                  ["tracked", "Logged Bets"],
                ] as Array<[QuickFilter, string]>
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setQuickFilter(mode)}
                  className={`px-3 py-1.5 rounded border transition cursor-pointer ${
                    quickFilter === mode
                      ? "bg-emerald-950/80 text-emerald-300 border-emerald-700 font-semibold"
                      : "bg-zinc-950 text-zinc-300 border-zinc-800 hover:border-zinc-700"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1 text-xs md:text-sm font-mono">
            <label className="space-y-1">
              <span className="text-zinc-400 block">Fixture / Market Search</span>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Team, league, market..."
                className="w-full bg-zinc-950 border border-zinc-800 focus:border-zinc-600 rounded px-3 py-1.5 text-zinc-100 placeholder:text-zinc-600 outline-none"
               id="src-app-predictions-page-searchquery-1" name="searchQuery" />
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Min Samples</span>
              <input
                type="number"
                min={0}
                value={minSamples}
                onChange={(e) => setMinSamples(Math.max(0, Number(e.target.value) || 0))}
                className="w-full bg-zinc-950 border border-zinc-800 focus:border-zinc-600 rounded px-3 py-1.5 text-zinc-100 outline-none"
               id="src-app-predictions-page-minsamples-2" name="minSamples" />
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Min Edge (EV)</span>
              <input
                type="number"
                step="0.01"
                value={minEdge}
                onChange={(e) => setMinEdge(Number(e.target.value))}
                className="w-full bg-zinc-950 border border-zinc-800 focus:border-zinc-600 rounded px-3 py-1.5 text-zinc-100 outline-none"
               id="src-app-predictions-page-minedge-3" name="minEdge" />
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Paper Stake (Units)</span>
              <input
                type="number"
                step="0.25"
                min={0.25}
                value={stakeUnits}
                onChange={(e) => setStakeUnits(Math.max(0.25, Number(e.target.value) || 1))}
                className="w-full bg-zinc-950 border border-zinc-800 focus:border-zinc-600 rounded px-3 py-1.5 text-zinc-100 outline-none"
               id="src-app-predictions-page-stakeunits-4" name="stakeUnits" />
            </label>
          </div>
        </section>

        {toastMsg && (
          <div className="rounded border border-emerald-700/70 bg-emerald-950/40 px-4 py-2.5 text-xs md:text-sm font-mono text-emerald-300">
            {toastMsg}
          </div>
        )}

        {errorMsg && (
          <div className="rounded border border-rose-700/70 bg-rose-950/40 px-4 py-3 text-xs md:text-sm font-mono text-rose-300">
            {errorMsg}
          </div>
        )}

        {/* Value Signals View */}
        {compactRows ? (
          <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-900/40">
            <table className="w-full text-left border-collapse text-xs md:text-sm font-mono">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-900/90 text-zinc-400">
                  <th className="py-2.5 px-3">Sport / League</th>
                  <th className="py-2.5 px-3">Fixture</th>
                  <th className="py-2.5 px-3">Market &amp; Pick</th>
                  <th className="py-2.5 px-3 text-right">Odds</th>
                  <th className="py-2.5 px-3 text-right">Win %</th>
                  <th className="py-2.5 px-3 text-right">EV</th>
                  <th className="py-2.5 px-3 text-right">Samples</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-6 px-4 text-center text-zinc-400">
                      Loading EV predictions...
                    </td>
                  </tr>
                ) : filteredPredictions.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-6 px-4 text-center text-zinc-500">
                      No predictions match the active filters.
                    </td>
                  </tr>
                ) : (
                  filteredPredictions.map((p, idx) => {
                    const rowKey = `${p.match_id ?? idx}-${p.market_key ?? "mkt"}-${p.selection ?? "sel"}`;
                    const evNum = Number(p.expected_value ?? 0);
                    const oddsDisp = Number(p.current_odds ?? p.odds ?? 0).toFixed(2);
                    const isTracked = Boolean(p.match_id && trackedMatchIds.has(String(p.match_id)));
                    const sportKey = p.sport ?? "other";
                    return (
                      <tr key={rowKey} className="hover:bg-zinc-900/80">
                        <td className="py-2.5 px-3">
                          <span className={`inline-flex items-center gap-1.5 font-semibold tracking-tight whitespace-nowrap ${getSportTheme(sportKey).badgeText}`}>
                            <SportIcon sport={sportKey} className="w-4 h-4" />
                            {formatSportName(sportKey)}
                          </span>{" "}
                          <span className="text-zinc-400">&bull; {p.league ?? ""}</span>
                        </td>
                        <td className="py-2.5 px-3 text-zinc-100 font-sans font-medium">
                          {p.home_team ?? "Home"} vs {p.away_team ?? "Away"}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="text-zinc-300">{p.market_key ?? "-"}</span>{" "}
                          <strong className="text-emerald-300">{p.selection ?? ""}</strong>
                          {p.line !== null && p.line !== undefined ? (
                            <span className="text-zinc-400 ml-1">({p.line})</span>
                          ) : null}
                        </td>
                        <td className="py-2.5 px-3 text-right text-zinc-100">{oddsDisp}</td>
                        <td className="py-2.5 px-3 text-right text-zinc-300">{formatWin(p.historical_win_rate)}</td>
                        <td
                          className={`py-2.5 px-3 text-right font-bold ${
                            evNum > 0 ? "text-emerald-400" : "text-zinc-400"
                          }`}
                        >
                          {formatEv(evNum)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-zinc-400">{p.sample_size ?? 0}</td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            disabled={loggingKey === rowKey}
                            onClick={() => handleLogPaperBet(p, idx)}
                            className={`px-3 py-1 rounded border disabled:opacity-50 cursor-pointer ${
                              isTracked
                                ? "bg-amber-950/60 border-amber-700/70 text-amber-300"
                                : "bg-emerald-950/80 hover:bg-emerald-900 border-emerald-700 text-emerald-300"
                            }`}
                          >
                            {loggingKey === rowKey ? "Saving..." : isTracked ? "Re-Log Bet" : "Paper Bet"}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {filteredPredictions.map((p, idx) => {
              const rowKey = `${p.match_id ?? idx}-${p.market_key ?? "mkt"}-${p.selection ?? "sel"}`;
              const evNum = Number(p.expected_value ?? 0);
              const oddsDisp = Number(p.current_odds ?? p.odds ?? 0).toFixed(2);
              const sportKey = p.sport ?? "other";
              return (
                <div
                  key={rowKey}
                  className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 space-y-3 hover:border-zinc-700 transition"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className={`inline-flex items-center gap-1.5 font-semibold tracking-tight whitespace-nowrap shrink-0 ${getSportTheme(sportKey).badgeText}`}>
                      <SportIcon sport={sportKey} className="w-4 h-4" />
                      {formatSportName(sportKey)}
                    </span>
                    <span className="text-zinc-400 truncate">{p.league ?? ""}</span>
                  </div>

                  <div className="text-sm font-semibold text-zinc-100">
                    {p.home_team ?? "Home"} <span className="text-zinc-500 font-normal">vs</span> {p.away_team ?? "Away"}
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-zinc-800/80 font-mono text-xs md:text-sm">
                    <div className="bg-zinc-950 border border-zinc-800 rounded px-2.5 py-2 text-center">
                      <div className="text-xs text-zinc-400">ODDS</div>
                      <div className="text-zinc-100 font-bold mt-0.5">{oddsDisp}</div>
                    </div>
                    <div className="bg-zinc-950 border border-zinc-800 rounded px-2.5 py-2 text-center">
                      <div className="text-xs text-zinc-400">EDGE</div>
                      <div className={`font-bold mt-0.5 ${evNum > 0 ? "text-emerald-400" : "text-zinc-400"}`}>
                        {formatEv(evNum)}
                      </div>
                    </div>
                    <div className="bg-zinc-950 border border-zinc-800 rounded px-2.5 py-2 text-center">
                      <div className="text-xs text-zinc-400">SAMPLES</div>
                      <div className="text-zinc-200 font-bold mt-0.5">{p.sample_size ?? 0}</div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1 text-xs md:text-sm font-mono">
                    <span className="text-emerald-300 truncate">
                      {p.market_key ?? ""} &middot; {p.selection ?? ""}
                    </span>
                    <button
                      type="button"
                      disabled={loggingKey === rowKey}
                      onClick={() => handleLogPaperBet(p, idx)}
                      className="px-3 py-1 rounded bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-700 text-emerald-300 cursor-pointer shrink-0"
                    >
                      {loggingKey === rowKey ? "Saving..." : "Paper Bet"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Paper Ledger Section */}
        <section className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold tracking-wider uppercase text-zinc-200">
              Paper Bet Ledger
            </h2>
            <span className="text-xs md:text-sm font-mono text-zinc-400">{bets.length} entries</span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono">
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
              <div className="text-xs text-zinc-400">Tracked Bets</div>
              <div className="text-base font-bold text-zinc-100 mt-0.5">{summary.totalTracked}</div>
            </div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
              <div className="text-xs text-zinc-400">Settled (W / L)</div>
              <div className="text-base font-bold text-zinc-100 mt-0.5">
                {summary.wonCount}W / {summary.lostCount}L
              </div>
            </div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
              <div className="text-xs text-zinc-400">Net Profit (Units)</div>
              <div
                className={`text-base font-bold mt-0.5 ${
                  summary.profitUnits >= 0 ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {summary.profitUnits >= 0 ? `+${summary.profitUnits}` : summary.profitUnits}u
              </div>
            </div>
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5">
              <div className="text-xs text-zinc-400">ROI</div>
              <div
                className={`text-base font-bold mt-0.5 ${
                  summary.roiPct >= 0 ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {summary.roiPct >= 0 ? `+${summary.roiPct}%` : `${summary.roiPct}%`}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-900/40">
            <table className="w-full text-left border-collapse text-xs md:text-sm font-mono">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-900/90 text-zinc-400">
                  <th className="py-2.5 px-3">Fixture</th>
                  <th className="py-2.5 px-3">Selection</th>
                  <th className="py-2.5 px-3 text-right">Odds</th>
                  <th className="py-2.5 px-3 text-right">Stake</th>
                  <th className="py-2.5 px-3 text-right">Result</th>
                  <th className="py-2.5 px-3 text-right">P/L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {bets.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-5 px-4 text-center text-zinc-500">
                      No paper bets recorded yet.
                    </td>
                  </tr>
                ) : (
                  bets.map((b, i) => {
                    const pnl = b.profit_units !== null && b.profit_units !== undefined ? Number(b.profit_units) : null;
                    return (
                      <tr key={String(b.id ?? `${b.match_id}-${i}`)} className="hover:bg-zinc-900/80">
                        <td className="py-2.5 px-3 text-zinc-100 font-sans">
                          {b.home_team ?? "-"} vs {b.away_team ?? "-"}
                        </td>
                        <td className="py-2.5 px-3 text-zinc-300">
                          {b.market_key ?? ""} {b.selection ?? ""}
                        </td>
                        <td className="py-2.5 px-3 text-right text-zinc-200">
                          {Number(b.taken_odds ?? 0).toFixed(2)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-zinc-300">
                          {Number(b.stake_units ?? 1)}u
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <span
                            className={`px-2 py-0.5 rounded text-xs ${
                              b.bet_result === "WON"
                                ? "bg-emerald-950 text-emerald-300 border border-emerald-700"
                                : b.bet_result === "LOST"
                                ? "bg-rose-950 text-rose-300 border border-rose-700"
                                : "bg-zinc-800 text-zinc-300"
                            }`}
                          >
                            {b.bet_result || "PENDING"}
                          </span>
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-bold ${
                            pnl === null
                              ? "text-zinc-400"
                              : pnl >= 0
                              ? "text-emerald-400"
                              : "text-rose-400"
                          }`}
                        >
                          {pnl === null ? "-" : pnl >= 0 ? `+${pnl.toFixed(2)}u` : `${pnl.toFixed(2)}u`}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
