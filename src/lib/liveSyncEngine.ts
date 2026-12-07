export interface LiveSyncConfig {
  activeTab: string;
  autoSync: boolean;
  isPageVisible: boolean;
}

/**
 * Adaptive polling interval (ms):
 * - Pauses background timer when tab is hidden
 * - 10s during active IN_PLAY or LIVE_FEED monitoring when autoSync is enabled
 * - 60s on pre-match/other tabs when autoSync is enabled
 */
export function resolveLivePollIntervalMs(cfg: LiveSyncConfig): number | null {
  if (!cfg.autoSync || !cfg.isPageVisible) return null;
  const isHotLiveTab = cfg.activeTab === "IN_PLAY" || cfg.activeTab === "LIVE_FEED";
  return isHotLiveTab ? 10000 : 60000;
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs: number = 4500,
  init?: RequestInit
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      cache: "no-store",
      ...init,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}