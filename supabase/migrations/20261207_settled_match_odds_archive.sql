create table if not exists public.settled_match_odds_archive (
  match_id        text primary key,
  final_score     text not null,
  pre_match_odds  jsonb not null default '[]'::jsonb,
  live_odds_ticks jsonb not null default '[]'::jsonb,
  archived_at     timestamptz not null default now()
);

create index if not exists settled_match_odds_archive_archived_at_idx
  on public.settled_match_odds_archive (archived_at desc);