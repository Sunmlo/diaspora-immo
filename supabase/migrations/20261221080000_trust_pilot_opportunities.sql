-- Pilot inbox only. No push dispatch, external transport or public directory.
grant insert(required_skill) on public.trust_requests to authenticated;
create index trust_pilot_match_zone on public.trust_requests(kind,country,sector);

create function public.trust_pilot_matches(m public.trust_requests,s public.trust_requests)
returns boolean language sql immutable parallel safe set search_path='' as $$
 select m.kind='mission' and s.kind='service' and s.profile is not null
  and m.owner_id<>s.owner_id and m.country=s.country and m.sector=s.sector
  and coalesce(public.trust_opportunity_city(m.city)=public.trust_opportunity_city(s.city),false)
  and public.trust_skill_matches(m.required_skill,s.profile->>'training',s.details,s.profile->>'tools')
$$;
revoke all on function public.trust_pilot_matches(public.trust_requests,public.trust_requests) from public,anon,authenticated;

-- One internal opportunity per recipient/mission, including duplicate service
-- deposits and reopening. Existing application notifications stay separate.
create unique index trust_pilot_opportunity_unique
 on public.trust_alert_events(recipient,counterpart) where category='opportunity';

create function public.trust_pilot_opportunity_valid(recipient_id uuid,service_id uuid,mission_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from public.trust_requests m join public.trust_requests s on s.id=service_id
   where m.id=mission_id and m.accepting and s.owner_id=recipient_id
    and public.trust_pilot_matches(m,s)
    and not exists(select 1 from public.trust_applications a where a.mission=m.id and a.provider=recipient_id)
 )
$$;
revoke all on function public.trust_pilot_opportunity_valid(uuid,uuid,uuid) from public,anon,authenticated;

create function public.trust_pilot_opportunity_notice() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.kind='mission' and new.accepting then
  if tg_op='UPDATE' and old.accepting then return new; end if;
  insert into public.trust_alert_events(recipient,item,counterpart,category)
   select distinct on (s.owner_id) s.owner_id,s.id,new.id,'opportunity'
    from public.trust_requests s where public.trust_pilot_matches(new,s)
     and not exists(select 1 from public.trust_applications a where a.mission=new.id and a.provider=s.owner_id)
    order by s.owner_id,s.created_at,s.id
   on conflict(recipient,counterpart) where category='opportunity' do nothing;
 elsif new.kind='service' and tg_op='INSERT' and new.profile is not null then
  insert into public.trust_alert_events(recipient,item,counterpart,category)
   select new.owner_id,new.id,m.id,'opportunity'
    from public.trust_requests m where m.accepting and public.trust_pilot_matches(m,new)
     and not exists(select 1 from public.trust_applications a where a.mission=m.id and a.provider=new.owner_id)
   on conflict(recipient,counterpart) where category='opportunity' do nothing;
 end if;
 return new;
end $$;
revoke all on function public.trust_pilot_opportunity_notice() from public,anon,authenticated;
create trigger trust_pilot_opportunity_notice after insert or update of accepting on public.trust_requests
 for each row execute function public.trust_pilot_opportunity_notice();

