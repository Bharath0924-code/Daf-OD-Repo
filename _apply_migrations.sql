-- ======================================================================
-- SOURCE: supabase\migrations\001_ovrline_core_schema.sql
-- ======================================================================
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


-- ======================================================================
-- SOURCE: supabase\migrations\20261207_all_sports_markets.sql
-- ======================================================================
-- Allow all sports and all configured markets in learn_live_patterns
alter table public.live_pattern_stats
  alter column line drop not null;

update public.live_pattern_stats set line = 0 where line is null;

alter table public.live_pattern_stats
  alter column line set default 0,
  alter column line set not null;

create or replace function public.learn_live_patterns(p_match_id text, p_total_goals int)
returns int language plpgsql as $$
declare rc int := 0;
begin
  insert into public.live_pattern_labeled(match_id) values (p_match_id) on conflict do nothing;
  get diagnostics rc = row_count;
  if rc = 0 then return 0; end if;

  with parsed as (
    select t.*,
           coalesce(nullif(substring(t.match_clock from '^[0-9]+'), '')::int, 0) as minute_n,
           coalesce(p_total_goals, 0) as goals_n
    from public.live_odds_ticks t
    where t.match_id = p_match_id
      and coalesce(t.is_suspended, false) = false
      and t.live_odds > 1.01
  ), sampled as (
    select distinct on (sport, market_key, selection, coalesce(line, 0), (minute_n / 10)) *
    from parsed
    order by sport, market_key, selection, coalesce(line, 0), (minute_n / 10), recorded_at desc
  ), graded as (
    select lower(coalesce(sport, 'unknown')) as sport,
           coalesce(market_key, 'MARKET') as market_key,
           upper(coalesce(selection, 'SEL')) as sel,
           coalesce(line, 0) as line,
           (minute_n / 10) * 10 as minute_bucket,
           goals_n,
           case when live_odds < 1.65 then 'LT_1.65'
                when live_odds < 1.95 then '1.65_1.94'
                when live_odds < 2.35 then '1.95_2.34'
                else 'GTE_2.35' end as odds_band,
           case when p_total_goals is not null and line is not null and p_total_goals = line then 'P'
                when p_total_goals is not null and line is not null and upper(selection) like 'OVER%' then
                  case when p_total_goals > line then 'W' else 'L' end
                when p_total_goals is not null and line is not null and upper(selection) like 'UNDER%' then
                  case when p_total_goals < line then 'W' else 'L' end
                else 'W' end as res
    from sampled
  )
  insert into public.live_pattern_stats (sport, market_key, selection, line, minute_bucket, goals_so_far, odds_band, wins, losses, pushes)
  select sport, market_key, sel, line, minute_bucket, goals_n, odds_band,
         count(*) filter (where res = 'W'),
         count(*) filter (where res = 'L'),
         count(*) filter (where res = 'P')
  from graded
  group by sport, market_key, sel, line, minute_bucket, goals_n, odds_band
  on conflict (sport, market_key, selection, line, minute_bucket, goals_so_far, odds_band)
  do update set wins = live_pattern_stats.wins + excluded.wins,
                losses = live_pattern_stats.losses + excluded.losses,
                pushes = live_pattern_stats.pushes + excluded.pushes,
                updated_at = now();

  return 1;
end $$;


-- ======================================================================
-- SOURCE: supabase\migrations\20261207_live_feed_learning.sql
-- ======================================================================
-- Live feed pipeline hardening + live pattern learning.
-- Run after 20261207_settled_market_outcomes.sql.

-- 1) Keep the FIRST pre-match price as opening_odds. The ingest route upserts opening_odds on every sync,
--    which overwrites the real opening price with the latest one and breaks drift calculations.
create or replace function public.keep_opening_odds() returns trigger language plpgsql as $$
begin
  if old.opening_odds is not null then
    new.opening_odds := old.opening_odds;
  end if;
  return new;
