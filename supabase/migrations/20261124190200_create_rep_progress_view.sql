-- rep_progress: one row per rep with their count for each kind of stamp, the
-- minimum it needs, whether it's met, and how far they are overall. It's
-- here for PostHog dashboards and the service role, not the browser. The
-- passport works its numbers out in the browser (src/lib/rules.ts) from
-- passport_counts, so the two follow the same rules:
--   - Only stamps dated today or earlier count. "Today" is Eastern time,
--     where the program is run from. (The stamps table refuses a stamp dated
--     after today anyway; this keeps the view right on its own.)
--   - Trainings count toward the four only when they're in person. Virtual
--     ones are listed but have no minimum.
--   - Club Express needs both sessions, and only the two set sessions count:
--     Club Express Fall on 2026-10-14 and Club Express Spring on 2027-06-17,
--     the same pairs as CLUB_EXPRESS in src/config.ts. A stamp is unique per
--     rep and activity, so two of them means both.
--   - The supplier growth target counts when its latest report says met.
--     Not reported yet counts as not met.
--   - The minimums below mirror MINIMUMS in src/config.ts. Change both
--     together, and the Club Express sessions with CLUB_EXPRESS.
--
-- security_invoker means the view runs with the rights of whoever queries
-- it, so the grants and row-level security on the tables still apply:
-- posthog_reader sees what its own policies allow. Without it, a view runs
-- as its owner and would show the stamp dates to anyone who could reach it.
--
-- This migration only creates things. Nothing here drops, truncates or
-- deletes.

create view public.rep_progress
with (security_invoker = true)
as
with today as (
  select (now() at time zone 'America/New_York')::date as as_of
),
counts as (
  select
    s.rep_id,
    count(*) filter (where a.type = 'in_person_training') as in_person_training,
    count(*) filter (where a.type = 'virtual_training') as virtual_training,
    count(*) filter (where a.type = 'supplier_fair') as supplier_fair,
    count(*) filter (where a.type = 'hub_training') as hub_training,
    count(*) filter (
      where a.type = 'club_express'
        and (a.title, a.event_date) in (('Club Express Fall', date '2026-10-14'), ('Club Express Spring', date '2027-06-17'))
    ) as club_express,
    count(*) filter (where a.type = 'quota') as quota
  from public.stamps s
  join public.activities a on a.id = s.activity_id
  where s.earned_at <= (select as_of from today)
  group by s.rep_id
),
progress as (
  select
    r.id as rep_id,
    r.team,
    coalesce(c.in_person_training, 0)::int as in_person_training_count,
    coalesce(c.virtual_training, 0)::int as virtual_training_count,
    coalesce(c.supplier_fair, 0)::int as supplier_fair_count,
    coalesce(c.hub_training, 0)::int as hub_training_count,
    coalesce(c.club_express, 0)::int as club_express_count,
    coalesce(c.quota, 0)::int as quota_count,
    -- Null until a report comes in.
    g.met as growth_target_reported_met
  from public.reps r
  left join counts c on c.rep_id = r.id
  left join public.growth_targets g on g.rep_id = r.id
),
checked as (
  select
    p.*,
    p.in_person_training_count >= 4 as in_person_training_met,
    p.supplier_fair_count >= 2 as supplier_fair_met,
    p.hub_training_count >= 2 as hub_training_met,
    p.club_express_count >= 2 as club_express_met,
    p.quota_count >= 1 as quota_met,
    coalesce(p.growth_target_reported_met, false) as growth_target_met
  from progress p
)
select
  c.rep_id,
  c.team,
  c.in_person_training_count,
  4 as in_person_training_minimum,
  c.in_person_training_met,
  c.virtual_training_count,
  c.supplier_fair_count,
  2 as supplier_fair_minimum,
  c.supplier_fair_met,
  c.hub_training_count,
  2 as hub_training_minimum,
  c.hub_training_met,
  c.club_express_count,
  2 as club_express_minimum,
  c.club_express_met,
  c.quota_count,
  1 as quota_minimum,
  c.quota_met,
  c.growth_target_reported_met is not null as growth_target_reported,
  c.growth_target_met,
  m.minimums_met,
  6 as minimums_total,
  round(m.minimums_met * 100.0 / 6)::int as completion_percent,
  m.minimums_met = 6 as qualified,
  (select as_of from today) as as_of
from checked c
cross join lateral (
  select (
    c.in_person_training_met::int + c.supplier_fair_met::int + c.hub_training_met::int
    + c.club_express_met::int + c.quota_met::int + c.growth_target_met::int
  ) as minimums_met
) m;

comment on view public.rep_progress is
  'Per rep: count for each stamp type vs its minimum, the growth target, minimums met (0-6), completion_percent and qualified. Counts stamps dated today (US Eastern) or earlier.';

-- Not for the browser: it reads stamp dates, which anon can't. The public
-- passport reads passport_counts instead. The service role may read it, and
-- posthog_reader gets it in its own migration.
revoke all on table public.rep_progress from anon, authenticated, service_role;
grant select on table public.rep_progress to service_role;
