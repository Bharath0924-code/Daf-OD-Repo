const SRL_REGEX = /(?:^|[^a-z0-9])srl(?:[^a-z0-9]|$)|simulated|simulation\s+reality\s+league/i;
const TEST_CRICKET_REGEX =
  /(?:\b(?:1st|2nd|3rd|4th|5th|only)\s+test\b|\btest\s+(?:series|match|championship)\b|\bfirst[\s-]class\b|\b4[\s-]day\b|\bcounty\s+championship\b|\bsheffield\s+shield\b|\branji\s+trophy\b|\bduleep\s+trophy\b|\birani\s+cup\b|\bplunket\s+shield\b|\blogan\s+cup\b|\bquaid[\s-]e[\s-]azam\b)/i;

export function isTestCricketMatch(match: unknown): boolean {
  if (!match || typeof match !== "object") return false;
  const m = match as Record<string, unknown>;
  const sport = String(m.sport ?? m.sport_code ?? "").toUpperCase();
  if (sport && !sport.includes("CRICKET")) return false;
  const combined = [
    m.league,
    m.leagueName,
    m.league_name,
    m.homeTeam,
    m.home_team,
    m.awayTeam,
    m.away_team,
    m.name,
    m.title,
  ]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(" ");
  return TEST_CRICKET_REGEX.test(combined);
}

export function isSrlMatch(match: unknown): boolean {
  if (!match || typeof match !== "object") return false;
  if (isTestCricketMatch(match)) return true;
  const m = match as Record<string, unknown>;
  const combined = [
    m.league,
    m.leagueName,
    m.league_name,
    m.homeTeam,
    m.home_team,
    m.awayTeam,
    m.away_team,
    m.name,
    m.title,
  ]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(" ");

  return SRL_REGEX.test(combined);
}
