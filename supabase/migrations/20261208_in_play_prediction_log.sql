-- In-Play signal log and track record. Football results come from prematch_results.

create table if not exists public.in_play_prediction_log (
  id              bigint generated always as identity primary key,
  match_id        text    not null,
  sport           text,
  league          text,
  home_team       text,
  away_team       text,
  side            text    not null check (side in ('Over','Under')),
  point           numeric not null,
  label           text,
  odds_at_signal  numeric not null,
  prob_pct        numeric,
  edge_pts        numeric,
  minute          int,
  goals_at_signal int,
  logged_at       timestamptz not null default now(),
  result          text check (result in ('WIN','LOSS','PUSH')),
  graded_at       timestamptz,
  unique (match_id, side, point)
);

-- Grades logged signals once the final total is known. Run every 10 minutes (same schedule as the live learning).
create or replace function public.grade_in_play_predictions()
returns int language plpgsql as $$
declare n int;
begin
  update public.in_play_prediction_log l
  set result = case when r.total_goals = l.point then 'PUSH'
                    when (l.side = 'Over') = (r.total_goals > l.point) then 'WIN'
                    else 'LOSS' end,
      graded_at = now()
  from public.prematch_results r
  where l.result is null
    and r.match_id::text = l.match_id
    and r.total_goals is not null;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace view public.v_in_play_track_record as
select count(*)::int as logged,
       count(*) filter (where result is not null)::int as graded,
       count(*) filter (where result = 'WIN')::int as wins,
       round(100.0 * count(*) filter (where result = 'WIN')
             / nullif(count(*) filter (where result in ('WIN','LOSS')), 0), 1) as hit_rate_pct
from public.in_play_prediction_log;