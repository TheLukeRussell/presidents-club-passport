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
--     the privileges granted here: it can add, and change only what's meant
--     to change. It can never delete. Its key never goes in front-end code
--     or a commit.
--
-- This migration only turns on row-level security, grants and revokes.
-- Nothing here drops, truncates or deletes.

alter table public.reps enable row level security;
alter table public.imports enable row level security;
alter table public.contributions enable row level security;
alter table public.growth_reports enable row level security;

-- Older Supabase projects grant the API roles everything on new tables in
-- public; newer ones can grant nothing. Either way, start from nothing and
-- say exactly who gets what.
revoke all on table public.reps, public.imports, public.contributions, public.growth_reports from anon, authenticated, service_role;
revoke all on table public.growth_targets, public.rep_counts from anon, authenticated, service_role;

-- The service role (the importer):
--   - reps: read, add, and update a name, team or company. The slug is a
--     rep's public address, so the database keeps it put (reps_on_update).
--   - imports: read, add, and void one. Voiding is the only change an
--     import can have, and it's one way (imports_follow_the_rules).
--   - contributions and growth_reports: read and add. They're a ledger: a
--     wrong number is corrected by a later file, or its whole file voided.
--   - The two views that add the ledger up: read.
-- No delete or truncate anywhere, so even the service role key can't remove
-- a rep, a file or a number through the API.
grant select, insert on table public.reps to service_role;
grant update (name, team, company) on table public.reps to service_role;
grant select, insert on table public.imports to service_role;
grant update (voided_at, void_reason) on table public.imports to service_role;
grant select, insert on table public.contributions, public.growth_reports to service_role;
grant select on table public.growth_targets, public.rep_counts to service_role;

-- Row-level security is on, and a role sees no rows unless a policy lets it.
-- There are no policies for anon or authenticated on purpose. The service
-- role bypasses row-level security, and posthog_reader gets its own
-- read-only policies in the create_posthog_reader migration.
