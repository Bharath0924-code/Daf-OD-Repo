import React, { useMemo, useState } from "react";
import type { LiveFeedModel, LiveGame, LiveGameMarket, LiveLane } from "@/lib/liveFeedModel";

const LANES: { key: LiveLane; label: string }[] = [
  { key: "PRE_MATCH", label: "Pre-Match" },
  { key: "LIVE", label: "Live now" },
  { key: "HALFTIME", label: "Half-time" },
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
      <div className="min-w-[640px]">
        <div className="grid grid-cols-[1.2fr_.7fr_1.4fr_1.6fr_.9fr] gap-2 py-2 text-[11px] font-extrabold tracking-wide text-neutral-600">
          <span>MARKET</span>
          <span>ODDS</span>
          <span>MOVE</span>
          <span>SIMILAR PAST STATES</span>
          <span>EDGE</span>
        </div>
        {game.markets.map((m) => {
          const p = m.pattern;
          return (
            <div key={m.key} className="grid grid-cols-[1.2fr_.7fr_1.4fr_1.6fr_.9fr] gap-2 py-2 border-t border-[#e5e9ef] text-[13px] items-center font-mono">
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

function GameRow({ game, open, onToggle }: { game: LiveGame; open: boolean; onToggle: () => void }) {
  const live = game.lane === "LIVE" || game.lane === "HALFTIME";
  const f = freshness(game.lastOddsAgeSec);
  return (
    <div className="border-t border-[#e5e9ef]">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full text-left flex flex-wrap md:flex-nowrap items-center gap-3 px-4 py-3 hover:bg-[#f8fafc] cursor-pointer"
      >
        <div className="w-24 shrink-0">
          {game.lane === "LIVE" && <span className="px-2 py-0.5 rounded-full bg-rose-700 text-white text-[11px] font-bold">● LIVE</span>}
          {game.lane === "HALFTIME" && <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold">HALF-TIME</span>}
          {game.lane === "AWAITING" && <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold">AWAITING</span>}
          {game.lane === "SETTLED" && <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-[11px] font-bold">SETTLED</span>}
          {game.lane === "GRADED" && <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 text-[11px] font-bold">GRADED</span>}
          <div className="text-[11px] font-mono text-neutral-600 mt-1">{game.clock}</div>
        </div>
        <div className="w-20 shrink-0 text-xl font-mono font-extrabold tabular-nums">{game.score ?? "– : –"}</div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-extrabold truncate">{game.home} vs {game.away}</div>
          <div className="text-[11px] font-mono text-neutral-600 truncate">
            {pretty(game.sport)}{game.league ? ` · ${game.league}` : ""} · {game.markets.length} markets
            {game.source === "ODDS_ONLY" && live ? " · score source has no match" : ""}
            {game.source === "SCORE_ONLY" ? " · no odds from the odds source" : ""}
          </div>
        </div>
        {live && (
          <>
            <div className="w-52 shrink-0 text-xs font-mono hidden lg:block">
              {game.mover ? (
                <>
                  <div className="font-bold text-neutral-900">{game.mover.label}</div>
                  <MoveText m={game.mover} />
                </>
              ) : (
                <span className="text-neutral-500">no big move</span>
              )}
            </div>
            <div className="hidden xl:block"><Spark values={game.mover?.spark ?? []} down={(game.mover?.movePct ?? 0) < 0} /></div>
            <div className="w-44 shrink-0 hidden md:block"><PatternBadge m={game.bestPattern} /></div>
            <span className={`px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-bold ${f.cls}`} title="Age of the newest odds tick">
              ● {f.label}
            </span>
          </>
        )}
        {game.lane === "AWAITING" && (
          <span className="text-[11px] font-mono text-amber-900">last odds {ageText(game.lastOddsAgeSec)} ago · waiting for the final result</span>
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
}: {
  model: LiveFeedModel;
  scoresLoaded: number;
  patternRows: number;
  learnedMatches: number;
  loading?: boolean;
}) {
  const [lane, setLane] = useState<LiveLane>("LIVE");
  const [sport, setSport] = useState<string>("ALL");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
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
    const c: Record<string, number> = {};
    for (const g of model.games) {
      if (g.lane !== lane) continue;
      if (isHiddenSport(g.sport, `${g.league ?? ""} ${g.home ?? ""} ${g.away ?? ""}`)) continue;
      c[g.sport] = (c[g.sport] ?? 0) + 1;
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
    { label: "Live", n: model.counts.LIVE + model.counts.HALFTIME, bar: "bg-rose-700" },
    { label: "Awaiting result", n: model.counts.AWAITING, bar: "bg-amber-500" },
    { label: "Settled", n: model.counts.SETTLED, bar: "bg-emerald-600" },
    { label: "Learned", n: model.games.filter((g) => g.learned).length, bar: "bg-sky-700" },
  ];
  const maxN = Math.max(1, ...funnel.map((f) => f.n));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] xl:grid-cols-[300px_1fr_330px] gap-4 items-start font-sans">
      {/* left: filters + sources */}
      <div className="space-y-3">
        <div className="rounded-2xl bg-white border border-[#cbd5e1] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2">
              <b className="text-sm font-extrabold tracking-wide">LIVE FEED</b>
              <span
                title={loading || refreshSec > 0 ? "Fetching live telemetry" : "Live feed ready"}
                className={`inline-block w-2 h-2 rounded-full bg-emerald-500 ${loading || (model.counts.LIVE + model.counts.HALFTIME) > 0 ? "animate-ping" : "animate-pulse"}`}
              />
            </span>
            <span className="text-xs font-mono font-semibold text-emerald-700">{model.counts.LIVE + model.counts.HALFTIME} live</span>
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
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search team or league" className="w-full min-h-[44px] rounded-xl border border-[#cbd5e1] bg-white px-3 text-sm" />
          </label>
        </div>

        <div className="rounded-2xl bg-white border border-[#cbd5e1] p-4 space-y-2.5">
          <div className="text-[11px] font-extrabold tracking-wide text-neutral-600">DATA SOURCES</div>
          <div className="flex items-center justify-between text-sm">
            <span>Odds feed</span>
            <span className={`px-2 py-0.5 rounded-md border text-[11px] font-mono font-bold ${fresh.cls}`}>● {fresh.label}</span>
          </div>
          <div className="flex items-center justify-between text-sm">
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
      <div className="rounded-2xl bg-white border border-[#cbd5e1] overflow-hidden">
        <div className="flex flex-wrap gap-2 p-3">
          {LANES.map((l) => (
            <button
              key={l.key}
              type="button"
              aria-pressed={lane === l.key}
              onClick={() => { setLane(l.key); setSport("ALL"); setOpenId(null); }}
              className={`h-7 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${getLaneButtonClass(l.key, lane === l.key, model.counts[l.key])}`}
            >
              {l.key === "LIVE" && <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />}
              {l.label} <span className="font-mono">{model.counts[l.key]}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3 border-b border-[#e5e9ef]">
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-600 mr-1">WINDOW:</span>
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
                className={`h-6 px-2.5 rounded-md text-[11px] font-semibold transition cursor-pointer ${windowFilter === w.id ? "bg-indigo-700 text-white" : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200"}`}
              >
                {w.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-neutral-600 mr-1">AUTO:</span>
            {[0, 15, 30, 60].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setRefreshSec(s)}
                className={`h-6 px-2 rounded-md text-[11px] font-mono font-semibold transition cursor-pointer ${refreshSec === s ? "bg-emerald-700 text-white" : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200"}`}
              >
                {s === 0 ? "OFF" : `${s}s`}
              </button>
            ))}
          </div>
        </div>
        {loading && model.games.length === 0 ? (
          <div className="p-6 space-y-2">{[1, 2, 3].map((n) => <div key={n} className="h-14 rounded-xl bg-neutral-100 animate-pulse" />)}</div>
        ) : shown.length > 0 ? (
          shown.map((g) => <GameRow key={`${g.lane}-${g.id}`} game={g} open={openId === g.id} onToggle={() => setOpenId(openId === g.id ? null : g.id)} />)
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
