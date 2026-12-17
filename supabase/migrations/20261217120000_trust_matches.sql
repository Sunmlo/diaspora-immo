alter table public.trust_requests add column profile jsonb,
 add column accepting boolean not null default false,
 add constraint trust_profile_size check (profile is null or (kind='service' and jsonb_typeof(profile)='object' and length(profile::text)<=3500));
grant insert(profile) on public.trust_requests to authenticated;

create table public.trust_applications(
 mission uuid references public.trust_requests on delete cascade,
 provider uuid references auth.users on delete cascade,
 service uuid not null references public.trust_requests on delete cascade,
 shortlisted boolean not null default false,
 created_at timestamptz not null default now(),
 primary key(mission,provider)
);
alter table public.trust_applications enable row level security;
revoke all on public.trust_applications from public, anon, authenticated;
create index trust_person on public.trust_applications(provider,service);

-- The client explicitly opens a mission. Only matching service owners can see it.
-- Return only the fields needed for each view. Never return account IDs.
create function public.trust_matches(action text, item uuid, other uuid default null)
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
    and m.owner_id<>me and m.country=own.country and m.sector=own.sector for update;
   if not found then raise exception 'unavailable'; end if;
   insert into public.trust_applications(mission,provider,service) values(other,me,item);
   return 'true';
  elsif action='list' then
   select jsonb_agg(jsonb_build_object('id',m.id,'city',m.city,'price',m.price,'details',m.details,
    'frequency',m.frequency,'applied',a.service is not null,'shortlisted',a.shortlisted,'accepting',m.accepting)
    order by m.created_at desc) into result from public.trust_requests m
    left join public.trust_applications a on a.mission=m.id and a.provider=me
    where m.kind='mission' and m.owner_id<>me and m.country=own.country and m.sector=own.sector
    and ((m.accepting and a.service is null) or a.service=item);
   return coalesce(result,'[]');
  end if;
 end if;
 raise exception 'unavailable';
end $$;
revoke all on function public.trust_matches(text,uuid,uuid) from public,anon;
grant execute on function public.trust_matches(text,uuid,uuid) to authenticated;
