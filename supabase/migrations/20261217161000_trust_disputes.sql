-- A case concerns one provider's execution of a mission, never its other applicants.
create table public.trust_dispute_cases (
 id uuid primary key default gen_random_uuid(),
 mission uuid not null,
 provider uuid not null,
 opened_by uuid not null,
 reason text not null check (reason in ('delay','quality','price','conduct','other')),
 created_at timestamptz not null default clock_timestamp(),
 resolved_at timestamptz,
 resolved_by uuid,
 constraint trust_resolution_complete check ((resolved_at is null)=(resolved_by is null)),
 foreign key (mission,provider) references public.trust_applications(mission,provider) on delete cascade
);
create unique index trust_one_open_dispute on public.trust_dispute_cases(mission,provider)
 where resolved_at is null;
create index trust_dispute_queue on public.trust_dispute_cases(resolved_at,created_at);
create table public.trust_dispute_entries (
 id bigint generated always as identity primary key,
 case_id uuid not null references public.trust_dispute_cases(id) on delete cascade,
 author_id uuid not null,
 role text not null check (role in ('client','provider','mediator')),
 body text not null check (length(body) between 1 and 1500),
 decision boolean not null default false,
 created_at timestamptz not null default clock_timestamp(),
 check(not decision or role='mediator')
);
create index trust_case_entries on public.trust_dispute_entries(case_id,id);
alter table public.trust_dispute_cases enable row level security;
alter table public.trust_dispute_entries enable row level security;
revoke all on public.trust_dispute_cases,public.trust_dispute_entries from public,anon,authenticated;

-- Both acceptance and opening a case acquire the application row lock.
create function public.trust_block_disputed_acceptance() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 if new.phase='done' and old.phase<>'done' and exists(
  select 1 from public.trust_dispute_cases c where c.mission=old.mission
  and c.provider=old.provider and c.resolved_at is null
 ) then raise exception 'Mediation in progress'; end if;
 return new;
end $$;
revoke all on function public.trust_block_disputed_acceptance() from public,anon,authenticated;
create trigger trust_dispute_guard before update of phase on public.trust_applications
for each row execute function public.trust_block_disputed_acceptance();

create function public.trust_disputes(
 action text, job uuid default null, svc uuid default null, ticket uuid default null,
 category text default null, message text default null, last_entry bigint default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid := auth.uid();
 participant text;
 staff boolean;
 still_open boolean;
 target uuid;
 current_phase text;
 author_role text;
 record_id uuid := ticket;
 txt text := btrim(message, E' \n\t\r');
 result jsonb;
begin
 if me is null then raise exception 'unavailable'; end if;
 select exists(select 1 from public.trust_staff where account_id=me) into staff;
 if action='queue' then
  if not staff then raise exception 'unavailable'; end if;
  select jsonb_agg(jsonb_build_object('id',c.id,'reason',c.reason,'created',c.created_at,
         'sector',m.sector,'city',m.city) order by c.created_at)
  into result from public.trust_dispute_cases c join public.trust_requests m on m.id=c.mission
  where c.resolved_at is null and me not in (c.provider,m.owner_id);
  return coalesce(result,'[]');
 end if;
 if action in ('active','list','open') then
  -- The server determines the participant, regardless of which UI sent the request.
  select a.provider,a.phase,case when m.owner_id=me then 'client' else 'provider' end
   into target,current_phase,participant
  from public.trust_applications a join public.trust_requests m on m.id=a.mission
  where a.mission=job and a.service=svc and me in (m.owner_id,a.provider)
   and a.phase in ('assigned','delivered','done') for update of a;
  if not found then raise exception 'unavailable'; end if;
  if action='active' then
   return to_jsonb(exists(select 1 from public.trust_dispute_cases c
     where c.mission=job and c.provider=target and c.resolved_at is null));
  elsif action='list' then
   select jsonb_agg(jsonb_build_object('id',c.id,'reason',c.reason,'created',c.created_at,
      'resolved',c.resolved_at) order by c.created_at desc)
    into result from public.trust_dispute_cases c where c.mission=job and c.provider=target;
   return jsonb_build_object('phase',current_phase,'cases',coalesce(result,'[]'));
  end if;
  if current_phase='done' or coalesce(length(txt),0)<10 then raise exception 'invalid request'; end if;
  insert into public.trust_dispute_cases(mission,provider,opened_by,reason)
   values(job,target,me,category) returning id into record_id;
  insert into public.trust_dispute_entries(case_id,author_id,role,body) values(record_id,me,participant,txt);
  return to_jsonb(record_id);
 end if;
 -- Staff participating in a mission can never mediate their own dispute.
 select case when me=m.owner_id then 'client' when me=c.provider then 'provider'
       when staff then 'mediator' end, c.resolved_at is null
  into author_role,still_open
  from public.trust_dispute_cases c join public.trust_requests m on m.id=c.mission
  where c.id=ticket and (me in (m.owner_id,c.provider) or staff) for update of c;
 if not found then raise exception 'unavailable'; end if;
 if action='read' then
  select jsonb_build_object('id',c.id,'reason',c.reason,'created',c.created_at,
   'resolved',c.resolved_at,'sector',m.sector,'city',m.city,'viewer',author_role,
   'entries',(select jsonb_agg(jsonb_build_object('id',e.id::text,'role',e.role,
   'body',e.body,'created',e.created_at,'decision',e.decision) order by e.id)
    from public.trust_dispute_entries e where e.case_id=c.id))
   into result from public.trust_dispute_cases c join public.trust_requests m on m.id=c.mission
   where c.id=ticket;
  return result;
 end if;
 if not still_open or action is null or action not in ('reply','resolve') then raise exception 'unavailable'; end if;
 if action='resolve' then
  if author_role<>'mediator' or coalesce(length(txt),0)<10
    or last_entry is distinct from (select max(e.id) from public.trust_dispute_entries e where e.case_id=ticket)
    then raise exception 'unavailable or stale'; end if;
  update public.trust_dispute_cases set resolved_at=clock_timestamp(), resolved_by=me where id=ticket;
 end if;
 insert into public.trust_dispute_entries(case_id,author_id,role,body,decision)
  values(ticket,me,author_role,txt,action='resolve');
 return 'true';
end $$;
revoke all on function public.trust_disputes(text,uuid,uuid,uuid,text,text,bigint) from public,anon;
grant execute on function public.trust_disputes(text,uuid,uuid,uuid,text,text,bigint) to authenticated;
