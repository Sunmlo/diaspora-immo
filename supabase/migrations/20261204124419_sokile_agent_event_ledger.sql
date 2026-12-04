-- Signed Resend inbox events, reduced to metadata by the server before this RPC.
-- This migration does not send mail, execute agent instructions, or modify listings.
begin;

create table public.sokile_agent_events (
  event_key text primary key,
  event_type text not null,
  inbox_id text not null,
  thread_id text not null,
  provider_email_id text,
  reply_to_email_id text,
  draft_id text,
  occurred_at timestamptz not null,
  sender_email text,
  recipient_email text,
  direction text not null check (direction in ('inbound','outbound','metadata')),
  state text not null check (state in ('received','drafted','draft_deleted','sent','triaged')),
  source text not null check (source in ('agent','api','dashboard','system')),
  labels text[] not null default '{}',
  stop_requested boolean not null default false,
  is_test boolean not null default false,
  effective_is_test boolean not null default false,
  correlated_email_id text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  deliveries integer not null default 1 check (deliveries > 0),
  check (event_key ~ '^[A-Za-z0-9_-]{1,200}$'),
  check (inbox_id ~ '^[A-Za-z0-9_-]{1,200}$'),
  check (thread_id ~ '^[A-Za-z0-9_-]{1,200}$'),
  check (event_type in ('inbox.email.received','inbox.email.sent','inbox.draft.created',
    'inbox.draft.updated','inbox.draft.sent','inbox.draft.deleted','inbox.thread.labels.updated')),
  check (cardinality(labels) <= 100)
);
create index sokile_agent_events_thread on public.sokile_agent_events(inbox_id,thread_id,occurred_at);
create index sokile_agent_events_email on public.sokile_agent_events(inbox_id,provider_email_id);
create index sokile_agent_events_draft on public.sokile_agent_events(inbox_id,draft_id) where draft_id is not null;

create table public.sokile_agent_messages (
  inbox_id text not null,
  provider_email_id text not null,
  thread_id text not null,
  sender_email text,
  received_at timestamptz not null,
  is_test boolean not null default false,
  agency_id uuid references public.sales_agencies(id),
  match_status text not null default 'unmatched' check (match_status in ('matched','unmatched','ambiguous','test')),
  state text not null default 'received' check (state in ('received','triaged','drafted','draft_deleted','sent','stopped')),
  draft_id text,
  labels text[] not null default '{}',
  stop_requested boolean not null default false,
  last_event_at timestamptz not null,
  inbound_sales_event_id uuid references public.sales_events(id),
  answered_sales_event_id uuid references public.sales_events(id),
  stop_sales_event_id uuid references public.sales_events(id),
  answered_provider_email_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (inbox_id,provider_email_id)
);
create index sokile_agent_messages_thread on public.sokile_agent_messages(inbox_id,thread_id,received_at desc);
create unique index sokile_agent_answered_email on public.sokile_agent_messages(inbox_id,answered_provider_email_id)
  where answered_provider_email_id is not null;

alter table public.sokile_agent_events enable row level security;
alter table public.sokile_agent_messages enable row level security;
revoke all on public.sokile_agent_events, public.sokile_agent_messages from public, anon, authenticated, service_role;
grant select,insert,update on public.sokile_agent_events, public.sokile_agent_messages to service_role;
grant select on public.sokile_agent_events, public.sokile_agent_messages to authenticated;
create policy sokile_agent_events_admin_read on public.sokile_agent_events for select to authenticated
  using ((select auth.uid()) is not null and (select public.sokile_is_admin()));
create policy sokile_agent_messages_admin_read on public.sokile_agent_messages for select to authenticated
  using ((select auth.uid()) is not null and (select public.sokile_is_admin()));

