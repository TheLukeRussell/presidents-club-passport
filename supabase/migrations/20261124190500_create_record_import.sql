-- record_import: how a file gets into the database, all in one go.
--
-- A file adds reps, lists the reps it covers (with any new name or team),
-- adds a contribution per rep per kind, and records growth-target reports.
-- Doing that as separate requests could stop part way, leaving half a file
-- counted and the rest refused as a repeat. Inside one function it's one
-- transaction: the whole file goes in, or none of it does.
--
-- It takes what scripts/import-passport.js has already read and checked:
--   {
--     "contributor": "fairs-team",         who sent it (a column map name)
--     "file_name": "fairs-december.xlsx",
--     "file_sha256": "…",                  fingerprint of the file's bytes
--     "content_sha256": "…",               fingerprint of what it says
--     "as_of": "2027-03-31",               the day it covers up to
--     "row_count": 12,
--     "reps": [{ "email": "…", "name": "First Last" or null, "team": "POSB" or null }],
--     "contributions": [{ "email": "…", "kind": "supplier_fair", "amount": 2 }],
--     "growth": [{ "email": "…", "met": true }]
--   }
-- and hands back what it wrote. Every rep a contribution or report names
-- must be in "reps", since the listing is what keeps a rep on the passport
-- and what voiding the file takes away. A rep new to the database must come
-- with a name. A name or team of null leaves the current one alone.
--
-- security definer: it runs with its owner's rights, not the caller's. That
-- is the point: the service role can't insert a row anywhere itself (see
-- the lock_down_passport_access migration), so every row that reaches the
-- tables has been through the checks here and the triggers on the tables.
-- Only the service role may call it. search_path is empty and every name is
-- schema-qualified, so a caller can't swap in their own tables. It never
-- deletes, and never changes a rep, a contribution or a report.
--
-- This migration only creates things. Nothing here drops, truncates or
-- deletes.

