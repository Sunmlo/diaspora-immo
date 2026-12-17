-- Privileged membership must be provisioned by a database administrator.
create table public.trust_staff(
 account_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.trust_staff enable row level security;
revoke all on public.trust_staff from public,anon,authenticated;

-- The inbox holds event codes only. Message bodies, photos and client names stay private.
create table public.trust_alert_events(
 id bigint generated always as identity primary key,
 recipient uuid not null references auth.users(id) on delete cascade,
 item uuid not null references public.trust_requests(id) on delete cascade,
 counterpart uuid references public.trust_requests(id) on delete cascade,
 category text not null,
 sent_at timestamptz not null default clock_timestamp(),
 seen_at timestamptz
);
alter table public.trust_alert_events enable row level security;
revoke all on public.trust_alert_events from public,anon,authenticated;
create index trust_inbox_by_person on public.trust_alert_events(recipient,id desc);
create index trust_unseen_by_person on public.trust_alert_events(recipient) where seen_at is null;

create function public.trust_emit_alert() returns trigger language plpgsql security definer
set search_path='' as $$
declare
 customer uuid;
 svc uuid;
 event_code text;
 for_customer boolean;
begin
 select owner_id into customer from public.trust_requests where id=new.mission;
 if tg_table_name='trust_applications' then
  svc:=new.service;
  if tg_op='INSERT' then
   event_code:='application';for_customer:=true;
  elsif new.phase='assigned' and old.phase='pending' then
   event_code:='assigned';for_customer:=false;
  elsif new.shortlisted and not old.shortlisted then
   event_code:='shortlist';for_customer:=false;
  else return new;
  end if;
 else
  select service into svc from public.trust_applications where mission=new.mission and provider=new.provider;
  if tg_table_name='trust_reviews' then
   event_code:='review';for_customer:=false;
  else
   event_code:=new.kind;for_customer:=not new.by_client;
  end if;
 end if;
 insert into public.trust_alert_events(recipient,item,counterpart,category)
 values(case when for_customer then customer else new.provider end,
        case when for_customer then new.mission else svc end,
        case when for_customer then svc else new.mission end,event_code);
 return new;
end $$;
revoke all on function public.trust_emit_alert() from public,anon,authenticated;
create trigger trust_application_inbox after insert or update of shortlisted,phase on public.trust_applications
for each row execute function public.trust_emit_alert();
create trigger trust_message_inbox after insert on public.trust_thread
for each row execute function public.trust_emit_alert();
create trigger trust_review_inbox after insert on public.trust_reviews
for each row execute function public.trust_emit_alert();

create function public.trust_alerts(op text default 'list',target bigint default null,before_id bigint default null)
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
 elsif op not in ('list','count') then raise exception 'unknown operation'; end if;
 select count(*) into total from public.trust_alert_events where recipient=me and seen_at is null;
 if op='list' then
  select coalesce(jsonb_agg(jsonb_build_object('id',s.id::text,'item',s.item,'other',s.counterpart,
   'category',s.category,'date',s.sent_at,'read',s.seen_at is not null,
   'sector',s.sector,'city',s.city) order by s.id desc),'[]'::jsonb) into result
  from (select e.*,r.city,r.sector from public.trust_alert_events e join public.trust_requests r on e.item=r.id
    where e.recipient=me and (before_id is null or e.id<before_id) order by e.id desc limit 20) s;
 end if;
 return jsonb_build_object('total',total,'staff',exists(select 1 from public.trust_staff where account_id=me),'events',result);
end $$;
revoke all on function public.trust_alerts(text,bigint,bigint) from public,anon;
grant execute on function public.trust_alerts(text,bigint,bigint) to authenticated;
