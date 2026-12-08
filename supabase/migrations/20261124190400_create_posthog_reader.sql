-- posthog_reader: the Postgres login PostHog uses to read the passport data
-- as a data warehouse source, for dashboards.
--
-- In PostHog, add a Postgres source with schema "posthog" and user
-- posthog_reader. That schema holds six views with the passport's own names:
-- reps, imports, contributions, growth_reports, growth_targets and
-- rep_progress. reps is each rep as the passport shows them now (current
-- name and team, and whether they're listed at all), with no email. imports
-- has no file name, fingerprints or void reason (free text someone typed).
-- The rest have the same columns as the real ones.
--
-- What posthog_reader can do: SELECT, on those views and on the same columns
-- of the real tables underneath them. Never reps.email, an import's file
-- name, fingerprints or void reason, never a write, and nothing outside the
-- passport tables. The grants are what stop writes; its
-- sessions are also read-only by default, as a setting the role could change
-- for itself, so treat that as a seatbelt rather than the lock.
--
-- Why a schema of views: PostHog's Postgres sync reads each table with
-- SELECT *. On the real reps table that would fail, because email is held
-- back. The posthog.reps view never had the column, so SELECT * works and
-- can't leak it.
--
-- No password is set here, because this repo is public: nobody can log in as
-- it until you set one by hand. See "Link Supabase in PostHog" in the README.
--
-- This migration only creates things and grants. Nothing here drops,
-- truncates or deletes.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'posthog_reader') then
    create role posthog_reader
      login
      nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls
      connection limit 5;
  end if;
end;
$$;

comment on role posthog_reader is 'Read-only login for PostHog''s Postgres source: SELECT on the views in schema posthog (no rep emails).';

-- Read-only by default and a one-minute limit on any query. The role can
-- change these session settings itself; the SELECT-only grants below are what
-- actually keep it from writing.
alter role posthog_reader set default_transaction_read_only = on;
alter role posthog_reader set statement_timeout = '60s';

-- The real tables ----------------------------------------------------------------
-- Every column the views below show, and the ones rep_counts, rep_details
-- and growth_targets need to add the tally up. Never reps.email, an
-- import's file name, fingerprints or void reason. Row-level security stays on, and a role
-- that doesn't bypass it sees no rows unless a policy names it, so each table
-- gets one that lets posthog_reader read every row.

grant usage on schema public to posthog_reader;
grant select (id, slug, name, team, company, created_at, updated_at) on table public.reps to posthog_reader;
grant select (id, contributor, as_of, row_count, imported_at, seq, voided_at) on table public.imports to posthog_reader;
grant select on table public.contributions, public.growth_reports, public.rep_listings to posthog_reader;
grant select on table public.rep_counts, public.rep_details, public.growth_targets, public.rep_progress to posthog_reader;

create policy "PostHog can read all reps"
on public.reps
for select
to posthog_reader
using (true);

create policy "PostHog can read all imports"
on public.imports
for select
to posthog_reader
using (true);

create policy "PostHog can read all contributions"
on public.contributions
for select
to posthog_reader
using (true);

create policy "PostHog can read all growth reports"
on public.growth_reports
for select
to posthog_reader
using (true);

create policy "PostHog can read all rep listings"
on public.rep_listings
for select
to posthog_reader
using (true);

-- The posthog schema ----------------------------------------------------------------
-- security_invoker, like rep_progress: each view runs with the rights of
-- whoever reads it, so the grants and policies above are the whole story.
-- Anyone else who somehow reached these views would still only see what
-- they can see already. Each view names its columns rather than using *, so
-- a column added to a table later doesn't reach PostHog until someone adds
-- it here on purpose.

create schema if not exists posthog;
comment on schema posthog is 'Views of the passport tables for PostHog''s Postgres source. Not exposed to the Data API.';
revoke all on schema posthog from public, anon, authenticated, service_role;

-- Each rep as the passport shows them now. listed is false for a rep whose
-- only files were voided: they're off the passport, so dashboards should
-- leave them out too (rep_progress already does).
create view posthog.reps
with (security_invoker = true)
as
select rep_id as id, slug, name, team, listed, created_at
from public.rep_details;

-- Each file: who sent it, the day it covers up to, and whether it was
-- voided. With contributions, that gives progress over the year.
create view posthog.imports
with (security_invoker = true)
as
select id, contributor, as_of, row_count, imported_at, seq, voided_at
from public.imports;

create view posthog.contributions
with (security_invoker = true)
as
select id, import_id, rep_id, kind, amount, created_at
from public.contributions;

create view posthog.growth_reports
with (security_invoker = true)
as
select id, import_id, rep_id, met, reported_on, created_at
from public.growth_reports;

create view posthog.growth_targets
with (security_invoker = true)
as
select rep_id, met, reported_on, import_id
from public.growth_targets;

create view posthog.rep_progress
with (security_invoker = true)
as
select
  rep_id, team,
  in_person_training_count, in_person_training_minimum, in_person_training_met,
  virtual_training_count,
  supplier_fair_count, supplier_fair_minimum, supplier_fair_met,
  hub_training_count, hub_training_minimum, hub_training_met,
  club_express_count, club_express_minimum, club_express_met,
  quota_count, quota_minimum, quota_met,
  growth_target_reported, growth_target_met,
  minimums_met, minimums_total, completion_percent, qualified, as_of
from public.rep_progress;

comment on view posthog.reps is 'Each rep as the passport shows them now (public.rep_details): current name and team, and listed. No email.';
comment on view posthog.imports is 'public.imports without the file name, fingerprints or void reason.';
comment on view posthog.contributions is 'public.contributions, as is. Count only rows whose import isn''t voided.';
comment on view posthog.growth_reports is 'public.growth_reports, as is: every report.';
comment on view posthog.growth_targets is 'public.growth_targets, as is: the result that counts, per rep.';
comment on view posthog.rep_progress is 'public.rep_progress, as is.';

revoke all on table posthog.reps, posthog.imports, posthog.contributions, posthog.growth_reports, posthog.growth_targets, posthog.rep_progress from public, anon, authenticated, service_role;
grant usage on schema posthog to posthog_reader;
grant select on table posthog.reps, posthog.imports, posthog.contributions, posthog.growth_reports, posthog.growth_targets, posthog.rep_progress to posthog_reader;