-- Leading and trailing whitespace off: tabs and line breaks, and the
-- Unicode kinds (a no-break space, a zero-width space, a byte-order mark),
-- the same set the tables' checks use.
create function public.import_tidy(value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(regexp_replace(value, '^[[:space:]\u0085\u00a0\u1680\u180e\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]+|[[:space:]\u0085\u00a0\u1680\u180e\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]+$', '', 'g'), '')
$$;

-- The reps in an import, one row each, tidied the way the reps table
-- stores them: email lowercased with no whitespace around it, a blank name
-- or team as null.
create function public.import_reps(payload jsonb)
returns table (email text, name text, team text)
language sql
immutable
set search_path = ''
as $$
  select distinct on (lower(public.import_tidy(x.email)))
    lower(public.import_tidy(x.email)),
    public.import_tidy(x.name),
    public.import_tidy(x.team)
  from jsonb_to_recordset(coalesce(payload->'reps', '[]'::jsonb)) as x(email text, name text, team text)
  order by lower(public.import_tidy(x.email))
$$;

create function public.record_import(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  earlier record;
  new_import uuid;
  file_as_of date := coalesce((payload->>'as_of')::date, (now() at time zone 'America/New_York')::date);
  nameless text;
  unlisted text;
  mistyped text;
  twice text;
  reps_added int;
  reps_updated int;
  wanted int;
  written_contributions int;
  written_growth int;
  broken text;
begin
  -- The same file twice would count everything in it twice.
  select i.imported_at, i.contributor into earlier from public.imports i where i.file_sha256 = payload->>'file_sha256';
  if found then
    raise exception 'This file was already imported on % (from %). Nothing was written.', earlier.imported_at, earlier.contributor;
  end if;

  insert into public.imports (contributor, file_name, file_sha256, content_sha256, as_of, row_count)
  values (payload->>'contributor', payload->>'file_name', payload->>'file_sha256', payload->>'content_sha256', file_as_of, coalesce((payload->>'row_count')::int, 0))
  returning id into new_import;

  -- Emails, names and teams have to be text. A number or a list where a
  -- name should be is a mistake upstream, not something to store as text.
  select string_agg(distinct coalesce(x->>'email', '(no email)'), ', ') into mistyped
  from jsonb_array_elements(coalesce(payload->'reps', '[]'::jsonb)) x
  where jsonb_typeof(x->'email') not in ('string', 'null') or jsonb_typeof(x->'name') not in ('string', 'null') or jsonb_typeof(x->'team') not in ('string', 'null');
  if mistyped is not null then
    raise exception 'Emails, names and teams have to be text: %. Nothing was written.', mistyped;
  end if;

  -- A rep listed twice has to say the same both times, or which one counts
  -- would be down to chance.
  select string_agg(d.email, ', ') into twice
  from (
    select lower(public.import_tidy(x.email)) as email
    from jsonb_to_recordset(coalesce(payload->'reps', '[]'::jsonb)) as x(email text, name text, team text)
    group by 1
    having count(distinct row(public.import_tidy(x.name), public.import_tidy(x.team))) > 1
  ) d;
  if twice is not null then
    raise exception 'The file lists these reps more than once, with different names or teams: %. Nothing was written.', twice;
  end if;

  -- Every number and result has to be for a rep the file lists. One that
  -- isn't would count, but voiding the file couldn't take its rep away.
  select string_agg(distinct coalesce(x.email, '(no email)'), ', ') into unlisted
  from (
    select lower(public.import_tidy(c.email)) as email from jsonb_to_recordset(coalesce(payload->'contributions', '[]'::jsonb)) as c(email text)
    union all
    select lower(public.import_tidy(g.email)) from jsonb_to_recordset(coalesce(payload->'growth', '[]'::jsonb)) as g(email text)
  ) x
  where x.email is null or not exists (select 1 from public.import_reps(payload) i where i.email = x.email);
  if unlisted is not null then
    raise exception 'Numbers for reps the file doesn''t list: %. Nothing was written.', unlisted;
  end if;

  -- A rep the database hasn't seen needs a name to be added.
  select string_agg(i.email, ', ') into nameless
  from public.import_reps(payload) i
  where i.name is null and not exists (select 1 from public.reps r where r.email = i.email);
  if nameless is not null then
    raise exception 'New reps need a name: %. Nothing was written.', nameless;
  end if;

  -- Reps whose name or team this file changes from what the passport shows
  -- now, counted before the file's own listings go in.
  select count(*) into reps_updated
  from public.import_reps(payload) i
  join public.reps r on r.email = i.email
  join public.rep_details d on d.rep_id = r.id
  where (i.name is not null and i.name <> d.name) or (i.team is not null and i.team is distinct from d.team);

  insert into public.reps (email, name, team)
  select i.email, i.name, i.team
  from public.import_reps(payload) i
  where not exists (select 1 from public.reps r where r.email = i.email);
  get diagnostics reps_added = row_count;

  -- One listing per rep in the file, with the name and team it gave (null
  -- where it left them alone). The current name and team, and who is on the
  -- passport at all, come from these (see rep_details).
  insert into public.rep_listings (import_id, rep_id, name, team)
  select new_import, r.id, i.name, i.team
  from public.import_reps(payload) i
  join public.reps r on r.email = i.email;

  insert into public.contributions (import_id, rep_id, kind, amount)
  select new_import, r.id, c.kind, c.amount
  from jsonb_to_recordset(coalesce(payload->'contributions', '[]'::jsonb)) as c(email text, kind text, amount int)
  join public.reps r on r.email = lower(public.import_tidy(c.email));
  get diagnostics written_contributions = row_count;
  wanted := jsonb_array_length(coalesce(payload->'contributions', '[]'::jsonb));
  if written_contributions <> wanted then
    raise exception 'Only % of % contributions went in. Nothing was written.', written_contributions, wanted;
  end if;

  -- The report's day is the file's as_of (the trigger on growth_reports
  -- sees to that whatever is passed here).
  insert into public.growth_reports (import_id, rep_id, met, reported_on)
  select new_import, r.id, g.met, file_as_of
  from jsonb_to_recordset(coalesce(payload->'growth', '[]'::jsonb)) as g(email text, met boolean)
  join public.reps r on r.email = lower(public.import_tidy(g.email));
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
exception
  -- Two runs at the same moment: the same file, or two files adding the same
  -- new rep, or two new reps with the same name (the same passport address).
  -- The second one stops with nothing written either way; say so in words.
  -- Any other clash (the same rep and kind twice in one file, say) keeps
  -- its own message.
  when unique_violation then
    get stacked diagnostics broken = constraint_name;
    if broken = 'imports_file_sha256_key' then
      raise exception 'Another run imported this same file a moment ago. Nothing was written.';
    elsif broken = 'reps_email_key' then
      raise exception 'Another import added one of these reps at the same moment. Nothing was written; run it again.';
    elsif broken = 'reps_slug_key' then
      raise exception 'Another import added a rep with the same name at the same moment. Nothing was written; run it again.';
    end if;
    raise;
end;
$$;

comment on function public.record_import(jsonb) is
  'Writes one import file in one transaction: the import, new reps, a listing per rep, contributions and growth reports. Runs as its owner; service role only. Never deletes or changes a row.';

-- Only the service role (the import script) may call record_import. The two
-- helpers only run inside it, as its owner, so nobody else needs them.
-- Supabase can grant new functions in public to the API roles by default,
-- so take that away.
revoke all on function public.record_import(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.import_reps(jsonb), public.import_tidy(text) from public, anon, authenticated, service_role;
grant execute on function public.record_import(jsonb) to service_role;
