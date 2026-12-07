"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { NormalizedMatchView } from "@/lib/sharedFeedStore";

export interface FeedSnapshotResponse {
  matches: NormalizedMatchView[];
  settledWinners: Record<string, unknown>[];
  fetchedAt: string;
  source: "cache" | "supabase" | "unconfigured";
}

function useIndependentFeedPoller(endpoint: "/api/live-feed" | "/api/in-play", intervalMs: number) {
  const [selectedSport, setSelectedSport] = useState<string>("all");
  const [data, setData] = useState<FeedSnapshotResponse>({
    matches: [],
    settledWinners: [],
    fetchedAt: "",
    source: "cache",
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const fetchNow = useCallback(
    async (sportOverride?: string) => {
      const sport = (sportOverride ?? selectedSport).toLowerCase();
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch(`${endpoint}?sport=${encodeURIComponent(sport)}`, { signal: controller.signal, cache: "no-store", }); if (!res.ok) { throw new Error(`HTTP ${res.status}`);
        }
        const json = (await res.json()) as FeedSnapshotResponse;
        setData(json);
        setError(null);
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Feed fetch failed");
      } finally {
        setLoading(false);
      }
    },
    [endpoint, selectedSport]
  );

  useEffect(() => {
    setLoading(true);
    void fetchNow(selectedSport);
    const timer = setInterval(() => {
      void fetchNow(selectedSport);
    }, intervalMs);

    return () => {
      clearInterval(timer);
      abortRef.current?.abort();
    };
  }, [fetchNow, intervalMs, selectedSport]);

  return {
    selectedSport,
    setSelectedSport,
    matches: data.matches,
    settledWinners: data.settledWinners,
    fetchedAt: data.fetchedAt,
    source: data.source,
    loading,
    error,
    refresh: () => fetchNow(selectedSport),
  };
}

// Completely independent service for Live Feed (pre-match + live + settled results)
export function useLiveFeedService() {
  return useIndependentFeedPoller("/api/live-feed", 6000);
}

// Completely independent service for In-Play (active LIVE matches + 3-source predictions)
export function useInPlayService() {
  return useIndependentFeedPoller("/api/in-play", 4000);
}
