-- Private notifications reference a mission. Nothing from a profile is broadcast on opening.
alter table public.trust_requests add column required_skill text
  check (required_skill is null or
    (kind='mission' and length(btrim(required_skill,E' \t\r\n')) between 2 and 64));

create table public.trust_opportunities(
  id bigint generated always as identity primary key,
  recipient uuid not null references public.trust_provider_profiles(owner_id) on delete cascade,
  mission uuid not null references public.trust_requests(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  seen_at timestamptz,
  unique(recipient,mission)
);
alter table public.trust_opportunities enable row level security;
revoke all on public.trust_opportunities from public,anon,authenticated;
revoke all on sequence public.trust_opportunities_id_seq from public,anon,authenticated;
create index trust_opportunities_by_recipient on public.trust_opportunities(recipient,id desc);
create index trust_opportunities_by_mission on public.trust_opportunities(mission);
create index trust_provider_match_zone on public.trust_provider_profiles(country,sector);

-- Normalize names without an extension. Do not equate two missing locations.
create function public.trust_opportunity_city(label text) returns text
language sql immutable strict parallel safe set search_path='' as $$
  select nullif(regexp_replace(
    replace(replace(lower(regexp_replace(normalize(label,NFD),U&'[\0300-\036f]','','g')),'œ','oe'),'Œ','oe'),
    U&'[[:space:]\00A0\2010-\2015\202F’''-]+','','g'),'')
$$;
revoke all on function public.trust_opportunity_city(text) from public,anon,authenticated;

-- A whole word or phrase must occur in a single field. Punctuation never acts as a wildcard.
create function public.trust_skill_words(label text) returns text
language sql immutable strict parallel safe set search_path='' as $$
  select ' '||nullif(btrim(regexp_replace(
    replace(replace(lower(regexp_replace(normalize(label,NFD),U&'[\0300-\036f]','','g')),'œ','oe'),'Œ','oe'),
    '[^[:alnum:]]+',' ','g')),'')||' '
$$;
revoke all on function public.trust_skill_words(text) from public,anon,authenticated;
create function public.trust_skill_matches(needed text,training text,details text,tools text)
returns boolean language sql immutable parallel safe set search_path='' as $$
  select needed is null or coalesce(
    strpos(public.trust_skill_words(training),public.trust_skill_words(needed))>0 or
    strpos(public.trust_skill_words(details),public.trust_skill_words(needed))>0 or
    strpos(public.trust_skill_words(tools),public.trust_skill_words(needed))>0,false)
$$;
revoke all on function public.trust_skill_matches(text,text,text,text) from public,anon,authenticated;

-- Also used by the delivery queue. This predicate is never a public lookup.
create function public.trust_opportunity_valid(recipient_id uuid,mission_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.trust_requests m join public.trust_provider_profiles p
      on p.country=m.country and p.sector=m.sector and p.owner_id<>m.owner_id
    where m.id=mission_id and p.owner_id=recipient_id and m.kind='mission' and m.accepting
      and public.trust_opportunity_city(p.city)=public.trust_opportunity_city(m.city)
      and public.trust_skill_matches(m.required_skill,p.training,p.details,p.tools)
      and not exists(select 1 from public.trust_applications a
        where a.mission=m.id and a.provider=p.owner_id)
  )
$$;
revoke all on function public.trust_opportunity_valid(uuid,uuid) from public,anon,authenticated;

create function public.trust_opportunity_opened() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and old.accepting then return new; end if;
  insert into public.trust_opportunities(recipient,mission)
    select p.owner_id,new.id from public.trust_provider_profiles p
    where p.country=new.country and p.sector=new.sector and p.owner_id<>new.owner_id
      and public.trust_opportunity_city(p.city)=public.trust_opportunity_city(new.city)
      and public.trust_skill_matches(new.required_skill,p.training,p.details,p.tools)
      and not exists(select 1 from public.trust_applications a
        where a.mission=new.id and a.provider=p.owner_id)
    on conflict(recipient,mission) do nothing;
  return new;
end $$;
revoke all on function public.trust_opportunity_opened() from public,anon,authenticated;
create trigger trust_opportunity_on_open after insert or update of accepting on public.trust_requests
  for each row when (new.kind='mission' and new.accepting)
  execute function public.trust_opportunity_opened();

create function public.trust_opportunities_for_me(op text default 'list',target text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  me uuid:=auth.uid();
  job uuid;
  svc uuid;
  alert_id bigint;
begin
  if me is null then raise exception 'authentication required'; end if;
  if op is null or op not in ('list','read','apply') then raise exception 'unavailable'; end if;
  if op in ('read','apply') then
    if target is null or target !~ '^[1-9][0-9]{0,18}$' then raise exception 'unavailable'; end if;
    begin
      alert_id:=target::bigint;
    exception when numeric_value_out_of_range then raise exception 'unavailable';
    end;
    select o.mission into job from public.trust_opportunities o
      where o.id=alert_id and o.recipient=me;
    if not found then raise exception 'unavailable'; end if;
    if op='apply' then
      -- Serialize with a client closing the mission, concurrent applications and profile updates.
      perform 1 from public.trust_requests m where m.id=job and m.accepting for update;
      if not found then raise exception 'unavailable'; end if;
      perform 1 from public.trust_provider_profiles p where p.owner_id=me for share;
      if not found or not public.trust_opportunity_valid(me,job) then raise exception 'unavailable'; end if;
      -- A deliberate application is the only operation that copies data to a service.
      -- Keep the exact structure understood by the client view in trust_matches.
      insert into public.trust_requests(owner_id,kind,sector,country,city,frequency,details,price,profile)
        select me,'service',p.sector,p.country,p.city,p.frequency,p.details,p.price,
          jsonb_build_object('alias',p.alias,'training',p.training,'languages',p.languages,
            'tools',p.tools,'mobility',p.mobility,'provider_type',p.provider_type)
        from public.trust_provider_profiles p where p.owner_id=me
        returning id into svc;
      insert into public.trust_applications(mission,provider,service) values(job,me,svc);
    elsif not public.trust_opportunity_valid(me,job)
      and not exists(select 1 from public.trust_applications where mission=job and provider=me) then
      raise exception 'unavailable';
    end if;
    update public.trust_opportunities set seen_at=coalesce(seen_at,clock_timestamp())
      where id=alert_id and recipient=me;
    if not found then raise exception 'unavailable'; end if;
  end if;
  -- Closed/unmatched offers disappear. An applicant keeps the history of the application.
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id',o.id::text,'sector',m.sector,'required_skill',m.required_skill,'country',m.country,'city',m.city,
      'frequency',m.frequency,'details',m.details,'price',m.price,'created_at',o.created_at,
      'seen',o.seen_at is not null,'applied',a.mission is not null,'accepting',m.accepting)
      order by o.id desc),'[]'::jsonb)
    from public.trust_opportunities o
    join public.trust_requests m on m.id=o.mission
    left join public.trust_applications a on a.mission=o.mission and a.provider=me
    where o.recipient=me and (a.mission is not null or public.trust_opportunity_valid(me,m.id))
  );
end $$;
revoke all on function public.trust_opportunities_for_me(text,text) from public,anon,authenticated;
grant execute on function public.trust_opportunities_for_me(text,text) to authenticated;
