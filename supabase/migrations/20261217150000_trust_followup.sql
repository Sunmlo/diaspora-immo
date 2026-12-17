create table public.trust_thread (
 id bigint generated always as identity primary key,
 mission uuid not null, provider uuid not null,
 by_client boolean not null,
 kind text not null check (kind in ('message','report','revision','accepted')),
 body text not null check (length(body) between 1 and 2000),
 photos jsonb not null default '[]' check(jsonb_array_length(photos)<=3),
 sent_at timestamptz not null default clock_timestamp(),
 foreign key(mission,provider) references public.trust_applications(mission,provider) on delete cascade
);
alter table public.trust_thread enable row level security;
revoke all on public.trust_thread from public,anon,authenticated;
create index trust_thread_pair on public.trust_thread(mission,provider,id);

alter function public.trust_matches(text,uuid,uuid,jsonb) rename to trust_matches_v1;
revoke all on function public.trust_matches_v1(text,uuid,uuid,jsonb) from public,anon,authenticated;
create function public.trust_matches(action text,item uuid,other uuid default null,feedback jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid := auth.uid();
 client boolean;
 job uuid;
 svc uuid;
 a public.trust_applications%rowtype;
 txt text := btrim(feedback->>'body', E' \n\t\r');
 pics jsonb := '[]';
 pic jsonb;
 bytes bytea;
 latest bigint;
begin
 if action in ('open','close','list','apply','withdraw','assign','star','unstar','rate','photos') then
  return public.trust_matches_v1(action,item,other,feedback);
 end if;
 select kind='mission' into client from public.trust_requests where id=item and owner_id=me;
 if not found then raise exception 'unavailable'; end if;
 job:=case when client then item else other end;
 svc:=case when client then other else item end;
 select * into a from public.trust_applications where mission=job and service=svc for update;
 if not found or (not client and a.provider<>me) then raise exception 'unavailable'; end if;
 if action='thread' then
  return (select jsonb_build_object('phase',a.phase,'events',coalesce(jsonb_agg(jsonb_build_object(
   'id',t.id::text,'client',t.by_client,'body',t.body,'type',t.kind,'time',t.sent_at,
   'count',jsonb_array_length(t.photos)) order by t.id),'[]'::jsonb))
   from public.trust_thread t where t.mission=job and t.provider=a.provider);
 elsif action='evidence' then
  return (select t.photos from public.trust_thread t where t.mission=job and t.provider=a.provider
   and t.kind='report' and t.id::text=feedback->>'id');
 elsif action='message' and a.phase<>'done' then
  null;
 elsif action='report' and not client and a.phase='assigned' and length(txt)>=20 then
  pics:=coalesce(feedback->'photos','[]');
  if jsonb_array_length(pics)>3 then raise exception 'photo limit'; end if;
  for pic in select value from jsonb_array_elements(pics) loop
   if jsonb_typeof(pic)<>'string' or length(pic#>>'{}')>320000 then raise exception 'invalid photo'; end if;
   bytes:=decode(pic#>>'{}','base64');
   if substring(bytes from 1 for 3)<>decode('ffd8ff','hex') or right(encode(bytes,'hex'),4)<>'ffd9'
    then raise exception 'jpeg required'; end if;
  end loop;
  perform public.trust_matches_v1('deliver',item,other,null);
 elsif action in ('revision','accepted') and client and a.phase='delivered' then
  select max(id) into latest from public.trust_thread where mission=job and provider=a.provider and kind='report';
  if latest is null or latest::text is distinct from feedback->>'id' then raise exception 'stale report'; end if;
  if action='revision' then
   update public.trust_applications set phase='assigned' where mission=job and service=svc;
  else
   perform public.trust_matches_v1('finish',item,other,null);
   txt:='Prestation validée';
  end if;
 else raise exception 'unavailable'; end if;
 insert into public.trust_thread(mission,provider,by_client,kind,body,photos)
 values(job,a.provider,client,action,txt,pics);
 return 'true';
end $$;
revoke all on function public.trust_matches(text,uuid,uuid,jsonb) from public,anon;
grant execute on function public.trust_matches(text,uuid,uuid,jsonb) to authenticated;
