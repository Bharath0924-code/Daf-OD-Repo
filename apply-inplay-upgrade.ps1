<#
.SYNOPSIS
  In-Play upgrade for ovrline-terminal (Dream Quantum Terminal). Does NOT touch Day Board.

.DESCRIPTION
  1. Backs up every file it will change into .inplay-backup-<timestamp>
  2. Adds: In-Play prediction board, In-Play model, signal log + grading routes, data diagnostics route, SQL
  3. Patches page.tsx ONLY where exact anchors are found (otherwise prints what to do by hand)
  4. Applies the Over/Under-only filter to liveFeedModel.ts and livePatternModel.ts when their anchors match
  5. Runs  npx tsc --noEmit  and reports the result
  Day Board files are hashed before and after to prove they were not changed.

.EXAMPLES
  .\apply-inplay-upgrade.ps1 -DryRun     # show what would happen, change nothing
  .\apply-inplay-upgrade.ps1             # apply
  .\apply-inplay-upgrade.ps1 -Rollback   # undo the last run
#>
[CmdletBinding()]
param(
  [string]$ProjectRoot = (Get-Location).Path,
  [switch]$DryRun,
  [switch]$SkipPatch,
  [switch]$SkipTsc,
  [switch]$Rollback
)

$ErrorActionPreference = 'Stop'
Set-Location $ProjectRoot
function Info($m) { Write-Host $m -ForegroundColor Cyan }
function Ok($m)   { Write-Host $m -ForegroundColor Green }
function Warn($m) { Write-Host $m -ForegroundColor Yellow }
function Fail($m) { Write-Host $m -ForegroundColor Red }
$utf8 = New-Object System.Text.UTF8Encoding($false)

if (-not (Test-Path 'package.json') -or ((Get-Content 'package.json' -Raw) -notmatch '"next"')) {
  Fail 'This is not the project root (package.json with "next" not found). cd into ovrline-terminal and run again.'
  exit 1
}

# ---------------------------------------------------------------- rollback
if ($Rollback) {
  $b = Get-ChildItem -Directory -Filter '.inplay-backup-*' | Sort-Object Name -Descending | Select-Object -First 1
  if (-not $b) { Fail 'No .inplay-backup-* folder found.'; exit 1 }
  Info "Restoring from $($b.Name)"
  Get-ChildItem $b.FullName -Recurse -File | Where-Object { $_.Name -ne 'created.txt' } | ForEach-Object {
    $rel = $_.FullName.Substring($b.FullName.Length + 1)
    $dest = Join-Path $ProjectRoot $rel
    New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
    Copy-Item $_.FullName $dest -Force
    Write-Host "  restored $rel"
  }
  $created = Join-Path $b.FullName 'created.txt'
  if (Test-Path $created) {
    Get-Content $created | ForEach-Object { if ($_ -and (Test-Path $_)) { Remove-Item $_ -Force; Write-Host "  removed $_" } }
  }
  Ok 'Rollback finished.'
  exit 0
}

# ---------------------------------------------------------------- Day Board guard
$protected = @('src/components/DayBoard.tsx', 'src/components/DayBoardAccumulators.tsx', 'src/lib/dayBoardEngine.ts')
$before = @{}
foreach ($p in $protected) { if (Test-Path $p) { $before[$p] = (Get-FileHash $p -Algorithm SHA256).Hash } }

# ---------------------------------------------------------------- backup helpers
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $ProjectRoot ".inplay-backup-$stamp"
$createdList = New-Object System.Collections.Generic.List[string]
if (-not $DryRun) { New-Item -ItemType Directory -Force -Path $backup | Out-Null }

function Backup-File($rel) {
  if ($DryRun -or -not (Test-Path $rel)) { return }
  $dest = Join-Path $backup $rel
  if (Test-Path $dest) { return }   # keep the FIRST copy only
  New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
  Copy-Item $rel $dest -Force
}

function Patch-Once($rel, $anchor, $replacement, $label) {
  if (-not (Test-Path $rel)) { Warn "  skipped ($label): $rel not found"; return $false }
  $path = (Resolve-Path $rel).Path
  $t = [System.IO.File]::ReadAllText($path)
  $i = $t.IndexOf($anchor)
  if ($i -lt 0) { Warn "  skipped ($label): anchor not found in $rel (already patched or the file differs)"; return $false }
  if ($DryRun) { Info "  [dry run] would patch: $label"; return $true }
  Backup-File $rel
  $t = $t.Substring(0, $i) + $replacement + $t.Substring($i + $anchor.Length)
  [System.IO.File]::WriteAllText($path, $t, $utf8)
  Ok "  patched: $label"
  return $true
}

# ---------------------------------------------------------------- embedded files
$files = [ordered]@{}
$files['src/lib/marketFilter.ts'] = @'
/**
 * Central Over/Under (totals) market rules. Import from here everywhere a line is ingested, shown or tracked,
 * so every sport (football, cricket, tennis, basketball, table tennis, ice hockey, volleyball, ...) follows the same rule.
 */
export interface MarketLike {
  outcome_name?: string | null;
  point?: number | string | null;
  market_type?: string | null;
  market_key?: string | null;
  market?: string | null;
}

