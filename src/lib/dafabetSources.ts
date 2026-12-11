import { canonicalDafabetSport, type DafabetSportKey } from "./dafabetMarketNormalizer";

export type FeedMode = "prematch" | "live";

export interface DafabetFeedSource {
  id: string;
  index: number;
  mode: FeedMode;
  sport: DafabetSportKey;
  url: string;
  enabled: boolean;
}

export interface SanitizedFeedSource {
  id: string;
  index: number;
  mode: FeedMode;
  sport: DafabetSportKey;
  host: string;
  enabled: boolean;
}

const SPORT_SLOT_ORDER: Exclude<DafabetSportKey, "ALL">[] = [
  "FOOTBALL",
  "CRICKET",
  "TENNIS",
  "BASKETBALL",
  "VOLLEYBALL",
  "BADMINTON",
  "TABLE_TENNIS",
  "ICE_HOCKEY",
];

function inferSportFromUrl(rawUrl: string, fallbackIndex: number): DafabetSportKey {
  const upper = rawUrl.toUpperCase();
  if (upper.includes("CRIC")) return "CRICKET";
  if (upper.includes("FOOT") || upper.includes("SOCC")) return "FOOTBALL";
  if (upper.includes("TABL") || upper.includes("TTEN")) return "TABLE_TENNIS";
  if (upper.includes("TENN")) return "TENNIS";
  if (upper.includes("BASK")) return "BASKETBALL";
  if (upper.includes("VOLL")) return "VOLLEYBALL";
  if (upper.includes("BADM")) return "BADMINTON";
  if (upper.includes("HOCK") || upper.includes("ICEH")) return "ICE_HOCKEY";
  const canonical = canonicalDafabetSport(upper);
  if (canonical) return canonical;
  return SPORT_SLOT_ORDER[fallbackIndex % SPORT_SLOT_ORDER.length];
}

function getAllowedHosts(): Set<string> {
  const raw =
    process.env.DAFABET_ALLOWED_HOSTS ||
    "sports.indiaplayzone.com,sports.playveer.com,www.dafabet.com,sports.dafabet.com";
  return new Set(
    raw
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean)
  );
}

export function validateFeedUrl(rawUrl: string): {
  valid: boolean;
  parsed?: URL;
  reason?: string;
} {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") {
      return { valid: false, reason: "Only HTTPS URLs are permitted" };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.)/.test(host)
    ) {
      return { valid: false, reason: "Private or loopback host rejected" };
    }
    const allowlist = getAllowedHosts();
    if (allowlist.size > 0 && !allowlist.has(host)) {
      return { valid: false, reason: `Host ${host} is not in DAFABET_ALLOWED_HOSTS` };
    }
    return { valid: true, parsed };
  } catch {
    return { valid: false, reason: "Malformed URL" };
  }
}

function parseUrlList(rawEnv: string | undefined, mode: FeedMode): DafabetFeedSource[] {
  if (!rawEnv) return [];
  const entries = rawEnv
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean)
    .slice(0, 8);

  const out: DafabetFeedSource[] = [];
  entries.forEach((rawUrl, idx) => {
    const check = validateFeedUrl(rawUrl);
    if (!check.valid || !check.parsed) return;
    const sport = inferSportFromUrl(rawUrl, idx);
    out.push({
      id: `${mode}-${idx + 1}-${sport.toLowerCase()}`,
      index: idx + 1,
      mode,
      sport,
      url: check.parsed.toString(),
      enabled: true,
    });
  });
  return out;
}

export function getAllDafabetSources(modeFilter?: FeedMode | "all"): DafabetFeedSource[] {
  const prematch = parseUrlList(process.env.DAFABET_SPORTS_URLS, "prematch");
  const live = parseUrlList(process.env.DAFABET_LIVE_URLS, "live");
  const all = [...prematch, ...live];
  if (!modeFilter || modeFilter === "all") return all;
  return all.filter((s) => s.mode === modeFilter);
}

export function sanitizeSourcesForResponse(
  sources: DafabetFeedSource[]
): SanitizedFeedSource[] {
  return sources.map((s) => ({
    id: s.id,
    index: s.index,
    mode: s.mode,
    sport: s.sport,
    host: new URL(s.url).hostname,
    enabled: s.enabled,
  }));
}
