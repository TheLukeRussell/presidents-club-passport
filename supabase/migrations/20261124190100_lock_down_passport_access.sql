-- Who can read and write what.
--
-- The passport is public: anyone with the link can see every rep's passport
-- and the standings, without signing in. What they can see is counts, never
-- the files or emails behind them. The site ships Supabase's publishable
-- (anon) key in public JavaScript, so these rules are the only thing between
-- the internet and the rest of the data. In short:
--   - Anyone (anon, and authenticated in case a session ever turns up):
--     nothing on these tables, not even a rep's name. The public passport
--     reads the passport_counts view (next migration but one), which hands
--     out counts only.
--   - Nobody writes from the browser. There are no insert, update or delete
--     policies, and the privileges to do so are taken away as well, so a
--     missing policy can't be the only safeguard.
--   - The service role (the import script, run from a laptop) bypasses
--     row-level security, as it does everywhere in Supabase, but only has
--     the privileges granted here: it can read, and void a file. It can't
--     write a single row directly: a file goes in only through
--     public.record_import, which checks the whole file first (its own
--     migration). It can never delete. Its key never goes in front-end code
--     or a commit.
--
-- This migration only turns on row-level security, grants and revokes.
-- Nothing here drops, truncates or deletes.

alter table public.reps enable row level security;
alter table public.imports enable row level security;
alter table public.contributions enable row level security;
alter table public.growth_reports enable row level security;
alter table public.rep_listings enable row level security;

-- Older Supabase projects grant the API roles everything on new tables in
-- public; newer ones can grant nothing. Either way, start from nothing and
-- say exactly who gets what.
revoke all on table public.reps, public.imports, public.contributions, public.growth_reports, public.rep_listings from anon, authenticated, service_role;
revoke all on table public.growth_targets, public.rep_counts, public.rep_details from anon, authenticated, service_role;
-- imports.seq is an identity column, which comes with a sequence, and
-- Supabase's default privileges hand new sequences to the API roles too.
-- Nobody needs it directly (record_import's inserts use it as the owner).
do $$
begin
  execute format('revoke all on sequence %s from anon, authenticated, service_role', pg_get_serial_sequence('public.imports', 'seq'));
end;
$$;

-- The service role (the importer):
--   - Every table and the views that add them up: read.
--   - imports: void one. Voiding is the only change an import can have,
--     and it's one way (imports_follow_the_rules).
--   - Nothing else. No insert anywhere: record_import writes a file's rows
--     with its own rights, so no rule it checks can be skipped by writing a
--     row straight in (a growth report dated years ahead, say, or a number
--     added to an old file). No update to a rep either: a name or team is
--     put right by a file that gives the right one (--update-names), so
--     voiding that file puts it back.
-- No delete or truncate anywhere, so even the service role key can't remove
-- a rep, a file or a number through the API.
grant select on table public.reps, public.imports, public.contributions, public.growth_reports, public.rep_listings to service_role;
grant update (voided_at, void_reason) on table public.imports to service_role;
grant select on table public.growth_targets, public.rep_counts, public.rep_details to service_role;

-- Row-level security is on, and a role sees no rows unless a policy lets it.
-- There are no policies for anon or authenticated on purpose. The service
-- role bypasses row-level security, and posthog_reader gets its own
-- read-only policies in the create_posthog_reader migration.