// 1X2, moneyline, draw no bet, both teams to score, double chance, handicap / spread, correct score, odd/even, outright winner
const EXCLUDED_MARKET =
  /(1\s*x\s*2|match\s*winner|money\s*line|moneyline|\bml\b|draw\s*no\s*bet|\bdnb\b|both\s*teams|\bbtts\b|double\s*chance|handicap|spread|asian|correct\s*score|odd\s*\/?\s*even|to\s*win|outright|winner)/i;

// Anything that is explicitly a totals market (including half and team totals)
const TOTALS_HINT =
  /(over\s*\/?\s*under|\btotals?\b|total\s*(goals|points|runs|games|sets|corners|cards|frames|maps)|\bo\s*\/\s*u\b|\bou[_\s]?\d)/i;

export function isOverUnderOutcome(name: string | null | undefined): boolean {
  return /^(over|under)\b/i.test(String(name ?? "").trim());
}

export function isOverUnderMarket(m: MarketLike): boolean {
  if (!isOverUnderOutcome(m.outcome_name)) return false;
  const point = m.point === null || m.point === undefined || m.point === "" ? NaN : Number(m.point);
  if (!Number.isFinite(point)) return false;
  const text = [m.market_type, m.market_key, m.market].filter(Boolean).join(" ");
  if (text && EXCLUDED_MARKET.test(text) && !TOTALS_HINT.test(text)) return false;
  return true;
}

export function filterOverUnder<T extends MarketLike>(rows: readonly T[]): T[] {
  return rows.filter(isOverUnderMarket);
}

/** "OU_2.5" style keys (full-time totals) used by the live pattern tables. */
export function isOverUnderMarketKey(key: string | null | undefined): boolean {
  return /^OU_/i.test(String(key ?? ""));
}
'@

$files['src/lib/fetchAllRows.ts'] = @'
/**
 * Supabase / PostgREST returns at most 1000 rows per request by default, even when .limit(8000) is requested.
 * This helper pages with .range() so a full slate (all sports, all games) is loaded.
 */
export async function fetchAllRows<T>(
  makePage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  opts: { pageSize?: number; maxRows?: number } = {}
): Promise<T[]> {
  const pageSize = opts.pageSize ?? 1000;
  const maxRows = opts.maxRows ?? 50000;
  const out: T[] = [];
  for (let from = 0; from < maxRows; from += pageSize) {
    const { data, error } = await makePage(from, from + pageSize - 1);
    if (error || !data) break;
    out.push(...data);
    if (data.length < pageSize) break;
  }
  return out;
}
'@

$files['src/lib/inPlayModel.ts'] = @'
import type { LiveGame, LiveGameMarket } from "./liveFeedModel";

export type InPlaySignal = "ENTER" | "WAIT" | "AVOID" | "STALE";
export type InPlayTrust = "SOLID" | "BUILDING" | "THIN" | "MARKET_ONLY";

export interface InPlayPrediction {
  id: string;
  gameId: string;
  sport: string;
  league: string;
  home: string;
  away: string;
  clock: string;
  score: string | null;
  minute: number | null;
  goals: number | null;
  label: string;
  side: "Over" | "Under";
  point: number | null;
  odds: number;
  fromOdds: number | null;
  movePct: number | null;
  ageSec: number | null;
  signal: InPlaySignal;
  probPct: number | null;
  lowPct: number | null;
  highPct: number | null;
  marketPct: number | null;
  edgePts: number | null;
  evPct: number | null;
  trust: InPlayTrust;
  samples: number;
  needs: string | null;
  reasons: string[];
  spark: number[];
  siblings: number;
}

const UNIT: Record<string, string> = {
  FOOTBALL: "goal",
  ICE_HOCKEY: "goal",
  BASKETBALL: "point",
  VOLLEYBALL: "point",
  TABLE_TENNIS: "point",
  BADMINTON: "point",
  CRICKET: "run",
  TENNIS: "game",
};

function unitWord(sport: string, n: number): string {
  const u = UNIT[sport.toUpperCase()] ?? "goal";
  return n === 1 ? u : `${u}s`;
}

/** What the line still needs (Over) or can still afford (Under) given the current total. */
export function needsText(sport: string, side: "Over" | "Under", point: number | null, goals: number | null): string | null {
  if (point === null || goals === null || !Number.isFinite(goals)) return null;
  if (side === "Over") {
    const need = Math.floor(point) + 1 - goals;
    if (need <= 0) return "Line already cleared";
    return `Needs ${need} more ${unitWord(sport, need)}`;
  }
  const room = Math.ceil(point) - 1 - goals;
  if (room < 0) return "Line already lost";
  return `Can afford ${room} more ${unitWord(sport, room)}`;
}

function marketProb(m: LiveGameMarket, game: LiveGame): number {
  const opposite = game.markets.find((x) => x.point === m.point && x.side !== m.side);
  const own = 1 / m.odds;
  if (opposite && opposite.odds > 1.01) return (own / (own + 1 / opposite.odds)) * 100;
  return (own / 1.055) * 100;
}

/**
 * Builds one prediction per live Over/Under line.
 * ENTER needs: a fresh tick (5 min or less), a comparable-state sample of 25+ finished games, edge of 3+ points,
 * EV of 3 to 30 percent and a sane price. Everything else stays WAIT, AVOID or STALE with the reason shown.
 */