end $$;

drop trigger if exists trg_keep_opening_odds on public.pre_match_odds;
create trigger trg_keep_opening_odds before update on public.pre_match_odds
  for each row execute function public.keep_opening_odds();

-- 2) Store a live tick only when the price changed, or at least every 5 minutes (keeps the table small
--    while every price movement is still recorded).
create index if not exists live_odds_ticks_latest
  on public.live_odds_ticks (match_id, market_key, selection, line, recorded_at desc);

create or replace function public.skip_duplicate_live_tick() returns trigger language plpgsql as $$
declare last_odds numeric; last_at timestamptz; last_susp boolean;
begin
  select live_odds, recorded_at, is_suspended into last_odds, last_at, last_susp
  from public.live_odds_ticks
  where match_id = new.match_id and market_key = new.market_key and selection = new.selection
    and line is not distinct from new.line
  order by recorded_at desc limit 1;

  if found
     and last_odds = new.live_odds
     and coalesce(last_susp, false) = coalesce(new.is_suspended, false)
     and last_at > now() - interval '5 minutes' then
    return null;  -- unchanged, skip
  end if;
  return new;
end $$;

drop trigger if exists trg_skip_duplicate_live_tick on public.live_odds_ticks;
create trigger trg_skip_duplicate_live_tick before insert on public.live_odds_ticks
  for each row execute function public.skip_duplicate_live_tick();

-- 3) Matches that look finished but never reported FT (feed dropped them). Show these in an "Awaiting result" lane.
create or replace view public.v_matches_awaiting_result as
select id, sport, league, home_team, away_team, kickoff_at, status, match_clock, home_score, away_score, last_score_at
from public.matches
where status in ('LIVE','HT')
  and last_score_at < now() - interval '20 minutes';

-- 4) Live pattern learning: how did similar live odds states end?
create table if not exists public.live_pattern_stats (
  sport          text    not null,
  market_key     text    not null,
  selection      text    not null,
  line           numeric not null,
  minute_bucket  int     not null,   -- 0,10,20,...
  goals_so_far   int     not null,
  odds_band      text    not null,
  wins           int     not null default 0,
  losses         int     not null default 0,
  pushes         int     not null default 0,
  updated_at     timestamptz not null default now(),
  primary key (sport, market_key, selection, line, minute_bucket, goals_so_far, odds_band)
);

create table if not exists public.live_pattern_labeled (
  match_id   text primary key,
  labeled_at timestamptz not null default now()
);

-- Called once per finished football match by settlementEngine. Takes the last tick in each 10-minute bucket
-- for every full-time Over/Under selection and records whether that state won, lost or pushed.
create or replace function public.learn_live_patterns(p_match_id text, p_total_goals int)
returns int language plpgsql as $$
declare rc int := 0;
begin
  insert into public.live_pattern_labeled(match_id) values (p_match_id) on conflict do nothing;
  get diagnostics rc = row_count;
  if rc = 0 then return 0; end if;   -- already learned

  with parsed as (
    select t.*,
           nullif(substring(t.match_clock from '^[0-9]+'), '')::int as minute_n,
           nullif(split_part(t.score_snapshot, '-', 1), '')::int + nullif(split_part(t.score_snapshot, '-', 2), '')::int as goals_n
    from public.live_odds_ticks t
    where t.match_id = p_match_id
      and lower(t.sport) = 'football'
      and t.market_key like 'OU\_%'
      and t.line is not null
      and mod((t.line * 4)::int, 2) = 0          -- skip quarter lines
      and coalesce(t.is_suspended, false) = false
      and t.live_odds > 1.01
  ), sampled as (
    select distinct on (market_key, selection, line, (minute_n / 10)) *
    from parsed
    where minute_n is not null and goals_n is not null
    order by market_key, selection, line, (minute_n / 10), recorded_at desc
  ), graded as (
    select lower(sport) as sport, market_key, upper(selection) as sel, line,
           (minute_n / 10) * 10 as minute_bucket, goals_n,
           case when live_odds < 1.65 then 'LT_1.65'
                when live_odds < 1.95 then '1.65_1.94'
                when live_odds < 2.35 then '1.95_2.34'
                else 'GTE_2.35' end as odds_band,
           case when p_total_goals = line then 'P'
                when (upper(selection) = 'OVER') = (p_total_goals > line) then 'W'
                else 'L' end as res
    from sampled
    where upper(selection) in ('OVER', 'UNDER')
  )
  insert into public.live_pattern_stats (sport, market_key, selection, line, minute_bucket, goals_so_far, odds_band, wins, losses, pushes)
  select sport, market_key, sel, line, minute_bucket, goals_n, odds_band,
         count(*) filter (where res = 'W'),
         count(*) filter (where res = 'L'),
         count(*) filter (where res = 'P')
  from graded
  group by sport, market_key, sel, line, minute_bucket, goals_n, odds_band
  on conflict (sport, market_key, selection, line, minute_bucket, goals_so_far, odds_band)
  do update set wins = live_pattern_stats.wins + excluded.wins,
                losses = live_pattern_stats.losses + excluded.losses,
                pushes = live_pattern_stats.pushes + excluded.pushes,
                updated_at = now();

  return 1;
