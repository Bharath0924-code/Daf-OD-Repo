"use client";

import { useCallback, useEffect, useState } from "react";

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
  const [status, setStatus] = useState<SyncStatus | null>(null);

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
    const timer = setInterval(pollStatus, 15_000);
    return () => clearInterval(timer);
  }, [pollStatus]);

  const navItems = [
    { href: "/", label: "Overview" },
    { href: "/in-play", label: "Live In-Play" },
    { href: "/predictions", label: "EV Engine & Ledger" },
  ];

  
}