export function buildInPlayPredictions(games: LiveGame[]): InPlayPrediction[] {
  const out: InPlayPrediction[] = [];
  for (const g of games) {
    if (g.lane !== "LIVE" && g.lane !== "HALFTIME") continue;
    for (const m of g.markets) {
      if (!Number.isFinite(m.odds) || m.odds <= 1.01) continue;
      const reasons: string[] = [];
      const p = m.pattern;
      const marketPct = Number(marketProb(m, g).toFixed(1));
      const age = g.lastOddsAgeSec;

      let signal: InPlaySignal = "WAIT";
      let trust: InPlayTrust = "MARKET_ONLY";
      let probPct: number | null = marketPct;
      let lowPct: number | null = null;
      let highPct: number | null = null;
      let edgePts: number | null = null;
      let evPct: number | null = null;
      let samples = 0;

      if (p) {
        trust = p.trust;
        probPct = p.blendedPct;
        lowPct = p.lowPct;
        highPct = p.highPct;
        edgePts = Number((p.blendedPct - marketPct).toFixed(1));
        evPct = Number((((p.blendedPct / 100) * m.odds - 1) * 100).toFixed(1));
        samples = p.samples;
        reasons.push(`${p.wins} of ${p.samples} similar past states won (${p.hitRatePct}%, range ${p.lowPct}–${p.highPct}%)`);
        reasons.push(`Blended with the market price: ${p.blendedPct}% vs market ${marketPct}%`);
      } else {
        reasons.push("No similar finished games yet. Showing the market probability only.");
      }

      if (age === null || age > 600) {
        signal = "STALE";
        reasons.unshift(`Odds tick is ${age === null ? "missing" : `${Math.round(age / 60)} min old`}. Do not act on this price.`);
      } else if (m.odds > 8) {
        signal = "AVOID";
        reasons.unshift(`Longshot price (${m.odds.toFixed(2)}). Thin edge reliability.`);
      } else if (p && edgePts !== null && evPct !== null) {
        if (evPct > 30) {
          signal = "WAIT";
          reasons.unshift("EV above 30% is usually a stale price or a data problem. Verify the line first.");
        } else if (edgePts >= 3 && evPct >= 3 && p.samples >= 25 && (age ?? 9999) <= 300) {
          signal = "ENTER";
        } else if (edgePts <= -3) {
          signal = "AVOID";
          reasons.unshift("The market price is better than what similar games delivered.");
        } else {
          signal = "WAIT";
          if (p.samples < 25) reasons.unshift(`Only ${p.samples} similar games. ENTER needs 25 or more.`);
          else if (edgePts < 3) reasons.unshift("Edge is below 3 points.");
        }
      }
      if (age !== null && age > 300 && age <= 600) reasons.push("Tick older than 5 minutes: ENTER is paused.");

      out.push({
        id: `${g.id}|${m.side}|${m.point}`,
        gameId: g.id,
        sport: g.sport,
        league: g.league,
        home: g.home,
        away: g.away,
        clock: g.clock,
        score: g.score,
        minute: g.minute,
        goals: g.goals,
        label: m.label,
        side: m.side,
        point: m.point,
        odds: m.odds,
        fromOdds: m.fromOdds,
        movePct: m.movePct,
        ageSec: age,
        signal,
        probPct,
        lowPct,
        highPct,
        marketPct,
        edgePts,
        evPct,
        trust,
        samples,
        needs: needsText(g.sport, m.side, m.point, g.goals),
        reasons,
        spark: m.spark,
        siblings: g.markets.length,
      });
    }
  }
  const rank: Record<InPlaySignal, number> = { ENTER: 0, WAIT: 1, AVOID: 2, STALE: 3 };
  return out.sort((a, b) => rank[a.signal] - rank[b.signal] || (b.edgePts ?? -99) - (a.edgePts ?? -99));
}
'@

$files['src/components/InPlayBoard.tsx'] = @'
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { LiveFeedModel } from "@/lib/liveFeedModel";
import { buildInPlayPredictions, type InPlayPrediction, type InPlaySignal } from "@/lib/inPlayModel";

const pretty = (s: string) => s.replace(/_/g, " ");
const SIGNALS: ("ALL" | InPlaySignal)[] = ["ALL", "ENTER", "WAIT", "AVOID", "STALE"];
const SIGNAL_STYLE: Record<InPlaySignal, string> = {
  ENTER: "bg-emerald-600 text-white",
  WAIT: "bg-neutral-900 text-white",
  AVOID: "bg-rose-100 text-rose-900 border border-rose-300",
  STALE: "bg-amber-100 text-amber-900 border border-amber-300",
};

function ageLabel(sec: number | null): { text: string; cls: string } {
  if (sec === null) return { text: "no tick", cls: "bg-rose-50 text-rose-800 border-rose-300" };
  const t = sec < 90 ? `${sec}s` : `${Math.round(sec / 60)}m`;
  if (sec <= 120) return { text: t, cls: "bg-emerald-50 text-emerald-800 border-emerald-300" };
  if (sec <= 300) return { text: t, cls: "bg-amber-50 text-amber-900 border-amber-300" };
  return { text: t, cls: "bg-rose-50 text-rose-800 border-rose-300" };
}