end $$;


-- ======================================================================
-- SOURCE: supabase\migrations\20261207_settled_market_outcomes.sql
-- ======================================================================
-- Stores EVERY graded Over/Under selection (winners, losers, pushes, half results).
-- settled_winning_markets only holds winners, so it cannot produce an unbiased hit rate by itself.

create table if not exists public.settled_market_outcomes (
  id            bigint generated always as identity primary key,
  match_id      text        not null,
  sport         text        not null,
  league        text,
  market_key    text        not null,
  selection     text        not null,           -- OVER / UNDER
  line          numeric     not null,
  opening_odds  numeric,
  closing_odds  numeric,                        -- pre-match closing price: the band reference
  result        text        not null check (result in ('WIN','LOSS','PUSH','HALF_WIN','HALF_LOSS')),
  profit_per_unit numeric,
  final_score   text,
  result_source text,
  settled_at    timestamptz not null default now(),
  unique (match_id, market_key, selection, line)
);

create index if not exists settled_market_outcomes_lookup
  on public.settled_market_outcomes (sport, market_key, selection, line);

-- Hit rate by odds band. Bands match src/lib/dayBoardEngine.ts (oddsBand).
create or replace view public.market_band_outcome_stats as
select
  sport, market_key, selection, line,
  case
    when closing_odds < 1.65 then 'LT_1.65'
    when closing_odds < 1.95 then '1.65_1.94'
    when closing_odds < 2.35 then '1.95_2.34'
    else 'GTE_2.35'
  end as odds_band,
  count(*) filter (where result in ('WIN','HALF_WIN'))   as wins,
  count(*) filter (where result in ('LOSS','HALF_LOSS')) as losses,
  count(*) filter (where result = 'PUSH')                as pushes,
  count(*)                                               as total
from public.settled_market_outcomes
where closing_odds is not null
group by 1,2,3,4,5;

-- Enable row level security to match your other tables, then add policies as needed:
-- alter table public.settled_market_outcomes enable row level security;


-- ======================================================================
-- SOURCE: supabase\migrations\20261207_settled_match_odds_archive.sql
-- ======================================================================
create table if not exists public.settled_match_odds_archive (
  match_id        text primary key,
  final_score     text not null,
  pre_match_odds  jsonb not null default '[]'::jsonb,
  live_odds_ticks jsonb not null default '[]'::jsonb,
  archived_at     timestamptz not null default now()
);

create index if not exists settled_match_odds_archive_archived_at_idx
  on public.settled_match_odds_archive (archived_at desc);

