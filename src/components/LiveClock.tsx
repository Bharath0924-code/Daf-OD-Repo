"use client";

import { useEffect, useState } from "react";

export default function LiveClock() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  if (!now) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded bg-sky-950/60 border border-sky-700/60 font-mono text-[11px] font-bold tabular-nums text-sky-300 whitespace-nowrap">
        -- ---, --:--:-- IST
      </span>
    );
  }

  const datePart = now.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
  });

  const timePart = now.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  return (
    <span
      title="Live Date & Time (IST)"
      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-sky-950/70 border border-sky-600/70 font-mono text-[11px] leading-tight tabular-nums whitespace-nowrap shadow-xs"
    >
      <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
      <span className="font-extrabold text-sky-300">{datePart}</span>
      <span className="text-sky-500 font-bold">•</span>
      <span className="font-extrabold text-amber-300">{timePart}</span>
      <span className="font-bold text-emerald-400 text-[10px]">IST</span>
    </span>
  );
}