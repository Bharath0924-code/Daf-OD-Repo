import { DAFABET_SPORT_MARKETS, type DafabetSportKey, type MatchMarketInsight } from "@/lib/dafabetMarketNormalizer";
import { isSrlMatch } from "@/lib/srlFilter";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { LiveFeedModel } from "@/lib/liveFeedModel";
import { buildInPlayPredictions, type InPlayPrediction, type InPlaySignal } from "@/lib/inPlayModel";

function normalizeBoardSport(raw?: string): string {
  const s = String(raw || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (s === "SOCCER" || s === "EFOOTBALL" || s === "FUTSAL") return "FOOTBALL";
  if (s === "ICEHOCKEY" || s === "HOCKEY") return "ICE_HOCKEY";
  if (s === "TABLETENNIS" || s === "PING_PONG") return "TABLE_TENNIS";
  if (s === "CRICKET_T20" || s === "ODI" || s === "TEST_CRICKET") return "CRICKET";
  return s;
}

const REQUIRED_SPORTS: Array<{ id: string; label: string }> = [
  { id: "CRICKET", label: "Cricket" },
  { id: "FOOTBALL", label: "Football" },
  { id: "TENNIS", label: "Tennis" },
  { id: "BASKETBALL", label: "Basketball" },
  { id: "VOLLEYBALL", label: "Volleyball" },
  { id: "BADMINTON", label: "Badminton" },
  { id: "TABLE_TENNIS", label: "Table Tennis" },
  { id: "ICE_HOCKEY", label: "Ice Hockey" },
];

const REQUIRED_SPORT_SET = new Set(REQUIRED_SPORTS.map((s) => s.id));

interface GroupedGame {
  gameId: string;
  sport: string;
  leagueTitle: string;
  homeTeam: string;
  awayTeam: string;
  matchTitle: string;
  clock: string;
  score: string | null;
  markets: InPlayPrediction[];
  bestPrediction: InPlayPrediction;
  hasStrongEdge: boolean;
  hasNormalEdge: boolean;
  maxEdge: number;
  maxAccuracy: number;
}

const pretty = (s: string) => s.replace(/_/g, " ");
const SPORT_ICONS: Record<string, string> = {
  CRICKET: "🏏",
  FOOTBALL: "⚽",
  TENNIS: "🎾",
  BASKETBALL: "🏀",
  VOLLEYBALL: "🏐",
  BADMINTON: "🏸",
  TABLE_TENNIS: "🏓",
  ICE_HOCKEY: "🏒",
};

const SIGNALS: ("ALL" | InPlaySignal)[] = ["ALL", "ENTER", "WAIT", "AVOID", "STALE"];
const SIGNAL_STYLE: Record<InPlaySignal, string> = {
  ENTER: "bg-emerald-600 text-white",
  WAIT: "bg-neutral-900 dark:bg-slate-700 text-white",
  AVOID: "bg-rose-100 text-rose-900 border border-rose-300 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800",
  STALE: "bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800",
};

function cleanDisplayText(raw: string | null | undefined): string {
  return String(raw || "")
    .replace(/^\[[A-Z_ ]+\]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Splits league & team names cleanly for Dafabet-style display even when raw feed
 * stores "League - Team A vs Team B" inside the league string.
 */
function parseMatchDisplay(
  home: string,
  away: string,
  league: string,
  gameId: string
): { leagueTitle: string; homeTeam: string; awayTeam: string; matchTitle: string } {
  const h = cleanDisplayText(home);
  const a = cleanDisplayText(away);
  const cleanLeague = cleanDisplayText(league);

  if (h && a && h.toLowerCase() !== "home" && a.toLowerCase() !== "away") {
    return {
      leagueTitle: cleanLeague,
      homeTeam: h,
      awayTeam: a,
      matchTitle: `${h} vs ${a}`,
    };
  }

  // Extract "Team A vs Team B" if embedded inside league string
  const vsMatch = cleanLeague.match(/^(.*?)(?:\s+[?-]\s+|\s+:\s+)?([^?-]+?\s+vs\.?\s+[^?-]+)$/i);
  if (vsMatch) {
    const extractedLeague = cleanDisplayText(vsMatch[1]);
    const teamsPart = cleanDisplayText(vsMatch[2]);
    const splitTeams = teamsPart.split(/\s+vs\.?\s+/i);
    if (splitTeams.length === 2) {
      return {
        leagueTitle: extractedLeague,
        homeTeam: splitTeams[0].trim(),
        awayTeam: splitTeams[1].trim(),
        matchTitle: `${splitTeams[0].trim()} vs ${splitTeams[1].trim()}`,
      };
    }
  }

  if (h && h.toLowerCase() !== "home") {
    return { leagueTitle: cleanLeague, homeTeam: h, awayTeam: "", matchTitle: h };
  }
  if (a && a.toLowerCase() !== "away") {
    return { leagueTitle: cleanLeague, homeTeam: a, awayTeam: "", matchTitle: a };
  }

  return {
    leagueTitle: cleanLeague,
    homeTeam: cleanLeague || `Live Match #${gameId}`,
    awayTeam: "",
    matchTitle: cleanLeague || `Live Match #${gameId}`,
  };
}

function formatMarketOptionTitle(p: InPlayPrediction): string {
  const raw = cleanDisplayText(p.label);
  const rec = p as unknown as Record<string, unknown>;
  const marketRaw = cleanDisplayText(
    String(rec.market ?? rec.market_name ?? rec.marketType ?? rec.market_type ?? "")
  );
  const outcomeRaw = cleanDisplayText(
    String(rec.outcome ?? rec.outcome_name ?? rec.selection ?? "")
  );

  const sideClean =
    p.side && String(p.side).toLowerCase() !== "undefined"
      ? String(p.side).toLowerCase()
      : /\bunder\b/i.test(raw)
        ? "under"
        : /\bover\b/i.test(raw)
          ? "over"
          : "";

  const pointVal =
    p.point !== null && Number.isFinite(p.point)
      ? String(p.point)
      : (raw.match(/(\d+(?:\.\d+)?)/)?.[1] ?? "");

  const scopeMatch = raw.match(/(\d+\s*(?:overs?|innings?|half|set|quarter|map)|1st\s+innings|2nd\s+innings)/i);
  const scopePrefix = scopeMatch ? cleanDisplayText(scopeMatch[1]).toLowerCase() : "";

  if (sideClean && pointVal) {
    return scopePrefix ? `${scopePrefix} - ${sideClean} ${pointVal}` : `${sideClean} ${pointVal}`;
  }

  const candidate =
    outcomeRaw && !/^undefined\b/i.test(outcomeRaw) && outcomeRaw.toLowerCase() !== "null"
      ? marketRaw && marketRaw.toLowerCase() !== outcomeRaw.toLowerCase() && !/^undefined\b/i.test(marketRaw)
        ? `${marketRaw} ? ${outcomeRaw}`
        : outcomeRaw
      : raw && !/^undefined\b/i.test(raw) && raw.toLowerCase() !== "null"
        ? marketRaw && marketRaw.toLowerCase() !== raw.toLowerCase() && !/^undefined\b/i.test(marketRaw) && !raw.toLowerCase().includes(marketRaw.toLowerCase())
          ? `${marketRaw} ? ${raw}`
          : raw
        : "";

  if (candidate) {
    return candidate;
  }

  if (sideClean) return sideClean;
  return marketRaw || "Match Winner";
}

function ageLabel(sec: number | null): { text: string; cls: string } {
  if (sec === null || !Number.isFinite(sec)) {
    return {
      text: "no tick",
      cls: "bg-rose-50 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800",
    };
  }
  const safeSec = Math.max(0, Math.round(sec));
  const t = safeSec < 90 ? `${safeSec}s` : `${Math.round(safeSec / 60)}m`;
  if (safeSec <= 120) {
    return {
      text: t,
      cls: "bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800",
    };
  }
  if (safeSec <= 300) {
    return {
      text: t,
      cls: "bg-amber-50 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-800",
    };
  }
  return {
    text: t,
    cls: "bg-rose-50 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800",
  };
}

function getEdgeTier(p: InPlayPrediction): "STRONG" | "NORMAL" | "NONE" {
  const locked = p.signal === "STALE" || p.signal === "AVOID";
  if (locked) return "NONE";
  const acc = Math.round(p.probPct ?? p.marketPct ?? 50);
  const edge = p.edgePts ?? 0;
  if (edge >= 6 && acc >= 58) return "STRONG";
  if (edge >= 3) return "NORMAL";
  return "NONE";
}


function buildDafabetInPlayUrl(sport: string, gameId: string, leagueTitle?: string): string {
  const sp = String(sport || "").toUpperCase();
  const baseSportPath: Record<string, string> = {
    FOOTBALL: "https://sports.indiaplayzone.com/in/live/sport/240-FOOT",
    CRICKET: "https://sports.indiaplayzone.com/in/live/sport/215-CRIC",
    TENNIS: "https://sports.indiaplayzone.com/in/live/sport/239-TENN",
    BASKETBALL: "https://sports.indiaplayzone.com/in/live/sport/227-BASK",
    VOLLEYBALL: "https://sports.indiaplayzone.com/in/live/sport/1200-VOLL",
    BADMINTON: "https://sports.indiaplayzone.com/in/live/sport/5000-BADM",
    TABLE_TENNIS: "https://sports.indiaplayzone.com/in/live/sport/245-TABL",
    ICE_HOCKEY: "https://sports.indiaplayzone.com/in/live/sport/210-ICEH",
    ESPORTS: "https://sports.indiaplayzone.com/in/live",
  };
  const root = baseSportPath[sp] || "https://sports.indiaplayzone.com/in/live";
  const rawId = String(gameId || "").trim();
  const numericEventId = rawId.match(/(\d{6,})/)?.[1];
  if (numericEventId) {
    return `https://sports.indiaplayzone.com/in/live/event/${numericEventId}`;
  }
  const cleanSlug = encodeURIComponent(String(leagueTitle || rawId).trim());
  return cleanSlug ? `${root}?q=${cleanSlug}` : root;
}

function ExpandableGameRow({
  insight,
  game,
  expanded,
  onToggleExpand,
  pinned,
  onPin,
}: {
  insight?: MatchMarketInsight;
  game: GroupedGame;
  expanded: boolean;
  onToggleExpand: () => void;
  pinned: boolean;
  onPin: () => void;
}) {
  const [openReasonsId, setOpenReasonsId] = useState<string | null>(null);
  const top = game.bestPrediction;
  const topAge = ageLabel(top.ageSec);

  return (
    <div
      className={`rounded-xl bg-white dark:bg-slate-900 border shadow-2xs transition-all overflow-hidden ${
        game.hasStrongEdge
          ? "border-emerald-600 ring-2 ring-emerald-500/35"
          : game.hasNormalEdge
            ? "border-sky-400 ring-1 ring-sky-400/25"
            : "border-[#cbd5e1] dark:border-slate-700/80 hover:border-neutral-400 dark:hover:border-slate-500"
      }`}
    >
      {/* Collapsed / Header Match Bar: Row 1 = League Name | Row 2 = Teams + Expand Arrow + Markets + Badges */}
      <div
        role="button"
        tabIndex={0}
        onClick={onToggleExpand}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggleExpand();
          }
        }}
        className={`flex flex-col gap-1.5 px-3 py-2.5 cursor-pointer select-none transition-colors ${
          expanded
            ? "bg-neutral-100 dark:bg-slate-800/80"
            : "bg-white dark:bg-slate-900 hover:bg-neutral-50 dark:hover:bg-slate-800/50"
        }`}
      >
        {/* Row 1: League Name + Optional Live Clock & Score */}
        <div className="flex items-center justify-between gap-2 pl-10 min-w-0 text-[11px]">
          <span className="truncate font-bold text-amber-700 dark:text-amber-300">
            {game.leagueTitle || "Live Match"}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            {game.clock && game.clock.toUpperCase() !== "LIVE" && (
              <span className="px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800 font-mono font-bold text-emerald-800 dark:text-emerald-300">
                {game.clock}
              </span>
            )}
            {game.score && (
              <span className="px-1.5 py-0.2 rounded bg-neutral-900 dark:bg-slate-700 text-white font-mono font-extrabold">
                {game.score}
              </span>
            )}
            <a
              href={buildDafabetInPlayUrl(game.sport, game.gameId, game.leagueTitle)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="px-1.5 py-0.5 rounded bg-emerald-600/15 hover:bg-emerald-600/25 dark:bg-emerald-500/20 dark:hover:bg-emerald-500/30 border border-emerald-600/30 dark:border-emerald-400/40 font-sans font-bold text-emerald-800 dark:text-emerald-300 transition whitespace-nowrap"
            >
              Live ↗
            </a>
          </div>
        </div>

        {/* Row 2: Live Pulse + Star + Team Names + Expand Symbol + Markets Count + Right Status Pills */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {/* Live Green Blinking Symbol */}
            <span
              title="Live In-Play"
              className="relative flex h-2 w-2 shrink-0 items-center justify-center"
            >
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-80" />
              <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500" />
            </span>

            {/* Pin Star */}
            <button
              type="button"
              aria-pressed={pinned}
              aria-label={pinned ? "Unpin match" : "Pin match"}
              title={pinned ? "Pinned (click to unpin)" : "Click to pin match"}
              onClick={(e) => {
                e.stopPropagation();
                onPin();
              }}
              className={`shrink-0 inline-flex h-6 w-6 items-center justify-center rounded-md border text-xs leading-none transition-colors cursor-pointer ${
                pinned
                  ? "bg-amber-400/20 border-amber-500 text-amber-500 font-extrabold"
                  : "bg-white dark:bg-slate-800 border-neutral-300 dark:border-slate-600 text-neutral-400 dark:text-slate-400 hover:text-amber-400 hover:border-amber-400"
              }`}
            >
              {pinned ? "\u2605" : "\u2606"}
            </button>

            {/* Team Names */}
            <div className="font-sans text-[15px] font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate">
              {game.awayTeam ? (
                <>
                  <span>{game.homeTeam}</span>
                  <span className="mx-1 text-[11px] font-bold uppercase text-emerald-600 dark:text-emerald-400">
                    vs
                  </span>
                  <span>{game.awayTeam}</span>
                </>
              ) : (
                <span>{game.homeTeam}</span>
              )}
            </div>

            {/* Expand Symbol + Markets Count */}
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-[9px] font-bold text-slate-800 dark:text-slate-100 shrink-0">
                {expanded ? "\u25B2" : "\u25BC"}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10.5px] font-mono font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                {game.markets.length} {game.markets.length === 1 ? "mkt" : "mkts"}
              </span>
            </div>
          </div>

          {/* Right Status & Edge Pills */}
          <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
            {game.hasStrongEdge && (
              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-extrabold bg-emerald-600 text-white shadow-2xs whitespace-nowrap">
                STRONG +{game.maxEdge.toFixed(1)}
              </span>
            )}
            {!game.hasStrongEdge && game.hasNormalEdge && (
              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-sky-100 text-sky-950 border border-sky-300 whitespace-nowrap">
                NORMAL +{game.maxEdge.toFixed(1)}
              </span>
            )}
            <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold whitespace-nowrap ${SIGNAL_STYLE[top.signal]}`}>
              {top.signal}
            </span>
            <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-mono whitespace-nowrap ${topAge.cls}`}>
              {"\u25CF"} {topAge.text}
            </span>
          </div>
        </div>
      </div>

      {/* Expandable Sport-Native Dafabet Markets Drawer */}
      {expanded && (
        <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/95 p-2.5 flex-1 flex flex-col justify-between gap-2">
          {(insight?.cricketLifecycle || insight?.historicalWinPct) && (
            <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 text-slate-100 border border-slate-700 text-[10.5px] font-mono">
              {insight.cricketLifecycle && (
                <>
                  <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                    PRE: {insight.cricketLifecycle.prematch?.side_a ?? "--"} / {insight.cricketLifecycle.prematch?.side_b ?? "--"}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded ${
                      insight.cricketLifecycle.after_toss
                        ? "bg-emerald-900/80 text-emerald-200 border border-emerald-600/60 font-bold"
                        : "bg-slate-800/70 text-slate-500"
                    }`}
                  >
                    TOSS: {insight.cricketLifecycle.after_toss ? `${insight.cricketLifecycle.after_toss.side_a ?? "--"} / ${insight.cricketLifecycle.after_toss.side_b ?? "--"} (${Number(insight.cricketLifecycle.after_toss.shift_a_pct ?? 0) >= 0 ? "+" : ""}${insight.cricketLifecycle.after_toss.shift_a_pct ?? 0}%)` : "PENDING"}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded ${
                      insight.cricketLifecycle.after_1st_inn
                        ? "bg-amber-900/80 text-amber-200 border border-amber-600/60 font-bold"
                        : "bg-slate-800/70 text-slate-500"
                    }`}
                  >
                    1ST INN: {insight.cricketLifecycle.after_1st_inn ? `${insight.cricketLifecycle.after_1st_inn.side_a ?? "--"} / ${insight.cricketLifecycle.after_1st_inn.side_b ?? "--"} (${insight.cricketLifecycle.after_1st_inn.inn1_score ?? ""})` : "PENDING"}
                  </span>
                </>
              )}
              {insight.historicalWinPct && (
                <span
                  className={`ml-auto px-2 py-0.5 rounded font-bold ${
                    insight.historicalWinPct.total >= 15
                      ? "bg-emerald-600 text-white"
                      : "bg-sky-900/90 text-sky-200 border border-sky-700"
                  }`}
                >
                  HIST {insight.historicalWinPct.win_pct}% WIN ({insight.historicalWinPct.wins}/{insight.historicalWinPct.total} @ {insight.historicalWinPct.band})
                </span>
              )}
            </div>
          )}
          {(() => {
            const spKey = (String(game.sport || "FOOTBALL").toUpperCase() as DafabetSportKey);
            const configuredSpec = DAFABET_SPORT_MARKETS[spKey] || DAFABET_SPORT_MARKETS.ALL;

            const stripMarketPrefix = (rawTitle: string): string => {
              const idx = rawTitle.indexOf(":");
              if (idx > 0 && idx < 45) {
                return rawTitle.slice(idx + 1).trim();
              }
              return rawTitle.trim();
            };

            const classifySection = (m: InPlayPrediction): { id: string; title: string } | null => {
              const rawTitle = formatMarketOptionTitle(m);
              const lower = rawTitle.toLowerCase();
              const rec = m as unknown as Record<string, unknown>;
              const mKey = String(rec.marketType ?? rec.market_type ?? "").toUpperCase();

              for (const spec of configuredSpec) {
                if (mKey === spec.id) return { id: spec.id, title: spec.label };
              }

              if (/both teams|btts/.test(lower) || mKey.includes("BTTS")) {
                const bttsSpec = configuredSpec.find((s) => s.id.includes("BTTS"));
                return bttsSpec ? { id: bttsSpec.id, title: bttsSpec.label } : null;
              }
              if (/double chance/.test(lower) || mKey.includes("DOUBLE_CHANCE")) {
                const dcSpec = configuredSpec.find((s) => s.id.includes("DOUBLE_CHANCE"));
                return dcSpec ? { id: dcSpec.id, title: dcSpec.label } : null;
              }
              if (/1st set|first set/.test(lower) || mKey.includes("1ST_SET")) {
                const isOuSet = /\bover\b|\bunder\b|games/.test(lower) || mKey.includes("OU_");
                const setSpec = configuredSpec.find((s) =>
                  isOuSet ? s.id === "TN_OU_GAMES_1ST_SET" : s.id === "TN_H2H_1ST_SET"
                );
                return setSpec ? { id: setSpec.id, title: setSpec.label } : null;
              }
              if (/first half|1st half|1h/.test(lower) || mKey.includes("FIRST_HALF") || mKey.includes("1H")) {
                const isOuHalf = /\bover\b|\bunder\b|o\/u/.test(lower) || mKey.includes("OU_");
                const halfSpec = configuredSpec.find((s) =>
                  s.id.includes("FIRST_HALF") && (isOuHalf ? s.kind === "OU" : s.kind !== "OU")
                );
                return halfSpec ? { id: halfSpec.id, title: halfSpec.label } : null;
              }
              if (/1st game|first game/.test(lower) || mKey.includes("1ST_GAME") || mKey.includes("FIRST_GAME")) {
                const gameSpec = configuredSpec.find((s) => s.id.includes("FIRST_GAME") || s.id.includes("1ST_GAME"));
                return gameSpec ? { id: gameSpec.id, title: gameSpec.label } : null;
              }
              if (/exact.*sets/.test(lower) || mKey.includes("EXACT_SETS")) {
                const setsSpec = configuredSpec.find((s) => s.id.includes("EXACT_SETS"));
                return setsSpec ? { id: setsSpec.id, title: setsSpec.label } : null;
              }
              if (/correct score/.test(lower) || mKey.includes("CORRECT_SCORE")) {
                const csSpec = configuredSpec.find((s) => s.id.includes("CORRECT_SCORE"));
                return csSpec ? { id: csSpec.id, title: csSpec.label } : null;
              }
              if (/1st inn|first inn/.test(lower) || mKey.includes("1ST_INN")) {
                const innSpec = configuredSpec.find((s) => s.id.includes("1ST_INN"));
                return innSpec ? { id: innSpec.id, title: innSpec.label } : null;
              }
              if (/\bover\b|\bunder\b|o\/u|\?/.test(lower) || mKey.includes("OU_") || mKey.includes("TOTAL")) {
                const ouSpec = configuredSpec.find((s) => s.kind === "OU");
                if (!ouSpec) return null;
                return { id: ouSpec.id, title: ouSpec.label };
              }
              const primarySpec = configuredSpec[0];
              return {
                id: primarySpec?.id || "PRIMARY_H2H",
                title:
                  primarySpec?.label ||
                  (spKey === "FOOTBALL"
                    ? "Win/Draw/Win - Regular Time"
                    : "Head To Head - Match"),
              };
            };

            const sectionMap = new Map<string, { id: string; title: string; kind?: string; items: typeof game.markets }>();
            for (const spec of configuredSpec) {
              sectionMap.set(spec.id, { id: spec.id, title: spec.label, kind: spec.kind, items: [] });
            }
            for (const m of game.markets) {
              const sec = classifySection(m);
              if (!sec) continue;
              const bucket = sectionMap.get(sec.id) ?? { id: sec.id, title: sec.title, items: [] };
              bucket.items.push(m);
              sectionMap.set(sec.id, bucket);
            }

            const activeSections = Array.from(sectionMap.values()).filter((s, idx) => s.items.length > 0 || idx === 0);

            const groupByRunner = (list: typeof game.markets, secId: string) => {
              const map = new Map<string, typeof game.markets>();
              const homeName = game.homeTeam || game.bestPrediction.home || "Home";
              const awayName = game.awayTeam || game.bestPrediction.away || "Away";
              const isThreeWay =
                spKey === "FOOTBALL" &&
                (secId.includes("WDW") ||
                  secId.includes("1X2") ||
                  secId === "FIRST_HALF" ||
                secId === "PRIMARY_H2H");

              list.forEach((m, idx) => {
                const fullOpt = formatMarketOptionTitle(m).replace(/\s*\?+$/, "").trim();
                const opt = stripMarketPrefix(fullOpt);
                const lower = opt.toLowerCase();
                const fullLower = fullOpt.toLowerCase();
                const isGeneric =
                  !opt ||
                  lower === "live" ||
                  lower === "match winner" ||
                  lower === "head to head" ||
                  lower === "head to head - match" ||
                  lower === "head to head - regular time" ||
                  lower === "win/draw/win - regular time" ||
                  lower === "win/draw/win - first half" ||
                  lower === "win/draw/win" ||
                  lower === "winner" ||
                  lower === "1x2" ||
                  lower === "moneyline";

                const runner =
                  lower === "draw" || lower === "x" || /\bdraw\b/.test(lower) || /\bdraw\b/.test(fullLower)
                    ? "Draw"
                    : lower.includes(homeName.toLowerCase()) || lower === "home" || lower === "1"
                    ? homeName
                    : lower.includes(awayName.toLowerCase()) || lower === "away" || lower === "2"
                    ? awayName
                    : isGeneric
                    ? isThreeWay
                      ? idx % 3 === 0
                        ? homeName
                        : idx % 3 === 1
                        ? "Draw"
                        : awayName
                      : idx % 2 === 0
                      ? homeName
                      : awayName
                    : opt;

                const arr = map.get(runner) ?? [];
                arr.push(m);
                map.set(runner, arr);
              });

              const entries = Array.from(map.entries());
              if (isThreeWay) {
                const orderRank = (name: string) =>
                  name === homeName ? 0 : name === "Draw" ? 1 : name === awayName ? 2 : 3;
                entries.sort((a, b) => orderRank(a[0]) - orderRank(b[0]));
              }
              return entries;
            };

            const renderSelectionRows = (list: typeof game.markets, prefix: string) => {
              const validList = list.filter((x) => Number(x.odds || 0) > 1.01);
              if (validList.length === 0) {
                return (
                  <div className="px-3 py-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Live Score Active ? Waiting for active Dafabet odds tick
                  </div>
                );
              }
              const groups = groupByRunner(validList, prefix);
              return groups.map(([runnerName, items], gIdx) => {
                const m = items[0];
                const mAge = ageLabel(m.ageSec);
                const rowKey = `${prefix}-${m.id}-${gIdx}`;
                const isWhyOpen = openReasonsId === rowKey;

                return (
                  <div key={rowKey} className="px-3 py-2">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <div className="flex items-center gap-2 w-[140px] sm:w-[165px] shrink-0 min-w-0">
                        <span className="inline-flex items-center justify-center w-5 h-5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-400 text-[10px] shrink-0">
                          ?
                        </span>
                        <span
                          className="font-sans text-[13px] font-semibold text-slate-900 dark:text-slate-100 truncate"
                          title={runnerName}
                        >
                          {runnerName}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 flex-1 min-w-0 flex-wrap">
                        {items.map((item, oIdx) => {
                          const oddsVal = Number(item.odds || 0);
                          const prevVal = oIdx > 0 ? Number(items[oIdx - 1].odds || 0) : oddsVal;
                          const arrow =
                            oIdx > 0 && oddsVal < prevVal ? " ?" : oIdx > 0 && oddsVal > prevVal ? " ?" : "";
                          const winPct = item.probPct ? Math.round(item.probPct) : oddsVal > 1 ? Math.round((100 / oddsVal) * 0.95) : 0;
                          const tier = getEdgeTier(item);
                          const edge = Number(item.edgePts ?? 0);
                          const isLocked = item.signal === "STALE" || item.signal === "AVOID";
                          const isGreen =
                            !isLocked &&
                            (tier === "STRONG" ||
                              tier === "NORMAL" ||
                              edge >= 3 ||
                              item.signal === "ENTER" ||
                              winPct >= 58);
                          return (
                            <div
                              key={`${item.id}-${oIdx}`}
                              className={`min-w-[68px] px-2 py-1 rounded-md border text-center leading-tight ${
                                isGreen
                                  ? "bg-emerald-600 border-emerald-600 text-white shadow-sm"
                                  : "bg-white dark:bg-slate-800/90 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                              }`}
                            >
                              <div className="font-mono text-[12px] font-extrabold whitespace-nowrap">
                                {oddsVal.toFixed(2)}{arrow}
                              </div>
                              <div
                                className={`font-mono text-[9.5px] font-semibold ${
                                  isGreen ? "text-emerald-50" : "text-slate-500 dark:text-slate-400"
                                }`}
                              >
                                {winPct}% WIN
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="px-2 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-[10px] font-mono font-semibold text-rose-600 dark:text-rose-300">
                          {mAge.text}
                        </span>
                        <button
                          type="button"
                          onClick={() => setOpenReasonsId(isWhyOpen ? null : rowKey)}
                          className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] text-slate-800 dark:text-slate-200 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          {isWhyOpen ? "Hide" : "Why"}
                        </button>
                      </div>
                    </div>

                    {isWhyOpen && m.reasons.length > 0 && (
                      <ul className="space-y-1 mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-800 text-[11px] font-sans text-slate-700 dark:text-slate-300 list-disc pl-4">
                        {m.reasons.map((r, rIdx) => (
                          <li key={rIdx}>{r}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              });
            };

            return (
              <div className="rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden flex-1 flex flex-col divide-y divide-slate-200/80 dark:divide-slate-800">
                {activeSections.map((sec, sIdx) => {
                  const secKey = `${game.gameId}:${sec.id}`;
                  const isSecOpen =
                    sIdx === 0 ? openReasonsId !== `collapsed:${secKey}` : openReasonsId === `expanded:${secKey}` || sec.items.length > 0;
                  const toggleSec = () => {
                    if (sIdx === 0) {
                      setOpenReasonsId(isSecOpen ? `collapsed:${secKey}` : null);
                    } else {
                      setOpenReasonsId(isSecOpen ? null : `expanded:${secKey}`);
                    }
                  };
                  return (
                    <div key={sec.id}>
                      <button
                        type="button"
                        onClick={toggleSec}
                        aria-expanded={isSecOpen}
                        className="w-full flex items-center justify-between px-3 py-1.5 bg-slate-50/70 dark:bg-slate-900 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 transition-colors cursor-pointer text-left"
                      >
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wide uppercase text-indigo-600 dark:text-indigo-400">
                          {sec.title}
                          <span className="inline-flex items-center justify-center w-4 h-4 rounded border border-indigo-300 dark:border-indigo-700 text-[9px] leading-none">
                            {isSecOpen ? "?" : "?"}
                          </span>
                        </span>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {sec.items.length} {sec.items.length === 1 ? "selection" : "selections"}
                        </span>
                      </button>
                      {isSecOpen && (
                        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                          {renderSelectionRows(sec.items, sec.id)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}

export function InPlayBoard({
  model,
  inPlayGames = [],
  selectedSport = "CRICKET",
  selectedMarket = "ALL",
  configuredMarkets = [],
  scoresLoaded = 0,
  loading = false,
  marketInsightsByMatch = {},
}: {
  model: LiveFeedModel;
  inPlayGames?: Array<{
    id: string;
    matchId: string;
    sport: string;
    league: string;
    homeTeam: string;
    awayTeam: string;
    lineKey: string;
    marketTag: string;
    odds: number;
    point: number;
    edgePct: number;
    clock: string | null;
    score: string | null;
  }>;
  selectedSport?: string;
  selectedMarket?: string;
  configuredMarkets?: Array<{ id: string; label: string }>;
  scoresLoaded?: number;
  loading?: boolean;
  marketInsightsByMatch?: Record<string, MatchMarketInsight>;
}) {
  const [sport, setSport] = useState<string>("CRICKET");
  const [signal, setSignal] = useState<"ALL" | InPlaySignal>("ALL");
  const [tierFilter, setTierFilter] = useState<"ALL" | "STRONG" | "NORMAL">("ALL");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"SIGNAL" | "EDGE" | "ODDS">("SIGNAL");
  const [pins, setPins] = useState<string[]>([]);
  const [visibleLimit, setVisibleLimit] = useState<number>(60);
  const [expandedGameIds, setExpandedGameIds] = useState<Set<string>>(new Set());
  const [diag, setDiag] = useState<Array<{ table: string; ok: boolean; rows?: number; error?: string }> | null>(null);
  const loggedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const upper = normalizeBoardSport(selectedSport);
    if (upper === "ALL" || REQUIRED_SPORT_SET.has(upper)) {
      setSport(upper);
    }
  }, [selectedSport]);

  const all = useMemo(() => {
    const base = buildInPlayPredictions(model.games)
      .map((p) => ({ ...p, sport: normalizeBoardSport(p.sport) }))
      .filter(
        (p) =>
          REQUIRED_SPORT_SET.has(p.sport) &&
          Number(p.odds || 0) > 1.01 &&
          !isSrlMatch({ sport: p.sport, league: p.league, homeTeam: p.home, awayTeam: p.away })
      );
    const normPair = (h: string, a: string) =>
      `${cleanDisplayText(h).toLowerCase()}|${cleanDisplayText(a).toLowerCase()}`;
    const seenKeys = new Set(
      base.map((x) => `${normPair(x.home, x.away)}|${formatMarketOptionTitle(x).toLowerCase()}`)
    );
    const extra: InPlayPrediction[] = [];

    for (const g of inPlayGames) {
      const sp = normalizeBoardSport(g.sport);
      if (!REQUIRED_SPORT_SET.has(sp)) continue;
      const gid = String(g.matchId || g.id);
      if (!gid) continue;
      const hasValidOdds = Number.isFinite(g.odds) && g.odds > 1.01;
      if (!hasValidOdds) continue;
      if (isSrlMatch({ sport: sp, league: g.league, homeTeam: g.homeTeam, awayTeam: g.awayTeam })) continue;

      const rawLabel = cleanDisplayText(g.marketTag || g.lineKey);
      const sideFromLabel: "Over" | "Under" = /under/i.test(rawLabel) ? "Under" : "Over";
      const label =
        rawLabel && !/^undefined\b/i.test(rawLabel)
          ? rawLabel
          : Number.isFinite(g.point)
            ? `${sideFromLabel.toLowerCase()} ${g.point}`
            : "Match Winner";

      const dedupKey = `${normPair(g.homeTeam, g.awayTeam)}|${label.toLowerCase()}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      const safeOdds = hasValidOdds ? g.odds : 0;
      const mktPct = hasValidOdds ? Number(((1 / g.odds) * 100).toFixed(1)) : null;
      const edge = Number.isFinite(g.edgePct) ? Number(g.edgePct.toFixed(1)) : 0;
      const prob = mktPct !== null ? Number(Math.min(95, Math.max(5, mktPct + edge)).toFixed(1)) : null;
      const ev = hasValidOdds && prob !== null ? Number((((prob / 100) * g.odds - 1) * 100).toFixed(1)) : null;
      const sig: InPlaySignal = hasValidOdds && edge >= 3 && (ev ?? 0) >= 3 ? "ENTER" : hasValidOdds && edge <= -3 ? "AVOID" : "WAIT";

      extra.push({
        id: `${gid}|${label}|${safeOdds}`,
        gameId: gid,
        sport: sp,
        league: g.league || "",
        home: g.homeTeam || "",
        away: g.awayTeam || "",
        clock: g.clock || "LIVE",
        minute: null,
        score: g.score || null,
        goals: null,
        label,
        side: sideFromLabel,
        point: Number.isFinite(g.point) ? g.point : null,
        odds: safeOdds,
        fromOdds: null,
        movePct: null,
        ageSec: 15,
        probPct: prob,
        lowPct: null,
        highPct: null,
        marketPct: mktPct,
        edgePts: edge,
        evPct: ev,
        samples: 0,
        trust: edge !== 0 ? "BUILDING" : "MARKET_ONLY",
        signal: sig,
        needs: null,
        spark: [],
        reasons: [
          edge >= 6
            ? `Strong edge (+${edge} pts) matched with prediction rules.`
            : edge >= 3
              ? `Normal edge (+${edge} pts) detected on live odds.`
              : "Live market price synced immediately from in-play feed.",
        ],
        siblings: 1,
      });
    }
    return [...base, ...extra];
  }, [model.games, inPlayGames]);

  const sportItems = useMemo(() => {
    const fresh = all.filter((p) => p.ageSec === null || p.ageSec <= 10800);
    if (sport === "ALL") return fresh;
    return fresh.filter((p) => normalizeBoardSport(p.sport) === sport);
  }, [all, sport]);

  const liveOnlyItems = useMemo(() => {
    return all.filter(
      (p) =>
        (p.ageSec === null || p.ageSec <= 10800) &&
        (p.signal !== "STALE" || Boolean(p.clock && p.clock.toUpperCase() !== "FT"))
    );
  }, [all]);

  const sportCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const req of REQUIRED_SPORTS) c[req.id] = 0;
    const gamesBySport = new Map<string, Set<string>>();
    const normGameKey = (p: InPlayPrediction) => {
      const parsed = parseMatchDisplay(p.home, p.away, p.league, p.gameId);
      const h = parsed.homeTeam.toLowerCase().replace(/[^a-z0-9]+/g, "");
      const a = parsed.awayTeam.toLowerCase().replace(/[^a-z0-9]+/g, "");
      if (h && a) return [h, a].sort().join("__");
      return String(p.gameId || h || a);
    };
    for (const p of liveOnlyItems) {
      const sp = String(p.sport || "").toUpperCase();
      if (!REQUIRED_SPORT_SET.has(sp)) continue;
      const set = gamesBySport.get(sp) ?? new Set<string>();
      set.add(normGameKey(p));
      gamesBySport.set(sp, set);
    }
    let totalGames = 0;
    for (const req of REQUIRED_SPORTS) {
      const sz = gamesBySport.get(req.id)?.size ?? 0;
      c[req.id] = sz;
      totalGames += sz;
    }
    c["ALL"] = totalGames;
    return c;
  }, [liveOnlyItems]);

  useEffect(() => {
    if ((sportCounts["ALL"] ?? 0) === 0) return;
    const activeCount = sportCounts[sport] ?? 0;
    if (activeCount === 0 && sport !== "ALL") {
      const firstPopulated = REQUIRED_SPORTS.find((r) => (sportCounts[r.id] ?? 0) > 0);
      if (firstPopulated) setSport(firstPopulated.id);
    }
  }, [sportCounts, sport]);

  useEffect(() => {
    const fresh = sportItems.filter((p) => p.signal === "ENTER" && !loggedRef.current.has(p.id));
    if (fresh.length === 0) return;
    fresh.forEach((p) => loggedRef.current.add(p.id));
    fetch("/api/in-play/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: fresh }),
    }).catch(() => {});
  }, [sportItems]);

  const counts = useMemo(() => {
    const c = { ENTER: 0, WAIT: 0, AVOID: 0, STALE: 0, STRONG: 0, NORMAL: 0 };
    for (const p of sportItems) {
      c[p.signal] += 1;
      const tier = getEdgeTier(p);
      if (tier === "STRONG") c.STRONG += 1;
      else if (tier === "NORMAL") c.NORMAL += 1;
    }
    return c;
  }, [sportItems]);

  const groupedGames = useMemo<GroupedGame[]>(() => {
    const needle = q.trim().toLowerCase();
    const filtered = sportItems.filter((p) => {
      if (signal !== "ALL" && p.signal !== signal) return false;
      const tier = getEdgeTier(p);
      if (tierFilter === "STRONG" && tier !== "STRONG") return false;
      if (tierFilter === "NORMAL" && tier !== "NORMAL") return false;
      const parsed = parseMatchDisplay(p.home, p.away, p.league, p.gameId);
      const mLabel = formatMarketOptionTitle(p);
      if (needle && !`${parsed.matchTitle} ${parsed.leagueTitle} ${mLabel}`.toLowerCase().includes(needle)) {
        return false;
      }
      return true;
    });

    const byGame = new Map<string, InPlayPrediction[]>();
    for (const item of filtered) {
      const parsed = parseMatchDisplay(item.home, item.away, item.league, item.gameId);
      const h = parsed.homeTeam.toLowerCase().replace(/[^a-z0-9]+/g, "");
      const a = parsed.awayTeam.toLowerCase().replace(/[^a-z0-9]+/g, "");
      const key = h && a ? `${item.sport}|${[h, a].sort().join("__")}` : String(item.gameId || `${item.home}__${item.away}`);
      const list = byGame.get(key) ?? [];
      list.push(item);
      byGame.set(key, list);
    }

    const rank: Record<InPlaySignal, number> = { ENTER: 0, WAIT: 1, STALE: 2, AVOID: 3 };
    const games: GroupedGame[] = [];

    for (const [gameId, mkts] of byGame.entries()) {
      const uniqueMarketsMap = new Map<string, InPlayPrediction>();
      for (let i = 0; i < mkts.length; i++) {
        const m = mkts[i];
        const cleanTitle = formatMarketOptionTitle(m).toLowerCase().replace(/\s+/g, " ").trim();
        const ptKey = m.point !== null && Number.isFinite(m.point) ? String(m.point) : "";
        const sideOrOddsKey = m.odds > 1.01 ? m.odds.toFixed(2) : String(i);
        const dedupKey = `${cleanTitle}|${ptKey}|${sideOrOddsKey}`;
        const existing = uniqueMarketsMap.get(dedupKey);
        if (!existing || (m.edgePts ?? -999) > (existing.edgePts ?? -999)) {
          uniqueMarketsMap.set(dedupKey, m);
        }
      }

      const sortedMarkets = Array.from(uniqueMarketsMap.values()).sort((a, b) => {
        const ta = getEdgeTier(a);
        const tb = getEdgeTier(b);
        const tRank = { STRONG: 0, NORMAL: 1, NONE: 2 };
        if (tRank[ta] !== tRank[tb]) return tRank[ta] - tRank[tb];
        return (b.edgePts ?? -999) - (a.edgePts ?? -999);
      });

      const first = sortedMarkets[0];
      const parsed = parseMatchDisplay(first.home, first.away, first.league, gameId);
      let hasStrongEdge = false;
      let hasNormalEdge = false;
      let maxEdge = -999;
      let maxAccuracy = 0;

      for (const m of sortedMarkets) {
        const tier = getEdgeTier(m);
        if (tier === "STRONG") hasStrongEdge = true;
        if (tier === "NORMAL") hasNormalEdge = true;
        const edge = m.edgePts ?? -999;
        if (edge > maxEdge) maxEdge = edge;
        const acc = Math.round(m.probPct ?? m.marketPct ?? 50);
        if (acc > maxAccuracy) maxAccuracy = acc;
      }

      games.push({
        gameId,
        sport: first.sport,
        leagueTitle: parsed.leagueTitle,
        homeTeam: parsed.homeTeam,
        awayTeam: parsed.awayTeam,
        matchTitle: parsed.matchTitle,
        clock: first.clock || "LIVE",
        score: first.score,
        markets: sortedMarkets,
        bestPrediction: first,
        hasStrongEdge,
        hasNormalEdge,
        maxEdge: maxEdge === -999 ? 0 : maxEdge,
        maxAccuracy,
      });
    }

    return games.sort((a, b) => {
      const pa = pins.includes(a.gameId) ? 0 : 1;
      const pb = pins.includes(b.gameId) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      if (a.hasStrongEdge !== b.hasStrongEdge) return a.hasStrongEdge ? -1 : 1;
      if (sort === "EDGE") return b.maxEdge - a.maxEdge;
      if (sort === "ODDS") return a.bestPrediction.odds - b.bestPrediction.odds;
      if (rank[a.bestPrediction.signal] !== rank[b.bestPrediction.signal]) {
        return rank[a.bestPrediction.signal] - rank[b.bestPrediction.signal];
      }
      return b.maxEdge - a.maxEdge;
    });
  }, [sportItems, signal, tierFilter, q, sort, pins]);

  const toggleExpandGame = (gameId: string) => {
    setExpandedGameIds((prev) => {
      const next = new Set(prev);
      if (next.has(gameId)) next.delete(gameId);
      else next.add(gameId);
      return next;
    });
  };

  const expandOrCollapseAll = (expand: boolean) => {
    if (!expand) {
      setExpandedGameIds(new Set());
      return;
    }
    setExpandedGameIds(new Set(groupedGames.map((g) => g.gameId)));
  };

  const togglePin = (id: string) =>
    setPins((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const runDiagnostics = async () => {
    const res = await fetch("/api/health/data").catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    setDiag(json?.tables ?? [{ table: "/api/health/data", ok: false, error: "Request failed" }]);
  };

  return (
    <div className="space-y-3 text-neutral-900 dark:text-slate-100">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
        <div className="xl:col-span-9 space-y-3">
          {/* 1st Row: Sport Strip (larger, primary font) + 2nd Row: Smaller Filter/Action Controls */}
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#cbd5e1] dark:border-slate-700/80 p-3 space-y-2.5 shadow-2xs">
            <div className="flex flex-wrap lg:flex-nowrap items-center gap-1 w-full font-sans">
              {(sportCounts["ALL"] ?? 0) === 0 ? (
                <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg border border-emerald-300/80 dark:border-emerald-700/70 bg-emerald-50/90 dark:bg-emerald-950/50 text-xs font-semibold text-emerald-800 dark:text-emerald-300 shadow-2xs">
                  <span className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-85" />
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                  </span>
                  <span className={loading ? "animate-pulse" : ""}>
                    {loading ? "Syncing live sports..." : "Waiting for live sports feed..."}
                  </span>
                </span>
              ) : null}
              {[{ id: "ALL", label: "ALL" }, ...REQUIRED_SPORTS]
                .filter((sp) => (sportCounts[sp.id] ?? 0) > 0)
                .map((sp) => {
                const active = sport === sp.id;
                const count = sportCounts[sp.id] ?? 0;
                const icon = SPORT_ICONS[sp.id] ?? "🏅";
                return (
                  <button
                    key={sp.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSport(sp.id)}
                    className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg font-sans text-[11.5px] font-semibold tracking-tight whitespace-nowrap transition-all cursor-pointer ${
                      active
                        ? "bg-emerald-700 text-white shadow-xs"
                        : "bg-neutral-100 dark:bg-slate-800 text-neutral-800 dark:text-slate-200 hover:bg-neutral-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    <span className="text-sm leading-none" aria-hidden="true">{icon}</span>
                    <span>{sp.label}</span>
                    <span className={`text-xs font-medium ${active ? "text-emerald-100" : "text-neutral-500 dark:text-slate-400"}`}>
                      ({count})
                    </span>
                  </button>
                );
              })}
            </div>

            {/* 2nd Row: Single-line flex layout so Signal pills never wrap awkwardly */}
            <div className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-1.5 pt-1.5 border-t border-neutral-200 dark:border-slate-800 text-[10.5px] font-sans">
              {/* Part 1 (Left): Semantic Signal Tabs (All=Dark Blue, ENTER=Green, WAIT=Orange, AVOID=Red, STALE=Slate) */}
              <div className="inline-flex items-center whitespace-nowrap rounded-lg border border-neutral-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 p-0.5 divide-x divide-neutral-300 dark:divide-slate-800 shrink-0">
                {SIGNALS.map((s) => {
                  const isActive = signal === s;
                  const toneClass =
                    s === "ALL"
                      ? isActive
                        ? "bg-blue-900 dark:bg-blue-800 text-white shadow-2xs"
                        : "text-blue-900 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60"
                      : s === "ENTER"
                      ? isActive
                        ? "bg-emerald-600 dark:bg-emerald-600 text-white shadow-2xs"
                        : "text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/60"
                      : s === "WAIT"
                      ? isActive
                        ? "bg-amber-600 dark:bg-amber-600 text-white shadow-2xs"
                        : "text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/60"
                      : s === "AVOID"
                      ? isActive
                        ? "bg-rose-600 dark:bg-rose-600 text-white shadow-2xs"
                        : "text-rose-800 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/60"
                      : isActive
                      ? "bg-slate-700 dark:bg-slate-600 text-white shadow-2xs"
                      : "text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800";
                  return (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setSignal(s)}
                      className={`h-6 px-2 text-[10.5px] leading-none inline-flex items-center first:rounded-l-md last:rounded-r-md font-semibold whitespace-nowrap transition-colors cursor-pointer ${toneClass}`}
                    >
                      {s === "ALL" ? `All signals (${sportItems.length})` : `${s} ${counts[s]}`}
                    </button>
                  );
                })}
              </div>

              {/* Part 2 (Center): Merged Edge Tiers Segment */}
              <div className="inline-flex items-center justify-self-start lg:justify-self-center rounded-lg border border-neutral-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 p-0.5 divide-x divide-neutral-300 dark:divide-slate-800">
                <button
                  type="button"
                  onClick={() => setTierFilter("ALL")}
                  className={`px-2 py-0.5 rounded-l-md font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                    tierFilter === "ALL"
                      ? "bg-slate-800 dark:bg-slate-700 text-white shadow-2xs"
                      : "text-slate-800 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800"
                  }`}
                >
                  All tiers
                </button>
                <button
                  type="button"
                  onClick={() => setTierFilter("STRONG")}
                  className={`px-2 py-0.5 font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                    tierFilter === "STRONG"
                      ? "bg-emerald-600 text-white shadow-2xs"
                      : "text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/60"
                  }`}
                >
                  Strong Edge ({counts.STRONG})
                </button>
                <button
                  type="button"
                  onClick={() => setTierFilter("NORMAL")}
                  className={`px-2 py-0.5 text-[10px] leading-tight rounded-r-md font-semibold transition-colors cursor-pointer shrink-0 ${
                    tierFilter === "NORMAL"
                      ? "bg-sky-600 text-white shadow-2xs"
                      : "text-sky-800 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/60"
                  }`}
                >
                  Normal Edge ({counts.NORMAL})
                </button>
              </div>

              {/* Part 3 (Right): Merged Expand / Collapse & Sort Segment */}
              <div className="inline-flex items-center justify-self-start lg:justify-self-end rounded-lg border border-neutral-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 p-0.5 divide-x divide-neutral-300 dark:divide-slate-800 shrink-0">
                {groupedGames.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => expandOrCollapseAll(true)}
                      className="px-2 py-0.5 rounded-l-md font-semibold whitespace-nowrap text-slate-800 dark:text-slate-100 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                    >
                      Expand All
                    </button>
                    <button
                      type="button"
                      onClick={() => expandOrCollapseAll(false)}
                      className="px-2 py-0.5 font-semibold whitespace-nowrap text-slate-800 dark:text-slate-100 hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                    >
                      Collapse All
                    </button>
                  </>
                )}
                <label className="inline-flex items-center gap-1 px-2 py-0.5 rounded-r-md bg-white dark:bg-slate-900 text-neutral-700 dark:text-slate-300 font-medium whitespace-nowrap shrink-0">
                  <span>Sort</span>
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value as "SIGNAL" | "EDGE" | "ODDS")}
                    className="bg-transparent text-neutral-950 dark:text-white font-semibold focus:outline-none cursor-pointer"
                  >
                    <option value="SIGNAL" className="bg-white text-neutral-900 dark:bg-slate-900 dark:text-slate-100">Signal</option>
                    <option value="EDGE" className="bg-white text-neutral-900 dark:bg-slate-900 dark:text-slate-100">Edge</option>
                    <option value="ODDS" className="bg-white text-neutral-900 dark:bg-slate-900 dark:text-slate-100">Odds</option>
                  </select>
                </label>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <svg
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-neutral-400 dark:text-slate-400"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.35-4.35" />
                </svg>
                <input
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={`Search live ${pretty(sport).toLowerCase()} match, tournament, or market...`}
                  className="w-full rounded-lg border border-[#cbd5e1] dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-1.5 text-xs text-neutral-900 dark:text-slate-100 placeholder:text-neutral-400 dark:placeholder:text-slate-400 outline-none focus:border-emerald-600"
                />
              </div>
              <button
                type="button"
                onClick={runDiagnostics}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#cbd5e1] dark:border-slate-700 bg-neutral-100 dark:bg-slate-800 text-xs font-bold text-neutral-900 dark:text-slate-100 hover:bg-neutral-200 dark:hover:bg-slate-700 transition cursor-pointer whitespace-nowrap"
              >
                Run diagnostics
              </button>
            </div>
          </div>


          {/* Expandable / Collapsible Live Games List */}
          {loading && all.length === 0 ? (
            <div className="grid grid-cols-1 xl:grid-cols-2 items-start gap-3">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div
                  key={n}
                  className="h-20 rounded-xl bg-white dark:bg-slate-900 border border-[#e2e8f0] dark:border-slate-800 animate-pulse"
                />
              ))}
            </div>
          ) : groupedGames.length > 0 ? (
            <div className="grid grid-cols-1 xl:grid-cols-2 items-start gap-3">
              {groupedGames.map((g) => (
                <ExpandableGameRow
              insight={marketInsightsByMatch[g.gameId] ?? marketInsightsByMatch[`${g.homeTeam.toLowerCase().replace(/[^a-z0-9]+/g, "")}__${g.awayTeam.toLowerCase().replace(/[^a-z0-9]+/g, "")}`]}
                  key={g.gameId}
                  game={g}
                  expanded={expandedGameIds.has(g.gameId)}
                  onToggleExpand={() => toggleExpandGame(g.gameId)}
                  pinned={pins.includes(g.gameId)}
                  onPin={() => togglePin(g.gameId)}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#cbd5e1] dark:border-slate-700 p-6 text-center space-y-2.5">
              <div className="text-base font-extrabold text-neutral-900 dark:text-white">
                No live {pretty(sport)} games right now.
              </div>
              <div className="text-xs text-neutral-600 dark:text-slate-400">
                Select another sport pill above to view active in-play matches and expandable odds markets.
              </div>

            </div>
          )}
          {diag && (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#cbd5e1] dark:border-slate-700 p-3 space-y-2 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-700 dark:text-slate-300">
                  Diagnostics Status
                </span>
                <button
                  type="button"
                  onClick={() => setDiag(null)}
                  className="text-[11px] font-semibold text-neutral-500 hover:text-neutral-900 dark:text-slate-400 dark:hover:text-white cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-left text-xs font-mono">
                {diag.map((d) => (
                  <li
                    key={d.table}
                    className={`flex justify-between gap-3 rounded-lg px-2.5 py-1.5 ${
                      d.ok ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"
                    }`}
                  >
                    <span>{d.table}</span>
                    <span>{d.ok ? `${d.rows ?? "?"} rows` : d.error ?? "failed"}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Right Telemetry Rail */}
        <aside className="xl:col-span-3 space-y-3">
          <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#cbd5e1] dark:border-slate-700/80 p-3 space-y-2 shadow-2xs">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-700 dark:text-slate-300">
              LIVE TRACKER {"\u00B7"} {pretty(sport)}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg bg-[#f8fafc] dark:bg-slate-800/80 border border-[#e2e8f0] dark:border-slate-700 p-2">
                <div className="text-[11px] text-neutral-600 dark:text-slate-400">Live Matches</div>
                <div className="text-lg font-extrabold font-mono text-neutral-950 dark:text-white">
                  {groupedGames.length}
                </div>
              </div>
              <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 p-2">
                <div className="text-[11px] text-emerald-800 dark:text-emerald-300">Strong Edge</div>
                <div className="text-lg font-extrabold font-mono text-emerald-700 dark:text-emerald-400">
                  {counts.STRONG}
                </div>
              </div>
            </div>
            <div className="text-[11px] text-neutral-600 dark:text-slate-400 leading-relaxed">
              Click any live match to expand its odds markets. Green <b>Strong Edge</b> alerts trigger at{" "}
              <b>+6 pts edge &amp; 58%+ accuracy</b>; blue <b>Normal Edge</b> alerts trigger at <b>+3 pts edge</b>.
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-[#cbd5e1] dark:border-slate-700/80 p-3 space-y-1.5 shadow-2xs">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-neutral-700 dark:text-slate-300">
              SIGNAL TRACK RECORD
            </div>
            <div className="text-xs text-neutral-600 dark:text-slate-400">
              Every <b>ENTER</b> and <b>Strong Edge</b> signal is logged automatically when it first appears.
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
