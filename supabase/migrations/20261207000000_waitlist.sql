-- Burrow & Den: waitlist, founding-sitter applications, rate limiting.
-- Tables are reachable only through the edge functions (service role).
-- RLS is on with no policies, and anon/authenticated have no grants.

create extension if not exists pgcrypto;
create extension if not exists pg_cron;

-- ---------------------------------------------------------------------------
-- Waitlist sign-ups
-- ---------------------------------------------------------------------------
create table public.waitlist_signup (
  id                  uuid primary key default gen_random_uuid(),
  email               text not null check (char_length(email) between 3 and 254 and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  email_normalized    text generated always as (lower(btrim(email))) stored,
  first_name          text check (char_length(first_name) <= 80),
  city                text check (char_length(city) <= 120),
  role                text not null default 'other' check (role in ('sitter', 'owner', 'other')),
  services            text check (services in ('walks', 'stays', 'both')),
  consent_at          timestamptz not null,
  consent_text        text not null,
  -- One secret per sign-up, sent in the confirmation link. Only its SHA-256 is stored.
  -- Before confirmation it expires after 7 days; after confirmation it is extended
  -- so the same link can open the founding-sitter application.
  token_hash          text unique,
  token_expires_at    timestamptz,
  confirm_sent_at     timestamptz,
  confirmed_at        timestamptz,
  founding_applicant  boolean not null default false,
  unsubscribed_at     timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create unique index waitlist_signup_email_key on public.waitlist_signup (email_normalized);
create index waitlist_signup_unconfirmed_idx on public.waitlist_signup (created_at) where confirmed_at is null;

-- ---------------------------------------------------------------------------
-- Founding-sitter applications (one per sign-up, editable)
-- ---------------------------------------------------------------------------
create table public.founding_application (
  signup_id            uuid primary key references public.waitlist_signup (id) on delete cascade,
  services             text[] not null check (
                         cardinality(services) between 1 and 5
                         and services <@ array['walks', 'drop_ins', 'overnight_stays', 'boarding', 'other']),
  clients_per_month    text not null check (clients_per_month in ('1-5', '6-15', '16-30', '31+')),
  platforms            text[] not null default '{}' check (
                         cardinality(platforms) <= 6
                         and platforms <@ array['rover', 'wag', 'time_to_pet', 'care_com', 'notes_texts', 'other']),
  platforms_other      text check (char_length(platforms_other) <= 200),
  phone_type           text not null check (phone_type in ('iphone', 'android')),
  will_test_two_weeks  boolean not null,
  ok_to_interview      boolean not null,
  notes                text check (char_length(notes) <= 1000),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger waitlist_signup_updated_at before update on public.waitlist_signup
  for each row execute function public.set_updated_at();
create trigger founding_application_updated_at before update on public.founding_application
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Fixed-window rate limiting. Keys are hashed (e.g. "signup:ip:<sha256>").
-- ---------------------------------------------------------------------------
create table public.rate_limit (
  key           text not null,
  window_start  timestamptz not null,
  hits          integer not null default 0,
  primary key (key, window_start)
);

-- Returns true if this hit is within the limit.
create or replace function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits integer;
begin
  insert into public.rate_limit as r (key, window_start, hits)
  values (p_key, v_window, 1)
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning r.hits into v_hits;
  return v_hits <= p_limit;
end $$;

-- ---------------------------------------------------------------------------
-- Lock everything down: no public read or write.
-- ---------------------------------------------------------------------------
alter table public.waitlist_signup      enable row level security;
alter table public.founding_application enable row level security;
alter table public.rate_limit           enable row level security;

revoke all on public.waitlist_signup, public.founding_application, public.rate_limit from anon, authenticated;
revoke all on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer) to service_role;
revoke all on function public.set_updated_at() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Scheduled clean-up (pg_cron, times in UTC)
-- ---------------------------------------------------------------------------
select cron.schedule(
  'waitlist-delete-unconfirmed',
  '17 3 * * *',
  $$delete from public.waitlist_signup where confirmed_at is null and created_at < now() - interval '30 days'$$
);

select cron.schedule(
  'rate-limit-cleanup',
  '41 * * * *',
  $$delete from public.rate_limit where window_start < now() - interval '1 day'$$
);