create function public.sokile_agent_record_event(payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $function$
declare
  p public.sokile_agent_events%rowtype;
  old public.sokile_agent_events%rowtype;
  e public.sokile_agent_events%rowtype;
  m public.sokile_agent_messages%rowtype;
  key_name text;
  expected_state text;
  expected_direction text;
  thread_test boolean;
  matched_ids uuid[];
  inbound_id text;
  event_id uuid;
  duplicate boolean := false;
  created_count integer := 0;
  pass integer;
  latest_draft_state text;
  latest_draft_id text;
  latest_labels text[];
  has_triage boolean;
  latest_event_at timestamptz;
begin
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>32768 then
    raise exception 'invalid_metadata' using errcode='22023';
  end if;
  if exists (select 1 from jsonb_object_keys(payload) k where k not in
    ('event_key','event_type','provider_email_id','reply_to_email_id','inbox_id','thread_id','draft_id',
     'occurred_at','sender_email','recipient_email','direction','state','source','labels','stop_requested','is_test')) then
    raise exception 'unknown_metadata_field' using errcode='22023';
  end if;
  foreach key_name in array array['event_key','inbox_id','thread_id'] loop
    if jsonb_typeof(payload->key_name) is distinct from 'string' or
      (payload->>key_name) !~ '^[A-Za-z0-9_-]{1,200}$' then
      raise exception 'invalid_identifier' using errcode='22023';
    end if;
  end loop;
  foreach key_name in array array['provider_email_id','reply_to_email_id','draft_id'] loop
    if payload->>key_name is not null and (jsonb_typeof(payload->key_name)<>'string' or
      (payload->>key_name) !~ '^[A-Za-z0-9_-]{1,200}$') then
      raise exception 'invalid_identifier' using errcode='22023';
    end if;
  end loop;
  foreach key_name in array array['sender_email','recipient_email'] loop
    if payload->>key_name is not null and (jsonb_typeof(payload->key_name)<>'string' or
      length(payload->>key_name)>254 or
      (payload->>key_name) !~ '^[^[:space:]<>@,;]+@[^[:space:]<>@,;]+\.[^[:space:]<>@,;]+$') then
      raise exception 'invalid_email_metadata' using errcode='22023';
    end if;
  end loop;
  foreach key_name in array array['is_test','stop_requested'] loop
    if payload ? key_name and jsonb_typeof(payload->key_name) is distinct from 'boolean' then
      raise exception 'invalid_boolean' using errcode='22023';
    end if;
  end loop;
  if jsonb_typeof(payload->'labels') is distinct from 'array' or jsonb_array_length(payload->'labels')>100 or
    exists (select 1 from jsonb_array_elements(payload->'labels') v where jsonb_typeof(v)<>'string'
      or (v#>>'{}') !~ '^[A-Za-z0-9_-]{1,200}$') then
    raise exception 'invalid_labels' using errcode='22023';
  end if;
  if jsonb_typeof(payload->'occurred_at') is distinct from 'string' or
    length(payload->>'occurred_at')>40 or (payload->>'occurred_at') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then
    raise exception 'invalid_timestamp' using errcode='22023';
  end if;
  p.event_key:=payload->>'event_key'; p.event_type:=payload->>'event_type';
  p.inbox_id:=payload->>'inbox_id'; p.thread_id:=payload->>'thread_id';
  p.provider_email_id:=payload->>'provider_email_id'; p.reply_to_email_id:=payload->>'reply_to_email_id';
  p.draft_id:=payload->>'draft_id'; p.occurred_at:=(payload->>'occurred_at')::timestamptz;
  p.sender_email:=lower(btrim(payload->>'sender_email')); p.recipient_email:=lower(btrim(payload->>'recipient_email'));
  p.direction:=payload->>'direction'; p.state:=payload->>'state'; p.source:=payload->>'source';
  p.is_test:=coalesce((payload->>'is_test')::boolean,false);
  p.stop_requested:=coalesce((payload->>'stop_requested')::boolean,false);
  select coalesce(array_agg(distinct v order by v),'{}') into p.labels from jsonb_array_elements_text(payload->'labels') v;
  expected_state:=case p.event_type when 'inbox.email.received' then 'received'
    when 'inbox.email.sent' then 'sent' when 'inbox.draft.sent' then 'sent'
    when 'inbox.draft.created' then 'drafted' when 'inbox.draft.updated' then 'drafted'
    when 'inbox.draft.deleted' then 'draft_deleted' when 'inbox.thread.labels.updated' then 'triaged' end;
  expected_direction:=case when expected_state='received' then 'inbound' when expected_state='sent' then 'outbound' else 'metadata' end;
  if expected_state is null or p.state is distinct from expected_state or p.direction is distinct from expected_direction
    or p.source is null or p.source not in ('agent','api','dashboard','system')
    or (p.event_type like 'inbox.email.%' and p.provider_email_id is null)
    or (p.event_type like 'inbox.draft.%' and p.draft_id is null) then
    raise exception 'invalid_event_contract' using errcode='22023';
  end if;

  -- One transaction per thread serializes simultaneous deliveries and all CRM effects.
  perform pg_advisory_xact_lock(hashtextextended('sokile-agent:'||p.inbox_id||':'||p.thread_id,0));
  select * into old from public.sokile_agent_events where event_key=p.event_key;
  if found then
    if row(old.event_type,old.inbox_id,old.thread_id,old.provider_email_id,old.reply_to_email_id,old.draft_id,
      old.occurred_at,old.sender_email,old.recipient_email,old.direction,old.state,old.source,old.labels,old.stop_requested,old.is_test)
      is distinct from row(p.event_type,p.inbox_id,p.thread_id,p.provider_email_id,p.reply_to_email_id,p.draft_id,
      p.occurred_at,p.sender_email,p.recipient_email,p.direction,p.state,p.source,p.labels,p.stop_requested,p.is_test) then
      raise exception 'event_replay_conflict' using errcode='22023';
    end if;
    duplicate:=true;
    update public.sokile_agent_events set deliveries=deliveries+1,last_seen_at=now() where event_key=p.event_key;
  else
    insert into public.sokile_agent_events(event_key,event_type,inbox_id,thread_id,provider_email_id,reply_to_email_id,
      draft_id,occurred_at,sender_email,recipient_email,direction,state,source,labels,stop_requested,is_test)
    values(p.event_key,p.event_type,p.inbox_id,p.thread_id,p.provider_email_id,p.reply_to_email_id,p.draft_id,
      p.occurred_at,p.sender_email,p.recipient_email,p.direction,p.state,p.source,p.labels,p.stop_requested,p.is_test);
  end if;
  select bool_or(is_test) into thread_test from public.sokile_agent_events where inbox_id=p.inbox_id and thread_id=p.thread_id;
  update public.sokile_agent_events set effective_is_test=effective_is_test or thread_test
    where inbox_id=p.inbox_id and thread_id=p.thread_id;

  -- Reconcile inbound messages first, including delayed received events and retries.
  for e in select * from public.sokile_agent_events where inbox_id=p.inbox_id and thread_id=p.thread_id
    and event_type='inbox.email.received' order by occurred_at,event_key loop
    insert into public.sokile_agent_messages(inbox_id,provider_email_id,thread_id,sender_email,received_at,is_test,last_event_at)
    values(e.inbox_id,e.provider_email_id,e.thread_id,e.sender_email,e.occurred_at,thread_test,e.occurred_at)
    on conflict(inbox_id,provider_email_id) do nothing;
    select * into m from public.sokile_agent_messages where inbox_id=e.inbox_id and provider_email_id=e.provider_email_id for update;
    if m.thread_id<>e.thread_id or (m.sender_email is not null and e.sender_email is not null and m.sender_email<>e.sender_email) then
      raise exception 'email_identity_conflict' using errcode='22023';
    end if;
    m.sender_email:=coalesce(m.sender_email,e.sender_email); m.is_test:=m.is_test or thread_test;
    m.stop_requested:=m.stop_requested or e.stop_requested;
    if m.agency_id is null and not m.is_test then
      select array_agg(id) into matched_ids from public.sales_agencies where m.sender_email is not null
        and lower(btrim(email))=m.sender_email;
      m.match_status:=case coalesce(cardinality(matched_ids),0) when 0 then 'unmatched' when 1 then 'matched' else 'ambiguous' end;
      if cardinality(matched_ids)=1 then m.agency_id:=matched_ids[1]; end if;
    end if;
    if m.is_test then m.match_status:='test'; end if;
    if m.agency_id is not null and not m.is_test and m.inbound_sales_event_id is null then
      insert into public.sales_events(agency_id,kind,channel,observed_at,evidence)
      values(m.agency_id,'inbound','Email',m.received_at,
        'Resend Inbox : message reçu ; inbox='||m.inbox_id||' ; email='||m.provider_email_id)
      returning id into m.inbound_sales_event_id;
      created_count:=created_count+1;
    end if;
    if m.stop_requested and m.stop_sales_event_id is null and not m.is_test and m.agency_id is not null then
      insert into public.sales_events(agency_id,kind,channel,observed_at,evidence)
      values(m.agency_id,'stop','Email',e.occurred_at,
        'Resend Inbox : désinscription signalée par le label dédié ; inbox='||e.inbox_id||' ; email='||m.provider_email_id)
      returning id into m.stop_sales_event_id;
      created_count:=created_count+1;
    end if;
    update public.sokile_agent_messages set sender_email=m.sender_email,is_test=m.is_test,agency_id=m.agency_id,
      match_status=m.match_status,inbound_sales_event_id=m.inbound_sales_event_id,stop_requested=m.stop_requested,
      stop_sales_event_id=m.stop_sales_event_id,state=case when m.stop_requested then 'stopped' else m.state end,updated_at=now()
      where inbox_id=m.inbox_id and provider_email_id=m.provider_email_id;
    update public.sokile_agent_events set correlated_email_id=m.provider_email_id,effective_is_test=m.is_test
      where event_key=e.event_key;
  end loop;

  -- Two passes reconcile email.sent and draft.sent even when they arrive in either order.
  for pass in 1..2 loop
    for e in select * from public.sokile_agent_events where inbox_id=p.inbox_id and thread_id=p.thread_id
      and event_type<>'inbox.email.received' order by occurred_at,event_key loop
      inbound_id:=null;
      if e.reply_to_email_id is not null then
        select provider_email_id into inbound_id from public.sokile_agent_messages
          where inbox_id=e.inbox_id and thread_id=e.thread_id and provider_email_id=e.reply_to_email_id;
      elsif e.event_type='inbox.thread.labels.updated' then
        select provider_email_id into inbound_id from public.sokile_agent_messages where inbox_id=e.inbox_id
          and thread_id=e.thread_id and received_at<=e.occurred_at order by received_at desc,provider_email_id limit 1;
      end if;
      if inbound_id is null and (e.draft_id is not null or (e.state='sent' and e.provider_email_id is not null)) then
        select x.correlated_email_id into inbound_id from public.sokile_agent_events x
          where x.inbox_id=e.inbox_id and x.thread_id=e.thread_id and x.correlated_email_id is not null
          and ((e.draft_id is not null and x.draft_id=e.draft_id)
            or (e.state='sent' and x.state='sent' and x.provider_email_id=e.provider_email_id))
          order by x.occurred_at limit 1;
      end if;
      if inbound_id is null then continue; end if;
      select * into m from public.sokile_agent_messages where inbox_id=e.inbox_id and provider_email_id=inbound_id for update;
      -- A signed sent event still requires a single recipient matching this exact inbound sender.
      if e.state='sent' and (e.provider_email_id is null or e.recipient_email is null
        or m.sender_email is null or e.recipient_email<>m.sender_email) then continue; end if;
      update public.sokile_agent_events set correlated_email_id=inbound_id,effective_is_test=m.is_test
        where event_key=e.event_key;
      m.stop_requested:=m.stop_requested or e.stop_requested;
      if e.state='sent' and m.answered_provider_email_id is null and not exists(
        select 1 from public.sokile_agent_messages x where x.inbox_id=e.inbox_id
          and x.answered_provider_email_id=e.provider_email_id and x.provider_email_id<>m.provider_email_id) then
        m.answered_provider_email_id:=e.provider_email_id;
      end if;
      if e.state='sent' and m.answered_sales_event_id is null and not m.is_test and m.agency_id is not null
        and not exists(select 1 from public.sokile_agent_messages x where x.inbox_id=e.inbox_id
          and x.answered_provider_email_id=e.provider_email_id and x.provider_email_id<>m.provider_email_id) then
        insert into public.sales_events(agency_id,kind,channel,observed_at,evidence)
        values(m.agency_id,'answered','Email',e.occurred_at,
          'Resend Inbox : réponse envoyée confirmée ; inbox='||e.inbox_id||' ; email='||e.provider_email_id)
        returning id into m.answered_sales_event_id;
        m.answered_provider_email_id:=e.provider_email_id;
        created_count:=created_count+1;
      end if;
      if m.stop_requested and m.stop_sales_event_id is null and not m.is_test and m.agency_id is not null then
        insert into public.sales_events(agency_id,kind,channel,observed_at,evidence)
        values(m.agency_id,'stop','Email',e.occurred_at,
          'Resend Inbox : désinscription signalée par le label dédié ; inbox='||e.inbox_id||' ; email='||m.provider_email_id)
        returning id into m.stop_sales_event_id;
        created_count:=created_count+1;
      end if;
      update public.sokile_agent_messages set stop_requested=m.stop_requested,answered_sales_event_id=m.answered_sales_event_id,
        answered_provider_email_id=m.answered_provider_email_id,stop_sales_event_id=m.stop_sales_event_id,updated_at=now()
        where inbox_id=m.inbox_id and provider_email_id=m.provider_email_id;
    end loop;
  end loop;

  -- Labels and drafts are independent timelines. Rebuild their projection from the
  -- ledger so a later label event never hides an earlier draft delivered afterwards.
  -- CRM proof pointers are not reset or recreated by this projection.
  for m in select * from public.sokile_agent_messages where inbox_id=p.inbox_id and thread_id=p.thread_id loop
    select state into latest_draft_state from public.sokile_agent_events
      where inbox_id=m.inbox_id and correlated_email_id=m.provider_email_id
        and state in ('drafted','draft_deleted') order by occurred_at desc,event_key desc limit 1;
    select draft_id into latest_draft_id from public.sokile_agent_events
      where inbox_id=m.inbox_id and correlated_email_id=m.provider_email_id and draft_id is not null
      order by occurred_at desc,event_key desc limit 1;
    select labels into latest_labels from public.sokile_agent_events
      where inbox_id=m.inbox_id and correlated_email_id=m.provider_email_id
        and event_type='inbox.thread.labels.updated' order by occurred_at desc,event_key desc limit 1;
    has_triage:=found;
    select max(occurred_at) into latest_event_at from public.sokile_agent_events
      where inbox_id=m.inbox_id and correlated_email_id=m.provider_email_id;
    m.state:=case when m.stop_requested then 'stopped' when m.answered_provider_email_id is not null then 'sent'
      when latest_draft_state is not null then latest_draft_state when has_triage then 'triaged' else 'received' end;
    update public.sokile_agent_messages set state=m.state,draft_id=latest_draft_id,
      labels=coalesce(latest_labels,'{}'),last_event_at=coalesce(latest_event_at,m.received_at),updated_at=now()
      where inbox_id=m.inbox_id and provider_email_id=m.provider_email_id;
  end loop;
  return jsonb_build_object('ok',true,'duplicate',duplicate,'event_key',p.event_key,'crm_events_created',created_count);
end;
$function$;
revoke all on function public.sokile_agent_record_event(jsonb) from public,anon,authenticated;
grant execute on function public.sokile_agent_record_event(jsonb) to service_role;

comment on table public.sokile_agent_events is 'Private verified Resend event metadata only. No subject, body, attachment, prompt, credential, or signature. effective_is_test is sticky across the thread.';
comment on table public.sokile_agent_messages is 'One inbound email per inbox/provider ID; exact unique CRM identity, draft status and deduplicated inbound/answered/stop evidence.';
comment on function public.sokile_agent_record_event(jsonb) is 'Service-role-only invoker RPC. Requires an authenticated server that verifies the raw Resend webhook signature and configured inbox/stop label before reducing the payload to metadata.';

commit;
