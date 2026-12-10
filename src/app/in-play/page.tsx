"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient , SupabaseClient } from "@supabase/supabase-js";
import TerminalNav from "@/components/TerminalNav";
import SportStrip, { SportIcon, formatSportName, getSportTheme } from "@/components/SportStrip";

interface LiveMatch {
  id: string;
  sport: string;
  league: string;
  home_team: string;
  away_team: string;
  status: string;
  home_score: number | null;
  away_score: number | null;
  match_minute?: string | null;
  updated_at: string;
}

interface LiveTick {
  id?: number;
  match_id: string;
  market_key: string;
  line: number | null;
  outcomes?: Record<string, number | string>;
  recorded_at: string;
}

interface MomentumAlert {
  id: string;
  match_id: string;
  sport: string;
  fixture: string;
  type: "SCORE" | "ODDS_DROP";
  message: string;
  timestamp: string;
}

type QuickMode = "all" | "alerts" | "close" | "pinned";
type AlertFilter = "all" | "SCORE" | "ODDS_DROP";

const _sbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const _sbKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
;
const supabase: SupabaseClient<any> | null =
  _sbUrl && _sbKey ? createClient(_sbUrl, _sbKey) : null;

function formatSafeTime(iso?: string | null): string {
  if (!iso) return "Live";
  const normalized = typeof iso === "string" && iso.includes(" ") && !iso.includes("T")
    ? iso.replace(" ", "T")
    : iso;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return "Live";
  return d.toLocaleTimeString();
}

function getMatchScorePair(m: LiveMatch): [string, string] {
  const raw = m as unknown as { score_home?: number | string | null; score_away?: number | string | null };
  const h = m.home_score ?? raw.score_home;
  const a = m.away_score ?? raw.score_away;
  return [
    h === null || h === undefined || h === "" ? "-" : String(h),
    a === null || a === undefined || a === "" ? "-" : String(a),
  ];
}

