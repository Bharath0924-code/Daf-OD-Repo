# Ovrline Terminal ? Deployment & Live Data Changelog

## Summary of Changes Made
- **Nullable & Safe Supabase Client Initialization**: Guarded Supabase client creation and queries in `src/lib/supabase.ts`, `src/lib/sharedFeedStore.ts`, `src/app/api/prune-db/route.ts`, `src/app/api/in-play/route.ts`, and `src/app/in-play/page.tsx` so missing build-time or runtime env vars never fail builds or throw unhandled runtime errors.
- **Predictions & Day Board Hardening**:
  - Widened the `commence_time` filter in `src/app/api/predictions/route.ts` so matches with missing/unparsed timestamps or recent kickoffs are not prematurely filtered out.
  - Wrapped calibration lookups and frozen-pick freeze/grade calls in `src/app/api/day-board/route.ts` in non-blocking guards and fixed `gradingSummary` typing.
  - Added `live_totals_ticks` fallback in `/api/in-play` when `live_odds_ticks` is empty.
- **Vercel Environment Sync & Production Deploys**: Synced `.env.local` environment variables to Vercel (`production`, `preview`, `development`) and deployed production builds to `https://ovrline-terminal.vercel.app`.
- **UI Encoding Cleanup**: Cleaned broken UTF-8 mojibake sequences across `src/**/*.ts` and `src/**/*.tsx`.

## Next Checks Tomorrow Morning
1. Open `https://ovrline-terminal.vercel.app`, `https://ovrline-terminal.vercel.app/predictions`, and `https://ovrline-terminal.vercel.app/in-play`.
2. Confirm pre-match odds, live matches, Day Board picks, and feed freshness age are updating as expected.
3. Run your GitHub Actions workflow and verify Telegram alert delivery for qualifying signals.
