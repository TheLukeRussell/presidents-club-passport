-- passport_counts: what the public passport reads. One row per rep with
-- their slug, name and team, and how many of each kind of stamp they have,
-- plus their supplier growth-target result. Nothing else: no emails, no
-- event names, suppliers, places or dates. The browser works out the rest
-- (minimums met, standings) from these counts in src/lib/rules.ts.
--
-- Why a function under the view: anon and authenticated can't read the
-- tables at all (see the lock_down_passport_access migration). Even reading
-- only which activity each stamp is for would say which reps were at the
-- same event. So the counting runs inside a security definer function,
-- which runs as the tables' owner, and only its column list ever leaves it.
-- The function lives in passport_internal, a schema the Data API doesn't
-- serve, so nobody can call it directly. The view in public is how the
-- browser asks for it.
--
-- Every stamp counts. The stamps table refuses one dated after today, so
-- nothing can show up early. Club Express counts both of its sessions; the
-- activities table only allows the two set ones.
--
-- This migration only creates things. Nothing here drops, truncates or
-- deletes.

create schema if not exists passport_internal;
comment on schema passport_internal is 'Functions behind the public passport views. Not exposed to the Data API.';
revoke all on schema passport_internal from public;
-- Usage lets a role reach the function the view calls, and nothing else:
-- it's the only thing in this schema anyone is granted.
grant usage on schema passport_internal to anon, authenticated, service_role;

-- search_path is empty so the function can't be tricked into using someone
-- else's table or operator; every name in it is schema-qualified. stable,
-- because it only reads.
create function passport_internal.passport_counts()
returns table (
  slug text,
  name text,
  team text,
  in_person_training int,
  virtual_training int,
  supplier_fair int,
  hub_training int,
  club_express int,
  club_express_fall int,
  quota int,
  growth_target_met boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    r.slug,
    r.name,
    r.team,
    (count(a.id) filter (where a.type = 'in_person_training'))::int,
    (count(a.id) filter (where a.type = 'virtual_training'))::int,
    (count(a.id) filter (where a.type = 'supplier_fair'))::int,
    (count(a.id) filter (where a.type = 'hub_training'))::int,
    (count(a.id) filter (where a.type = 'club_express'))::int,
    -- Which of the two Club Express sessions a stamp is for matters on the
    -- Spring day itself: a count of one could be Fall (Spring still to
    -- come, so still on track) or Spring (Fall missed, so out of reach).
    -- This says how many are for Fall; the rest are Spring. Both sessions
    -- are set, program-wide events, so it says no more than the passport's
    -- own on-track or out-of-reach line already does.
    (count(a.id) filter (where a.type = 'club_express' and a.title = 'Club Express Fall'))::int,
    (count(a.id) filter (where a.type = 'quota'))::int,
    -- True or false once reported; null until then.
    g.met
  from public.reps r
  left join public.stamps s on s.rep_id = r.id
  left join public.activities a on a.id = s.activity_id
  left join public.growth_targets g on g.rep_id = r.id
  group by r.id, r.slug, r.name, r.team, g.met
$$;

revoke all on function passport_internal.passport_counts() from public, anon, authenticated, service_role;
grant execute on function passport_internal.passport_counts() to anon, authenticated, service_role;

-- The view itself is security_invoker, so it runs with the reader's own
-- rights: all it can do is call the function above, which anon may.
create view public.passport_counts
with (security_invoker = true)
as
select
  slug,
  name,
  team,
  in_person_training,
  virtual_training,
  supplier_fair,
  hub_training,
  club_express,
  club_express_fall,
  quota,
  growth_target_met
from passport_internal.passport_counts();

comment on view public.passport_counts is
  'Public: per rep, slug, name, team, a count of each kind of stamp (and how many Club Express stamps are for Fall), and the growth-target result (null until reported). No emails, event details or dates.';

revoke all on table public.passport_counts from anon, authenticated, service_role;
grant select on table public.passport_counts to anon, authenticated, service_role;
