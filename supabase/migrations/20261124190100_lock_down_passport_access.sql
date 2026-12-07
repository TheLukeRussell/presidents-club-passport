-- Who can read what from the browser.
--
-- The passport is public: anyone with the link can see every rep's passport
-- and the standings, without signing in. What they can see is counts, never
-- the details behind them. The site ships Supabase's anon key in public
-- JavaScript, so these rules are the only thing between the internet and the
-- rest of the data. In short:
--   - Anyone (anon, and authenticated in case a session ever turns up): a
--     rep's slug, name and team; which kind of activity each stamp is for;
--     and whether a rep met their growth target. Never an email, an event's
--     name, supplier, place or date, or the day a stamp was earned. The
--     passport_counts view (next migration but one) is built on exactly
--     these columns.
--   - Nobody writes from the browser. There are no insert, update or delete
--     policies, and the privileges to do so are taken away as well, so a
--     missing policy can't be the only safeguard.
--   - The service role (the import script, run from a laptop) bypasses all
--     of this, as it does everywhere in Supabase. Its key never goes in
--     front-end code or a commit.
--
-- This migration only grants, revokes and creates policies. Nothing here
-- drops, truncates or deletes.

alter table public.reps enable row level security;
alter table public.activities enable row level security;
alter table public.stamps enable row level security;
alter table public.growth_targets enable row level security;

-- Older Supabase projects grant the API roles everything on new tables in
-- public; newer ones can grant nothing. Either way, start from nothing and
-- say exactly who gets what:
--   - anon and authenticated: read, and only the columns listed. Asking for
--     any other column (select=* included) is refused outright.
--   - service_role (the attendance importer): read, add and update. No
--     delete or truncate, so even the service role key can't remove a rep,
--     an activity, a stamp or a result through the API.
revoke all on table public.reps, public.activities, public.stamps, public.growth_targets from anon, authenticated, service_role;

grant select (id, slug, name, team) on table public.reps to anon, authenticated;
grant select (id, type) on table public.activities to anon, authenticated;
grant select (rep_id, activity_id) on table public.stamps to anon, authenticated;
grant select (rep_id, met) on table public.growth_targets to anon, authenticated;

grant select, insert, update on table public.reps, public.activities, public.stamps, public.growth_targets to service_role;

-- Row-level security is on, and a role sees no rows unless a policy lets it.
-- Every row is public; the column grants above are what keep the details in.

create policy "Anyone can read reps"
on public.reps
for select
to anon, authenticated
using (true);

create policy "Anyone can read activities"
on public.activities
for select
to anon, authenticated
using (true);

create policy "Anyone can read stamps"
on public.stamps
for select
to anon, authenticated
using (true);

create policy "Anyone can read growth targets"
on public.growth_targets
for select
to anon, authenticated
using (true);
