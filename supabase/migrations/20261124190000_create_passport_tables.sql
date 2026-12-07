-- The tables the passport reads: who the reps are, what they can earn a stamp
-- for, which stamps each rep has, and each rep's supplier growth-target
-- result. Supabase is the source of truth for all of them. The static
-- public/data/passport.json stays as the demo's fallback.
--
-- Names are kept plain and lowercase (reps, activities, stamps, rep_id,
-- earned_at) because PostHog reads them as a Postgres source, through
-- same-named views in the posthog schema (see the create_posthog_reader
-- migration), and they show up there as-is.
--
-- The passport itself only ever shows counts: how many of each kind of stamp
-- a rep has. The event names, suppliers, places and dates stay in here, so
-- every stamp can be traced back to the event it came from, and the importer
-- can tell an event it's seen before from a new one.
--
-- This migration only creates things. Nothing here drops, truncates or
-- deletes.

-- Reps -----------------------------------------------------------------------

create table public.reps (
  id uuid primary key default gen_random_uuid(),
  -- Always stored lowercased and trimmed, so one person can't end up with two
  -- rows over "Jo.Smith@" and "jo.smith@". The check makes that a rule rather
  -- than a habit, and lets the importer upsert on the plain column. Never
  -- shown on the public passport.
  email text not null,
  name text not null,
  -- The rep's passport address, from their name: jo-smith, or jo-smith-2 if
  -- that's taken. Filled in by the database when a rep is added (see
  -- reps_fill_slug below), and left alone after that, so a shared link keeps
  -- working even if the name is corrected later.
  slug text not null,
  -- The business unit the rep sells for (Communications, POSB, NetSec, Cisco,
  -- Federal). The standings filter by it.
  team text,
  -- Optional. The brief asked for it, but nothing fills it yet.
  company text,
  created_at timestamptz not null default now(),
  constraint reps_email_key unique (email),
  constraint reps_slug_key unique (slug),
  constraint reps_email_is_clean check (email = lower(btrim(email)) and email like '%_@_%'),
  constraint reps_name_not_blank check (btrim(name) <> ''),
  constraint reps_slug_is_clean check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);

comment on table public.reps is 'One row per sales rep in the President''s Club program.';
comment on column public.reps.email is 'Lowercased, trimmed. Used by the importer to match rows; never public.';
comment on column public.reps.slug is 'Passport address, from the name. Set by the database when the rep is added.';
comment on column public.reps.team is 'Business unit: Communications, POSB, NetSec, Cisco or Federal.';
comment on column public.reps.company is 'Optional. Not used by the passport yet.';

-- Works out a new rep's slug from their name, unless one was given:
-- "Amélie Gagnon" becomes amelie-gagnon, and a second Jo Smith becomes
-- jo-smith-2. Accents come off with normalize(): NFKD splits é into e plus
-- a combining accent, and the accents (U+0300 to U+036F) are dropped. The
-- few letters that don't split that way (ı ł ø đ ð ß æ œ þ) are swapped by
-- hand. Anything else that isn't a-z or 0-9 becomes a hyphen. This avoids
-- the unaccent extension, so it needs nothing switched on. The slug is a
-- rep's address for good, so a letter that turned into a hyphen would stay.
create function public.reps_fill_slug()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  base text;
  candidate text;
  n int := 1;
begin
  if new.slug is not null then
    return new;
  end if;
  base := regexp_replace(normalize(lower(new.name), NFKD), '[\u0300-\u036f]', '', 'g');
  base := translate(base, 'ıłøđð', 'ilodd');
  base := replace(replace(replace(replace(base, 'ß', 'ss'), 'æ', 'ae'), 'œ', 'oe'), 'þ', 'th');
  base := btrim(regexp_replace(base, '[^a-z0-9]+', '-', 'g'), '-');
  if base = '' then
    base := 'rep';
  end if;
  candidate := base;
  while exists (select 1 from public.reps r where r.slug = candidate) loop
    n := n + 1;
    candidate := base || '-' || n;
  end loop;
  new.slug := candidate;
  return new;
end;
$$;

create trigger reps_fill_slug
before insert on public.reps
for each row execute function public.reps_fill_slug();

-- It only ever runs as a trigger, so nobody needs to call it directly.
revoke all on function public.reps_fill_slug() from public, anon, authenticated, service_role;

-- Activities -----------------------------------------------------------------