function Card({ p, pinned, onPin }: { p: InPlayPrediction; pinned: boolean; onPin: () => void }) {
  const [open, setOpen] = useState(false);
  const age = ageLabel(p.ageSec);
  const locked = p.signal === "STALE";
  return (
    <div className={`rounded-xl bg-white border p-3 space-y-2.5 ${p.signal === "ENTER" ? "border-emerald-500 ring-1 ring-emerald-500" : "border-[#cbd5e1]"} ${locked ? "opacity-80" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-neutral-600">
            <b className="text-neutral-800">{pretty(p.sport)}</b>
            {p.league && <span className="truncate">· {p.league}</span>}
            <span className="px-1.5 py-0.5 rounded bg-neutral-100 border border-neutral-200 font-mono font-semibold text-neutral-800">{p.clock}</span>
            {p.score && <span className="font-mono font-bold text-neutral-900">{p.score}</span>}
          </div>
          <div className="text-sm font-extrabold text-neutral-950 truncate mt-0.5">{p.home} vs {p.away}</div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button type="button" aria-pressed={pinned} onClick={onPin} title="Pin to top" className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold cursor-pointer ${pinned ? "bg-neutral-900 text-white border-neutral-900" : "bg-white text-neutral-700 border-[#cbd5e1]"}`}>
            {pinned ? "Pinned" : "Pin"}
          </button>
          <span className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-bold ${SIGNAL_STYLE[p.signal]}`}>{p.signal}</span>
        </div>
      </div>

      <div className="flex items-end justify-between gap-2 rounded-lg bg-[#f8fafc] border border-[#e2e8f0] px-3 py-2 font-mono">
        <span className="text-base font-extrabold text-neutral-900 tabular-nums">{p.label} @ {p.odds.toFixed(2)}</span>
        <span className="text-right leading-tight">
          {p.evPct !== null ? (
            <span className={`block text-sm font-bold ${p.evPct >= 0 ? "text-emerald-700" : "text-rose-700"}`}>EV {p.evPct >= 0 ? "+" : ""}{p.evPct}%</span>
          ) : (
            <span className="block text-sm text-neutral-500">EV n/a</span>
          )}
          {p.movePct !== null && <span className={`block text-[11px] ${p.movePct < 0 ? "text-emerald-700" : "text-rose-700"}`}>{p.fromOdds !== null ? `${p.fromOdds.toFixed(2)} → ` : ""}{p.odds.toFixed(2)} ({p.movePct > 0 ? "+" : ""}{p.movePct.toFixed(1)}%)</span>}
        </span>
      </div>

      {p.needs && <div className="text-[11px] font-mono text-neutral-700">{p.needs}</div>}

      <div className="space-y-1.5">
        <div className="flex justify-between text-[11px] font-mono text-neutral-700 tabular-nums">
          <span>Win chance <b>{p.probPct}%</b> · Market <b>{p.marketPct}%</b></span>
          <span className={p.trust === "SOLID" ? "text-emerald-700 font-bold" : p.trust === "MARKET_ONLY" ? "text-neutral-500" : "text-amber-800 font-bold"}>
            {p.trust === "MARKET_ONLY" ? "market only" : `${p.trust.toLowerCase()} · n=${p.samples}`}
          </span>
        </div>
        <div className="relative h-2 rounded-full bg-neutral-200" role="img" aria-label={`Win chance ${p.probPct} percent, market ${p.marketPct} percent`}>
          {p.lowPct !== null && p.highPct !== null && <div className="absolute h-2 rounded-full bg-neutral-400/50" style={{ left: `${p.lowPct}%`, width: `${Math.max(1, p.highPct - p.lowPct)}%` }} />}
          <div className="absolute h-2 rounded-full bg-neutral-900" style={{ width: `${Math.min(100, Math.max(4, p.probPct ?? 0))}%`, opacity: 0.9 }} />
          <div className="absolute -top-1 h-4 w-[3px] bg-amber-500 rounded" style={{ left: `${Math.min(99, Math.max(1, p.marketPct ?? 0))}%` }} />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#f1f5f9]">
        <span className={`px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-bold ${age.cls}`} title="Age of the newest odds tick">● tick {age.text}</span>
        <div className="flex gap-1.5">
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="rounded-lg bg-[#f8fafc] border border-[#cbd5e1] px-2.5 py-1 text-[11px] font-semibold text-neutral-800 hover:bg-neutral-100 cursor-pointer">{open ? "Hide" : "Why"}</button>
        </div>
      </div>
      {open && (
        <ul className="rounded-lg bg-[#f8fafc] border border-[#e2e8f0] p-2.5 text-xs text-neutral-700 space-y-0.5 list-disc pl-5">
          {p.reasons.map((r) => <li key={r}>{r}</li>)}
          {p.siblings > 1 && <li>{p.siblings} lines are tracked for this game.</li>}
        </ul>
      )}
    </div>
  );
}

type Diag = { table: string; ok: boolean; rows: number | null; error: string | null }[];

export function InPlayBoard({ model, scoresLoaded, loading = false }: { model: LiveFeedModel; scoresLoaded: number; loading?: boolean }) {
  const [sport, setSport] = useState("ALL");
  const [signal, setSignal] = useState<"ALL" | InPlaySignal>("ALL");
  const [minEdge, setMinEdge] = useState(0);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"SIGNAL" | "EDGE" | "MINUTE">("SIGNAL");
  const [pins, setPins] = useState<string[]>([]);
  const [diag, setDiag] = useState<Diag | null>(null);
  const [record, setRecord] = useState<{ logged: number; graded: number; wins: number; hitRatePct: number | null } | null>(null);
  const logged = useRef<Set<string>>(new Set());

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("dq_inplay_pins");
      if (raw) setPins(JSON.parse(raw));
    } catch {}
    void fetch("/api/in-play/log").then((r) => (r.ok ? r.json() : null)).then((d) => d && setRecord(d)).catch(() => {});
  }, []);
  const togglePin = (id: string) =>
    setPins((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      try { window.localStorage.setItem("dq_inplay_pins", JSON.stringify(next)); } catch {}
      return next;
    });

  const all = useMemo(() => buildInPlayPredictions(model.games), [model.games]);

  // log each ENTER signal once, at the moment it first appears, so it can be graded after the match
  useEffect(() => {
    const fresh = all.filter((p) => p.signal === "ENTER" && !logged.current.has(p.id));
    if (fresh.length === 0) return;
    fresh.forEach((p) => logged.current.add(p.id));
    void fetch("/api/in-play/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        picks: fresh.slice(0, 50).map((p) => ({
          match_id: p.gameId, sport: p.sport, league: p.league, home_team: p.home, away_team: p.away,
          side: p.side, point: p.point, label: p.label, odds: p.odds, prob_pct: p.probPct, edge_pts: p.edgePts,
          minute: p.minute, goals: p.goals,
        })),
      }),
    }).catch(() => {});
  }, [all]);

  const sportCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of all) c[p.sport] = (c[p.sport] ?? 0) + 1;
    return c;
  }, [all]);
  // a selected sport with no games falls back to All instead of showing an empty screen
  const activeSport = sport !== "ALL" && !sportCounts[sport] ? "ALL" : sport;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = all.filter(
      (p) =>
        (activeSport === "ALL" || p.sport === activeSport) &&
        (signal === "ALL" || p.signal === signal) &&
        (minEdge === 0 || (p.edgePts ?? -99) >= minEdge) &&
        (!q || `${p.home} ${p.away} ${p.league}`.toLowerCase().includes(q))
    );
    if (sort === "EDGE") rows.sort((a, b) => (b.edgePts ?? -99) - (a.edgePts ?? -99));
    if (sort === "MINUTE") rows.sort((a, b) => (b.minute ?? 0) - (a.minute ?? 0));
    return [...rows.filter((r) => pins.includes(r.id)), ...rows.filter((r) => !pins.includes(r.id))];
  }, [all, activeSport, signal, minEdge, query, sort, pins]);

  const counts = useMemo(() => ({
    ENTER: all.filter((p) => p.signal === "ENTER").length,
    WAIT: all.filter((p) => p.signal === "WAIT").length,
    AVOID: all.filter((p) => p.signal === "AVOID").length,
    STALE: all.filter((p) => p.signal === "STALE").length,
  }), [all]);

  const runDiagnostics = () => {
    setDiag(null);
    void fetch("/api/health/data").then((r) => r.json()).then((d) => setDiag(d.tables ?? [])).catch(() => setDiag([{ table: "/api/health/data", ok: false, rows: null, error: "request failed" }]));
  };

  const filtersActive = activeSport !== "ALL" || signal !== "ALL" || minEdge > 0 || query !== "";
  const liveGames = model.counts.LIVE + model.counts.HALFTIME;
  const emptyReason =
    all.length === 0
      ? liveGames === 0
        ? scoresLoaded === 0 && model.oddsAgeSec === null
          ? "No odds ticks and no live scores arrived. This usually means the data did not load. Run diagnostics."
          : "No games are in play right now."
        : "Live games exist but none has an Over/Under line with fresh odds."
      : "Nothing matches the current filters.";

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-4 items-start font-sans">
      <div className="space-y-3">
        <div className="rounded-2xl bg-white border border-[#cbd5e1] p-3 space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" aria-pressed={activeSport === "ALL"} onClick={() => setSport("ALL")} className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${activeSport === "ALL" ? "bg-emerald-700 text-white" : "bg-neutral-100 text-neutral-800"}`}>All sports {all.length}</button>
            {Object.entries(sportCounts).map(([s, n]) => (
              <button key={s} type="button" aria-pressed={activeSport === s} onClick={() => setSport(s)} className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${activeSport === s ? "bg-emerald-700 text-white" : "bg-neutral-100 text-neutral-800"}`}>{pretty(s)} {n}</button>
            ))}
            <span className="ml-auto text-[11px] font-mono text-neutral-600">Over/Under markets only</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {SIGNALS.map((s) => (
              <button key={s} type="button" aria-pressed={signal === s} onClick={() => setSignal(s)} className={`px-2.5 py-1 rounded-lg font-bold font-mono cursor-pointer ${signal === s ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-800"}`}>
                {s === "ALL" ? "All signals" : `${s} ${counts[s]}`}
              </button>
            ))}
            <span className="mx-1 text-neutral-400">|</span>
            {[0, 3, 5].map((e) => (
              <button key={e} type="button" aria-pressed={minEdge === e} onClick={() => setMinEdge(e)} className={`px-2.5 py-1 rounded-lg font-bold font-mono cursor-pointer ${minEdge === e ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-800"}`}>{e === 0 ? "Any edge" : `Edge ${e}+ pts`}</button>
            ))}
            <label className="ml-auto flex items-center gap-1 text-[11px] font-mono text-neutral-600">Sort
              <select value={sort} onChange={(e) => setSort(e.target.value as "SIGNAL" | "EDGE" | "MINUTE")} className="rounded-lg border border-[#cbd5e1] bg-white px-2 py-1 text-neutral-900 font-bold cursor-pointer">
                <option value="SIGNAL">Signal</option><option value="EDGE">Edge</option><option value="MINUTE">Minute</option>
              </select>
            </label>
          </div>
          <label className="block"><span className="sr-only">Search team or league</span>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search team or league" className="w-full min-h-[44px] rounded-xl border border-[#cbd5e1] bg-white px-3 text-sm" />
          </label>
        </div>

        {loading && all.length === 0 ? (
          <div className="grid md:grid-cols-2 gap-3">{[1, 2, 3, 4].map((n) => <div key={n} className="h-44 rounded-xl bg-white border border-[#e2e8f0] animate-pulse" />)}</div>
        ) : shown.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-3">
            {shown.map((p) => <Card key={p.id} p={p} pinned={pins.includes(p.id)} onPin={() => togglePin(p.id)} />)}
          </div>
        ) : (
          <div className="rounded-2xl bg-white border border-[#cbd5e1] p-6 text-center space-y-3">
            <p className="text-sm font-semibold text-neutral-900">{emptyReason}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {filtersActive && <button type="button" onClick={() => { setSport("ALL"); setSignal("ALL"); setMinEdge(0); setQuery(""); }} className="px-3 py-1.5 rounded-lg bg-neutral-900 text-white text-xs font-bold cursor-pointer">Reset filters</button>}
              <button type="button" onClick={runDiagnostics} className="px-3 py-1.5 rounded-lg border border-[#cbd5e1] bg-white text-xs font-bold text-neutral-900 cursor-pointer">Run diagnostics</button>
            </div>
            {diag && (
              <ul className="text-left text-xs font-mono max-w-md mx-auto space-y-1">
                {diag.map((d) => (
                  <li key={d.table} className={`flex justify-between gap-3 rounded-lg px-2 py-1 ${d.ok ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"}`}>
                    <span>{d.table}</span><span>{d.ok ? `${d.rows ?? "?"} rows` : d.error ?? "failed"}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <div className="rounded-2xl bg-white border border-[#cbd5e1] p-4 space-y-2">
          <div className="text-[11px] font-extrabold tracking-wide text-neutral-600">LIVE TRACKER</div>
          <div className="grid grid-cols-2 gap-2 font-mono">
            <div className="rounded-lg bg-[#f1f4f8] p-2.5"><div className="text-[11px] text-neutral-600">Live games</div><b className="text-lg">{liveGames}</b></div>
            <div className="rounded-lg bg-[#f1f4f8] p-2.5"><div className="text-[11px] text-neutral-600">ENTER signals</div><b className="text-lg text-emerald-700">{counts.ENTER}</b></div>
          </div>
          <div className="text-[11px] text-neutral-600">A signal needs a fresh tick, 25+ similar finished games, an edge of 3+ points and EV between 3% and 30%.</div>
        </div>
        <div className="rounded-2xl bg-white border border-[#cbd5e1] p-4 space-y-2">
          <div className="text-[11px] font-extrabold tracking-wide text-neutral-600">SIGNAL TRACK RECORD</div>
          {record && record.logged > 0 ? (
            <div className="font-mono text-sm space-y-1">
              <div className="flex justify-between"><span className="text-neutral-600">ENTER signals logged</span><b>{record.logged}</b></div>
              <div className="flex justify-between"><span className="text-neutral-600">Graded</span><b>{record.graded}</b></div>
              <div className="flex justify-between"><span className="text-neutral-600">Hit rate</span><b>{record.hitRatePct === null ? "n/a" : `${record.hitRatePct}%`}</b></div>
            </div>
          ) : (
            <div className="text-xs text-neutral-600">No logged signals yet. Every ENTER signal is saved when it first appears and graded after the match.</div>
          )}
        </div>
      </div>
    </div>
  );
}
'@

$files['src/app/api/in-play/log/route.ts'] = @'
import { NextRequest, NextResponse } from "next/server";
import { serverSupabase } from "@/lib/sharedFeedStore";

/** POST: log ENTER signals once (first sight). GET: track record summary. */
export async function POST(req: NextRequest) {
  if (!serverSupabase) return NextResponse.json({ ok: false, error: "Supabase not configured" }, { status: 500 });
  const body = (await req.json().catch(() => null)) as { picks?: Record<string, unknown>[] } | null;
  const picks = Array.isArray(body?.picks) ? body!.picks!.slice(0, 50) : [];
  const rows = picks
    .filter((p) => p && p.match_id && (p.side === "Over" || p.side === "Under") && Number.isFinite(Number(p.point)) && Number(p.odds) > 1.01)
    .map((p) => ({
      match_id: String(p.match_id).slice(0, 80),
      sport: String(p.sport ?? "").slice(0, 40),
      league: String(p.league ?? "").slice(0, 120),
      home_team: String(p.home_team ?? "").slice(0, 120),
      away_team: String(p.away_team ?? "").slice(0, 120),
      side: p.side as string,
      point: Number(p.point),
      label: String(p.label ?? "").slice(0, 40),
      odds_at_signal: Number(p.odds),
      prob_pct: p.prob_pct === null || p.prob_pct === undefined ? null : Number(p.prob_pct),
      edge_pts: p.edge_pts === null || p.edge_pts === undefined ? null : Number(p.edge_pts),
      minute: p.minute === null || p.minute === undefined ? null : Number(p.minute),
      goals_at_signal: p.goals === null || p.goals === undefined ? null : Number(p.goals),
    }));
  if (rows.length === 0) return NextResponse.json({ ok: true, logged: 0 });
  const { error } = await serverSupabase
    .from("in_play_prediction_log")
    .upsert(rows, { onConflict: "match_id,side,point", ignoreDuplicates: true });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, logged: rows.length });
}

export async function GET() {
  if (!serverSupabase) return NextResponse.json({ logged: 0, graded: 0, wins: 0, hitRatePct: null });
  const { data, error } = await serverSupabase.from("v_in_play_track_record").select("*").limit(1);
  if (error || !data || data.length === 0) return NextResponse.json({ logged: 0, graded: 0, wins: 0, hitRatePct: null });
  const r = data[0] as { logged: number; graded: number; wins: number; hit_rate_pct: number | null };
  return NextResponse.json({ logged: r.logged, graded: r.graded, wins: r.wins, hitRatePct: r.hit_rate_pct });
}
'@

$files['src/app/api/in-play/grade/route.ts'] = @'
import { NextRequest, NextResponse } from "next/server";
import { serverSupabase } from "@/lib/sharedFeedStore";

/** Grades logged In-Play signals once results exist. Schedule every 10 minutes with header x-ingest-secret. */
async function handle(req: NextRequest) {
  const expected = process.env.INGEST_SECRET;
  if (expected && req.headers.get("x-ingest-secret") !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!serverSupabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });
  const { data, error } = await serverSupabase.rpc("grade_in_play_predictions");
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, graded: data ?? 0 });
}

export const GET = handle;
export const POST = handle;
'@

$files['src/app/api/health/data/route.ts'] = @'
import { NextResponse } from "next/server";
import { serverSupabase } from "@/lib/sharedFeedStore";

const TABLES = [
  "prematch_totals",
  "live_totals_ticks",
  "prematch_results",
  "graded_line_outcomes",
  "live_predictions",
  "live_pattern_stats",
  "in_play_prediction_log",
];

/** Reports, per table, whether it can be read and how many rows it holds. Used by the In-Play "Run diagnostics" button. */
export async function GET() {
  if (!serverSupabase) {
    return NextResponse.json({ tables: [{ table: "supabase client", ok: false, rows: null, error: "SUPABASE env vars missing" }] });
  }
  const tables = await Promise.all(
    TABLES.map(async (table) => {
      const { count, error } = await serverSupabase!.from(table).select("*", { count: "exact", head: true });
      return { table, ok: !error, rows: count ?? null, error: error ? error.message : null };
    })
  );
  return NextResponse.json({ tables });
}
'@

$files['supabase/migrations/20261208_in_play_prediction_log.sql'] = @'
-- In-Play signal log and track record. Football results come from prematch_results.

create table if not exists public.in_play_prediction_log (
  id              bigint generated always as identity primary key,
  match_id        text    not null,
  sport           text,
  league          text,
  home_team       text,
  away_team       text,
  side            text    not null check (side in ('Over','Under')),
  point           numeric not null,
  label           text,
  odds_at_signal  numeric not null,
  prob_pct        numeric,
  edge_pts        numeric,
  minute          int,
  goals_at_signal int,
  logged_at       timestamptz not null default now(),
  result          text check (result in ('WIN','LOSS','PUSH')),
  graded_at       timestamptz,
  unique (match_id, side, point)
);

-- Grades logged signals once the final total is known. Run every 10 minutes (same schedule as the live learning).
create or replace function public.grade_in_play_predictions()
returns int language plpgsql as $$
declare n int;
begin
  update public.in_play_prediction_log l
  set result = case when r.total_goals = l.point then 'PUSH'
                    when (l.side = 'Over') = (r.total_goals > l.point) then 'WIN'
                    else 'LOSS' end,
      graded_at = now()
  from public.prematch_results r
  where l.result is null
    and r.match_id::text = l.match_id
    and r.total_goals is not null;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace view public.v_in_play_track_record as
select count(*)::int as logged,
       count(*) filter (where result is not null)::int as graded,
       count(*) filter (where result = 'WIN')::int as wins,
       round(100.0 * count(*) filter (where result = 'WIN')
             / nullif(count(*) filter (where result in ('WIN','LOSS')), 0), 1) as hit_rate_pct
from public.in_play_prediction_log;
'@

$skipIfExists = @('src/lib/marketFilter.ts', 'src/lib/fetchAllRows.ts')

Info "== Writing new files =="
foreach ($rel in $files.Keys) {
  $exists = Test-Path $rel
  if ($exists -and ($skipIfExists -contains $rel)) { Warn "  kept existing $rel (not overwritten)"; continue }
  if ($DryRun) { Info "  [dry run] would write $rel"; continue }
  Backup-File $rel
  New-Item -ItemType Directory -Force -Path (Split-Path (Join-Path $ProjectRoot $rel)) | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $ProjectRoot $rel), $files[$rel], $utf8)
  if (-not $exists) { $createdList.Add($rel) }
  Ok "  wrote $rel"
}

