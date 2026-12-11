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

const PRESETS = [2, 5, 10, 50, 100, 500, 1000];
const TOLERANCES = [1, 3, 5];
const STAKE_CHIPS = [100, 500, 1000, 2500];

const FAKE_OR_SIM_RE =
  /\b(SRL|VIRTUAL|E-?SOCCER|E-?BASKETBALL|E-?TENNIS|E-?HOCKEY|ESPORTS?|CYBER|SIMULATED|FIFA\s*VOLTA|NBA\s*2K|CS2|CS:GO|DOTA\s*2|VALORANT)\b/i;

function isGenuineCandidate(c: AccaCandidate): boolean {
  const fixture = String(c?.fixture ?? "").trim();
  const selection = String(c?.selectionLabel ?? "").trim();
  const league = String(c?.league ?? "").trim();
  const odds = Number(c?.odds);
  const prob = Number(c?.probPct);
  if (!fixture || !selection) return false;
  if (!Number.isFinite(odds) || odds <= 1.02 || odds > 250) return false;
  if (!Number.isFinite(prob) || prob <= 0 || prob > 100) return false;
  if (FAKE_OR_SIM_RE.test(`${fixture} ${selection} ${league}`)) return false;
  return true;
}

function sanitizeCandidates(list: AccaCandidate[]): AccaCandidate[] {
  const seenMatch = new Set<string>();
  const out: AccaCandidate[] = [];
  for (const item of list) {
    if (!isGenuineCandidate(item)) continue;
    const matchKey = String((item as { matchId?: string; lineKey?: string }).matchId || item.lineKey || item.fixture).trim().toLowerCase();
    if (matchKey && seenMatch.has(matchKey)) continue;
    if (matchKey) seenMatch.add(matchKey);
    out.push(item);
  }
  return out;
}

function formatInr(amount: number): string {
  return `₹${Math.round(Number.isFinite(amount) ? amount : 0).toLocaleString("en-IN")}`;
}

const TIER_STYLE: Record<SmartAcca["tier"], string> = {
  SAFE: "bg-emerald-600 text-white dark:bg-emerald-400 dark:text-slate-950",
  BALANCED: "bg-sky-700 text-white dark:bg-sky-400 dark:text-slate-950",
  VALUE: "bg-amber-500 text-amber-950 dark:bg-amber-400 dark:text-slate-950",
  TARGET: "bg-slate-900 text-white dark:bg-slate-200 dark:text-slate-950",
};

const RISK_STYLE: Record<AccaRisk, string> = {
  LOW: "bg-emerald-50 text-emerald-900 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-700",
  MEDIUM: "bg-sky-50 text-sky-900 border-sky-300 dark:bg-sky-950/70 dark:text-sky-200 dark:border-sky-700",
  HIGH: "bg-amber-50 text-amber-950 border-amber-300 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700",
  EXTREME: "bg-rose-50 text-rose-900 border-rose-300 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-700",
};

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
      className={`ml-1 px-1 rounded text-[9.5px] font-mono font-bold ${
        up
          ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
          : "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200"
      }`}
    >
      {up ? "▲" : "▼"} {Math.abs(delta).toFixed(2)}
    </span>
  );
}

