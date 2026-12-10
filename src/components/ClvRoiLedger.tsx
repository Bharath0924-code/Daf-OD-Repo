"use client";

import React, { useMemo, useState } from "react";
import { LineFeature, RawGradedOutcome } from "@/lib/analytics";

export interface ClvLedgerRow {
  key: string;
  matchId: string;
  matchLabel: string;
  league: string;
  sport: string;
  selection: string;
  entryOdds: number | null;
  closingOdds: number | null;
  clvPct: number | null;
  beatClose: boolean | null;
  gradeStatus: "WON" | "LOST" | "PUSH";
  netUnits: number;
}

export function ClvRoiLedger({
  gradedOutcomes,
  features,
  resolveSport,
}: {
  gradedOutcomes: RawGradedOutcome[];
  features: LineFeature[];
  resolveSport: (rawSport: string | null | undefined, league: string, home: string, away: string) => string;
}) {
  const [statusFilter, setStatusFilter] = useState<"ALL" | "WON" | "LOST" | "PUSH">("ALL");
  const [onlyWithClv, setOnlyWithClv] = useState<boolean>(false);

  const featureMap = useMemo(() => {
    const map = new Map<string, LineFeature>();
    for (const f of features || []) {
      const pt = Number.isFinite(Number(f.point)) ? Number(f.point).toFixed(2) : "0.00";
      map.set(`${String(f.match_id)}__${pt}__${String(f.outcome_name)}`, f);
    }
    return map;
  }, [features]);

  const rows = useMemo<ClvLedgerRow[]>(() => {
    return (gradedOutcomes || []).map((g, idx) => {
      const pt = Number.isFinite(Number(g.point)) ? Number(g.point).toFixed(2) : "0.00";
      const lookupKey = `${String(g.match_id)}__${pt}__${String(g.outcome_name)}`;
      const feat = featureMap.get(lookupKey);

      const rawAny = g as RawGradedOutcome & {
        opening_odds?: number | null;
        entry_odds?: number | null;
        closing_odds?: number | null;
        home_team?: string;
        away_team?: string;
        league?: string;
        sport?: string;
      };
      const featAny = (feat || {}) as LineFeature & {
        opening_odds?: number | null;
        latest_odds?: number | null;
        home_team?: string;
        away_team?: string;
        league?: string;
        sport?: string;
      };

      const entryOddsCandidate = Number(
        rawAny.entry_odds ?? rawAny.opening_odds ?? featAny.opening_odds ?? featAny.latest_odds ?? 0
      );
      const closingOddsCandidate = Number(
        rawAny.closing_odds ?? g.winning_odds ?? featAny.latest_odds ?? 0
      );

      const entryOdds = entryOddsCandidate > 1.0 ? entryOddsCandidate : null;
      const closingOdds = closingOddsCandidate > 1.0 ? closingOddsCandidate : null;

      let clvPct: number | null = null;
      let beatClose: boolean | null = null;
      if (entryOdds !== null && closingOdds !== null) {
        clvPct = ((entryOdds / closingOdds) - 1) * 100;
        beatClose = entryOdds > closingOdds;
      } else if (Number.isFinite(Number(g.float_move_pct)) && Number(g.float_move_pct) !== 0) {
        // Fallback: negative float move means price shortened after signal (positive CLV)
        clvPct = -Number(g.float_move_pct);
        beatClose = clvPct > 0;
      }

      const payoutOdds = entryOdds ?? closingOdds ?? 1.9;
      const netUnits =
        g.grade_status === "WON"
          ? payoutOdds - 1
          : g.grade_status === "LOST"
          ? -1
          : 0;

      const home = String(rawAny.home_team ?? featAny.home_team ?? "");
      const away = String(rawAny.away_team ?? featAny.away_team ?? "");
      const league = String(rawAny.league ?? featAny.league ?? "Tracked League");
      const matchLabel = home && away ? `${home} vs ${away}` : `Match #${String(g.match_id).slice(-6)}`;
      const sport = resolveSport(rawAny.sport ?? featAny.sport, league, home, away);
      const selection =
        Number(g.point) !== 0
          ? `${g.outcome_name} ${Number(g.point)}`
          : String(g.outcome_name);

      return {
        key: `${lookupKey}__${idx}`,
        matchId: String(g.match_id),
        matchLabel,
        league,
        sport,
        selection,
        entryOdds,
        closingOdds,
        clvPct,
        beatClose,
        gradeStatus: g.grade_status,
        netUnits,
      };
    });
  }, [gradedOutcomes, featureMap, resolveSport]);

  const summary = useMemo(() => {
    const nonPush = rows.filter((r) => r.gradeStatus !== "PUSH");
    const wins = nonPush.filter((r) => r.gradeStatus === "WON").length;
    const totalUnits = rows.reduce((acc, r) => acc + r.netUnits, 0);
    const roiPct = nonPush.length > 0 ? (totalUnits / nonPush.length) * 100 : 0;
    const winRatePct = nonPush.length > 0 ? (wins / nonPush.length) * 100 : 0;

    const clvRows = rows.filter((r) => r.clvPct !== null);
    const avgClvPct =
      clvRows.length > 0
        ? clvRows.reduce((acc, r) => acc + (r.clvPct ?? 0), 0) / clvRows.length
        : null;
    const beatCount = clvRows.filter((r) => r.beatClose === true).length;
    const beatClosePct = clvRows.length > 0 ? (beatCount / clvRows.length) * 100 : null;

    return {
      totalGraded: rows.length,
      nonPushCount: nonPush.length,
      wins,
      winRatePct,
      totalUnits,
      roiPct,
      clvSampleCount: clvRows.length,
      avgClvPct,
      beatClosePct,
    };
  }, [rows]);

  const visibleRows = useMemo(() => {
    return rows.filter((r) => {
      if (statusFilter !== "ALL" && r.gradeStatus !== statusFilter) return false;
      if (onlyWithClv && r.clvPct === null) return false;
      return true;
    });
  }, [rows, statusFilter, onlyWithClv]);

  return (
    <div className="space-y-3 font-sans">
      {/* Top KPI Proof Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-xl bg-white border border-[#cbd5e1] p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">
            Average CLV
          </div>
          <div
            className={`mt-1 text-lg font-mono font-bold tabular-nums ${
              summary.avgClvPct === null
                ? "text-neutral-500"
                : summary.avgClvPct >= 0
                ? "text-emerald-700"
                : "text-rose-700"
            }`}
          >
            {summary.avgClvPct === null
              ? "—"
              : `${summary.avgClvPct >= 0 ? "+" : ""}${summary.avgClvPct.toFixed(2)}%`}
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">
            {summary.clvSampleCount} lines benchmarked
          </div>
        </div>

        <div className="rounded-xl bg-white border border-[#cbd5e1] p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">
            Beat Closing Line
          </div>
          <div className="mt-1 text-lg font-mono font-bold tabular-nums text-neutral-900">
            {summary.beatClosePct === null ? "—" : `${summary.beatClosePct.toFixed(1)}%`}
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">
            Target &gt; 52.0% sharp edge
          </div>
        </div>

        <div className="rounded-xl bg-white border border-[#cbd5e1] p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">
            Realized Yield (ROI)
          </div>
          <div
            className={`mt-1 text-lg font-mono font-bold tabular-nums ${
              summary.roiPct >= 0 ? "text-emerald-700" : "text-rose-700"
            }`}
          >
            {`${summary.roiPct >= 0 ? "+" : ""}${summary.roiPct.toFixed(2)}%`}
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">
            {summary.wins}W - {summary.nonPushCount - summary.wins}L ({summary.winRatePct.toFixed(1)}% hit)
          </div>
        </div>

        <div className="rounded-xl bg-white border border-[#cbd5e1] p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">
            Net Flat Units
          </div>
          <div
            className={`mt-1 text-lg font-mono font-bold tabular-nums ${
              summary.totalUnits >= 0 ? "text-emerald-700" : "text-rose-700"
            }`}
          >
            {`${summary.totalUnits >= 0 ? "+" : ""}${summary.totalUnits.toFixed(2)}u`}
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">
            1.00u flat stake per graded signal
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f8fafc] border border-[#cbd5e1] px-3 py-2">
        <div className="flex items-center gap-1.5">
          {(["ALL", "WON", "LOST", "PUSH"] as const).map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`h-7 px-2.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                statusFilter === st
                  ? "bg-neutral-900 text-white"
                  : "bg-white border border-[#cbd5e1] text-neutral-700 hover:text-neutral-950"
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-1.5 text-xs text-neutral-700 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={onlyWithClv}
            onChange={(e) => setOnlyWithClv(e.target.checked)}
            className="rounded border-[#cbd5e1]"
           id="src-components-clvroiledger-onlywithclv-1" name="onlyWithClv" />
          <span>Only lines with verified closing price</span>
        </label>
      </div>

      {/* Auditable Ledger Table */}
      <div className="rounded-xl bg-white border border-[#cbd5e1] overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-[#cbd5e1] bg-[#f8fafc] text-[10px] font-bold uppercase tracking-wider text-neutral-600">
              <th className="py-2.5 px-3">Sport / Match</th>
              <th className="py-2.5 px-3">Selection</th>
              <th className="py-2.5 px-3 text-right">Entry</th>
              <th className="py-2.5 px-3 text-right">Closing</th>
              <th className="py-2.5 px-3 text-right">CLV %</th>
              <th className="py-2.5 px-3 text-center">Grade</th>
              <th className="py-2.5 px-3 text-right">Net Units</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#e2e8f0] font-mono tabular-nums">
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 px-4 text-center font-sans text-neutral-500">
                  No graded outcomes match the current filter.
                </td>
              </tr>
            ) : (
              visibleRows.slice(0, 150).map((r) => (
                <tr key={r.key} className="hover:bg-[#f8fafc] transition">
                  <td className="py-2 px-3 font-sans">
                    <div className="font-semibold text-neutral-900">{r.matchLabel}</div>
                    <div className="text-[10px] text-neutral-500">
                      {r.sport} · {r.league}
                    </div>
                  </td>
                  <td className="py-2 px-3 font-sans font-semibold text-neutral-800">
                    {r.selection}
                  </td>
                  <td className="py-2 px-3 text-right text-neutral-800">
                    {r.entryOdds !== null ? r.entryOdds.toFixed(2) : "—"}
                  </td>
                  <td className="py-2 px-3 text-right text-neutral-800">
                    {r.closingOdds !== null ? r.closingOdds.toFixed(2) : "—"}
                  </td>
                  <td
                    className={`py-2 px-3 text-right font-bold ${
                      r.clvPct === null
                        ? "text-neutral-400"
                        : r.clvPct >= 0
                        ? "text-emerald-700"
                        : "text-rose-700"
                    }`}
                  >
                    {r.clvPct === null
                      ? "—"
                      : `${r.clvPct >= 0 ? "+" : ""}${r.clvPct.toFixed(2)}%`}
                  </td>
                  <td className="py-2 px-3 text-center font-sans">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        r.gradeStatus === "WON"
                          ? "bg-emerald-100 text-emerald-800"
                          : r.gradeStatus === "LOST"
                          ? "bg-rose-100 text-rose-800"
                          : "bg-neutral-200 text-neutral-700"
                      }`}
                    >
                      {r.gradeStatus}
                    </span>
                  </td>
                  <td
                    className={`py-2 px-3 text-right font-bold ${
                      r.netUnits > 0
                        ? "text-emerald-700"
                        : r.netUnits < 0
                        ? "text-rose-700"
                        : "text-neutral-500"
                    }`}
                  >
                    {`${r.netUnits >= 0 ? "+" : ""}${r.netUnits.toFixed(2)}u`}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
