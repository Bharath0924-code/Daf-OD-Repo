# Day Board update (2026-12-07)

## Accuracy fixes
- dayBoardEngine.buildSettledTallies: winners and losers are now binned by the same pre-match price (closing_odds, else open_odds).
  Before, losers fell back to 1.9 and winners used winning_odds, so buckets like "26W-0L" appeared. Rows without a reference price are skipped and counted.
- Buckets with 10+ results and zero wins or zero losses are ignored as suspect.
- True no-vig probability is computed when both Over and Under of the same line exist.
- Model probability may only move a limited distance from the market (5 to 10 points, widening with sample size).
- Confidence no longer rises with EV. It reflects sample size, data quality and steam. EV above 20% lowers it.
- BACK now needs EV >= 3%, conservative EV >= 0, confidence >= 60, n >= 15 and no data flag.
- Picks within 10 minutes of kickoff are hidden. Live prices above 8.00 are AVOID. Live EV above 30% is WAIT.
- Frozen-ledger payload now sends the real no-vig probability (it used to send the model probability).

## Day Board UI
- Stakes use the conservative probability and are scaled to fit the 8% slate cap (2% per match).
- Cards show model vs market bar with gap, conservative EV, n, LOW DATA / CHECK DATA badges, sort control.
- Hidden sport chips with zero matches. Notice when there is no usable settled history.

## New: accumulators
- "Pre-match accas" and "Live accas" tabs (src/lib/accumulatorPicks.ts, src/components/DayBoardAccumulators.tsx).
- Safe double, Balanced treble, Value four-fold. One leg per match, max two per league, correlation haircut, conservative range, weakest leg, 1% stake cap.
- Pre-match legs come from prematch_totals picks. Live legs come from live_totals_ticks / live_predictions picks (ENTER only, tick <= 5 min).

## Settlement
- settlementEngine now also stores EVERY Over/Under line (winners, losers, push, half results) in settled_market_outcomes.
- Run supabase/migrations/20261207_settled_market_outcomes.sql in Supabase first.
