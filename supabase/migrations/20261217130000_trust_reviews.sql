alter table public.trust_applications add column phase text not null default 'pending'
 check(phase in ('pending','assigned','delivered','done'));
create table public.trust_reviews(
 mission uuid not null, provider uuid not null,
 stars smallint not null check(stars between 1 and 5),
 note text not null check(length(note)<=800),
 photos jsonb not null check(jsonb_typeof(photos)='array' and jsonb_array_length(photos)<=3),
 created_at timestamptz not null default now(),
 primary key(mission,provider),
 foreign key(mission,provider) references public.trust_applications(mission,provider) on delete cascade
);
create index trust_ratings on public.trust_reviews(provider,stars);
alter table public.trust_reviews enable row level security;
revoke all on public.trust_reviews from public,anon,authenticated;

alter function public.trust_matches(text,uuid,uuid) rename to trust_matches_base;
revoke all on function public.trust_matches_base(text,uuid,uuid) from public,anon,authenticated;
create function public.trust_matches(action text,item uuid,other uuid default null,feedback jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid := auth.uid();
 client boolean;
 job uuid;
 svc uuid;
 a public.trust_applications%rowtype;
 result jsonb;
 pics jsonb;
 pic jsonb;
 bytes bytea;
begin
 select kind='mission' into client from public.trust_requests where id=item and owner_id=me;
 if not found then raise exception 'unavailable'; end if;
 if action='list' then
  result:=public.trust_matches_base(action,item,other);
  return coalesce((select jsonb_agg(x.val || jsonb_build_object(
   'phase',ap.phase,'stars',rv.stars,'note',rv.note,'photoCount',jsonb_array_length(rv.photos),
   'rating',(select jsonb_build_object('count',count(*),'avg',round(avg(stars),1))
    from public.trust_reviews where provider=ap.provider)) order by x.pos)
   from jsonb_array_elements(result) with ordinality as x(val,pos)
   left join public.trust_applications ap on ap.mission=case when client then item else (x.val->>'id')::uuid end
    and ap.service=case when client then (x.val->>'id')::uuid else item end
   left join public.trust_reviews rv on rv.mission=ap.mission and rv.provider=ap.provider),'[]'::jsonb);
 end if;
 if action in ('open','close','apply') then return public.trust_matches_base(action,item,other); end if;
 job:=case when client then item else other end;
 svc:=case when client then other else item end;
 select * into a from public.trust_applications where mission=job and service=svc for update;
 if not found or (not client and a.provider<>me) then raise exception 'unavailable'; end if;
 if action='photos' then
  return (select photos from public.trust_reviews where mission=job and provider=a.provider);
 elsif action in ('star','unstar','withdraw') and a.phase='pending' then
  return public.trust_matches_base(action,item,other);
 elsif client and action='assign' and a.shortlisted and a.phase='pending' then
  update public.trust_applications set phase='assigned' where mission=job and service=svc;
 elsif not client and action='deliver' and a.phase='assigned' then
  update public.trust_applications set phase='delivered' where mission=job and service=svc;
 elsif client and action='finish' and a.phase='delivered' then
  update public.trust_applications set phase='done' where mission=job and service=svc;
 elsif client and action='rate' and a.phase='done' and feedback->>'stars' ~ '^[1-5]$' then
  pics:=coalesce(feedback->'photos','[]');
  if jsonb_array_length(pics)>3 then raise exception 'photo limit'; end if;
  for pic in select value from jsonb_array_elements(pics) loop
   if jsonb_typeof(pic)<>'string' or length(pic#>>'{}')>320000 then raise exception 'invalid photo'; end if;
   bytes:=decode(pic#>>'{}','base64');
   if substring(bytes from 1 for 3)<>decode('ffd8ff','hex') or right(encode(bytes,'hex'),4)<>'ffd9'
     then raise exception 'jpeg required'; end if;
  end loop;
  insert into public.trust_reviews(mission,provider,stars,note,photos)
   values(job,a.provider,(feedback->>'stars')::smallint,trim(coalesce(feedback->>'note','')),pics);
 else raise exception 'unavailable'; end if;
 return 'true';
end $$;
revoke all on function public.trust_matches(text,uuid,uuid,jsonb) from public,anon;
grant execute on function public.trust_matches(text,uuid,uuid,jsonb) to authenticated;
