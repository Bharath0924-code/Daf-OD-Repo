import React, { useEffect, useMemo, useRef, useState } from "react";
import type { DayBoardPick, LiveBoardPick } from "@/lib/dayBoardEngine";
import {
  MAX_TARGET_ODDS,
  MIN_TARGET_ODDS,
  buildSmartAccumulators,
  buildTargetAccumulator,
  candidatesFromLivePicks,
  candidatesFromPrePicks,
  looseCandidatesFromLivePicks,
  looseCandidatesFromPrePicks,
  slipAsText,
  type AccaCandidate,
  type AccaMode,
  type AccaRisk,
  type SmartAcca,
} from "@/lib/accumulatorPicks";

const PRESETS = [2, 5, 10, 50, 100, 500, 1000, 5000, 10000];
const TOLERANCES = [1, 3, 5];

function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString("en-IN")}`;
}

const TIER_STYLE: Record<SmartAcca["tier"], string> = {
  SAFE: "bg-emerald-600 text-white",
  BALANCED: "bg-sky-700 text-white",
  VALUE: "bg-amber-500 text-amber-950",
  TARGET: "bg-neutral-900 text-white",
};

const RISK_STYLE: Record<AccaRisk, string> = {
  LOW: "bg-emerald-50 text-emerald-900 border-emerald-300",
  MEDIUM: "bg-sky-50 text-sky-900 border-sky-300",
  HIGH: "bg-amber-50 text-amber-950 border-amber-300",
  EXTREME: "bg-rose-50 text-rose-900 border-rose-300",
};

// slider position 0..100 <-> odds on a log scale
function sliderToOdds(v: number): number {
  const raw = MIN_TARGET_ODDS * Math.pow(MAX_TARGET_ODDS / MIN_TARGET_ODDS, v / 100);
  if (raw < 10) return Number(raw.toFixed(2));
  if (raw < 100) return Math.round(raw);
  if (raw < 1000) return Math.round(raw / 5) * 5;
  return Math.round(raw / 50) * 50;
}
function oddsToSlider(o: number): number {
  const c = Math.min(MAX_TARGET_ODDS, Math.max(MIN_TARGET_ODDS, o));
  return (Math.log(c / MIN_TARGET_ODDS) / Math.log(MAX_TARGET_ODDS / MIN_TARGET_ODDS)) * 100;
}

function DeltaChip({ delta }: { delta: number | undefined }) {
  if (!delta) return null;
  const up = delta > 0;
  return (
    <span
      className={`ml-1 px-1 rounded text-[10px] font-mono font-bold ${
        up ? "bg-emerald-100 text-emerald-900" : "bg-rose-100 text-rose-900"
      }`}
    >
      {up ? "▲" : "▼"} {Math.abs(delta).toFixed(2)}
    </span>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-lg bg-[#f8fafc] border border-[#e2e8f0] px-2.5 py-2 font-mono">
      <div className="text-[10px] text-neutral-500">{label}</div>
      <div className={`text-sm font-bold tabular-nums ${tone ?? "text-neutral-900"}`}>{value}</div>
      {sub && <div className="text-[10px] text-neutral-500">{sub}</div>}
    </div>
  );
}

function ReadyMadeCard({
  acca,
  isPick,
  deltas,
  onSelectLine,
}: {
  acca: SmartAcca;
  isPick: boolean;
  deltas: Record<string, number>;
  onSelectLine: (lineKey: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={`rounded-xl bg-white border p-3 space-y-2.5 ${isPick ? "border-emerald-500 ring-1 ring-emerald-500" : "border-[#cbd5e1]"}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold ${TIER_STYLE[acca.tier]}`}>{acca.tier}</span>
          <span className="text-xs font-extrabold text-neutral-950 truncate">{acca.title}</span>
          {isPick && <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">PICK OF THE DAY</span>}
        </div>
        <span className="text-lg font-mono font-extrabold text-neutral-950 tabular-nums">{acca.combinedOdds.toFixed(2)}x</span>
      </div>
      <ul className="space-y-1">
        {acca.legs.map((l) => (
          <li key={l.id} className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 ${l.id === acca.weakestLegId ? "border-amber-300 bg-amber-50" : "border-[#e2e8f0] bg-[#f8fafc]"}`}>
            <button type="button" onClick={() => onSelectLine(l.lineKey)} className="min-w-0 text-left cursor-pointer">
              <div className="text-[11px] font-bold text-neutral-900 truncate">{l.fixture}</div>
              <div className="text-[10px] font-mono text-neutral-600 truncate">{l.league} · {l.kickoffLabel}</div>
            </button>
            <div className="text-right shrink-0 text-[11px] font-mono font-bold text-neutral-900">
              {l.selectionLabel} @ {l.odds.toFixed(2)}
              <DeltaChip delta={deltas[l.id]} />
              <div className="text-[10px] font-normal text-neutral-600">{l.probPct}%{l.id === acca.weakestLegId ? " · weakest" : ""}</div>
            </div>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Est. win" value={`${acca.combinedProbPct}%`} sub={`low ${acca.combinedProbLowPct}%`} />
        <Stat label="Fair odds" value={`${acca.fairOdds.toFixed(2)}x`} />
        <Stat label="EV" value={`${acca.evPct >= 0 ? "+" : ""}${acca.evPct}%`} sub={`cons. ${acca.evLowPct >= 0 ? "+" : ""}${acca.evLowPct}%`} tone={acca.evPct >= 0 ? "text-emerald-700" : "text-rose-700"} />
      </div>
      <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#f1f5f9]">
        <span className="text-[11px] font-mono text-neutral-700">{acca.stake > 0 ? `Stake up to ${formatInr(acca.stake)}` : "Watch only"}</span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(slipAsText(acca));
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="rounded-lg bg-neutral-900 text-white px-3 py-1 text-[11px] font-bold hover:bg-neutral-700 cursor-pointer"
        >
          {copied ? "Copied" : "Copy slip"}
        </button>
      </div>
    </div>
  );
}

