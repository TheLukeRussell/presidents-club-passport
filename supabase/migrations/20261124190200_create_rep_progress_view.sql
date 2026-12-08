-- rep_progress: one row per rep on the passport (listed by a file that isn't
-- voided, see rep_details) with their current team, their count for each
-- kind of activity, the minimum it needs, whether it's met, and how far they
-- are overall. It's
-- here for PostHog dashboards and the service role, not the browser. The
-- passport works its numbers out in the browser (src/lib/rules.ts) from
-- passport_counts, so the two follow the same rules:
--   - Counts are the tally in rep_counts: what every file that hasn't been
--     voided added, never below zero. A file can't be dated after today, so
--     nothing counts early.
--   - Trainings count toward the four only when they're in person. Virtual
--     ones are listed but have no minimum.
--   - Club Express needs both sessions, Spring and Fall.
--   - The supplier growth target counts when its latest report says met.
--     Not reported yet counts as not met.
--   - The minimums below mirror MINIMUMS in src/config.ts. Change both
--     together.
--
-- security_invoker means the view runs with the rights of whoever queries
-- it, so the grants and row-level security on the tables still apply:
-- posthog_reader sees what its own policies allow.
--
-- This migration only creates things. Nothing here drops, truncates or
-- deletes.

create view public.rep_progress
with (security_invoker = true)
as
with progress as (
  select
    r.rep_id,
    r.team,
    c.in_person_training as in_person_training_count,
    c.virtual_training as virtual_training_count,
    c.supplier_fair as supplier_fair_count,
    c.hub_training as hub_training_count,
    (c.club_express_fall + c.club_express_spring) as club_express_count,
    c.quota as quota_count,
    -- Null until a report comes in.
    g.met as growth_target_reported_met
  from public.rep_details r
  join public.rep_counts c on c.rep_id = r.rep_id
  left join public.growth_targets g on g.rep_id = r.rep_id
  where r.listed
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
  (now() at time zone 'America/New_York')::date as as_of
from checked c
cross join lateral (
  select (
    c.in_person_training_met::int + c.supplier_fair_met::int + c.hub_training_met::int
    + c.club_express_met::int + c.quota_met::int + c.growth_target_met::int
  ) as minimums_met
) m;

comment on view public.rep_progress is
  'Per rep: count for each kind vs its minimum, the growth target, minimums met (0-6), completion_percent and qualified, from the tally of imports that aren''t voided.';

-- Not for the browser. The public passport reads passport_counts instead.
-- The service role may read it, and posthog_reader gets it in its own
-- migration.
revoke all on table public.rep_progress from anon, authenticated, service_role;
grant select on table public.rep_progress to service_role;
