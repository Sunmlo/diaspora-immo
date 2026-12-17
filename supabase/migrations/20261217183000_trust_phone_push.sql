-- Only opaque push endpoints are kept. Messages sent to push providers are empty.
create table public.trust_devices (
 id uuid primary key default gen_random_uuid(),
 recipient uuid not null references public.trust_provider_profiles(owner_id) on delete cascade,
 endpoint text not null unique check(
  octet_length(endpoint) between 24 and 2048 and
  endpoint ~ '^https://(fcm[.]googleapis[.]com/(fcm/send|wp|v1)/[A-Za-z0-9_~:-]+(/[A-Za-z0-9_~:-]+)*={0,2}|updates[.]push[.]services[.]mozilla[.]com/wpush/v2/[A-Za-z0-9_-]+={0,2}|web[.]push[.]apple[.]com/[A-Za-z0-9_~-]+={0,2}|[a-z0-9][a-z0-9-]{0,62}[.]notify[.]windows[.]com/(w/)?[?]token=([A-Za-z0-9_~+/=-]|%[0-9A-Fa-f]{2})+)$'
 ),
 registered_at timestamptz not null default now()
);
create index trust_devices_by_user on public.trust_devices(recipient);
alter table public.trust_devices enable row level security;
revoke all on public.trust_devices from public,anon,authenticated;

create table public.trust_push_queue(
 id uuid primary key default gen_random_uuid(),
 opportunity bigint not null references public.trust_opportunities(id) on delete cascade,
 device uuid not null references public.trust_devices(id) on delete cascade,
 due_at timestamptz not null default now(),
 attempts smallint not null default 0,
 lease uuid,
 unique(opportunity,device)
);
create index trust_push_due on public.trust_push_queue(due_at);
create index trust_push_device on public.trust_push_queue(device);
alter table public.trust_push_queue enable row level security;
revoke all on public.trust_push_queue from public,anon,authenticated;

create function public.trust_phone(op text,addr text) returns boolean language plpgsql
security definer set search_path='' as $$
declare me uuid:=auth.uid();
begin
 if me is null or addr is null or octet_length(addr)>2048 then raise exception 'unavailable'; end if;
 if op='disable' then
  delete from public.trust_devices where recipient=me and endpoint=addr;
  return true;
 elsif op='enable' then
  perform 1 from public.trust_provider_profiles where owner_id=me for update;
  if not found then raise exception 'unavailable'; end if;
  if (select count(*) from public.trust_devices where recipient=me and endpoint<>addr)>=6 then
   raise exception 'too many devices';
  end if;
  insert into public.trust_devices(recipient,endpoint) values(me,addr) on conflict(endpoint) do nothing;
 elsif op is distinct from 'status' then raise exception 'unavailable';
 end if;
 return exists(select 1 from public.trust_devices where recipient=me and endpoint=addr);
end $$;
revoke all on function public.trust_phone(text,text) from public,anon,authenticated;
grant execute on function public.trust_phone(text,text) to authenticated;

create function public.trust_queue_opportunity() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.trust_push_queue(opportunity,device)
  select new.id,d.id from public.trust_devices d where d.recipient=new.recipient;
 return new;
end $$;
revoke all on function public.trust_queue_opportunity() from public,anon,authenticated;
create trigger trust_queue_opportunity after insert on public.trust_opportunities
 for each row execute function public.trust_queue_opportunity();

-- Deliver only unread, still eligible offers. A short lease prevents parallel sends.
create function public.trust_claim_push() returns jsonb language plpgsql security definer set search_path='' as $$
declare batch jsonb;
begin
 delete from public.trust_push_queue q using public.trust_opportunities o
 where q.opportunity=o.id and q.due_at<=now() and
  (q.attempts>=4 or o.created_at<now()-interval '2 hours' or o.seen_at is not null
    or not public.trust_opportunity_valid(o.recipient,o.mission));
 with chosen as (
   select q.id from public.trust_push_queue q
   join public.trust_opportunities o on o.id=q.opportunity
   join public.trust_devices d on d.id=q.device and d.recipient=o.recipient
   where q.due_at<=now() and q.attempts<4 and o.seen_at is null
    and public.trust_opportunity_valid(o.recipient,o.mission)
   order by q.due_at,q.id limit 50 for update of q skip locked
  ), taken as (
   update public.trust_push_queue q set due_at=now()+interval '2 minutes',attempts=q.attempts+1,lease=gen_random_uuid()
   from chosen c where q.id=c.id returning q.id,q.lease,q.device
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'lease',t.lease,'endpoint',d.endpoint)),'[]'::jsonb)
   into batch from taken t join public.trust_devices d on t.device=d.id;
 return batch;
end $$;
create function public.trust_finish_push(job_id uuid,lease_key uuid,result_code integer) returns void
language plpgsql security definer set search_path='' as $$
declare ticket public.trust_push_queue%rowtype;
begin
 select * into ticket from public.trust_push_queue where id=job_id and lease=lease_key for update;
 if not found then return; end if;
 if result_code in (404,410) then
  delete from public.trust_devices where id=ticket.device;
 elsif result_code between 200 and 299 or ticket.attempts>=4 then
  delete from public.trust_push_queue where id=ticket.id;
 else
  update public.trust_push_queue set lease=null,due_at=now()+(interval '1 minute' * (2^ticket.attempts)) where id=ticket.id;
 end if;
end $$;
revoke all on function public.trust_claim_push(),public.trust_finish_push(uuid,uuid,integer) from public,anon,authenticated;
do $$ begin
 if exists(select from pg_roles where rolname='service_role') then
  grant execute on function public.trust_claim_push(),public.trust_finish_push(uuid,uuid,integer) to service_role;
 end if;
end $$;
