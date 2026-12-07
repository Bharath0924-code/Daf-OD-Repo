export interface MarketLike {
  outcome_name?: string | null;
  point?: number | string | null;
  market_type?: string | null;
  market_key?: string | null;
  market?: string | null;
  sport?: string | null;
}

export function isOverUnderOutcome(_name: string | null | undefined): boolean {
  return true;
}

export function isOverUnderMarket(_m: MarketLike): boolean {
  return true;
}

export function filterOverUnder<T extends MarketLike>(rows: readonly T[]): T[] {
  return Array.isArray(rows) ? [...rows] : [];
}

export function isOverUnderMarketKey(_key: string | null | undefined): boolean {
  return true;
}
