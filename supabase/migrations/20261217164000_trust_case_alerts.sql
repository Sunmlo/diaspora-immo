-- No copies of private evidence, moderator notes or complaint text in notifications.
create function public.trust_case_alerts() returns trigger language plpgsql security definer
set search_path='' as $$
declare
 pair record;
begin
 if tg_table_name='trust_check_cases' then
  insert into public.trust_alert_events(recipient,item,category)
   select r.owner_id,new.service,'check' from public.trust_requests r where r.id=new.service;
 else
  select c.provider,c.mission,a.service,r.owner_id into pair
  from public.trust_dispute_cases c join public.trust_applications a using(mission,provider)
   join public.trust_requests r on c.mission=r.id where c.id=new.case_id;
  if new.author_id<>pair.provider then
   insert into public.trust_alert_events(recipient,item,counterpart,category)
    values(pair.provider,pair.service,pair.mission,'dispute');
  end if;
  if new.author_id<>pair.owner_id then
   insert into public.trust_alert_events(recipient,item,counterpart,category)
    values(pair.owner_id,pair.mission,pair.service,'dispute');
  end if;
 end if;
 return new;
end $$;
revoke all on function public.trust_case_alerts() from public,anon,authenticated;
create trigger trust_decision_alert after update of stage on public.trust_check_cases
for each row when (new.stage is distinct from old.stage) execute function public.trust_case_alerts();
create trigger trust_mediation_alert after insert on public.trust_dispute_entries
for each row execute function public.trust_case_alerts();
