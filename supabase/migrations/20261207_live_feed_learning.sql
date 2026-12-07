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
