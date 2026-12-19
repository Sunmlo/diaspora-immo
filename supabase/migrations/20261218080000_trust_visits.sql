-- Intermediate field notes never deliver a mission or change its payment state.
create table public.trust_visit_notes (
 id uuid primary key default gen_random_uuid(),
 mission uuid not null,
 provider uuid not null,
 visited_at timestamptz not null,
 reservation uuid unique,
 body text not null check(length(body) between 20 and 2000),
 photos jsonb not null check(jsonb_array_length(photos)<=3),
 created_at timestamptz not null default clock_timestamp(),
 foreign key(mission,provider) references public.trust_applications(mission,provider) on delete cascade,
 unique(mission,provider,visited_at)
);
alter table public.trust_visit_notes enable row level security;
revoke all on public.trust_visit_notes from public,anon,authenticated;

create function public.trust_visits(op text, job uuid default null, svc uuid default null,
  booking uuid default null, visited timestamptz default null, note text default null,
  pictures jsonb default '[]', visit_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid := auth.uid();
 worker uuid;
 customer uuid;
 stage text;
 area text;
 instant timestamptz;
 pic jsonb;
 bytes bytea;
begin
 if me is null then raise exception 'unavailable'; end if;
 -- Live queue, derived from reservations. Cancelled slots disappear without a cron job.
 if op='reminders' then
  return coalesce((select jsonb_agg(jsonb_build_object(
   'job',m.id,'svc',a.service,'pro',me=a.provider,'city',m.city,'sector',m.sector,
   'country',m.country,'starts',s.starts_at,'booking',s.reservation) order by s.starts_at)
   from public.trust_applications a join public.trust_requests m on m.id=a.mission
   join public.trust_slots s on s.booked_for=m.id and s.service=a.service
   where a.phase='assigned' and (me=m.owner_id or me=a.provider)
    and m.frequency in ('Récurrente','Longue durée')
    and s.starts_at<=now()+interval '24 hours'
    and not exists(select 1 from public.trust_visit_notes n where n.reservation=s.reservation)),
    '[]'::jsonb);
 end if;
 select a.provider,m.owner_id,a.phase,m.country into worker,customer,stage,area
 from public.trust_applications a join public.trust_requests m on m.id=a.mission
 where m.id=job and a.service=svc and (me=m.owner_id or me=a.provider)
 and m.frequency in ('Récurrente','Longue durée') and a.phase in ('assigned','delivered','done')
 for update of a;
 if not found then raise exception 'unavailable'; end if;

 if op='list' then
  return jsonb_build_object('phase',stage,'slots',coalesce((
   select jsonb_agg(jsonb_build_object('booking',s.reservation,'starts',s.starts_at) order by s.starts_at)
   from public.trust_slots s where s.service=svc and s.booked_for=job
    and not exists(select 1 from public.trust_visit_notes n where n.reservation=s.reservation)
  ),'[]'::jsonb),'notes',coalesce((
   select jsonb_agg(jsonb_build_object('id',n.id,'starts',n.visited_at,'body',n.body,
    'count',jsonb_array_length(n.photos),'booking',n.reservation) order by n.visited_at desc)
    from public.trust_visit_notes n where n.mission=job and n.provider=worker
  ),'[]'::jsonb));
 elsif op='photos' then
  return (select n.photos from public.trust_visit_notes n
    where n.mission=job and n.provider=worker and n.id=visit_id);
 end if;
 if op is distinct from 'record' or me<>worker or stage<>'assigned' then raise exception 'unavailable'; end if;
 if booking is not null then
  select s.starts_at into instant from public.trust_slots s
    where s.service=svc and s.booked_for=job and s.reservation=booking for update;
 else
  instant:=visited;
  if exists(select from public.trust_slots where service=svc and booked_for=job and starts_at=instant)
    then raise exception 'use reservation'; end if;
 end if;
 note:=btrim(note,E' \t\r\n');
 if instant is null or not isfinite(instant) or instant>clock_timestamp() or instant<'2000-01-01 UTC'
  or date_trunc('minute',instant)<>instant or note is null or length(note) not between 20 and 2000
  or jsonb_typeof(pictures) is distinct from 'array' or jsonb_array_length(pictures)>3
  then raise exception 'invalid visit'; end if;
 for pic in select value from jsonb_array_elements(pictures) loop
  if jsonb_typeof(pic)<>'string' or length(pic#>>'{}')>320000 then raise exception 'invalid photo'; end if;
  bytes:=decode(pic#>>'{}','base64');
  if substring(bytes from 1 for 3)<>decode('ffd8ff','hex') or right(encode(bytes,'hex'),4)<>'ffd9'
   then raise exception 'jpeg required'; end if;
 end loop;
 insert into public.trust_visit_notes(mission,provider,visited_at,reservation,body,photos)
 values(job,worker,instant,booking,note,pictures);
 insert into public.trust_thread(mission,provider,by_client,kind,body)
 values(job,worker,false,'message','Visite du '||to_char((instant at time zone 'UTC')+
  case when area in ('Bénin','Cameroun','Centrafrique','Congo','Gabon','Niger','Tchad')
   then interval '1 hour' else interval '0' end,'DD/MM/YYYY à HH24:MI')||' · Compte rendu dans Mes visites.');
 return 'true';
end $$;
revoke all on function public.trust_visits(text,uuid,uuid,uuid,timestamptz,text,jsonb,uuid) from public,anon;
grant execute on function public.trust_visits(text,uuid,uuid,uuid,timestamptz,text,jsonb,uuid) to authenticated;
