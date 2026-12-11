const SRL_REGEX = /(?:^|[^a-z0-9])srl(?:[^a-z0-9]|$)|simulated|simulation\s+reality\s+league/i;

export function isSrlMatch(match: unknown): boolean {
  if (!match || typeof match !== "object") return false;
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
