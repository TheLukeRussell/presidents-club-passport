-- The tables the passport reads: who the reps are, the files their numbers
-- came in on, what each file added for each rep, and each supplier
-- growth-target report. Supabase is the source of truth for all of them.
-- The demo's static sample data (public/data/) stays as it is.
--
-- The data comes from a handful of people, each sending a spreadsheet with
-- one row per rep and a column per kind of activity: how many new ones
-- since their last file. So the database is a running tally, not a list
-- of events:
--   - imports: one row per file, with who sent it and a fingerprint, so the
--     same file can never count twice.
--   - rep_listings: which reps each file listed, and the name or team it
--     gave them. A rep's current name and team, and whether they're on the
--     passport at all, come from these (see rep_details).
--   - contributions: what each file added for each rep and kind, like
--     "+2 supplier fairs". A rep's count is the sum of these.
--   - growth_reports: each supplier growth-target result as it came in. The
--     latest one counts.
-- Nothing is ever deleted. A file that was wrong is voided (one flag on its
-- row in imports) and everything it added stops counting: its numbers, its
-- growth results, the names and teams it gave, and any rep only it listed.
-- A single wrong number is put right by a correction in a later file, like
-- "-1". Files only ever go in through public.record_import (its own
-- migration), which checks all of it in one transaction.
--
-- Names are kept plain and lowercase (reps, contributions, rep_id) because
-- PostHog reads them, through same-named views in the posthog schema (see
-- the create_posthog_reader migration), and they show up there as-is.
--
-- The passport itself only ever shows counts, so there are no event names,
-- suppliers, places or dates anywhere in here.
--
-- This migration only creates things. Nothing here drops, truncates or
-- deletes.

-- Reps -----------------------------------------------------------------------

create table public.reps (
  id uuid primary key default gen_random_uuid(),
  -- Always stored lowercased and trimmed, so one person can't end up with two
  -- rows over "Jo.Smith@" and "jo.smith@". It's how every file finds its rep.
  -- Never shown on the public passport.
  email text not null,
  -- First and last name, as given by the file that added the rep. It's what
  -- the slug is made from. The name the passport shows can change later
  -- (see rep_details): this one stays as it was.
  name text not null,
  -- The rep's passport address, from their name: jo-smith, or jo-smith-2 if
  -- that's taken. Filled in by the database when a rep is added (see
  -- reps_fill_slug below), and left alone after that, so a shared link keeps
  -- working even if the name is corrected later.
  slug text not null,
  -- The business unit the rep sells for (Communications, POSB, NetSec, Cisco,
  -- Federal), as given by the file that added the rep. The standings filter
  -- by the current team, which is the latest file's (see rep_details).
  team text,
  -- Optional. Nothing fills it yet.
  company text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint reps_email_key unique (email),
  constraint reps_slug_key unique (slug),
  -- No whitespace anywhere in an email: tabs and line breaks, and the
  -- Unicode kinds a spreadsheet can carry too (a no-break space, a
  -- zero-width space, a byte-order mark). Spelled out, so it doesn't depend
  -- on the database's locale. The same set is used for names and teams.
  constraint reps_email_is_clean check (email = lower(email) and email !~ '[[:space:]\u0085\u00a0\u1680\u180e\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]' and email like '%_@_%'),
  -- A name has to have something in it besides whitespace.
  constraint reps_name_not_blank check (name ~ '[^[:space:]\u0085\u00a0\u1680\u180e\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]'),
  constraint reps_slug_is_clean check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);

comment on table public.reps is 'One row per sales rep in the President''s Club program.';
comment on column public.reps.email is 'Lowercased, no whitespace. How every import file finds its rep; never public.';
comment on column public.reps.name is 'The name the rep was added with, and the source of the slug. The current name is in rep_details.';
comment on column public.reps.slug is 'Passport address, from the name. Set by the database when the rep is added.';
comment on column public.reps.team is 'The team the rep was added with. The current team is in rep_details.';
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

-- Keeps updated_at honest whoever changes the row, and keeps the slug put:
-- it's the rep's public address, so a corrected name doesn't move it.
create function public.reps_on_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.slug := old.slug;
  new.updated_at := now();
  return new;
