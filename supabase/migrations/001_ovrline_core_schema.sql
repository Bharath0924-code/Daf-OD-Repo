-- ============================================================================
-- Ovrline Terminal: Shared Core Schema for Live Feed, In-Play & Day Board
-- ============================================================================

create extension if not exists "pgcrypto";

-- 1. Canonical Matches Table (Shared across Live Feed, In-Play, and Day Board)
create table if not exists public.matches (
  id text primary key,                         -- canonical fixture ID (e.g., dafabet or normalized key)
  sport text not null,                         -- 'football' | 'cricket' | 'tennis' | 'basketball' | etc.
  league text not null,
  country text,
  home_team text not null,
  away_team text not null,
  kickoff_at timestamptz not null,
  status text not null default 'NS',           -- 'NS' (pre-match), 'LIVE', 'HT', 'FT', 'AET', 'PEN', 'VOID'
  match_clock text,                            -- e.g. '64:12', 'HT', '18.4 ov', 'Set 2'
  home_score integer default 0,
  away_score integer default 0,
  ht_home_score integer,
  ht_away_score integer,
  period_scores jsonb default '{}'::jsonb,     -- sport-specific details (innings, sets, quarters)
  dafabet_event_id text,
  sofascore_event_id text,
  espn_event_id text,
  last_odds_at timestamptz,
  last_score_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_matches_sport_status_kickoff
  on public.matches (sport, status, kickoff_at);

create index if not exists idx_matches_status_updated
  on public.matches (status, updated_at desc);

-- 2. Team & League Alias Resolution (Dafabet <-> SofaScore / ESPN / Google)
create table if not exists public.team_aliases (
  id uuid primary key default gen_random_uuid(),
  sport text not null,
  canonical_name text not null,
  alias_name text not null,
  source text not null default 'dafabet',      -- 'dafabet' | 'sofascore' | 'espn' | 'google'
  unique (sport, alias_name, source)
);

create index if not exists idx_team_aliases_lookup
  on public.team_aliases (sport, lower(alias_name));

-- 3. Stored Pre-Match Baseline Odds (Layer 1 of 3-Source Prediction Engine)
create table if not exists public.pre_match_odds (
  id uuid primary key default gen_random_uuid(),
  match_id text not null references public.matches(id) on delete cascade,
  sport text not null,
  market_key text not null,                    -- '1X2', 'OU_2.5', 'BTTS', 'HT_1X2', 'MATCH_WINNER', etc.
  selection text not null,                     -- 'HOME', 'DRAW', 'AWAY', 'OVER', 'UNDER', 'YES', 'NO'
  line numeric(6,2),                           -- e.g. 2.5, 185.5 (null for 1X2/BTTS)
  opening_odds numeric(8,3) not null,
  closing_odds numeric(8,3) not null,
  no_vig_prob numeric(6,4),                    -- vig-adjusted implied probability (0.0000 - 1.0000)
  captured_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (match_id, market_key, selection, line)
);

create index if not exists idx_pre_match_odds_match
  on public.pre_match_odds (match_id, market_key);

-- 4. Live Odds Stream & Drift Ticks (Layer 2 of 3-Source Prediction Engine)
create table if not exists public.live_odds_ticks (
  id bigserial primary key,
  match_id text not null references public.matches(id) on delete cascade,
  sport text not null,
  market_key text not null,
  selection text not null,
  line numeric(6,2),
  live_odds numeric(8,3) not null,
  prev_odds numeric(8,3),
  no_vig_prob numeric(6,4),
  drift_pct numeric(7,3) default 0,            -- % shift vs closing pre-match odds
  is_suspended boolean not null default false,
  match_clock text,
  score_snapshot text,                         -- e.g. '1-0', '142/3'
  recorded_at timestamptz not null default now()
);

create index if not exists idx_live_odds_ticks_latest
  on public.live_odds_ticks (match_id, market_key, selection, recorded_at desc);

-- 5. Dedicated Settled Winning Markets (Layer 3 Historical Ground Truth)
create table if not exists public.settled_winning_markets (
  id uuid primary key default gen_random_uuid(),
  match_id text not null references public.matches(id) on delete cascade,
  sport text not null,
  league text not null,
  market_key text not null,                    -- Football: '1X2', 'DRAW', 'OU_1.5', 'OU_2.5', 'OU_3.5', 'BTTS', 'HT_1X2', 'HT_OU'
  winning_selection text not null,             -- e.g. 'HOME', 'DRAW', 'UNDER', 'YES'
  line numeric(6,2),
  opening_odds numeric(8,3),
  closing_pre_odds numeric(8,3),
  peak_live_odds numeric(8,3),
  winning_odds numeric(8,3) not null,
  odds_band text,                              -- e.g. '1.70-1.90' for fast calibration lookup
  final_score text not null,
  ht_score text,
  result_source text not null default 'sofascore',
  settled_at timestamptz not null default now(),
  unique (match_id, market_key, winning_selection, line)
);

create index if not exists idx_settled_calibration
  on public.settled_winning_markets (sport, market_key, odds_band, settled_at desc);

-- 6. Pre-Computed Market Calibration Stats (Fast <5ms Lookup for In-Play Engine)
create table if not exists public.market_calibration_stats (
  id uuid primary key default gen_random_uuid(),
  sport text not null,
  market_key text not null,
  selection text not null,
  odds_band text not null,                     -- e.g. '1.50-1.69', '1.70-1.89', '1.90-2.19'
  sample_size integer not null default 0,
  wins integer not null default 0,
  historical_win_rate numeric(6,4) not null default 0,
  avg_winning_odds numeric(8,3) not null default 0,
  realized_roi numeric(7,4) not null default 0,
  updated_at timestamptz not null default now(),
  unique (sport, market_key, selection, odds_band)
);

-- 7. Prediction & Drift Slip Jots (User Picks + Live Telemetry Snapshot)
create table if not exists public.slip_jots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  match_id text not null references public.matches(id) on delete cascade,
  sport text not null,
  source_service text not null default 'in-play', -- 'in-play' | 'live-feed' | 'day-board'
  market_key text not null,
  selection text not null,
  line numeric(6,2),
  taken_odds numeric(8,3) not null,
  pre_match_odds numeric(8,3),
  db_win_rate numeric(6,4),
  model_win_prob numeric(6,4),
  winning_ratio numeric(8,3),
  edge_pct numeric(7,3),
  tier text,                                   -- 'Strong' | 'Value' | 'Hold' | 'Avoid'
  clock_at_jot text,
  score_at_jot text,
  stake numeric(10,2) default 1.00,
  status text not null default 'PENDING',      -- 'PENDING' | 'WON' | 'LOST' | 'PUSH' | 'VOID'
  pnl numeric(10,2) default 0,
  note text,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

create index if not exists idx_slip_jots_user_status
  on public.slip_jots (user_id, status, created_at desc);

-- ============================================================================
-- Row-Level Security (RLS)
-- ============================================================================
alter table public.matches enable row level security;
alter table public.pre_match_odds enable row level security;
alter table public.live_odds_ticks enable row level security;
alter table public.settled_winning_markets enable row level security;
alter table public.market_calibration_stats enable row level security;
alter table public.slip_jots enable row level security;

-- Public read access for market telemetry (so Live Feed & In-Play never stall on auth)
create policy "Public read matches" on public.matches for select using (true);
create policy "Public read pre_match_odds" on public.pre_match_odds for select using (true);
create policy "Public read live_odds_ticks" on public.live_odds_ticks for select using (true);
create policy "Public read settled_winning_markets" on public.settled_winning_markets for select using (true);
create policy "Public read market_calibration_stats" on public.market_calibration_stats for select using (true);

-- User-scoped access for slip_jots
create policy "Users manage own slip_jots" on public.slip_jots
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
