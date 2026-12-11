import registry from "../config/market_registry.json";
import { isTestCricketMatch, isSrlMatch } from "../src/lib/srlFilter";
import { normalizeDafabetMarket, isThreeWaySport } from "../src/lib/dafabetMarketNormalizer";

console.log("=== 1. VERIFYING MARKET REGISTRY RULES ===");
const sports = Object.keys(registry.sports).filter((k) => k !== "ALL");
if (sports.length !== 8) throw new Error(`Expected 8 sports, got ${sports.length}`);

// Verify Football-only 3-way Home-Draw-Away
for (const sp of sports) {
  const threeWay = isThreeWaySport(sp);
  if (sp === "FOOTBALL" && !threeWay) throw new Error("FOOTBALL must be 3-way");
  if (sp !== "FOOTBALL" && threeWay) throw new Error(`${sp} must NOT be 3-way`);
}

// Verify Cricket rejects Test matches & Win/Draw/Win
if (!isTestCricketMatch({ sport: "CRICKET", league: "Australia vs England - 2nd Test" })) {
  throw new Error("Failed to exclude Test Cricket match");
}
if (isSrlMatch({ sport: "CRICKET", league: "International League T20", home_team: "Sharjah Warriorz", away_team: "Mi Emirates" })) {
  throw new Error("Falsely excluded T20 Cricket match");
}
if (normalizeDafabetMarket("Win/Draw/Win", "CRICKET").allowed) {
  throw new Error("Cricket Win/Draw/Win must be rejected");
}
if (normalizeDafabetMarket("Win/Draw/Win - Regular Time", "ICE_HOCKEY").allowed) {
  throw new Error("Ice Hockey Win/Draw/Win must be rejected");
}
if (!normalizeDafabetMarket("Win/Draw/Win - Regular Time", "FOOTBALL").allowed) {
  throw new Error("Football Win/Draw/Win must be allowed");
}

console.log("ALL SMOKE CHECKS PASSED: 8 sports locked, non-Test Cricket 2-way only, Football-only 3-way Home-Draw-Away.");