end;
$$;

create trigger reps_on_update
before update on public.reps
for each row execute function public.reps_on_update();

-- Imports ----------------------------------------------------------------------

-- One row per file that's been imported. The same file can't go in twice
-- (file_sha256 is unique), which matters because every file only says
-- what's new: importing one twice would count it twice.
create table public.imports (
  id uuid primary key default gen_random_uuid(),
  -- Who sent it, as named when it was imported: fairs-team, hub-admin. Each
  -- contributor's column map lives in import-maps/ in the repo.
  contributor text not null,
  -- The file's name, for the record.
  file_name text not null,
  -- A fingerprint of the file's bytes. The same file twice is refused.
  file_sha256 text not null,
  -- A fingerprint of what the file says, rep by rep. A copy that was opened
  -- and saved again gets new bytes but the same content, so the importer
  -- warns about a repeat before it goes in.
  content_sha256 text not null,
  -- The day the file covers up to. It can't be after today, so nothing
  -- counts early (see imports_follow_the_rules below).
  as_of date not null default ((now() at time zone 'America/New_York')::date),
  -- How many rep rows the file had.
  row_count int not null,
  imported_at timestamptz not null default now(),
  -- The order files went in, one number each. imported_at is when the
  -- transaction started, so two files can share it; this can't. It settles
  -- "which is later" for names, teams and growth results.
  seq bigint generated always as identity,
  -- Set when a file turns out to be wrong: everything it added stops
  -- counting, and it stays here on the record. Once voided, it stays voided.
  voided_at timestamptz,
  void_reason text,
  constraint imports_file_sha256_key unique (file_sha256),
  constraint imports_seq_key unique (seq),
  constraint imports_contributor_is_clean check (contributor ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint imports_fingerprints_look_right check (file_sha256 ~ '^[0-9a-f]{64}$' and content_sha256 ~ '^[0-9a-f]{64}$'),
  constraint imports_row_count_not_negative check (row_count >= 0),
  constraint imports_void_has_a_reason check ((voided_at is null) = (void_reason is null)),
  -- A reason has to say something, not just whitespace.
  constraint imports_void_reason_not_blank check (void_reason is null or void_reason ~ '[^[:space:]\u0085\u00a0\u1680\u180e\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]'),
  -- A real day, not -infinity, which would pass "not after today".
  constraint imports_as_of_is_a_day check (isfinite(as_of))
);

create index imports_content_sha256_idx on public.imports (content_sha256);

comment on table public.imports is 'One row per imported file. Unique on file_sha256, so a file can''t count twice. voided_at set means it no longer counts.';
comment on column public.imports.as_of is 'The day the file covers up to. Never after today (US Eastern).';
comment on column public.imports.voided_at is 'Set when the file was wrong: everything it added stops counting. Never unset.';

-- Two rules for every import, checked in the database so no path can get
-- them wrong:
--   - It can't be dated after today, US Eastern, where the program is run
--     from. The public passport counts everything it can see, so a mistyped
--     year can't put numbers in early.
--   - Once voided, it stays voided, and nothing else about it changes. A
--     wrong file is put right by voiding it and importing a corrected one.
create function public.imports_follow_the_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/New_York')::date;
begin
  if tg_op = 'INSERT' then
    if new.as_of > today then
      raise exception 'An import can''t be dated after today: % is after %.', new.as_of, today;
    end if;
    if new.voided_at is not null then
      raise exception 'An import can''t arrive already voided.';
    end if;
    return new;
  end if;
  if old.voided_at is not null then
    raise exception 'This import was voided on % and stays that way. Import a corrected file instead.', old.voided_at;
  end if;
  if (new.id, new.contributor, new.file_name, new.file_sha256, new.content_sha256, new.as_of, new.row_count, new.imported_at, new.seq)
     is distinct from (old.id, old.contributor, old.file_name, old.file_sha256, old.content_sha256, old.as_of, old.row_count, old.imported_at, old.seq) then
    raise exception 'An import can only be voided, not changed.';
  end if;
  -- When it was voided is when this ran, whatever the update says.
  if new.voided_at is not null then
    new.voided_at := now();
  end if;
  return new;
end;
$$;

create trigger imports_follow_the_rules
before insert or update on public.imports
for each row execute function public.imports_follow_the_rules();

-- Rows that belong to a file ---------------------------------------------------------

-- rep_listings and growth_reports each hang off one import, and two rules
-- hold for both: nothing can be added to a file that's been voided, and a
-- growth report's day is its file's as_of, whatever the insert says.
create function public.rows_follow_their_import()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  file record;
begin
  select i.as_of, i.voided_at into file from public.imports i where i.id = new.import_id;
  if file.voided_at is not null then
    raise exception 'That import was voided, so nothing more can be added to it.';
  end if;
  if tg_table_name = 'growth_reports' then
    new.reported_on := file.as_of;
  end if;
  return new;
end;
$$;

-- Rep listings ---------------------------------------------------------------------

-- Every rep each file listed, one row per rep per file, with the name and
-- team that file gave them (null where it left them alone). They decide
-- three things, so that voiding a file undoes all of what it did:
--   - Whether a rep is on the passport: only if a file that isn't voided
--     lists them. A rep added by a file with a mistyped email disappears
--     when that file is voided, instead of keeping a passport for good.
--   - The rep's name: the latest file that isn't voided and gave one, or
--     the name they were added with.
--   - The rep's team: the latest file that isn't voided and gave one.
-- "Latest" is the order the files went in (imports.seq).
create table public.rep_listings (
  import_id uuid not null references public.imports (id),
  rep_id uuid not null references public.reps (id),
  name text,
  team text,
  created_at timestamptz not null default now(),
  constraint rep_listings_pkey primary key (import_id, rep_id),
  constraint rep_listings_name_not_blank check (name is null or name ~ '[^[:space:]\u0085\u00a0\u1680\u180e\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]'),
  constraint rep_listings_team_not_blank check (team is null or team ~ '[^[:space:]\u0085\u00a0\u1680\u180e\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]')
);

create index rep_listings_rep_id_idx on public.rep_listings (rep_id);

comment on table public.rep_listings is 'Which reps each import listed, and the name or team it gave (null: left alone). Decides who is on the passport and their current name and team (see rep_details).';

create trigger rep_listings_follow_their_import
before insert on public.rep_listings
for each row execute function public.rows_follow_their_import();

-- Each rep as the passport sees them now: their current name and team from
-- the files that aren't voided, and whether any such file lists them at all.
-- No email, so it can be read without one. security_invoker, so it runs
-- with the reader's own rights.
create view public.rep_details
with (security_invoker = true)
as
select
  r.id as rep_id,
  r.slug,
  coalesce(
    (
      select l.name
      from public.rep_listings l
      join public.imports i on i.id = l.import_id
      where l.rep_id = r.id and i.voided_at is null and l.name is not null
      order by i.seq desc
      limit 1
    ),
    r.name
  ) as name,
  (
    select l.team
    from public.rep_listings l
    join public.imports i on i.id = l.import_id
    where l.rep_id = r.id and i.voided_at is null and l.team is not null
    order by i.seq desc
    limit 1
  ) as team,
  exists (
    select 1
    from public.rep_listings l
    join public.imports i on i.id = l.import_id
    where l.rep_id = r.id and i.voided_at is null
  ) as listed,
  r.created_at
from public.reps r;

comment on view public.rep_details is 'Per rep: slug, current name and team (latest import that isn''t voided and gave one), and listed (some import that isn''t voided lists them). No email.';

-- Contributions ------------------------------------------------------------------

-- What each file added for each rep: one row per rep per kind of activity,
-- like "+2 supplier_fair". A rep's count for a kind is the sum of these
-- from files that haven't been voided, never below zero. A negative amount
-- is a correction ("-1": one fair too many last time).
--
-- The kinds:
--   in_person_training   supplier trainings in person; four are needed
--   virtual_training     supplier trainings online; they earn a stamp but
--                        don't count toward the four
--   supplier_fair        two are needed
--   hub_training         Hub courses; two are needed
--   club_express_fall    the two set Club Express sessions, as 1 (or -1 to
--   club_express_spring  take one back); both are needed
--   quota                the sales growth quota, as 1 (or -1)
-- The supplier growth target is a met/not met result, not a count, so it
-- has growth_reports below.
create table public.contributions (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.imports (id),
  rep_id uuid not null references public.reps (id),
  kind text not null,
  amount int not null,
  created_at timestamptz not null default now(),
  constraint contributions_kind_check check (
    kind in ('in_person_training', 'virtual_training', 'supplier_fair', 'hub_training', 'club_express_fall', 'club_express_spring', 'quota')
  ),
  -- Zero adds nothing, so it isn't stored. Fifty a time is more than any
  -- real file holds: a bigger number is a typo, not a busy month.
  constraint contributions_amount_check check (amount <> 0 and amount between -50 and 50),
  -- A session or the quota is had or not: one at a time, either way.
  constraint contributions_once_kinds_are_one check (kind not in ('club_express_fall', 'club_express_spring', 'quota') or amount in (-1, 1)),
  -- One number per rep per kind per file.
  constraint contributions_import_rep_kind_key unique (import_id, rep_id, kind)
);

create index contributions_rep_id_idx on public.contributions (rep_id);

comment on table public.contributions is 'What each import added per rep and kind. Counts are sums over imports that aren''t voided.';
comment on column public.contributions.amount is 'How many more (or fewer, for a correction). Sessions and the quota are 1 or -1.';

-- Club Express is two set sessions in 2027, Spring then Fall, so neither can
-- be credited before its day: a file dated before the Fall session can't
-- say a rep went to it. The same days as CLUB_EXPRESS in src/config.ts:
-- change both together. (The Fall date is a placeholder, the same day as
-- Fall 2026, until it's confirmed.) And nothing can be added to a file
-- that's been voided.
create function public.contributions_follow_the_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  file record;
begin
  select i.as_of, i.voided_at into file from public.imports i where i.id = new.import_id;
  if file.voided_at is not null then
    raise exception 'That import was voided, so nothing more can be added to it.';
  end if;
  if new.kind = 'club_express_spring' and file.as_of < date '2027-06-17' then
    raise exception 'Club Express Spring is on 2027-06-17, after this file''s date (%).', file.as_of;
  end if;
  if new.kind = 'club_express_fall' and file.as_of < date '2027-10-14' then
    raise exception 'Club Express Fall is on 2027-10-14, after this file''s date (%).', file.as_of;
  end if;
  return new;
end;
$$;

create trigger contributions_follow_the_rules
before insert on public.contributions
for each row execute function public.contributions_follow_the_rules();

-- Supplier growth targets ---------------------------------------------------------

-- The sixth requirement: did the rep hit their supplier growth target? It
-- comes from an outside report (in July and December), as a plain yes
-- or no per rep, on an import file like everything else. Every report is
-- kept; the one that counts is the latest (by report day, then by when it
-- was imported) from a file that hasn't been voided. So a later report can
-- take a target away or give it back, and voiding a wrong file brings back
-- what was there before it. No report yet means not reported.
create table public.growth_reports (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.imports (id),
  rep_id uuid not null references public.reps (id),
  met boolean not null,
  -- The day it was reported: the file's as_of.
  reported_on date not null,
  created_at timestamptz not null default now(),
  -- One result per rep per file.
  constraint growth_reports_import_rep_key unique (import_id, rep_id)
);

create index growth_reports_rep_id_idx on public.growth_reports (rep_id);

comment on table public.growth_reports is 'Every supplier growth-target report. The latest from a file that isn''t voided counts (see growth_targets).';

create trigger growth_reports_follow_their_import
before insert on public.growth_reports
for each row execute function public.rows_follow_their_import();

-- The growth target that counts for each rep: their latest report from a
-- file that hasn't been voided, by report day and then by the order the
-- files went in. A rep with none isn't here. security_invoker, so it runs
-- with the reader's own rights.
create view public.growth_targets
with (security_invoker = true)
as
select distinct on (g.rep_id)
  g.rep_id,
  g.met,
  g.reported_on,
  g.import_id
from public.growth_reports g
join public.imports i on i.id = g.import_id
where i.voided_at is null
order by g.rep_id, g.reported_on desc, i.seq desc;

comment on view public.growth_targets is 'Per rep, the supplier growth-target result that counts: the latest report from a file that isn''t voided.';

-- Counts -------------------------------------------------------------------------

-- Each rep's count for each kind: the sum of what every file that hasn't
-- been voided added, never below zero. Sessions and the quota top out at
-- one. Every rep is here, with zeros if nothing's come in for them yet.
-- The one place the tally is added up: the public passport_counts view and
-- rep_progress both read it. security_invoker, like the rest.
create view public.rep_counts
with (security_invoker = true)
as
with totals as (
  select
    c.rep_id,
    sum(c.amount) filter (where c.kind = 'in_person_training') as in_person_training,
    sum(c.amount) filter (where c.kind = 'virtual_training') as virtual_training,
    sum(c.amount) filter (where c.kind = 'supplier_fair') as supplier_fair,
    sum(c.amount) filter (where c.kind = 'hub_training') as hub_training,
    sum(c.amount) filter (where c.kind = 'club_express_fall') as club_express_fall,
    sum(c.amount) filter (where c.kind = 'club_express_spring') as club_express_spring,
    sum(c.amount) filter (where c.kind = 'quota') as quota
  from public.contributions c
  join public.imports i on i.id = c.import_id
  where i.voided_at is null
  group by c.rep_id
)
select
  r.id as rep_id,
  greatest(coalesce(t.in_person_training, 0), 0)::int as in_person_training,
  greatest(coalesce(t.virtual_training, 0), 0)::int as virtual_training,
  greatest(coalesce(t.supplier_fair, 0), 0)::int as supplier_fair,
  greatest(coalesce(t.hub_training, 0), 0)::int as hub_training,
  least(greatest(coalesce(t.club_express_fall, 0), 0), 1)::int as club_express_fall,
  least(greatest(coalesce(t.club_express_spring, 0), 0), 1)::int as club_express_spring,
  least(greatest(coalesce(t.quota, 0), 0), 1)::int as quota
from public.reps r
left join totals t on t.rep_id = r.id;

comment on view public.rep_counts is 'Per rep and kind: the sum of contributions from imports that aren''t voided, never below zero; sessions and the quota top out at 1.';

-- Nothing is ever changed or deleted after the fact, by anyone, the
-- database's owner included: a file's rows (its contributions, listings and
-- growth reports) stay exactly as they went in, and no import or rep is
-- ever removed. The grants already keep the API roles out; this holds for
-- the SQL Editor too. A wrong file is voided and a corrected one imported.
create function public.rows_stay_as_they_are()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Rows in % are never changed or deleted. Void the file and import a corrected one.', tg_table_name;
end;
$$;

create trigger contributions_stay_as_they_are before update or delete on public.contributions for each row execute function public.rows_stay_as_they_are();
create trigger growth_reports_stay_as_they_are before update or delete on public.growth_reports for each row execute function public.rows_stay_as_they_are();
create trigger rep_listings_stay_as_they_are before update or delete on public.rep_listings for each row execute function public.rows_stay_as_they_are();
create trigger imports_stay before delete on public.imports for each row execute function public.rows_stay_as_they_are();
create trigger reps_stay before delete on public.reps for each row execute function public.rows_stay_as_they_are();
create trigger contributions_no_truncate before truncate on public.contributions for each statement execute function public.rows_stay_as_they_are();
create trigger growth_reports_no_truncate before truncate on public.growth_reports for each statement execute function public.rows_stay_as_they_are();
create trigger rep_listings_no_truncate before truncate on public.rep_listings for each statement execute function public.rows_stay_as_they_are();
create trigger imports_no_truncate before truncate on public.imports for each statement execute function public.rows_stay_as_they_are();
create trigger reps_no_truncate before truncate on public.reps for each statement execute function public.rows_stay_as_they_are();

-- The functions above only ever run as triggers, so nobody needs to call
-- them directly. Supabase can grant new functions in public to the API
-- roles by default, so take that away.
revoke all on function public.reps_fill_slug(), public.reps_on_update(), public.imports_follow_the_rules(), public.contributions_follow_the_rules(), public.rows_follow_their_import(),
  public.rows_stay_as_they_are()
  from public, anon, authenticated, service_role;