-- A private historical alert must not expose a closed, non-matching or already
-- applied opportunity; count and list use the same predicate.
create or replace function public.trust_alerts(op text default 'list',target bigint default null,before_id bigint default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid();
 total integer;
 result jsonb;
begin
 if me is null then raise exception 'authentication required'; end if;
 if op='read' then
  update public.trust_alert_events set seen_at=clock_timestamp()
  where recipient=me and id=target and seen_at is null;
 elsif op='read_all' then
  update public.trust_alert_events set seen_at=clock_timestamp()
  where recipient=me and id<=target and seen_at is null;
 elsif op in ('list','count') then
  -- Two transactions can each commit a compatible mission/service after
  -- the other's trigger snapshot, leaving no event. Reconcile only the
  -- authenticated recipient on the next inbox refresh. This is intentionally
  -- internal: no public provider lookup, dedicated push queue or transport.
  insert into public.trust_alert_events(recipient,item,counterpart,category)
   select distinct on (m.id) me,s.id,m.id,'opportunity'
   from public.trust_requests s join public.trust_requests m
     on m.kind='mission' and m.accepting and m.country=s.country and m.sector=s.sector
   where s.owner_id=me and s.kind='service' and s.profile is not null
     and public.trust_pilot_matches(m,s)
     and not exists(select 1 from public.trust_applications a where a.mission=m.id and a.provider=me)
     and not exists(select 1 from public.trust_alert_events e
       where e.recipient=me and e.counterpart=m.id and e.category='opportunity')
   order by m.id,s.created_at,s.id
   on conflict(recipient,counterpart) where category='opportunity' do nothing;
 else raise exception 'unknown operation'; end if;
 select count(*) into total from public.trust_alert_events where recipient=me and seen_at is null
  and (category<>'opportunity' or public.trust_pilot_opportunity_valid(recipient,item,counterpart));
 if op='list' then
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id::text,'item',s.item,'other',s.counterpart,
   'category',s.category,'date',s.sent_at,'read',s.seen_at is not null,
   'sector',s.sector,'city',s.city,'country',s.country) order by s.id desc),'[]'::jsonb) into result
  from (select e.*,r.city,r.sector,r.country from public.trust_alert_events e join public.trust_requests r on e.item=r.id
    where e.recipient=me and (e.category<>'opportunity' or public.trust_pilot_opportunity_valid(e.recipient,e.item,e.counterpart))
    and (before_id is null or e.id<before_id) order by e.id desc limit 20) s;
 end if;
 return jsonb_build_object('total',total,'staff',exists(select 1 from public.trust_staff where account_id=me),'events',result);
end $$;
revoke all on function public.trust_alerts(text,bigint,bigint) from public,anon;
grant execute on function public.trust_alerts(text,bigint,bigint) to authenticated;

-- Reuse the same eligibility predicate at list and application time.
create or replace function public.trust_matches_base(action text, item uuid, other uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid := auth.uid();
 own public.trust_requests%rowtype;
 result jsonb;
begin
 if me is null then raise exception 'authentication required'; end if;
 select * into own from public.trust_requests where id=item and owner_id=me;
 if not found then raise exception 'unavailable'; end if;
 if own.kind='mission' then
  if action in ('open','close') then
   update public.trust_requests set accepting=(action='open') where id=item;
   return 'true';
  elsif action in ('star','unstar') then
   update public.trust_applications set shortlisted=(action='star') where mission=item and service=other;
   if not found then raise exception 'unavailable'; end if;
   return 'true';
  elsif action='list' then
   select jsonb_agg(jsonb_build_object('id',r.id,'profile',r.profile,'details',r.details,'price',r.price,
    'city',r.city,'frequency',r.frequency,'shortlisted',a.shortlisted) order by a.shortlisted desc,a.created_at)
    into result from public.trust_applications a join public.trust_requests r on r.id=a.service where a.mission=item;
   return coalesce(result,'[]');
  end if;
 elsif own.kind='service' and own.profile is not null then
  if action='withdraw' then
   delete from public.trust_applications where mission=other and provider=me and service=item;
   return 'true';
  elsif action='apply' then
   perform 1 from public.trust_requests m where m.id=other and m.kind='mission' and m.accepting
    and public.trust_pilot_matches(m,own) for update;
   if not found then raise exception 'unavailable'; end if;
   insert into public.trust_applications(mission,provider,service) values(other,me,item);
   return 'true';
  elsif action='list' then
   select jsonb_agg(jsonb_build_object('id',m.id,'city',m.city,'price',m.price,'details',m.details,
    'frequency',m.frequency,'required_skill',m.required_skill,'applied',a.service is not null,'shortlisted',a.shortlisted,'accepting',m.accepting)
    order by m.created_at desc) into result from public.trust_requests m
    left join public.trust_applications a on a.mission=m.id and a.provider=me
    where m.kind='mission' and m.owner_id<>me
    and ((m.accepting and a.service is null and public.trust_pilot_matches(m,own)) or a.service=item);
   return coalesce(result,'[]');
  end if;
 end if;
 raise exception 'unavailable';
end $$;
revoke all on function public.trust_matches_base(text,uuid,uuid) from public,anon,authenticated;