# ---------------------------------------------------------------- patches
if (-not $SkipPatch) {
  Info "== Patching existing files (exact anchors only) =="

  # Over/Under-only filter in the live feed model
  if ((Test-Path 'src/lib/liveFeedModel.ts') -and -not ((Get-Content 'src/lib/liveFeedModel.ts' -Raw) -match 'marketFilter')) {
    $a = Patch-Once 'src/lib/liveFeedModel.ts' 'const { lines, scores, awaiting, settled, patternIndex, nowMs, resolveSport } = input;' "const { scores, awaiting, settled, patternIndex, nowMs, resolveSport } = input;`n  const lines = (input.lines ?? []).filter((l) => isOverUnderMarket(l)); // Over/Under (totals) only" 'liveFeedModel: Over/Under filter'
    if ($a) { [void](Patch-Once 'src/lib/liveFeedModel.ts' 'import { estimateLivePattern,' "import { isOverUnderMarket } from `"./marketFilter`";`nimport { estimateLivePattern," 'liveFeedModel: import') }
  }
  # Live pattern lookups only for Over/Under market keys
  if ((Test-Path 'src/lib/livePatternModel.ts') -and -not ((Get-Content 'src/lib/livePatternModel.ts' -Raw) -match '\^OU_|isOverUnderMarketKey')) {
    [void](Patch-Once 'src/lib/livePatternModel.ts' 'const band = liveOddsBand(q.odds);' "if (!/^OU_/i.test(q.marketKey)) return null;`n  const band = liveOddsBand(q.odds);" 'livePatternModel: Over/Under keys only')
  }

  # In-Play tab renders the new board
  if (Test-Path 'src/app/page.tsx') {
    $page = Get-Content 'src/app/page.tsx' -Raw
    if ($page -match 'InPlayBoard') {
      Warn '  page.tsx already uses InPlayBoard, left as is'
    } elseif (($page -notmatch 'const liveFeedModel') -or ($page -notmatch 'loadingData') -or ($page -notmatch 'liveScores')) {
      Warn '  page.tsx does not define liveFeedModel / loadingData / liveScores with these names, so it was NOT patched.'
      Warn '  Add by hand:  import { InPlayBoard } from "@/components/InPlayBoard";'
      Warn '  and render:   {activeTab === "IN_PLAY" && (<InPlayBoard model={YOUR_LIVE_FEED_MODEL} scoresLoaded={NUMBER_OF_LIVE_SCORES} loading={YOUR_LOADING_FLAG} />)}'
    } else {
      $imp = Patch-Once 'src/app/page.tsx' 'import { LiveFeedBoard } from "@/components/LiveFeedBoard";' "import { LiveFeedBoard } from `"@/components/LiveFeedBoard`";`nimport { InPlayBoard } from `"@/components/InPlayBoard`";" 'page.tsx: import InPlayBoard'
      if ($imp) {
        $repl = "{activeTab === `"IN_PLAY`" && (`n            <InPlayBoard`n              model={liveFeedModel}`n              scoresLoaded={liveScores.filter((x) => x.isLive).length}`n              loading={loadingData}`n            />`n          )}`n          {false && (() => {"
        $ok = Patch-Once 'src/app/page.tsx' '{activeTab === "IN_PLAY" && (() => {' $repl 'page.tsx: IN_PLAY renders InPlayBoard'
        if (-not $ok -and -not $DryRun) {
          Warn '  The IN_PLAY anchor was not found, so the import was added but the board is not rendered yet.'
          Warn '  Render it by hand where the In-Play tab content goes (see message above).'
        }
      }
    }
  }
}

# ---------------------------------------------------------------- record created files
if (-not $DryRun -and $createdList.Count -gt 0) { Set-Content -Path (Join-Path $backup 'created.txt') -Value $createdList -Encoding UTF8 }

# ---------------------------------------------------------------- Day Board proof
$changed = @()
foreach ($p in $protected) { if ($before.ContainsKey($p) -and ((Get-FileHash $p -Algorithm SHA256).Hash -ne $before[$p])) { $changed += $p } }
if ($changed.Count -gt 0) { Fail ("Day Board files changed (unexpected): " + ($changed -join ', ')); Fail 'Run  .\apply-inplay-upgrade.ps1 -Rollback'; exit 1 }
Ok 'Day Board files: unchanged (hash check passed).'

if ($DryRun) { Info 'Dry run finished. Nothing was written.'; exit 0 }

# ---------------------------------------------------------------- TypeScript check
if (-not $SkipTsc) {
  Info '== npx tsc --noEmit =='
  & npx tsc --noEmit
  $code = $LASTEXITCODE
  if ($code -ne 0) {
    Fail "TypeScript reported errors (exit code $code). Fix them, or undo everything with:  .\apply-inplay-upgrade.ps1 -Rollback"
    exit $code
  }
  Ok 'TypeScript: 0 errors.'
}

Write-Host ''
Ok 'Done. Next steps:'
Write-Host '  1. In the Supabase SQL editor run, in this order:'
Write-Host '       supabase/migrations/20261207_live_feed_learning.sql   (if you have not already)'
Write-Host '       supabase/migrations/20261208_in_play_prediction_log.sql'
Write-Host '  2. Schedule these every 10 minutes (Vercel cron or any scheduler, header x-ingest-secret):'
Write-Host '       GET /api/live-feed/learn     GET /api/in-play/grade'
Write-Host '  3. npm run dev, open the In-Play tab. If it is empty, press "Run diagnostics" to see which table fails.'
Write-Host "  Backup of changed files: $backup   (undo: .\apply-inplay-upgrade.ps1 -Rollback)"
