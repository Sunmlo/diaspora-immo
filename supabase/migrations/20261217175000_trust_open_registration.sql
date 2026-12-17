-- Registration opened on 17 December 2026 at the owner's request.
-- Existing clients and write policies use the same zero-delay signal.
create or replace function public.trust_registration_delay() returns integer
language sql stable security invoker set search_path='' as $$
  select 0::integer
$$;
revoke all on function public.trust_registration_delay() from public,anon,authenticated;
grant execute on function public.trust_registration_delay() to anon,authenticated;
