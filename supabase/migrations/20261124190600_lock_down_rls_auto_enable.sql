-- rls_auto_enable is Supabase's, not the passport's: newer projects come
-- with it, and an event trigger (ensure_rls) calls it after every CREATE
-- TABLE to switch row-level security on for new tables in public. It's
-- security definer, and it's created with EXECUTE for everyone, so the
-- Data API lists it as /rest/v1/rpc/rls_auto_enable and Supabase's own
-- security check warns that anon and authenticated can call it.
--
-- Nobody needs to call it: the event trigger runs it as part of the DDL,
-- and PostgreSQL doesn't check EXECUTE on an event trigger's function when
-- it fires. So taking EXECUTE away from everyone but its owner leaves the
-- automatic row-level security working, for tables made by any role, and
-- takes it out of the API.
--
-- Projects without it (older ones, or a local stack) skip this. It doesn't
-- change the function or the event trigger, only who may call it.
--
-- This migration only revokes. Nothing here drops, truncates or deletes.

do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke all on function public.rls_auto_enable() from public, anon, authenticated, service_role;
  end if;
end;
$$;
