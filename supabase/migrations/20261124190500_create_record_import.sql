-- record_import: how the import script writes a file, all in one go.
--
-- A file adds reps, updates names and teams, adds a contribution per rep
-- per kind, and records growth-target reports. Doing that as separate
-- requests could stop part way, leaving half a file counted and the rest
-- refused as a repeat. Inside one function it's one transaction: the whole
-- file goes in, or none of it does.
--
-- It takes what scripts/import-passport.js has already read and checked:
--   {
--     "contributor": "fairs-team",         who sent it (a column map name)
--     "file_name": "fairs-december.xlsx",
--     "file_sha256": "…",                  fingerprint of the file's bytes
--     "content_sha256": "…",               fingerprint of what it says
--     "as_of": "2026-12-08",               the day it covers up to
--     "row_count": 12,
--     "reps": [{ "email": "…", "name": "First Last" or null, "team": "POSB" or null }],
--     "contributions": [{ "email": "…", "kind": "supplier_fair", "amount": 2 }],
--     "growth": [{ "email": "…", "met": true }]
--   }
-- and hands back what it wrote. Every rep a contribution or report names
-- must be in "reps"; a rep new to the database must come with a name.
--
-- security invoker: it runs with the caller's own rights, which only the
-- service role has (see below and the lock_down_passport_access migration),
-- so it can't do anything the service role couldn't do directly. It never
-- deletes and never changes a contribution or a report.
--
-- This migration only creates things. Nothing here drops, truncates or
-- deletes.

-- The reps in an import, one row each, tidied the way the reps table
-- stores them: email lowercased and trimmed, a blank name or team as null.
create function public.import_reps(payload jsonb)
returns table (email text, name text, team text)
language sql
immutable
set search_path = ''
as $$
  select distinct on (lower(btrim(x.email)))
    lower(btrim(x.email)),
    nullif(btrim(x.name), ''),
    nullif(btrim(x.team), '')
  from jsonb_to_recordset(coalesce(payload->'reps', '[]'::jsonb)) as x(email text, name text, team text)
  order by lower(btrim(x.email))
$$;

create function public.record_import(payload jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  earlier record;
  new_import uuid;
  file_as_of date := coalesce((payload->>'as_of')::date, (now() at time zone 'America/New_York')::date);
  nameless text;
  missing text;
  reps_added int;
  reps_updated int;
  wanted int;
  written_contributions int;
  written_growth int;
begin
  -- The same file twice would count everything in it twice.
  select i.imported_at, i.contributor into earlier from public.imports i where i.file_sha256 = payload->>'file_sha256';
  if found then
    raise exception 'This file was already imported on % (from %). Nothing was written.', earlier.imported_at, earlier.contributor;
  end if;

  insert into public.imports (contributor, file_name, file_sha256, content_sha256, as_of, row_count)
  values (payload->>'contributor', payload->>'file_name', payload->>'file_sha256', payload->>'content_sha256', file_as_of, coalesce((payload->>'row_count')::int, 0))
  returning id into new_import;

  -- The file's reps, tidied the way the reps table stores them, come from
  -- public.import_reps (below). A rep the database hasn't seen needs a name
  -- to be added.
  select string_agg(i.email, ', ') into nameless
  from public.import_reps(payload) i
  where i.name is null and not exists (select 1 from public.reps r where r.email = i.email);
  if nameless is not null then
    raise exception 'New reps need a name: %. Nothing was written.', nameless;
  end if;

  insert into public.reps (email, name, team)
  select i.email, i.name, i.team
  from public.import_reps(payload) i
  where not exists (select 1 from public.reps r where r.email = i.email);
  get diagnostics reps_added = row_count;

  -- A different name or team in the file replaces the one there; a blank
  -- leaves it alone. The latest file wins.
  update public.reps r
  set name = coalesce(i.name, r.name), team = coalesce(i.team, r.team)
  from public.import_reps(payload) i
  where r.email = i.email
    and ((i.name is not null and i.name <> r.name) or (i.team is not null and i.team is distinct from r.team));
  get diagnostics reps_updated = row_count;

  -- Every contribution and report has to find its rep: one that didn't
  -- would quietly go missing from the tally.
  select string_agg(distinct x.email, ', ') into missing
  from (
    select lower(btrim(c.email)) as email from jsonb_to_recordset(coalesce(payload->'contributions', '[]'::jsonb)) as c(email text)
    union all
    select lower(btrim(g.email)) from jsonb_to_recordset(coalesce(payload->'growth', '[]'::jsonb)) as g(email text)
  ) x
  where not exists (select 1 from public.reps r where r.email = x.email);
  if missing is not null then
    raise exception 'No rep for: %. Nothing was written.', missing;
  end if;

  insert into public.contributions (import_id, rep_id, kind, amount)
  select new_import, r.id, c.kind, c.amount
  from jsonb_to_recordset(coalesce(payload->'contributions', '[]'::jsonb)) as c(email text, kind text, amount int)
  join public.reps r on r.email = lower(btrim(c.email));
  get diagnostics written_contributions = row_count;
  wanted := jsonb_array_length(coalesce(payload->'contributions', '[]'::jsonb));
  if written_contributions <> wanted then
    raise exception 'Only % of % contributions went in. Nothing was written.', written_contributions, wanted;
  end if;

  insert into public.growth_reports (import_id, rep_id, met, reported_on)
  select new_import, r.id, g.met, file_as_of
  from jsonb_to_recordset(coalesce(payload->'growth', '[]'::jsonb)) as g(email text, met boolean)
  join public.reps r on r.email = lower(btrim(g.email));
  get diagnostics written_growth = row_count;
  wanted := jsonb_array_length(coalesce(payload->'growth', '[]'::jsonb));
  if written_growth <> wanted then
    raise exception 'Only % of % growth-target results went in. Nothing was written.', written_growth, wanted;
  end if;

  return jsonb_build_object(
    'import_id', new_import,
    'reps_added', reps_added,
    'reps_updated', reps_updated,
    'contributions', written_contributions,
    'growth_reports', written_growth
  );
end;
$$;

comment on function public.record_import(jsonb) is
  'Writes one import file in one transaction: the import, new and changed reps, contributions and growth reports. Service role only. Never deletes.';

-- Only the service role (the import script) may call it. Supabase can grant
-- new functions in public to the API roles by default, so take that away.
revoke all on function public.record_import(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.import_reps(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.record_import(jsonb), public.import_reps(jsonb) to service_role;
