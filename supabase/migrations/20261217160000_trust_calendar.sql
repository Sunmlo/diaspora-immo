-- Store instants in UTC. One reservation belongs to one assigned mission/service pair.
create table public.trust_slots (
  id uuid primary key default gen_random_uuid(),
  service uuid not null references public.trust_requests(id) on delete cascade,
  starts_at timestamptz not null,
  minutes integer not null check(minutes in (30,60,90,120)),
  booked_for uuid references public.trust_requests(id) on delete cascade,
  reservation uuid unique,
  check((booked_for is null)=(reservation is null)),
  check(mod(extract(epoch from starts_at),1800)=0)
);
create index trust_slot_service_time on public.trust_slots(service,starts_at);
create index trust_slot_job on public.trust_slots(booked_for) where booked_for is not null;

-- Each provider owns each half-hour at most once across all their services.
-- The primary key prevents overlaps even during concurrent writes.
create table public.trust_slot_ticks (
  provider uuid not null references auth.users(id) on delete cascade,
  tick timestamptz not null,
  slot uuid not null references public.trust_slots(id) on delete cascade,
  primary key(provider,tick)
);
create index trust_slot_ticks_slot on public.trust_slot_ticks(slot);
alter table public.trust_slots enable row level security;
alter table public.trust_slot_ticks enable row level security;
revoke all on public.trust_slots,public.trust_slot_ticks from public,anon,authenticated;

create function public.trust_calendar(
  op text, svc uuid, job uuid default null, slot_id uuid default null,
  starts timestamptz default null, duration integer default null, booking uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  me uuid := auth.uid();
  worker uuid;
  area text;
  owner_view boolean := job is null;
  stage text;
  choice public.trust_slots%rowtype;
  entry text;
  local_start timestamp;
begin
  if me is null then raise exception 'unavailable'; end if;
  select owner_id,country into worker,area from public.trust_requests
    where id=svc and kind='service' and profile is not null;
  if not found then raise exception 'unavailable'; end if;

  if owner_view then
    if worker<>me then raise exception 'unavailable'; end if;
  else
    select a.phase into stage from public.trust_applications a
      join public.trust_requests m on m.id=a.mission
      where a.service=svc and a.provider=worker and m.id=job and m.owner_id=me
        and m.kind='mission' and a.phase in ('assigned','delivered','done')
      for update of a;
    if not found then raise exception 'unavailable'; end if;
  end if;

  if op='list' then
    return coalesce((select jsonb_agg(jsonb_build_object(
        'id',s.id,'starts',s.starts_at,'minutes',s.minutes,'booking',s.reservation,
        'city',m.city,'sector',m.sector
      ) order by s.starts_at)
      from public.trust_slots s left join public.trust_requests m on m.id=s.booked_for
      where s.service=svc and s.starts_at>now() and
       (owner_view or s.booked_for=job or (s.booked_for is null and stage='assigned'))),
      '[]'::jsonb);
  elsif op='add' and owner_view then
    if starts is null or not isfinite(starts) or starts<=clock_timestamp()
      or mod(extract(epoch from starts),1800)<>0
      or duration is null or duration not in (30,60,90,120)
    then return '{"error":"invalid"}'; end if;
    begin
      insert into public.trust_slots(service,starts_at,minutes)
        values(svc,starts,duration) returning * into choice;
      insert into public.trust_slot_ticks(provider,tick,slot)
        select worker,starts+i*interval '30 minutes',choice.id
        from generate_series(0,duration/30-1) i;
    exception when unique_violation then
      return '{"error":"overlap"}';
    end;
    return 'true';
  end if;

  select * into choice from public.trust_slots
    where id=slot_id and service=svc for update;
  if not found or choice.starts_at<=clock_timestamp() then return '{"error":"changed"}'; end if;

  if op='remove' and owner_view and choice.booked_for is null then
    delete from public.trust_slots where id=slot_id;
    return 'true';
  elsif op='book' and not owner_view and stage='assigned' and choice.booked_for is null then
    update public.trust_slots set booked_for=job,reservation=gen_random_uuid()
      where id=slot_id returning * into choice;
    entry:='Rendez-vous confirmé';
  elsif op='cancel' and choice.reservation=booking and (owner_view or choice.booked_for=job) then
    if owner_view then
      delete from public.trust_slots where id=slot_id;
    else
      update public.trust_slots set booked_for=null,reservation=null where id=slot_id;
    end if;
    entry:='Rendez-vous annulé';
  else
    return '{"error":"changed"}';
  end if;

  -- Audit trail, visible only inside the conversation for this client/provider pair.
  local_start:=choice.starts_at at time zone 'UTC';
  if area in ('Bénin','Cameroun','Centrafrique','Congo','Gabon','Niger','Tchad') then
    local_start:=local_start+interval '1 hour';
  end if;
  insert into public.trust_thread(mission,provider,by_client,kind,body)
    values(choice.booked_for,worker,not owner_view,'message',
      entry||' · '||area||' · '||to_char(local_start,'DD/MM/YYYY à HH24:MI')||
      ' (heure locale) · '||choice.minutes||' min');
  return 'true';
end $$;

revoke all on function public.trust_calendar(text,uuid,uuid,uuid,timestamptz,integer,uuid) from public,anon;
grant execute on function public.trust_calendar(text,uuid,uuid,uuid,timestamptz,integer,uuid) to authenticated;