export default function InPlayPage() {
  const [matches, setMatches] = useState<LiveMatch[]>([]);
  const [latestTicks, setLatestTicks] = useState<Record<string, LiveTick>>({});
  const [alerts, setAlerts] = useState<MomentumAlert[]>([]);
  const [pinnedMatches, setPinnedMatches] = useState<Set<string>>(new Set());

  // Discovery filters
  const [selectedSport, setSelectedSport] = useState<string>("all");
  const [quickMode, setQuickMode] = useState<QuickMode>("all");
  const [alertFilter, setAlertFilter] = useState<AlertFilter>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [compactView, setCompactView] = useState<boolean>(false);

  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [resyncing, setResyncing] = useState<boolean>(false);
  const [lastSync, setLastSync] = useState<string>("");
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(true);
  const [activeOnly, setActiveOnly] = useState<boolean>(true);

  const prevScoresRef = useRef<Record<string, string>>({});
  const prevOddsRef = useRef<Record<string, Record<string, number>>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const alertSeqRef = useRef<number>(0);

  // Keyboard "/" shortcut to focus search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "SELECT"
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Load shared pinned matches from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem("ovrline_pinned_matches");
      if (saved) setPinnedMatches(new Set(JSON.parse(saved)));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const togglePin = (matchId: string) => {
    setPinnedMatches((prev) => {
      const next = new Set(prev);
      if (next.has(matchId)) next.delete(matchId);
      else next.add(matchId);
      try {
        localStorage.setItem("ovrline_pinned_matches", JSON.stringify([...next]));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const pushAlert = useCallback((alert: MomentumAlert) => {
    setAlerts((prev) => [alert, ...prev].slice(0, 60));
  }, []);

  const loadSnapshot = useCallback(async () => {
    setResyncing(true);
    try {
let liveRows: LiveMatch[] = [];
    let tickRows: LiveTick[] = [];

    if (!supabase) {
      setResyncing(false);
      return;
    }
    const { data: clientLive, error: clientLiveErr } = await supabase
      .from("matches")
      .select("*")
      .eq("status", "LIVE")
      .order("updated_at", { ascending: false })
      .limit(600);

    if (!clientLiveErr && Array.isArray(clientLive) && clientLive.length > 0) {
      liveRows = clientLive;
      const { data: clientTicks, error: clientTicksErr } = await supabase!
        .from("live_odds_ticks")
        .select("*")
        .limit(800);
      if (clientTicksErr) {
        console.warn("[DREAM QUANTUM IN-PLAY] live_odds_ticks error:", clientTicksErr.message);
      }
      if (Array.isArray(clientTicks) && clientTicks.length > 0) {
        console.info("[DREAM QUANTUM IN-PLAY] Sample live_odds_ticks row:", clientTicks[0]);
        tickRows = clientTicks as unknown as LiveTick[];
      }
    } else {
      try {
        const res = await fetch("/api/in-play", { cache: "no-store" });
        const json = await res.json();
          console.info('[DREAM QUANTUM IN-PLAY] /api/in-play:', { status: res.status, ok: json.ok, count: json.matches?.length ?? 0, error: json.error ?? null });
        if (json.ok) {
          liveRows = json.matches ?? [];
          tickRows = json.ticks ?? [];
        }
      } catch {
        // Ignore transient fetch errors
      }
    }

    console.info("[DREAM QUANTUM IN-PLAY] Loaded snapshot:", {
      clientCount: clientLive?.length ?? 0,
      clientErr: clientLiveErr?.message ?? null,
      liveRows: liveRows.length,
      tickRows: tickRows.length,
    });

    setMatches(liveRows);
    for (const m of liveRows) {
      prevScoresRef.current[m.id] = `${String(m.home_score ?? (m as unknown as { score_home?: number | string | null }).score_home ?? "-")}-${String(m.away_score ?? (m as unknown as { score_away?: number | string | null }).score_away ?? "-")}`;
    }

    if (tickRows.length > 0) {
      const map: Record<string, LiveTick> = {};
      const seenSelections: Record<string, Set<string>> = {};
      const matchById: Record<string, LiveMatch> = {};
      for (const m of liveRows) {
        matchById[m.id] = m;
      }
      const seededAlerts: MomentumAlert[] = [];

      for (const t of tickRows as unknown as Array<Record<string, unknown>>) {
        const matchId = String(t.match_id ?? "");
        if (!matchId) continue;
        if (!map[matchId]) {
          map[matchId] = {
            id: typeof t.id === "number" ? t.id : undefined,
            match_id: matchId,
            market_key: String(t.market_key ?? ""),
            line: typeof t.line === "number" ? t.line : null,
            outcomes: {},
            recorded_at: String(t.recorded_at ?? ""),
          };
          seenSelections[matchId] = new Set<string>();
          prevOddsRef.current[matchId] = {};
        }

        const mInfo = matchById[matchId];
        const mkt = String(t.market_key ?? "LIVE");

        if (t.outcomes && typeof t.outcomes === "object") {
          for (const [k, v] of Object.entries(t.outcomes as Record<string, unknown>)) {
            if (!map[matchId].outcomes) map[matchId].outcomes = {};
            if (!(k in map[matchId].outcomes!)) {
              map[matchId].outcomes![k] = v as number | string;
            }
            const curNum = Number(v);
            const prevNum = prevOddsRef.current[matchId][k];
            if (Number.isFinite(curNum) && curNum > 1.01) {
              if (prevNum && curNum > prevNum) {
                const dropPct = ((curNum - prevNum) / curNum) * 100;
                if (dropPct >= 8 && mInfo && seededAlerts.length < 25) {
                  seededAlerts.push({
                    id: `seed-drop-${matchId}-${k}-${seededAlerts.length}`,
                    match_id: matchId,
                    sport: mInfo.sport,
                    fixture: `${mInfo.home_team} vs ${mInfo.away_team}`,
                    type: "ODDS_DROP",
                    message: `${mkt} ${k} moved ${dropPct.toFixed(1)}% (${prevNum.toFixed(2)} -> ${curNum.toFixed(2)})`,
                    timestamp: t.recorded_at ? new Date(String(t.recorded_at)).toLocaleTimeString() : new Date().toLocaleTimeString(),
                  });
                }
              }
              prevOddsRef.current[matchId][k] = curNum;
            }
          }
        }

        const sel = String(t.selection ?? t.outcome ?? t.runner ?? t.market_key ?? "").trim();
        const oddsNum = Number(t.odds ?? t.live_odds ?? t.price ?? t.back_odds);
        if (sel) {
          seenSelections[matchId].add(sel);
          if (Number.isFinite(oddsNum) && oddsNum > 1.01) {
            if (!map[matchId].outcomes) map[matchId].outcomes = {};
            if (!(sel in map[matchId].outcomes!)) {
              map[matchId].outcomes![sel] = oddsNum;
            }
            const prevSelOdds = prevOddsRef.current[matchId][sel];
            if (prevSelOdds && oddsNum > prevSelOdds) {
              const dropPct = ((oddsNum - prevSelOdds) / oddsNum) * 100;
              if (dropPct >= 8 && mInfo && seededAlerts.length < 25) {
                seededAlerts.push({
                  id: `seed-sel-${matchId}-${sel}-${seededAlerts.length}`,
                  match_id: matchId,
                  sport: mInfo.sport,
                  fixture: `${mInfo.home_team} vs ${mInfo.away_team}`,
                  type: "ODDS_DROP",
                  message: `${mkt} ${sel} moved ${dropPct.toFixed(1)}% (${prevSelOdds.toFixed(2)} -> ${oddsNum.toFixed(2)})`,
                  timestamp: t.recorded_at ? new Date(String(t.recorded_at)).toLocaleTimeString() : new Date().toLocaleTimeString(),
                });
              }
            }
            prevOddsRef.current[matchId][sel] = oddsNum;
          }
        }

        for (const [k, v] of Object.entries(t)) {
          if (/_odds$/i.test(k) || k === "home" || k === "away" || k === "draw" || k === "over" || k === "under") {
            const num = Number(v);
            if (Number.isFinite(num) && num > 1) {
              if (!map[matchId].outcomes) map[matchId].outcomes = {};
              if (!(k in map[matchId].outcomes!)) {
                map[matchId].outcomes![k] = num;
                prevOddsRef.current[matchId][k] = num;
              }
            }
          }
        }
      }

      if (seededAlerts.length === 0) {
        for (const m of liveRows.slice(0, 8)) {
          const [hs, as_] = getMatchScorePair(m);
          if (hs !== "-" || as_ !== "-") {
            seededAlerts.push({
              id: `seed-score-${m.id}`,
              match_id: m.id,
              sport: m.sport,
              fixture: `${m.home_team} vs ${m.away_team}`,
              type: "SCORE",
              message: `Live score ${hs} - ${as_}${m.match_minute ? ` (${m.match_minute})` : ""}`,
              timestamp: m.updated_at ? new Date(m.updated_at).toLocaleTimeString() : new Date().toLocaleTimeString(),
            });
          }
        }
      }

      if (seededAlerts.length > 0) {
        setAlerts(seededAlerts);
      }
      setLatestTicks(map);
    }
    setLastSync(new Date().toLocaleTimeString());
    } finally {
      setLoading(false);
      setResyncing(false);
    }
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("ovrline_auto_sync");
      if (saved === "false") setAutoSyncEnabled(false);
    } catch {
      // Ignore storage errors
    }
    const onAutoSyncChange = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      setAutoSyncEnabled(Boolean(detail));
    };
    window.addEventListener("ovrline:autosync-changed", onAutoSyncChange);
    return () => window.removeEventListener("ovrline:autosync-changed", onAutoSyncChange);
  }, []);

  useEffect(() => {
    loadSnapshot();
    if (!autoSyncEnabled) return;

    if (!supabase) return;
    const channel = supabase
      .channel("ovrline-inplay-stream")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "matches" },
        (payload: any) => {
          const row = payload.new as LiveMatch | undefined;
          if (!row || !row.id) return;

          if (row.status !== "LIVE") {
            setMatches((prev) => prev.filter((m) => m.id !== row.id));
            return;
          }

          const newScoreKey = `${row.home_score ?? 0}-${row.away_score ?? 0}`;
          const oldScoreKey = prevScoresRef.current[row.id];
          if (oldScoreKey && oldScoreKey !== newScoreKey) {
            pushAlert({
              id: `score-${row.id}-${Date.now()}-${++alertSeqRef.current}`,
              match_id: row.id,
              sport: row.sport,
              fixture: `${row.home_team} vs ${row.away_team}`,
              type: "SCORE",
              message: `Score update ${oldScoreKey} → ${newScoreKey}${row.match_minute ? ` (${row.match_minute})` : ""}`,
              timestamp: new Date().toLocaleTimeString(),
            });
          }
          prevScoresRef.current[row.id] = newScoreKey;

          setMatches((prev) => {
            const idx = prev.findIndex((m) => m.id === row.id);
            if (idx === -1) return [row, ...prev];
            const copy = [...prev];
            copy[idx] = { ...copy[idx], ...row };
            return copy;
          });
          setLastSync(new Date().toLocaleTimeString());
        }
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "live_odds_ticks" },
        (payload: any) => {
          const tick = payload.new as LiveTick | undefined;
          if (!tick || !tick.match_id) return;

          setLatestTicks((prev) => ({ ...prev, [tick.match_id]: tick }));

          const prevOdds = prevOddsRef.current[tick.match_id] || {};
          const nextOdds: Record<string, number> = {};

          if (tick.outcomes && typeof tick.outcomes === "object") {
            for (const [sel, rawVal] of Object.entries(tick.outcomes)) {
              const cur = Number(rawVal);
              if (!Number.isFinite(cur) || cur <= 1.01) continue;
              nextOdds[sel] = cur;

              const old = prevOdds[sel];
              if (old && old > cur) {
                const dropPct = ((old - cur) / old) * 100;
                if (dropPct >= 8) {
                  setMatches((currMatches) => {
                    const m = currMatches.find((item) => item.id === tick.match_id);
                    if (m) {
                      pushAlert({
                        id: `drop-${tick.match_id}-${sel}-${Date.now()}-${++alertSeqRef.current}`,
                        match_id: tick.match_id,
                        sport: m.sport,
                        fixture: `${m.home_team} vs ${m.away_team}`,
                        type: "ODDS_DROP",
                        message: `${tick.market_key} ${sel} dropped ${dropPct.toFixed(1)}% (${old.toFixed(2)} → ${cur.toFixed(2)})`,
                        timestamp: new Date().toLocaleTimeString(),
                      });
                    }
                    return currMatches;
                  });
                }
              }
            }
          }
          prevOddsRef.current[tick.match_id] = { ...prevOdds, ...nextOdds };
        }
      )
      .subscribe((status: any) => {
        setWsConnected(status === "SUBSCRIBED");
      });

    return () => {
      supabase?.removeChannel(channel);
    };
  }, [loadSnapshot, pushAlert, autoSyncEnabled]);

  const sportCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of matches) {
      const s = (m.sport || "other").toLowerCase();
      counts[s] = (counts[s] || 0) + 1;
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [matches]);

  const alertedMatchIds = useMemo(() => new Set(alerts.map((a) => a.match_id)), [alerts]);

  const filteredMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return matches
      .filter((m) => {
        if (selectedSport !== "all" && m.sport.toLowerCase() !== selectedSport) return false;
        if (quickMode === "pinned" && !pinnedMatches.has(m.id)) return false;
        if (quickMode === "alerts" && !alertedMatchIds.has(m.id)) return false;
        if (quickMode === "close") {
          const diff = Math.abs((m.home_score ?? 0) - (m.away_score ?? 0));
          if (diff > 1) return false;
        }
        if (q) {
          const hay = `${m.home_team} ${m.away_team} ${m.league} ${m.sport}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aPin = pinnedMatches.has(a.id) ? 0 : 1;
        const bPin = pinnedMatches.has(b.id) ? 0 : 1;
        if (aPin !== bPin) return aPin - bPin;

        const aAlert = alertedMatchIds.has(a.id) ? 0 : 1;
        const bAlert = alertedMatchIds.has(b.id) ? 0 : 1;
        if (aAlert !== bAlert) return aAlert - bAlert;

        return 0;
      });
  }, [matches, selectedSport, quickMode, pinnedMatches, alertedMatchIds, searchQuery]);

  const visibleAlerts = useMemo(() => {
    if (alertFilter === "all") return alerts;
    return alerts.filter((a) => a.type === alertFilter);
  }, [alerts, alertFilter]);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 antialiased selection:bg-emerald-500/30">
      <TerminalNav />
      <main className="max-w-7xl mx-auto p-6 space-y-5">
        <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-zinc-800 pb-4">
          <div>
            <h1 className="text-lg md:text-xl font-extrabold tracking-tight flex flex-wrap items-center gap-2">
              <span className="bg-gradient-to-r from-[#fef08a] via-[#e5be67] to-[#b08732] bg-clip-text text-transparent font-black tracking-wide">
                DREAM QUANTUM
              </span>
              <span className="text-zinc-500 font-bold">//</span>
              <span className="text-zinc-100">LIVE IN-PLAY &amp; MOMENTUM RADAR</span>
            </h1>
            <p className="mt-1 text-xs md:text-sm text-zinc-400">Real-time score telemetry, 8%+ sharp odds-drop alerts &amp; instant market filtering</p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span
              className={`px-2.5 py-1 rounded font-mono border ${
                wsConnected
                  ? "bg-emerald-950/70 border-emerald-700 text-emerald-400"
                  : "bg-amber-950/70 border-amber-700 text-amber-300"
              }`}
            >
              {wsConnected ? "WS STREAM LIVE" : "CONNECTING WS..."}
            </span>
            <span className="text-zinc-400">{lastSync ? `Sync ${lastSync}` : ""}</span>
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              disabled={resyncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-medium transition cursor-pointer"
            >
              <span className={resyncing ? "inline-block animate-spin" : "inline-block"}>↻</span>
              <span>{resyncing ? "Syncing..." : "Resync"}</span>
            </button>
          </div>
        </header>

        {/* Momentum & Odds-Drop Live Ticker */}
        <section className="bg-zinc-900/70 border border-zinc-800 rounded-lg p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-mono">
              <span className="text-amber-300 font-bold uppercase">Live Momentum Feed</span>
              <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300">{alerts.length}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              {(["all", "SCORE", "ODDS_DROP"] as AlertFilter[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setAlertFilter(t)}
                  className={`px-2 py-0.5 rounded border transition ${
                    alertFilter === t
                      ? "bg-emerald-950 border-emerald-600 text-emerald-300"
                      : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {t === "all" ? "All Alerts" : t === "SCORE" ? "Goals / Points" : "Odds Drops (8%+)"}
                </button>
              ))}
              {alerts.length > 0 && (
                <button
                  onClick={() => setAlerts([])}
                  className="ml-2 px-2 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-400 hover:text-zinc-200"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {visibleAlerts.length === 0 ? (
            <div className="text-xs text-zinc-500 py-1">
              Listening on WebSocket for live goals, set changes, and 8%+ sharp price drops...
            </div>
          ) : (
            <div className="flex gap-2.5 overflow-x-auto pb-1">
              {visibleAlerts.slice(0, 12).map((a, idx) => (
                <button
                  key={`${a.id}-${idx}`}
                  onClick={() => setSearchQuery(a.fixture.split(" vs ")[0])}
                  className={`shrink-0 text-left px-3 py-2 rounded border text-xs transition ${
                    a.type === "ODDS_DROP"
                      ? "bg-amber-950/30 border-amber-700/70 hover:border-amber-500"
                      : "bg-emerald-950/30 border-emerald-700/70 hover:border-emerald-500"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-bold uppercase text-[10px] text-zinc-300">{a.sport}</span>
                    <span className="font-mono text-[10px] text-zinc-400">{a.timestamp}</span>
                  </div>
                  <div className="font-semibold text-zinc-100 mt-0.5">{a.fixture}</div>
                  <div
                    className={`font-mono text-[11px] mt-0.5 ${
                      a.type === "ODDS_DROP" ? "text-amber-300" : "text-emerald-400"
                    }`}
                  >
                    {a.message}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Rapid Discovery Toolbar */}
        <section className="bg-zinc-900/80 border border-zinc-800 rounded-lg p-4 space-y-3">
          {/* Day-Board Sport Icon Strip */}
          <SportStrip
            counts={sportCounts}
            totalCount={matches.length}
            selectedSport={selectedSport}
            onSelect={setSelectedSport}
          />

          {/* Search + Quick Mode Filters */}
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div className="relative flex-1 min-w-[240px]">
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder='Filter live teams or leagues... (press "/")'
                className="w-full bg-zinc-950 border border-zinc-700 focus:border-emerald-500 rounded px-3 py-1.5 text-zinc-100 outline-none"
               id="src-app-in-play-page-searchquery-1" name="searchQuery" />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-1.5 text-zinc-400 hover:text-zinc-200"
                >
                  Clear
                </button>
              )}
            </div>

            <button
              onClick={() => setQuickMode("all")}
              className={`px-2.5 py-1.5 rounded border transition ${
                quickMode === "all"
                  ? "bg-emerald-950 border-emerald-600 text-emerald-300"
                  : "bg-zinc-950 border-zinc-800 text-zinc-300"
              }`}
            >
              All Live
            </button>
            <button
              onClick={() => setQuickMode("alerts")}
              className={`px-2.5 py-1.5 rounded border transition ${
                quickMode === "alerts"
                  ? "bg-amber-950 border-amber-500 text-amber-300"
                  : "bg-zinc-950 border-zinc-800 text-zinc-300"
              }`}
            >
              Hot Momentum ({alertedMatchIds.size})
            </button>
            <button
              onClick={() => setQuickMode("close")}
              className={`px-2.5 py-1.5 rounded border transition ${
                quickMode === "close"
                  ? "bg-cyan-950 border-cyan-600 text-cyan-300"
                  : "bg-zinc-950 border-zinc-800 text-zinc-300"
              }`}
            >
              Close Score (&le;1 Diff)
            </button>
            <button
              onClick={() => setQuickMode("pinned")}
              className={`px-2.5 py-1.5 rounded border transition ${
                quickMode === "pinned"
                  ? "bg-amber-950 border-amber-500 text-amber-300"
                  : "bg-zinc-950 border-zinc-800 text-zinc-300"
              }`}
            >
              ★ Pinned ({pinnedMatches.size})
            </button>
            <button
              onClick={() => setCompactView((v) => !v)}
              className="px-2.5 py-1.5 rounded bg-zinc-950 border border-zinc-800 text-zinc-300 hover:border-zinc-700"
            >
              {compactView ? "Card Grid" : "Compact Rows"}
            </button>

            <span className="ml-auto text-zinc-400">
              Showing <span className="text-zinc-100 font-semibold">{filteredMatches.length}</span> live
            </span>
          </div>
        </section>

        {/* Live Matches Display */}
        {loading ? (
          <div className="py-12 text-center text-zinc-500 text-sm">Loading live matches...</div>
        ) : filteredMatches.length === 0 ? (
          <div className="py-12 text-center text-zinc-500 text-sm bg-zinc-900/30 rounded-lg border border-zinc-800">
            No live matches match the active filter. Click &ldquo;All Live&rdquo; or &ldquo;ALL&rdquo; above to reset.
          </div>
        ) : compactView ? (
          <div className="overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-900/40">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-900 text-zinc-400 uppercase border-b border-zinc-800">
                <tr>
                  <th className="py-2.5 px-3 w-8"></th>
                  <th className="py-2.5 px-3">Sport / League</th>
                  <th className="py-2.5 px-3">Clock</th>
                  <th className="py-2.5 px-3">Fixture</th>
                  <th className="py-2.5 px-3 text-center">Score</th>
                  <th className="py-2.5 px-3 text-right">Live Odds</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {filteredMatches.map((m) => {
                  const isPinned = pinnedMatches.has(m.id);
                  const tick = latestTicks[m.id];
                  const outcomes = tick?.outcomes ? Object.entries(tick.outcomes) : [];
                  return (
                    <tr key={m.id} className={`hover:bg-zinc-900/80 ${isPinned ? "bg-amber-950/15" : ""}`}>
                      <td className="py-2 px-3">
                        <button
                          onClick={() => togglePin(m.id)}
                          className={isPinned ? "text-amber-400" : "text-zinc-600 hover:text-zinc-300"}
                        >
                          ★
                        </button>
                      </td>
                      <td className="py-2 px-3">
                        <span className={`inline-flex items-center gap-1 font-semibold tracking-tight whitespace-nowrap shrink-0 ${getSportTheme(m.sport).badgeText}`}><SportIcon sport={m.sport} className="w-3.5 h-3.5" />{formatSportName(m.sport)}</span>{" "}
                        <span className="text-zinc-400">&bull; {m.league}</span>
                      </td>
                      <td className="py-2 px-3 font-mono text-amber-300">{m.match_minute || "LIVE"}</td>
                      <td className="py-2 px-3 font-medium text-zinc-100">
                        {m.home_team} <span className="text-zinc-500">vs</span> {m.away_team}
                      </td>
                      <td className="py-2 px-3 text-center font-mono font-bold text-sm text-emerald-300">
                        {String(m.home_score ?? (m as unknown as { score_home?: number | string | null }).score_home ?? "-")} - {String(m.away_score ?? (m as unknown as { score_away?: number | string | null }).score_away ?? "-")}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">
                        <div className="inline-flex gap-1.5">
                          {outcomes.length === 0 ? (
                            <span className="text-zinc-500">-</span>
                          ) : (
                            outcomes.map(([sel, val]) => (
                              <span key={sel} className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-200">
                                {sel}: <strong className="text-amber-300">{Number(val).toFixed(2)}</strong>
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredMatches.map((m) => {
              const isPinned = pinnedMatches.has(m.id);
              const hasAlert = alertedMatchIds.has(m.id);
              const tick = latestTicks[m.id];
              const outcomes = tick?.outcomes ? Object.entries(tick.outcomes) : [];

              return (
                <div
                  key={m.id}
                  className={`rounded-lg border p-4 bg-zinc-900/60 space-y-3 transition ${
                    isPinned
                      ? "border-amber-500/80"
                      : hasAlert
                      ? "border-emerald-600/70"
                      : "border-zinc-800 hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <span className={`inline-flex items-center gap-1 font-semibold tracking-tight whitespace-nowrap shrink-0 ${getSportTheme(m.sport).badgeText}`}><SportIcon sport={m.sport} className="w-3.5 h-3.5" />{formatSportName(m.sport)}</span>
                        <span className="text-zinc-600">&bull;</span>
                        <span className="text-zinc-400 truncate">{m.league}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="px-2 py-0.5 rounded bg-emerald-950/90 border border-emerald-800/80 text-emerald-300 font-mono text-[11px]">
                        {m.match_minute || "LIVE"}
                      </span>
                      <button
                        onClick={() => togglePin(m.id)}
                        title="Pin match"
                        className={`text-sm ${isPinned ? "text-amber-400" : "text-zinc-600 hover:text-zinc-300"}`}
                      >
                        ★
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-zinc-100 truncate">{m.home_team}</span>
                      <span className="font-mono font-bold tabular-nums text-base text-emerald-300">
                        {String(m.home_score ?? (m as unknown as { score_home?: number | string | null }).score_home ?? "-")}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-zinc-100 truncate">{m.away_team}</span>
                      <span className="font-mono font-bold tabular-nums text-base text-emerald-300">
                        {String(m.away_score ?? (m as unknown as { score_away?: number | string | null }).score_away ?? "-")}
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-zinc-800/80">
                    {outcomes.length === 0 ? (
                      <div className="text-[11px] font-mono text-zinc-500">Awaiting live market tick...</div>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                          <span>
                            {tick.market_key}
                            {tick.line !== null && tick.line !== 0 ? ` (${tick.line})` : ""}
                          </span>
                          <span>{formatSafeTime(tick.recorded_at)}</span>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {outcomes.map(([sel, val]) => (
                            <div
                              key={sel}
                              className="bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-center font-mono text-xs"
                            >
                              <div className="text-[10px] text-zinc-400 truncate">{sel}</div>
                              <div className="font-bold text-amber-300">{Number(val).toFixed(2)}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}