function Stat({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
}) {
  return (
    <div className="min-w-0 rounded-lg bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700/80 px-2 py-1.5 font-mono">
      <div className="text-[9.5px] uppercase tracking-tight text-slate-500 dark:text-slate-400 truncate">{label}</div>
      <div className={`text-xs font-bold tabular-nums truncate ${tone ?? "text-slate-900 dark:text-slate-100"}`}>{value}</div>
      {sub && <div className="text-[9.5px] text-slate-500 dark:text-slate-400 truncate">{sub}</div>}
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
    <div
      className={`min-w-0 flex flex-col rounded-xl bg-white dark:bg-slate-950 border p-2.5 gap-2 ${
        isPick
          ? "border-emerald-500 ring-1 ring-emerald-500/70"
          : "border-slate-200 dark:border-slate-800"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold shrink-0 ${TIER_STYLE[acca.tier]}`}>
            {acca.tier}
          </span>
          <span className="text-[11px] font-extrabold text-slate-950 dark:text-slate-100 truncate">{acca.title}</span>
          {isPick && (
            <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-900 dark:text-emerald-200 text-[9px] font-bold shrink-0">
              TOP EV
            </span>
          )}
        </div>
        <span className="text-sm font-mono font-extrabold text-slate-950 dark:text-slate-100 tabular-nums shrink-0">
          {acca.combinedOdds.toFixed(2)}x
        </span>
      </div>

      <ul className="space-y-1">
        {acca.legs.map((l) => (
          <li
            key={l.id}
            className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1 ${
              l.id === acca.weakestLegId
                ? "border-amber-300 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/40"
                : "border-slate-200/90 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60"
            }`}
          >
            <button
              type="button"
              onClick={() => onSelectLine(l.lineKey)}
              className="min-w-0 flex-1 text-left cursor-pointer"
            >
              <div className="text-[10.5px] font-bold text-slate-900 dark:text-slate-100 truncate">{l.fixture}</div>
              <div className="text-[9.5px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {l.league} · {l.kickoffLabel}
              </div>
            </button>
            <div className="text-right shrink-0 text-[10.5px] font-mono font-bold text-slate-900 dark:text-slate-100">
              <span>{l.selectionLabel} @ {l.odds.toFixed(2)}</span>
              <DeltaChip delta={deltas[l.id]} />
              <div className="text-[9.5px] font-normal text-slate-500 dark:text-slate-400">
                {l.probPct}%{l.id === acca.weakestLegId ? " · weak" : ""}
              </div>
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-auto space-y-1.5">
        <div className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/60 px-2 py-1 text-[10px] font-mono whitespace-nowrap">
          <span className="text-slate-600 dark:text-slate-400">
            Win <strong className="text-slate-900 dark:text-slate-100">{acca.combinedProbPct < 0.1 ? "<0.1" : acca.combinedProbPct}%</strong>
          </span>
          <span className="text-slate-300 dark:text-slate-600 select-none">|</span>
          <span className="text-slate-600 dark:text-slate-400">
            Fair <strong className="text-slate-900 dark:text-slate-100">{acca.fairOdds.toLocaleString("en-US", { maximumFractionDigits: 2 })}x</strong> <span className="text-[9px]">({acca.legs.length}L)</span>
          </span>
          <span className="text-slate-300 dark:text-slate-600 select-none">|</span>
          <span className={acca.evPct >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}>
            EV <strong>{acca.evPct >= 0 ? "+" : ""}{acca.evPct}%</strong> <span className="text-[9px] text-slate-500 dark:text-slate-400">({acca.evLowPct >= 0 ? "+" : ""}{acca.evLowPct}%)</span>
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
          <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400 truncate">
            {acca.stake > 0 ? `Max ₹${Math.round(acca.stake).toLocaleString("en-IN")}` : "Watch only"}
          </span>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(slipAsText(acca));
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="rounded-md bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-950 px-2.5 py-0.5 text-[10px] font-bold hover:opacity-90 cursor-pointer shrink-0"
          >
            {copied ? "Copied" : "Copy slip"}
          </button>
        </div>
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

  useEffect(() => {
    setLocked([]);
    setExcluded([]);
  }, [mode]);

  const looseCands: AccaCandidate[] = useMemo(() => {
    const raw = mode === "pre-match" ? looseCandidatesFromPrePicks(prePicks) : looseCandidatesFromLivePicks(livePicks);
    return sanitizeCandidates(raw);
  }, [mode, prePicks, livePicks]);

  const strictCands: AccaCandidate[] = useMemo(() => {
    const raw = mode === "pre-match" ? candidatesFromPrePicks(prePicks) : candidatesFromLivePicks(livePicks);
    return sanitizeCandidates(raw);
  }, [mode, prePicks, livePicks]);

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
    () =>
      buildTargetAccumulator(looseCands, {
        targetOdds: target,
        tolerancePct: tol,
        bankroll,
        mode,
        locked,
        excluded,
      }),
    [looseCands, target, tol, bankroll, mode, locked, excluded]
  );
  const acca = result.acca;

  const readyMade = useMemo(
    () => buildSmartAccumulators(strictCands, { mode, bankroll }),
    [strictCands, mode, bankroll]
  );
  const pickOfDay = useMemo(
    () => (readyMade.length > 0 ? [...readyMade].sort((a, b) => b.evLowPct - a.evLowPct)[0].id : null),
    [readyMade]
  );

  const duplicateLeagues = useMemo(() => {
    if (!acca) return [];
    const counts = new Map<string, number>();
    for (const l of acca.legs) {
      const lg = String(l.league || "").trim();
      if (!lg) continue;
      counts.set(lg, (counts.get(lg) ?? 0) + 1);
    }
    return [...counts.entries()].filter(([, n]) => n > 1).map(([lg, n]) => `${lg} (${n})`);
  }, [acca]);

  const setTargetValue = (v: number) => {
    const c = Math.min(MAX_TARGET_ODDS, Math.max(MIN_TARGET_ODDS, v));
    setTarget(c);
    setTargetText(String(c));
  };

  const stake = Math.max(0, Number(stakeText) || 0);
  const ageSec = Math.max(0, Math.round((now - updatedAt) / 1000));
  const canSwapWeakest = Boolean(
    acca?.weakestLegId && !locked.includes(acca.weakestLegId) && !excluded.includes(acca.weakestLegId)
  );

  return (
    <div className="space-y-2.5">
      {/* Compact telemetry bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-[10.5px] font-mono text-slate-600 dark:text-slate-400">
        <span className="truncate">
          {mode === "pre-match"
            ? "Genuine pre-match odds & settled history (sim/SRL excluded)."
            : "Genuine live odds ticks (sim/SRL & stale >10m excluded)."}
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          <span
            className={`inline-block w-2 h-2 rounded-full ${ageSec > 90 ? "bg-amber-500" : "bg-emerald-500"}`}
            aria-hidden="true"
          />
          {ageSec}s · {looseCands.length} verified matches · {settledRows} settled
        </span>
      </div>

      {/* Compact 12-col split: Builder Controls (left) + Live Assembled Slip (right) */}
      <div className="flex flex-col gap-3">
        <div className="bg-gradient-to-r from-indigo-50/80 via-white to-sky-50/70 dark:from-slate-900 dark:via-slate-900/95 dark:to-indigo-950/40 border-indigo-200/80 dark:border-indigo-800/60 rounded-xl bg-gradient-to-r from-indigo-50/80 via-white to-sky-50/70 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold text-slate-950 dark:text-slate-100">Target builder</div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {MIN_TARGET_ODDS}x–{MAX_TARGET_ODDS.toLocaleString("en-US")}x from verified matches
              </div>
            </div>
            <label className="flex items-center gap-1.5 shrink-0">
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
                className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-xs font-mono font-extrabold text-slate-950 dark:text-slate-100 tabular-nums"
                id="src-components-dayboardaccumulators-targettext-1"
                name="targetText"
              />
              <span className="text-xs font-mono font-extrabold text-slate-950 dark:text-slate-100">x</span>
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
            className="w-full accent-slate-900 dark:accent-slate-200 cursor-pointer"
            id="src-components-dayboardaccumulators-oddstoslider_target-2"
            name="oddsToSlider_target"
          />

          <div className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 text-[10px] font-mono">
            <div className="flex flex-wrap xl:flex-nowrap items-center gap-1">
              {PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={target === p}
                  onClick={() => setTargetValue(p)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border whitespace-nowrap cursor-pointer ${
                    target === p
                      ? "bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-950 border-slate-900 dark:border-slate-200"
                      : "bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  }`}
                >
                  {p.toLocaleString("en-US")}x
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <span className="text-slate-500 dark:text-slate-400">Tol</span>
              {TOLERANCES.map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tol === t}
                  onClick={() => setTol(t)}
                  className={`px-1.5 py-0.5 rounded border font-bold cursor-pointer ${
                    tol === t
                      ? "bg-indigo-600 dark:bg-indigo-400 text-white dark:text-slate-950 border-indigo-700 dark:border-indigo-300"
                      : "bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                  }`}
                >
                  ±{t}%
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1">
              {STAKE_CHIPS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setStakeText(String(amt))}
                  className={`px-1.5 py-0.5 rounded border font-bold cursor-pointer ${
                    stake === amt
                      ? "bg-emerald-600 dark:bg-emerald-400 text-white dark:text-slate-950 border-emerald-700 dark:border-emerald-300"
                      : "bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                  }`}
                >
                  ₹{amt >= 1000 ? `${amt / 1000}k` : amt}
                </button>
              ))}
            </div>
          </div>

          {acca && !result.reached && (
            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
              Pool max ({result.poolSize} verified): {result.maxReachable.toLocaleString("en-US")}x
            </div>
          )}
        </div>

        {/* Right: Assembled Slip */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 items-stretch">
        <div className="flex flex-col justify-between rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5 space-y-2">
          {acca ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold ${TIER_STYLE.TARGET}`}>
                    TARGET
                  </span>
                  <span className="text-xs font-extrabold text-slate-950 dark:text-slate-100 tabular-nums">
                    {acca.combinedOdds.toLocaleString("en-US", { maximumFractionDigits: 2 })}x · {acca.legs.length} legs
                  </span>
                  <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-bold ${RISK_STYLE[acca.risk]}`}>
                    {acca.risk}
                  </span>
                  {duplicateLeagues.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-200 text-[9px] font-mono font-bold">
                      Same league: {duplicateLeagues.join(", ")}
                    </span>
                  )}
                </div>
                <span className={`text-[10px] font-mono font-bold ${result.reached ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}`}>
                  {result.reached ? "✓ Reached" : "Closest"} ({result.gapPct >= 0 ? "+" : ""}{result.gapPct}% vs {result.targetOdds.toLocaleString("en-US")}x)
                </span>
              </div>

              <ul className="space-y-1 max-h-52 overflow-y-auto pr-0.5">
                {acca.legs.map((l, i) => {
                  const isLocked = locked.includes(l.id);
                  return (
                    <li
                      key={l.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1 ${
                        l.id === acca.weakestLegId
                          ? "border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/35"
                          : "border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className="w-4 text-[9.5px] font-mono text-slate-400 text-right shrink-0">{i + 1}</span>
                        <button type="button" onClick={() => onSelectLine(l.lineKey)} className="min-w-0 text-left cursor-pointer">
                          <div className="text-[10.5px] font-bold text-slate-900 dark:text-slate-100 truncate">{l.fixture}</div>
                          <div className="text-[9.5px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            {l.league} · {l.kickoffLabel}
                            {l.ageMinutes !== null ? ` · ${l.ageMinutes}m` : ` · n=${l.sampleSize}`}
                          </div>
                        </button>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <div className="text-right text-[10.5px] font-mono font-bold text-slate-900 dark:text-slate-100">
                          <span>{l.selectionLabel} @ {l.odds.toFixed(2)}</span>
                          <DeltaChip delta={deltas[l.id]} />
                          <div className="text-[9px] font-normal text-slate-500 dark:text-slate-400">
                            {l.probPct}%{l.id === acca.weakestLegId ? " · weak" : ""}
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-pressed={isLocked}
                          onClick={() => setLocked((cur) => (isLocked ? cur.filter((x) => x !== l.id) : [...cur, l.id]))}
                          className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold cursor-pointer ${
                            isLocked
                              ? "bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-950 border-slate-900"
                              : "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700"
                          }`}
                        >
                          {isLocked ? "Locked" : "Lock"}
                        </button>
                        <button
                          type="button"
                          disabled={isLocked}
                          onClick={() => setExcluded((cur) => [...cur, l.id])}
                          className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[9.5px] font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                        >
                          Swap
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>

              <div className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-x-2 gap-y-1 rounded-lg border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/60 px-2.5 py-1.5 text-[10.5px] font-mono whitespace-nowrap">
                <span className="text-slate-600 dark:text-slate-400">
                  Win <strong className="text-slate-900 dark:text-slate-100">{acca.combinedProbPct < 0.1 ? "<0.1" : acca.combinedProbPct}%</strong> <span className="text-[9.5px]">(1/{acca.hitOneIn.toLocaleString("en-US")})</span>
                </span>
                <span className="text-slate-300 dark:text-slate-600 select-none">|</span>
                <span className="text-slate-600 dark:text-slate-400">
                  Fair <strong className="text-slate-900 dark:text-slate-100">{acca.fairOdds.toLocaleString("en-US", { maximumFractionDigits: 1 })}x</strong> <span className="text-[9.5px]">vs {acca.combinedOdds.toLocaleString("en-US", { maximumFractionDigits: 1 })}x</span>
                </span>
                <span className="text-slate-300 dark:text-slate-600 select-none">|</span>
                <span className={acca.evPct >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}>
                  EV <strong>{acca.evPct >= 0 ? "+" : ""}{acca.evPct}%</strong> <span className="text-[9.5px] text-slate-500 dark:text-slate-400">({acca.evLowPct >= 0 ? "+" : ""}{acca.evLowPct}%)</span>
                </span>
                <span className="text-slate-300 dark:text-slate-600 select-none">|</span>
                <div className="flex items-center gap-1">
                  <label className="text-[9.5px] uppercase text-slate-500 dark:text-slate-400" htmlFor="acca-stake">
                    Stake
                  </label>
                  <input
                    id="acca-stake"
                    type="number"
                    min={0}
                    value={stakeText}
                    onChange={(e) => setStakeText(e.target.value)}
                    className="w-12 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-1 py-0.5 text-[10.5px] font-bold text-slate-900 dark:text-slate-100 tabular-nums"
                  />
                  <span className="text-slate-600 dark:text-slate-300 font-bold">
                    &rarr; {formatInr(stake * acca.combinedOdds)}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 text-[10px] font-mono">
                <span className="text-slate-600 dark:text-slate-400 truncate">
                  {acca.stake > 0 ? `Suggested ₹ ${formatInr(acca.stake)} (¼ Kelly)` : "Watch only (cons. EV ≤ 0)"}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {canSwapWeakest && (
                    <button
                      type="button"
                      onClick={() => acca.weakestLegId && setExcluded((cur) => [...cur, acca.weakestLegId!])}
                      className="rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 px-2 py-1 font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100 cursor-pointer"
                    >
                      Swap weak
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setLocked([]);
                      setExcluded([]);
                    }}
                    className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-100 cursor-pointer"
                  >
                    Rebuild
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(slipAsText(acca));
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                    className="rounded-md bg-slate-900 dark:bg-slate-200 text-white dark:text-slate-950 px-2.5 py-1 font-bold hover:opacity-90 cursor-pointer"
                  >
                    {copied ? "Copied" : "Copy slip"}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              {result.message}{" "}
              {mode === "pre-match" ? "Widen the kickoff window (24H) for more verified matches." : "Waiting for fresh verified live ticks."}
            </div>
          )}
        </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-mono font-extrabold tracking-wider uppercase">ACCA #2</span>
                <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  {readyMade.length > 0 ? `${readyMade[0].combinedOdds.toFixed(2)}x · ${readyMade[0].legs.length} legs` : "Secondary Slot"}
                </span>
              </div>
              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                {readyMade.length > 0 ? `Ready-made (${readyMade.length})` : "Standby"}
              </span>
            </div>
            {readyMade.length > 0 ? (
              <>
                <div className="space-y-1.5">
                  {readyMade[0].legs.slice(0, 4).map((leg, idx) => (
                    <div key={idx} className="rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/60 px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-slate-900 dark:text-slate-100 truncate">{leg.fixture}</div>
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">{leg.league}</div>
                      </div>
                      <div className="text-[11px] font-mono font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                        {leg.selectionLabel} @ {leg.odds.toFixed(2)}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-auto pt-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[10px] font-mono text-slate-600 dark:text-slate-400">
                  <span>Combined: <strong className="text-slate-900 dark:text-slate-100">{readyMade[0].combinedOdds.toFixed(2)}x</strong></span>
                  <span>Legs: <strong className="text-slate-900 dark:text-slate-100">{readyMade[0].legs.length}</strong></span>
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-6 px-3">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">No 2nd accumulator active yet</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">When a ready-made slip clears the edge threshold, it will appear side-by-side here.</div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Ready-made accumulators */}
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          Ready-made accumulators ({readyMade.length})
        </span>
        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
          Margin & leg risk compound multiplicatively
        </span>
      </div>

      {readyMade.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {readyMade.map((a) => (
            <ReadyMadeCard key={a.id} acca={a} isPick={a.id === pickOfDay} deltas={deltas} onSelectLine={onSelectLine} />
          ))}
        </div>
      ) : (
        <div className="rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
          No ready-made slip clears the edge threshold right now; use the target builder above.
        </div>
      )}
    </div>
  );
}