export function DayBoardAccumulators({
  mode,
  prePicks,
  livePicks,
  bankroll,
  settledRows = 0,
  onSelectLine,
}: {
  mode: AccaMode;
  prePicks: DayBoardPick[];
  livePicks: LiveBoardPick[];
  bankroll: number;
  settledRows?: number;
  onSelectLine: (lineKey: string) => void;
}) {
  const [target, setTarget] = useState<number>(10);
  const [targetText, setTargetText] = useState<string>("10");
  const [tol, setTol] = useState<number>(3);
  const [locked, setLocked] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [stakeText, setStakeText] = useState<string>("100");
  const [copied, setCopied] = useState(false);
  const [deltas, setDeltas] = useState<Record<string, number>>({});
  const [updatedAt, setUpdatedAt] = useState<number>(Date.now());
  const [now, setNow] = useState<number>(Date.now());
  const prevOdds = useRef<Record<string, number>>({});

  // reset manual choices when switching between pre-match and in-play
  useEffect(() => {
    setLocked([]);
    setExcluded([]);
  }, [mode]);

  const looseCands: AccaCandidate[] = useMemo(
    () => (mode === "pre-match" ? looseCandidatesFromPrePicks(prePicks) : looseCandidatesFromLivePicks(livePicks)),
    [mode, prePicks, livePicks]
  );
  const strictCands: AccaCandidate[] = useMemo(
    () => (mode === "pre-match" ? candidatesFromPrePicks(prePicks) : candidatesFromLivePicks(livePicks)),
    [mode, prePicks, livePicks]
  );

  // continuous refresh: flag every price that moved since the last sync, and show when data last arrived
  useEffect(() => {
    const d: Record<string, number> = {};
    let changed = false;
    for (const c of looseCands) {
      const prev = prevOdds.current[c.id];
      if (prev !== undefined && Math.abs(prev - c.odds) >= 0.005) {
        d[c.id] = Number((c.odds - prev).toFixed(2));
        changed = true;
      }
      prevOdds.current[c.id] = c.odds;
    }
    setUpdatedAt(Date.now());
    if (!changed) return;
    setDeltas(d);
    const t = setTimeout(() => setDeltas({}), 10000);
    return () => clearTimeout(t);
  }, [looseCands]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const result = useMemo(
    () => buildTargetAccumulator(looseCands, { targetOdds: target, tolerancePct: tol, bankroll, mode, locked, excluded }),
    [looseCands, target, tol, bankroll, mode, locked, excluded]
  );
  const acca = result.acca;

  const readyMade = useMemo(() => buildSmartAccumulators(strictCands, { mode, bankroll }), [strictCands, mode, bankroll]);
  const pickOfDay = useMemo(
    () => (readyMade.length > 0 ? [...readyMade].sort((a, b) => b.evLowPct - a.evLowPct)[0].id : null),
    [readyMade]
  );

  const setTargetValue = (v: number) => {
    const c = Math.min(MAX_TARGET_ODDS, Math.max(MIN_TARGET_ODDS, v));
    setTarget(c);
    setTargetText(String(c));
  };
  const stake = Math.max(0, Number(stakeText) || 0);
  const ageSec = Math.max(0, Math.round((now - updatedAt) / 1000));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-[#cbd5e1] px-3 py-2 text-[11px] font-mono text-neutral-700">
        <span>
          {mode === "pre-match"
            ? "Pre-match accumulators from stored pre-match odds and settled-match history."
            : "In-play accumulators from stored live odds. Ticks older than 10 minutes are dropped."}
        </span>
        <span className="flex items-center gap-2">
          <span className={`inline-block w-2 h-2 rounded-full ${ageSec > 90 ? "bg-amber-500" : "bg-emerald-500"}`} aria-hidden="true" />
          Odds updated {ageSec}s ago · {looseCands.length} matches in pool · calibrated on {settledRows} settled rows
        </span>
      </div>

      {/* Target odds builder */}
      <div className="rounded-xl bg-white border border-[#cbd5e1] p-4 space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-xs font-extrabold text-neutral-950">Target odds builder</div>
            <div className="text-[11px] text-neutral-600">Pick any total from {MIN_TARGET_ODDS}x to {MAX_TARGET_ODDS.toLocaleString("en-US")}x. The builder assembles real stored odds to match it.</div>
          </div>
          <label className="flex items-center gap-2">
            <span className="text-[11px] font-mono text-neutral-600">Target</span>
            <input
              type="number"
              inputMode="decimal"
              min={MIN_TARGET_ODDS}
              max={MAX_TARGET_ODDS}
              step="any"
              value={targetText}
              onChange={(e) => {
                setTargetText(e.target.value);
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= MIN_TARGET_ODDS) setTarget(Math.min(MAX_TARGET_ODDS, v));
              }}
              onBlur={() => setTargetValue(Number(targetText) || 10)}
              aria-label="Target total odds"
              className="w-28 rounded-lg border border-[#cbd5e1] bg-white px-2.5 py-1.5 text-base font-mono font-extrabold text-neutral-950 tabular-nums"
            />
            <span className="text-base font-mono font-extrabold text-neutral-950">x</span>
          </label>
        </div>

        <input
          type="range"
          min={0}
          max={100}
          step={0.5}
          value={oddsToSlider(target)}
          onChange={(e) => setTargetValue(sliderToOdds(Number(e.target.value)))}
          aria-label="Target odds slider (logarithmic)"
          className="w-full accent-neutral-900 cursor-pointer"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={target === p}
                onClick={() => setTargetValue(p)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border cursor-pointer ${
                  target === p ? "bg-neutral-900 text-white border-neutral-900" : "bg-white text-neutral-800 border-[#cbd5e1] hover:bg-neutral-100"
                }`}
              >
                {p.toLocaleString("en-US")}x
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 text-[11px] font-mono">
            <span className="text-neutral-600">Tolerance</span>
            {TOLERANCES.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={tol === t}
                onClick={() => setTol(t)}
                className={`px-2 py-1 rounded-lg border font-bold cursor-pointer ${tol === t ? "bg-neutral-900 text-white border-neutral-900" : "bg-white text-neutral-700 border-[#cbd5e1]"}`}
              >
                ±{t}%
              </button>
            ))}
          </div>
        </div>

        {acca ? (
          <div className="rounded-xl border border-[#cbd5e1] bg-[#f8fafc] p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold ${TIER_STYLE.TARGET}`}>TARGET</span>
                <span className="text-sm font-extrabold text-neutral-950 tabular-nums">
                  {acca.combinedOdds.toLocaleString("en-US", { maximumFractionDigits: 2 })}x · {acca.legs.length} legs
                </span>
                <span className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold ${RISK_STYLE[acca.risk]}`}>{acca.risk} RISK</span>
              </div>
              <span className={`text-[11px] font-mono font-bold ${result.reached ? "text-emerald-700" : "text-amber-800"}`}>
                {result.reached ? "✓ Target reached" : "Closest match"} ({result.gapPct >= 0 ? "+" : ""}{result.gapPct}% vs {result.targetOdds.toLocaleString("en-US")}x)
              </span>
            </div>

            <ul className="space-y-1">
              {acca.legs.map((l, i) => {
                const isLocked = locked.includes(l.id);
                return (
                  <li key={l.id} className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 bg-white ${l.id === acca.weakestLegId ? "border-amber-300" : "border-[#e2e8f0]"}`}>
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-5 text-[10px] font-mono text-neutral-500 text-right">{i + 1}</span>
                      <button type="button" onClick={() => onSelectLine(l.lineKey)} className="min-w-0 text-left cursor-pointer">
                        <div className="text-[11px] font-bold text-neutral-900 truncate">{l.fixture}</div>
                        <div className="text-[10px] font-mono text-neutral-600 truncate">
                          {l.league} · {l.kickoffLabel}
                          {l.ageMinutes !== null ? ` · tick ${l.ageMinutes}m` : ` · n=${l.sampleSize}`}
                        </div>
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="text-right text-[11px] font-mono font-bold text-neutral-900">
                        {l.selectionLabel} @ {l.odds.toFixed(2)}
                        <DeltaChip delta={deltas[l.id]} />
                        <div className="text-[10px] font-normal text-neutral-600">{l.probPct}%{l.id === acca.weakestLegId ? " · weakest" : ""}</div>
                      </div>
                      <button
                        type="button"
                        aria-pressed={isLocked}
                        onClick={() => setLocked((cur) => (isLocked ? cur.filter((x) => x !== l.id) : [...cur, l.id]))}
                        className={`px-1.5 py-1 rounded-md border text-[10px] font-bold cursor-pointer ${isLocked ? "bg-neutral-900 text-white border-neutral-900" : "bg-white text-neutral-700 border-[#cbd5e1]"}`}
                      >
                        {isLocked ? "Locked" : "Lock"}
                      </button>
                      <button
                        type="button"
                        disabled={isLocked}
                        onClick={() => setExcluded((cur) => [...cur, l.id])}
                        className="px-1.5 py-1 rounded-md border border-[#cbd5e1] bg-white text-[10px] font-bold text-neutral-700 hover:bg-neutral-100 disabled:opacity-40 cursor-pointer"
                      >
                        Swap
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <Stat label="Chance all win" value={`${acca.combinedProbPct < 0.1 ? "<0.1" : acca.combinedProbPct}%`} sub={`about 1 in ${acca.hitOneIn.toLocaleString("en-US")}`} />
              <Stat label="Fair odds" value={`${acca.fairOdds.toLocaleString("en-US", { maximumFractionDigits: 1 })}x`} sub={`priced ${acca.combinedOdds.toLocaleString("en-US", { maximumFractionDigits: 1 })}x`} />
              <Stat label="EV" value={`${acca.evPct >= 0 ? "+" : ""}${acca.evPct}%`} sub={`cons. ${acca.evLowPct >= 0 ? "+" : ""}${acca.evLowPct}%`} tone={acca.evPct >= 0 ? "text-emerald-700" : "text-rose-700"} />
              <div className="rounded-lg bg-white border border-[#cbd5e1] px-2.5 py-2 font-mono">
                <label className="text-[10px] text-neutral-500" htmlFor="acca-stake">Stake (₹)</label>
                <input
                  id="acca-stake"
                  type="number"
                  min={0}
                  value={stakeText}
                  onChange={(e) => setStakeText(e.target.value)}
                  className="block w-full bg-transparent text-sm font-bold text-neutral-900 tabular-nums"
                />
                <div className="text-[10px] text-neutral-600">return {formatInr(stake * acca.combinedOdds)}</div>
              </div>
            </div>

            <div className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-mono ${acca.evLowPct > 0 ? "bg-emerald-50 text-emerald-900 border-emerald-200" : acca.risk === "EXTREME" ? "bg-rose-50 text-rose-900 border-rose-200" : "bg-amber-50 text-amber-950 border-amber-200"}`}>
              {result.message} {acca.note}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-mono text-neutral-700">
                {acca.stake > 0 ? `Model-suggested stake up to ${formatInr(acca.stake)} (¼ Kelly, max 1%)` : "No model stake: the conservative edge is not positive."}
              </span>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => { setLocked([]); setExcluded([]); }} className="rounded-lg border border-[#cbd5e1] bg-white px-3 py-1 text-[11px] font-bold text-neutral-800 hover:bg-neutral-100 cursor-pointer">
                  Rebuild
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(slipAsText(acca));
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="rounded-lg bg-neutral-900 text-white px-3 py-1 text-[11px] font-bold hover:bg-neutral-700 cursor-pointer"
                >
                  {copied ? "Copied" : "Copy slip"}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-[#cbd5e1] bg-[#f8fafc] p-5 text-center text-xs text-neutral-700">
            {result.message}{" "}
            {mode === "pre-match" ? "Try a wider kickoff window (24H) to give the builder more matches." : "Live legs appear when fresh ENTER or WAIT ticks are available."}
          </div>
        )}

        {acca && !result.reached && (
          <div className="text-[11px] font-mono text-neutral-600">
            Highest total possible from the {result.poolSize} matches in the pool: {result.maxReachable.toLocaleString("en-US")}x.
          </div>
        )}
      </div>

      {/* Ready-made accumulators */}
      <div className="text-[11px] font-extrabold uppercase tracking-wide text-neutral-700 px-1">Ready-made accumulators</div>
      {readyMade.length > 0 ? (
        <div className="grid grid-cols-1 xl:grid-cols-3 md:grid-cols-2 gap-3">
          {readyMade.map((a) => (
            <ReadyMadeCard key={a.id} acca={a} isPick={a.id === pickOfDay} deltas={deltas} onSelectLine={onSelectLine} />
          ))}
        </div>
      ) : (
        <div className="rounded-xl bg-white border border-[#cbd5e1] p-5 text-center text-xs text-neutral-700">
          No ready-made accumulator clears the edge bar right now. Use the target builder above.
        </div>
      )}
      <div className="text-[11px] text-neutral-600 px-1">
        Accumulators multiply the bookmaker margin and every leg's error. The higher the target, the less likely it wins: read the "chance all win" figure before choosing a stake.
      </div>
    </div>
  );
}