-- The six kinds of stamp. Only five have a minimum: virtual trainings earn a
-- stamp but don't count toward the four in-person ones. The sixth
-- requirement, the supplier growth target, isn't a stamp for an event: it's
-- a yes or no from an outside report, so it has its own table below.
create table public.activities (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  title text not null,
  -- The supplier who ran it, for trainings and Hub courses. Null for fairs,
  -- Club Express and the quota.
  supplier text,
  -- City, for things that happen in a room.
  location text,
  -- The day it happened. Null for Hub courses, which are self-paced (each
  -- rep's own completion day is on their stamp), and for the quota.
  event_date date,
  created_at timestamptz not null default now(),
  constraint activities_type_check check (
    type in ('in_person_training', 'virtual_training', 'supplier_fair', 'hub_training', 'club_express', 'quota')
  ),
  constraint activities_title_not_blank check (btrim(title) <> ''),
  -- A Hub course is one row however many days people finish it on, and the
  -- quota has no event day. Everything else is a dated event.
  constraint activities_date_matches_type check ((type in ('hub_training', 'quota')) = (event_date is null)),
  -- Club Express is two set sessions, so those are the only two it can be.
  -- The same pairs as CLUB_EXPRESS in src/config.ts: change both together.
  -- Without this, a session added by hand on the wrong day could count
  -- before it happened.
  constraint activities_club_express_sessions check (
    type <> 'club_express'
    or (title, event_date) in (('Club Express Fall', date '2026-10-14'), ('Club Express Spring', date '2027-06-17'))
  ),
  -- One row per event, so the importer can safely run twice. NULLS NOT
  -- DISTINCT makes two undated rows with the same type and title (the same
  -- Hub course) clash too, which plain UNIQUE would let through.
  constraint activities_identity_key unique nulls not distinct (type, title, event_date)
);

comment on table public.activities is 'Everything a rep can earn a stamp for: trainings, fairs, Hub courses, Club Express sessions and the quota.';
comment on column public.activities.type is 'in_person_training, virtual_training, supplier_fair, hub_training, club_express or quota.';
comment on column public.activities.event_date is 'Day of the event. Null for self-paced Hub courses and the quota.';

-- Stamps ---------------------------------------------------------------------

create table public.stamps (
  id uuid primary key default gen_random_uuid(),
  rep_id uuid not null references public.reps (id),
  activity_id uuid not null references public.activities (id),
  -- The day they attended or finished it. A date, not a timestamp: the sheet
  -- records days, and a timestamp can slip a day between time zones.
  earned_at date not null,
  -- How the stamp got here. scan is kept for a future check-in flow; nothing
  -- writes it yet. import is the attendance CSV; admin is set by hand (the
  -- quota is always admin).
  source text not null,
  created_at timestamptz not null default now(),
  constraint stamps_source_check check (source in ('scan', 'import', 'admin')),
  -- One stamp per rep per activity. The same Hub course finished twice still
  -- counts once.
  constraint stamps_rep_activity_key unique (rep_id, activity_id)
);

-- The unique key already covers lookups by rep. This one covers "who has a
-- stamp for this event".
create index stamps_activity_id_idx on public.stamps (activity_id);

comment on table public.stamps is 'One row per stamp a rep has earned. Unique on rep_id + activity_id.';
comment on column public.stamps.earned_at is 'Day attended or completed. Never after today (US Eastern).';
comment on column public.stamps.source is 'scan, import or admin. Quota stamps are always admin.';

-- Three rules every stamp follows, checked in the database so no import path
-- can get them wrong:
--   - The quota is set by an admin, so its stamp says so.
--   - Nobody earns a stamp before the event happened. A Club Express Spring
--     stamp dated in November would otherwise count months early.
--   - Nobody earns a stamp dated after today, US Eastern, where the program
--     is run from. The public passport counts every stamp it can see, so a
--     mistyped year can't put one in early.
create function public.stamps_follow_the_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  activity record;
  today date := (now() at time zone 'America/New_York')::date;
begin
  select a.type, a.event_date into activity from public.activities a where a.id = new.activity_id;
  if activity.type = 'quota' and new.source <> 'admin' then
    raise exception 'A sales growth quota stamp is set by an admin, so its source has to be admin (got %).', new.source;
  end if;
  if activity.event_date is not null and new.earned_at < activity.event_date then
    raise exception 'A stamp can''t be earned before its event: % is before %.', new.earned_at, activity.event_date;
  end if;
  if new.earned_at > today then
    raise exception 'A stamp can''t be dated after today: % is after %.', new.earned_at, today;
  end if;
  return new;
end;
$$;

create trigger stamps_follow_the_rules
before insert or update of source, activity_id, earned_at on public.stamps
for each row execute function public.stamps_follow_the_rules();

-- It only ever runs as a trigger, so nobody needs to call it directly.
revoke all on function public.stamps_follow_the_rules() from public, anon, authenticated, service_role;

-- Supplier growth targets ------------------------------------------------------

-- The sixth requirement: did the rep hit their supplier growth target? It
-- comes from an outside report once the fiscal year closes, as a plain yes
-- or no per rep. One row per rep. A later report replaces the result
-- (the importer updates the row), so a correction can take it away again;
-- nothing is ever deleted. No row means it hasn't been reported yet.
create table public.growth_targets (
  rep_id uuid primary key references public.reps (id),
  met boolean not null,
  -- The day this result was reported.
  reported_on date not null default ((now() at time zone 'America/New_York')::date),
  -- import is the importer; admin is set by hand.
  source text not null default 'import',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint growth_targets_source_check check (source in ('import', 'admin'))
);

comment on table public.growth_targets is 'Supplier growth target, met or not, per rep, from an outside report. Latest report wins; no row means not reported yet.';
comment on column public.growth_targets.met is 'True if the rep hit their supplier growth target.';

-- Keeps updated_at honest whoever changes the row.
create function public.growth_targets_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger growth_targets_touch
before update on public.growth_targets
for each row execute function public.growth_targets_touch();

revoke all on function public.growth_targets_touch() from public, anon, authenticated, service_role;
