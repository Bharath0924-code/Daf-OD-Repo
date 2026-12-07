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
