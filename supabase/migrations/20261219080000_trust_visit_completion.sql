-- A recurring assignment may be delivered only when every reservation is documented
-- or has been cancelled through the agenda. A missed appointment can be documented
-- as such. Booking and visit recording acquire the same application row lock.
create function public.trust_visit_completion_guard() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 if new.phase in ('delivered','done') and old.phase is distinct from new.phase and exists(
  select 1 from public.trust_requests m
  join public.trust_slots s on s.booked_for=m.id and s.service=old.service
  where m.id=old.mission and m.frequency in ('Récurrente','Longue durée')
   and not exists(select 1 from public.trust_visit_notes n where n.reservation=s.reservation
    and n.mission=old.mission and n.provider=old.provider)
 ) then raise exception 'open visits'; end if;
 return new;
end $$;
revoke all on function public.trust_visit_completion_guard() from public,anon,authenticated;
create trigger trust_visit_completion before update of phase on public.trust_applications
for each row execute function public.trust_visit_completion_guard();
