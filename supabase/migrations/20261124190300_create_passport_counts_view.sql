-- passport_counts: what the public passport reads. One row per rep with
-- their slug, name and team, and how many of each kind of stamp they have,
-- plus their supplier growth-target result. Nothing else: no emails, no
-- event names, suppliers, places or dates. The browser works out the rest
-- (minimums met, standings) from these counts in src/lib/rules.ts.
--
-- It's built only on the columns the previous migrations let anyone read,
-- and it's security_invoker, so it runs with the reader's own rights: even
-- if this view were changed to ask for more, an anonymous reader would be
-- refused rather than shown it.
--
-- Every stamp counts. The stamps table refuses one dated after today, so
-- nothing can show up early. Club Express counts both of its sessions; the
-- activities table only allows the two set ones.
--
-- This migration only creates things. Nothing here drops, truncates or
-- deletes.

create view public.passport_counts
with (security_invoker = true)
as
select
  r.slug,
  r.name,
  r.team,
  count(a.id) filter (where a.type = 'in_person_training')::int as in_person_training,
  count(a.id) filter (where a.type = 'virtual_training')::int as virtual_training,
  count(a.id) filter (where a.type = 'supplier_fair')::int as supplier_fair,
  count(a.id) filter (where a.type = 'hub_training')::int as hub_training,
  count(a.id) filter (where a.type = 'club_express')::int as club_express,
  count(a.id) filter (where a.type = 'quota')::int as quota,
  -- True or false once reported; null until then.
  g.met as growth_target_met
from public.reps r
left join public.stamps s on s.rep_id = r.id
left join public.activities a on a.id = s.activity_id
left join public.growth_targets g on g.rep_id = r.id
group by r.id, r.slug, r.name, r.team, g.met;

comment on view public.passport_counts is
  'Public: per rep, slug, name, team, a count of each kind of stamp, and the growth-target result (null until reported). No emails, event details or dates.';

revoke all on table public.passport_counts from anon, authenticated, service_role;
grant select on table public.passport_counts to anon, authenticated, service_role;
