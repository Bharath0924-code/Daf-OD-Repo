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
