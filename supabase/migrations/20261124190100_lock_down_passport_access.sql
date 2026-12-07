-- Who can read what from the browser.
--
-- The passport is public: anyone with the link can see every rep's passport
-- and the standings, without signing in. What they can see is counts, never
-- the details behind them. The site ships Supabase's anon key in public
-- JavaScript, so these rules are the only thing between the internet and the
-- rest of the data. In short:
--   - Anyone (anon, and authenticated in case a session ever turns up):
--     nothing on these tables, not even a rep's name. The public passport
--     reads the passport_counts view (next migration but one), which hands
--     out counts only. Reading stamps directly, even with every detail held
--     back, would still say which reps were at the same event, so the
--     tables stay shut and only the counts leave.
--   - Nobody writes from the browser. There are no insert, update or delete
--     policies, and the privileges to do so are taken away as well, so a
--     missing policy can't be the only safeguard.
--   - The service role (the import script, run from a laptop) bypasses all
--     of this, as it does everywhere in Supabase. Its key never goes in
--     front-end code or a commit.
--
-- This migration only turns on row-level security, grants and revokes.
-- Nothing here drops, truncates or deletes.

alter table public.reps enable row level security;
alter table public.activities enable row level security;
alter table public.stamps enable row level security;
alter table public.growth_targets enable row level security;

-- Older Supabase projects grant the API roles everything on new tables in
-- public; newer ones can grant nothing. Either way, start from nothing and
-- say exactly who gets what:
--   - anon and authenticated: nothing. Row-level security is on and no
--     policy names them either, so they're refused twice over.
--   - service_role (the attendance importer): read, add and update. No
--     delete or truncate, so even the service role key can't remove a rep,
--     an activity, a stamp or a result through the API.
revoke all on table public.reps, public.activities, public.stamps, public.growth_targets from anon, authenticated, service_role;

grant select, insert, update on table public.reps, public.activities, public.stamps, public.growth_targets to service_role;

-- Row-level security is on, and a role sees no rows unless a policy lets it.
-- There are no policies for anon or authenticated on purpose. The service
-- role bypasses row-level security, and posthog_reader gets its own
-- read-only policies in the create_posthog_reader migration.
