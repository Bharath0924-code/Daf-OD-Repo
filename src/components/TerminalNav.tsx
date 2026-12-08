"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import DisplayControls from "@/components/DisplayControls";
import LiveClock from "@/components/LiveClock";

interface SyncStatus {
  collectorHealthy: boolean;
  ageSeconds: number | null;
  counts: {
    live: number;
    upcoming: number;
    settled: number;
  };
}

export default function TerminalNav() {
  const pathname = usePathname();
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [autoSync, setAutoSync] = useState<boolean>(true);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("ovrline_auto_sync");
      if (saved === "false") setAutoSync(false);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const toggleAutoSync = () => {
    const next = !autoSync;
    setAutoSync(next);
    try {
      localStorage.setItem("ovrline_auto_sync", String(next));
    } catch {
      // Ignore storage errors
    }
    queueMicrotask(() => {
      window.dispatchEvent(new CustomEvent("ovrline:autosync-changed", { detail: next }));
    });
  };

  const pollStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/sync/status", { cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      if (json.ok) {
        setStatus(json);
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  useEffect(() => {
    pollStatus();
    if (!autoSync) return;
    const timer = setInterval(pollStatus, 15_000);
    return () => clearInterval(timer);
  }, [pollStatus, autoSync]);

  const navItems = [
    { href: "/", label: "Overview" },
    { href: "/in-play", label: "Live In-Play" },
    { href: "/predictions", label: "EV Engine & Ledger" },
  ];

  return (
    <nav className="sticky top-0 z-40 bg-zinc-950/95 backdrop-blur border-b border-zinc-800 px-3 sm:px-6 py-2 overflow-x-clip">
      <div className="max-w-7xl mx-auto flex flex-wrap xl:grid xl:grid-cols-3 items-center justify-between gap-2.5">
        {/* Left: Navigation Links */}
        <div className="flex flex-wrap items-center gap-1.5 justify-self-start">
          {navItems.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`px-2.5 py-1.5 rounded text-xs font-semibold transition whitespace-nowrap ${
                  active
                    ? "bg-emerald-600 text-white shadow-xs"
                    : "text-zinc-300 hover:bg-zinc-900 hover:text-white"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </div>

        {/* Center: Logo on left, DREAM QUANTUM on top + TERMINAL centered below it */}
        <div className="order-first xl:order-none w-full xl:w-auto flex justify-center xl:justify-self-center">
          <Link
            href="/"
            className="dq-brand-badge group inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-xl border border-amber-400/50 bg-zinc-900/95 shadow-[0_0_16px_rgba(245,158,11,0.14)] hover:border-amber-300 transition whitespace-nowrap"
          >
            <svg
              viewBox="0 0 64 64"
              className="w-10 h-10 sm:w-11 sm:h-11 w-8 h-8 shrink-0 block self-center drop-shadow-[0_2px_6px_rgba(245,158,11,0.28)]"
              fill="none"
            >
              <defs>
                <linearGradient id="dqShieldGoldNav" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#FFF0B8" />
                  <stop offset="45%" stopColor="#D9B25F" />
                  <stop offset="100%" stopColor="#8A6319" />
                </linearGradient>
                <linearGradient id="dqShieldBgNav" x1="12" y1="8" x2="52" y2="56" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#0B241E" />
                  <stop offset="100%" stopColor="#061210" />
                </linearGradient>
                <linearGradient id="dqArrowGoldNav" x1="14" y1="52" x2="56" y2="14" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#C99E44" />
                  <stop offset="55%" stopColor="#F7E09C" />
                  <stop offset="100%" stopColor="#FFF2C6" />
                </linearGradient>
              </defs>
              <path
                d="M32 4L54 12.5V29.5C54 44.2 44.6 54.8 32 60C19.4 54.8 10 44.2 10 29.5V12.5L32 4Z"
                fill="url(#dqShieldBgNav)"
                stroke="url(#dqShieldGoldNav)"
                strokeWidth="3.2"
                strokeLinejoin="round"
              />
              <path
                d="M32 8.2L50 15.2V29.2C50 41.6 42.1 50.6 32 55.2C21.9 50.6 14 41.6 14 29.2V15.2L32 8.2Z"
                stroke="#10B981"
                strokeWidth="1.3"
                strokeOpacity="0.65"
                strokeLinejoin="round"
              />
              <line x1="20" y1="27" x2="20" y2="41" stroke="#34D399" strokeWidth="1.2" />
              <rect x="17.8" y="30" width="4.4" height="8" rx="0.8" fill="#10B981" />
              <line x1="26" y1="24" x2="26" y2="39" stroke="#34D399" strokeWidth="1.2" />
              <rect x="23.8" y="27" width="4.4" height="9" rx="0.8" fill="#34D399" />
              <line x1="32" y1="31" x2="32" y2="42" stroke="#FBBF24" strokeWidth="1.2" />
              <rect x="29.8" y="33" width="4.4" height="6.5" rx="0.8" fill="#E5BE67" />
              <line x1="38" y1="26" x2="38" y2="38" stroke="#FBBF24" strokeWidth="1.2" />
              <rect x="35.8" y="28.5" width="4.4" height="6.5" rx="0.8" fill="#F3D078" />
              <line x1="44" y1="20" x2="44" y2="34" stroke="#34D399" strokeWidth="1.2" />
              <rect x="41.8" y="23" width="4.4" height="8.5" rx="0.8" fill="#10B981" />
              <g transform="translate(32 21)">
                <ellipse cx="0" cy="0" rx="10.5" ry="4.2" transform="rotate(-25)" stroke="#FDE68A" strokeWidth="1.15" strokeOpacity="0.9" />
                <ellipse cx="0" cy="0" rx="10.5" ry="4.2" transform="rotate(25)" stroke="#6EE7B7" strokeWidth="1.1" strokeOpacity="0.85" />
                <ellipse cx="0" cy="0" rx="10.5" ry="4.2" transform="rotate(90)" stroke="#F3D078" strokeWidth="1" strokeOpacity="0.7" />
                <circle cx="0" cy="0" r="2.2" fill="#FFF3C4" />
                <circle cx="8.5" cy="-3.5" r="1.4" fill="#FDE68A" />
              </g>
              <path
                d="M8 49L23.5 34.5L31.5 41.5L51.5 21.5L46.5 16.5L60.5 15.5L59.5 29.5L54.8 24.8L31.5 47.5L23.5 40.5L11.5 52.2L8 49Z"
                fill="url(#dqArrowGoldNav)"
                stroke="#2A1E07"
                strokeWidth="1"
                strokeLinejoin="round"
              />
            </svg>

            <div className="inline-flex flex-col items-center justify-center">
              <span className="dq-gold-title font-sans font-black tracking-[0.07em] text-base sm:text-lg leading-none uppercase">
                DREAM QUANTUM
              </span>
              <span className="dq-silver-sub mt-1 font-sans font-extrabold tracking-[0.24em] text-[11px] sm:text-xs leading-none uppercase">
                TERMINAL
              </span>
            </div>
          </Link>
        </div>

        {/* Right: Responsive status & display controls */}
        <div className="flex flex-col items-start sm:items-end gap-1.5 ml-auto xl:justify-self-end max-w-full">
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={toggleAutoSync}
              title={
                autoSync
                  ? "Auto-Sync is ON (click to pause live polling)"
                  : "Auto-Sync is OFF (click to resume live polling)"
              }
              className={`px-2 py-1 rounded border font-mono text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                !autoSync
                  ? "bg-zinc-900 text-zinc-400 border-zinc-700 hover:border-zinc-500"
                  : status?.collectorHealthy
                  ? "ovrline-autosync-on bg-emerald-950/80 text-emerald-300 border-emerald-600 hover:brightness-110"
                  : "bg-amber-950/80 text-amber-300 border-amber-600 hover:brightness-110"
              }`}
            >
              {!autoSync
                ? "⏸ AUTO-SYNC OFF"
                : status
                ? status.collectorHealthy
                  ? `● AUTO-SYNC ON (${status.ageSeconds ?? 0}s)`
                  : `● AUTO-SYNC ON (IDLE ${status.ageSeconds ?? "?"}s)`
                : "● AUTO-SYNC ON"}
            </button>
            <DisplayControls />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5 font-mono text-[11px]">
            {status ? (
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-zinc-900/95 border border-zinc-700/80 shadow-xs whitespace-nowrap">
                <span className="font-extrabold text-amber-400">
                  LIVE: <span className="text-amber-300">{status.counts.live}</span>
                </span>
                <span className="text-zinc-600 font-bold">|</span>
                <span className="font-extrabold text-sky-400">
                  NS: <span className="text-sky-300">{status.counts.upcoming}</span>
                </span>
                <span className="text-zinc-600 font-bold">|</span>
                <span className="font-extrabold text-emerald-400">
                  FT: <span className="text-emerald-300">{status.counts.settled}</span>
                </span>
              </div>
            ) : (
              <span className="text-zinc-400 font-semibold text-[11px]">Checking sync...</span>
            )}
            <LiveClock />
          </div>
        </div>
      </div>
    </nav>
  );
}