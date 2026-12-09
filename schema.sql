-- Run once in Supabase: SQL Editor > New query > paste > Run.

create table if not exists ff_questions (
  game_id text not null,
  round text not null,          -- '1', '2', ... for the main rounds; 'fm' for Fast Money
  question text not null,
  answer text not null,
  points int not null,
  sort_order int not null default 0,
  updated_by text,
  updated_at timestamptz not null default now()
);
create index if not exists ff_questions_game on ff_questions (game_id);

create table if not exists ff_rooms (
  code text primary key,
  host_key text not null,
  started boolean not null default false,
  closed boolean not null default false,
  state jsonb,
  state_ver int not null default 0,
  ver int not null default 0,
  ev_seq int not null default 0,
  touched double precision not null
);

create table if not exists ff_players (
  room_code text not null references ff_rooms (code) on delete cascade,
  id text not null,
  name text not null,
  token text not null default '',
  team int not null default 0,
  slot text,
  seen double precision not null default 0,
  ord bigint generated always as identity,
  primary key (room_code, id)
);
create index if not exists ff_players_token on ff_players (room_code, token);

create table if not exists ff_events (
  room_code text not null references ff_rooms (code) on delete cascade,
  seq int not null,
  t text not null,
  pid text not null,
  value int,
  primary key (room_code, seq)
);

create table if not exists ff_feeds (
  id text primary key,
  host_key text not null,
  view_key text not null,
  state jsonb,
  ver int not null default 0,
  touched double precision not null,
  cmds jsonb not null default '[]'::jsonb,
  cseq int not null default 0
);

-- The app connects with the database owner role, which bypasses row level security.
-- Enabling it with no policies keeps these tables closed to Supabase's public (anon) API.
alter table ff_questions enable row level security;
alter table ff_rooms enable row level security;
alter table ff_players enable row level security;
alter table ff_events enable row level security;
alter table ff_feeds enable row level security;
