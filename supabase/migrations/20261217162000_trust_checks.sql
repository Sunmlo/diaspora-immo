-- Private pilot. No file uploads or government identity information.
-- Access to each decision requires a separately provisioned staff account.
create table public.trust_check_cases (
  id uuid primary key default gen_random_uuid(),
  service uuid not null references public.trust_requests(id) on delete cascade,
  area text not null check (area in ('identity','training','exercise')),
  stage text not null default 'pending' check(stage in ('pending','approved','returned','revoked')),
  evidence jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  current_case boolean not null default true,
  reviewer uuid references auth.users(id) on delete set null,
  decision_at timestamptz,
  note text check(length(note) between 4 and 360),
  score integer check(score between 0 and 10),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  revocation_note text check(length(revocation_note) between 4 and 360)
);
create unique index trust_active_check on public.trust_check_cases(service,area) where current_case;
create index trust_pending_checks on public.trust_check_cases(stage,created_at) where current_case;
alter table public.trust_check_cases enable row level security;
revoke all on public.trust_check_cases from public,anon,authenticated;

create function public.trust_checks(operation text,svc uuid default null,area text default null,payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  me uuid := auth.uid();
  staff boolean;
  req public.trust_requests%rowtype;
  prev public.trust_check_cases%rowtype;
  topic text := area;
  details jsonb;
  inst text := btrim(payload->>'institution');
  title text := btrim(payload->>'title');
  response text := btrim(payload->>'response');
  decision text := payload->>'decision';
  reason text := btrim(payload->>'note');
  mark integer;
begin
  if me is null then raise exception 'unavailable'; end if;
  select exists(select 1 from public.trust_staff st where st.account_id=me) into staff;
  if operation='queue' and staff then
    -- Include reviewed cases so that an erroneous approval may be withdrawn.
    return (select coalesce(jsonb_agg(jsonb_build_object(
      'id',c.id,'svc',c.service,'area',c.area,'stage',c.stage,'data',c.evidence,
      'alias',r.profile->>'alias','sector',r.sector,'city',r.city,'date',c.created_at
    ) order by (c.stage='pending') desc,c.created_at,c.id),'[]'::jsonb)
    from public.trust_check_cases c join public.trust_requests r on r.id=c.service
    where c.current_case and r.owner_id<>me and c.stage in ('pending','approved'));
  end if;
  select * into req from public.trust_requests r where r.id=svc and r.kind='service' and r.profile is not null;
  if not found then raise exception 'unavailable'; end if;
  if operation='badge' and (req.owner_id=me or exists (
    select 1 from public.trust_applications a join public.trust_requests m on m.id=a.mission
    where a.service=svc and m.owner_id=me
  )) then
    -- Never expose pending/failed checks, reviewer identity, scores or private submissions.
    return (select coalesce(jsonb_agg(c.area order by c.area),'[]'::jsonb)
      from public.trust_check_cases c where c.service=svc and c.current_case and c.stage='approved');
  elsif operation='mine' and req.owner_id=me then
    return (select coalesce(jsonb_agg(jsonb_build_object('area',c.area,'stage',c.stage,
      'data',c.evidence,'score',c.score,'note',coalesce(c.revocation_note,c.note))),'[]'::jsonb)
      from public.trust_check_cases c where c.service=svc and c.current_case);
  end if;
  if topic is null or topic not in ('identity','training','exercise') or
     jsonb_typeof(payload) is distinct from 'object' or length(payload::text)>2600 then
    raise exception 'invalid request';
  end if;
  if operation='submit' and req.owner_id=me then
    -- Serialize submissions, including the first one for each topic.
    perform 1 from public.trust_requests r where r.id=svc for update;
    select * into prev from public.trust_check_cases c
      where c.service=svc and c.area=topic and c.current_case for update;
    if found and prev.stage not in ('returned','revoked') then raise exception 'already submitted'; end if;
    if topic='identity' then
      if payload is distinct from '{"request":true}'::jsonb then raise exception 'invalid request'; end if;
      details:='{"request":true}';
    elsif topic='training' then
      if jsonb_typeof(payload->'institution') is distinct from 'string' or
         jsonb_typeof(payload->'title') is distinct from 'string' or
         length(inst) not between 2 and 100 or length(title) not between 2 and 120 or
         coalesce(payload->>'year','') !~ '^[12][0-9]{3}$' then raise exception 'invalid reference'; end if;
      if (payload->>'year')::int not between 1900 and extract(year from current_date)::int then
        raise exception 'invalid year'; end if;
      details:=jsonb_build_object('title',title,'institution',inst,'year',payload->>'year');
    else
      if jsonb_typeof(payload->'response') is distinct from 'string' or length(response) not between 60 and 900
         or coalesce(payload->>'evidence','') not in ('A','B') or coalesce(payload->>'zone','') not in ('A','B')
         then raise exception 'invalid exercise'; end if;
      details:=jsonb_build_object('response',response,'zone',payload->>'zone','evidence',payload->>'evidence');
    end if;
    update public.trust_check_cases set current_case=false where id=prev.id;
    insert into public.trust_check_cases(service,area,evidence) values(svc,topic,details);
    return 'true';
  elsif operation='decide' and staff and req.owner_id<>me then
    select * into prev from public.trust_check_cases c where c.service=svc and c.area=topic and c.current_case
      and c.id::text=payload->>'id' for update;
    if not found or length(coalesce(reason,'')) not between 4 and 360 or
       jsonb_typeof(payload->'note') is distinct from 'string' then raise exception 'invalid review'; end if;
    if decision='revoked' and prev.stage='approved' then
      update public.trust_check_cases set stage=decision,revoked_at=clock_timestamp(),revoked_by=me,
        revocation_note=reason where id=prev.id;
      return 'true';
    end if;
    if prev.stage<>'pending' or decision is null or decision not in ('approved','returned') then
      raise exception 'invalid decision'; end if;
    if topic='exercise' then
      if coalesce(payload->>'points','') !~ '^[0-6]$' then raise exception 'invalid score'; end if;
      mark:=(payload->>'points')::int + case when prev.evidence->>'zone'='B' then 2 else 0 end
        + case when prev.evidence->>'evidence'='B' then 2 else 0 end;
      if decision='approved' and (mark<8 or prev.evidence->>'zone'<>'B' or prev.evidence->>'evidence'<>'B')
        then raise exception 'minimum not met'; end if;
    elsif decision='approved' and payload->'attested' is distinct from 'true'::jsonb then
      raise exception 'confirmation required';
    end if;
    update public.trust_check_cases set stage=decision,decision_at=clock_timestamp(),reviewer=me,
      score=mark,note=reason where id=prev.id;
    return 'true';
  end if;
  raise exception 'unavailable';
end $$;
revoke all on function public.trust_checks(text,uuid,text,jsonb) from public,anon;
grant execute on function public.trust_checks(text,uuid,text,jsonb) to authenticated;
