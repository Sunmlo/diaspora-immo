-- Service-only switch and durable outbox for the bounded basic reply worker.
-- No sending is enabled by this migration. No conversation bodies are stored.
begin;

create table public.sokile_agent_dispatch_config (
  id text primary key default 'commercial' check (id='commercial'),
  enabled boolean not null default false,
  daily_limit integer not null default 20 check (daily_limit between 1 and 20),
  hourly_limit integer not null default 5 check (hourly_limit between 1 and 5),
  updated_at timestamptz not null default now()
);
insert into public.sokile_agent_dispatch_config(id,enabled) values('commercial',false);

create table public.sokile_agent_outbox (
  id uuid primary key default gen_random_uuid(),
  inbox_id text not null,
  inbound_email_id text not null,
  thread_id text not null,
  event_key text not null references public.sokile_agent_events(event_key),
  draft_id text not null,
  agency_id uuid references public.sales_agencies(id),
  action text not null default 'basic_reply_v1' check (action='basic_reply_v1'),
  state text not null check (state in ('claimed','submitted','sent','needs_review','suppressed','preview')),
  code text check (code ~ '^[a-z][a-z0-9_]{0,79}$'),
  template_id text check (template_id in ('free_v1','site_v1','presentation_v1')),
  content_hash text check (content_hash ~ '^[a-f0-9]{64}$'),
  lease_token uuid,
  lease_expires_at timestamptz,
  attempts integer not null default 0 check (attempts between 0 and 5),
  submitted_at timestamptz,
  sent_at timestamptz,
  provider_email_id text check (provider_email_id ~ '^[A-Za-z0-9_-]{1,200}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (inbox_id,inbound_email_id) references public.sokile_agent_messages(inbox_id,provider_email_id),
  unique(inbox_id,inbound_email_id,action),
  check (state<>'sent' or (provider_email_id is not null and submitted_at is not null and sent_at is not null)),
  check (state<>'submitted' or submitted_at is not null)
);
create unique index sokile_agent_outbox_provider on public.sokile_agent_outbox(inbox_id,provider_email_id)
  where provider_email_id is not null;
create index sokile_agent_outbox_budget on public.sokile_agent_outbox(submitted_at) where submitted_at is not null;
create index sokile_agent_outbox_thread on public.sokile_agent_outbox(inbox_id,thread_id,state);

alter table public.sokile_agent_dispatch_config enable row level security;
alter table public.sokile_agent_outbox enable row level security;
revoke all on public.sokile_agent_dispatch_config,public.sokile_agent_outbox from public,anon,authenticated,service_role;
grant select,update on public.sokile_agent_dispatch_config to service_role;
grant select,insert,update on public.sokile_agent_outbox to service_role;

create function public.sokile_agent_dispatch_readiness()
returns jsonb language sql stable security invoker set search_path='' as $function$
  select jsonb_build_object('enabled',enabled,'daily_limit',daily_limit,'hourly_limit',hourly_limit)
  from public.sokile_agent_dispatch_config where id='commercial';
$function$;

create function public.sokile_agent_dispatch_context(p_event_key text)
returns jsonb language plpgsql stable security invoker set search_path='' as $function$
declare
  e public.sokile_agent_events%rowtype;
  m public.sokile_agent_messages%rowtype;
  o public.sokile_agent_outbox%rowtype;
  c public.sokile_agent_dispatch_config%rowtype;
  matches uuid[];
  blocker text;
begin
  select * into c from public.sokile_agent_dispatch_config where id='commercial';
  if not found then raise exception 'dispatch_configuration_missing'; end if;
  select * into e from public.sokile_agent_events where event_key=p_event_key;
  if not found then return jsonb_build_object('state','pending'); end if;
  if e.source<>'agent' or e.event_type not in ('inbox.draft.created','inbox.draft.updated') or e.draft_id is null then
    return jsonb_build_object('state','ignored');
  end if;
  select * into m from public.sokile_agent_messages where inbox_id=e.inbox_id and thread_id=e.thread_id
    and provider_email_id=coalesce(e.correlated_email_id,e.reply_to_email_id);
  if not found then return jsonb_build_object('state','pending'); end if;
  select array_agg(id) into matches from public.sales_agencies
    where m.sender_email is not null and lower(btrim(email))=m.sender_email;
  if cardinality(matches)=1 then
    if exists(select 1 from public.sales_events where agency_id=matches[1] and kind='stop') then blocker:='opt_out'; end if;
  else blocker:=case when coalesce(cardinality(matches),0)=0 then 'unknown_contact' else 'ambiguous_contact' end;
  end if;
  if m.stop_requested or m.state='stopped' or exists(select 1 from public.sokile_agent_events
    where inbox_id=e.inbox_id and thread_id=e.thread_id and stop_requested) then blocker:='opt_out'; end if;
  if blocker is distinct from 'opt_out' and (m.state='sent' or m.answered_provider_email_id is not null
    or m.answered_sales_event_id is not null or exists(select 1 from public.sokile_agent_events
      where inbox_id=e.inbox_id and thread_id=e.thread_id and direction='outbound' and occurred_at>=m.received_at)) then blocker:='already_answered'; end if;
  if blocker is null and exists(select 1 from public.sokile_agent_messages x where x.inbox_id=e.inbox_id
    and x.thread_id=e.thread_id and x.provider_email_id<>m.provider_email_id and x.received_at>=m.received_at) then blocker:='newer_request'; end if;
  if blocker is null and (m.state='draft_deleted' or (m.draft_id is not null and m.draft_id<>e.draft_id)) then blocker:='draft_changed'; end if;
  if blocker is null and exists(select 1 from public.sokile_agent_events x where x.inbox_id=e.inbox_id
    and x.draft_id=e.draft_id and x.event_type in ('inbox.draft.created','inbox.draft.updated') and x.source<>'agent') then blocker:='draft_changed'; end if;
  if blocker is null and (m.received_at<now()-interval '24 hours' or m.received_at>now()+interval '5 minutes') then blocker:='stale_message'; end if;
  select * into o from public.sokile_agent_outbox where inbox_id=e.inbox_id and inbound_email_id=m.provider_email_id and action='basic_reply_v1';
  return jsonb_build_object('state','ready','enabled',c.enabled,'inbox_id',e.inbox_id,'thread_id',e.thread_id,
    'inbound_email_id',m.provider_email_id,'draft_id',e.draft_id,'source',e.source,
    'sender_email',m.sender_email,'received_at',m.received_at,'draft_event_at',e.occurred_at,'agency_id',case when cardinality(matches)=1 then matches[1] else null end,
    'is_test',m.is_test or e.effective_is_test,'blocker',blocker,'outbox_state',o.state);
end;
$function$;

create function public.sokile_agent_dispatch_decision(p_event_key text,p_state text,p_code text)
returns jsonb language plpgsql security invoker set search_path='' as $function$
declare
  v jsonb;
  o public.sokile_agent_outbox%rowtype;
  stop_id uuid;
begin
  if p_state not in ('needs_review','suppressed','preview') or p_state is null
    or p_code is null or p_code !~ '^[a-z][a-z0-9_]{0,79}$' then raise exception 'invalid_dispatch_decision'; end if;
  v:=public.sokile_agent_dispatch_context(p_event_key);
  if v->>'state'<>'ready' then return v; end if;
  perform pg_advisory_xact_lock(hashtextextended('sokile-agent:'||(v->>'inbox_id')||':'||(v->>'thread_id'),0));
  v:=public.sokile_agent_dispatch_context(p_event_key);
  if p_state='preview' and not (v->>'is_test')::boolean then raise exception 'preview_requires_test'; end if;
  insert into public.sokile_agent_outbox(inbox_id,inbound_email_id,thread_id,event_key,draft_id,agency_id,state,code)
  values(v->>'inbox_id',v->>'inbound_email_id',v->>'thread_id',p_event_key,v->>'draft_id',(v->>'agency_id')::uuid,p_state,p_code)
  on conflict(inbox_id,inbound_email_id,action) do nothing;
  select * into o from public.sokile_agent_outbox where inbox_id=v->>'inbox_id' and inbound_email_id=v->>'inbound_email_id' and action='basic_reply_v1' for update;
  if o.submitted_at is null and o.state<>'sent' then
    update public.sokile_agent_outbox set state=p_state,code=p_code,lease_expires_at=null,updated_at=now() where id=o.id;
  end if;
  -- The provider stop label or an explicit stop request is sticky in the CRM.
  if p_code='opt_out' and not (v->>'is_test')::boolean and v->>'agency_id' is not null then
    if not exists(select 1 from public.sales_events where agency_id=(v->>'agency_id')::uuid and kind='stop') then
      insert into public.sales_events(agency_id,kind,channel,observed_at,evidence)
      values((v->>'agency_id')::uuid,'stop','Email',now(),
        'Agent Sokilé : désinscription observée ; inbox='||(v->>'inbox_id')||' ; email='||(v->>'inbound_email_id')) returning id into stop_id;
    end if;
    update public.sokile_agent_messages set stop_requested=true,state='stopped',
      stop_sales_event_id=coalesce(stop_sales_event_id,stop_id),updated_at=now()
      where inbox_id=v->>'inbox_id' and provider_email_id=v->>'inbound_email_id';
  end if;
  return jsonb_build_object('state',p_state);
end;
$function$;

create function public.sokile_agent_dispatch_claim(p_event_key text,p_template text,p_content_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $function$
declare
  v jsonb;
  o public.sokile_agent_outbox%rowtype;
  c public.sokile_agent_dispatch_config%rowtype;
  hourly_used integer;
  daily_used integer;
begin
  if p_template is null or p_template not in ('free_v1','site_v1','presentation_v1')
    or p_content_hash is null or p_content_hash !~ '^[a-f0-9]{64}$' then raise exception 'invalid_reply_template'; end if;
  -- Shared across inboxes: claims reserve capacity before network I/O.
  perform pg_advisory_xact_lock(hashtextextended('sokile-agent-dispatch-budget',0));
  v:=public.sokile_agent_dispatch_context(p_event_key);
  if v->>'state'<>'ready' then return v; end if;
  perform pg_advisory_xact_lock(hashtextextended('sokile-agent:'||(v->>'inbox_id')||':'||(v->>'thread_id'),0));
  v:=public.sokile_agent_dispatch_context(p_event_key);
  if not (v->>'enabled')::boolean then return jsonb_build_object('state','disabled'); end if;
  if (v->>'is_test')::boolean then return public.sokile_agent_dispatch_decision(p_event_key,'preview','test_no_send'); end if;
  if v->>'inbox_id' not in ('12e5e1ce-f693-42b1-9fe1-e806975c6230','ae9b8ad5-54ec-4953-92d4-7b50db5b73c2') then
    return public.sokile_agent_dispatch_decision(p_event_key,'needs_review','inbox_not_allowed');
  end if;
  if v->>'blocker' is not null then
    return public.sokile_agent_dispatch_decision(p_event_key,case when v->>'blocker' in ('opt_out','already_answered') then 'suppressed' else 'needs_review' end,v->>'blocker');
  end if;
  select * into o from public.sokile_agent_outbox where inbox_id=v->>'inbox_id' and inbound_email_id=v->>'inbound_email_id' and action='basic_reply_v1' for update;
  if found then
    if o.state='submitted' or o.submitted_at is not null then return jsonb_build_object('state',case when o.state='sent' then 'sent' else 'needs_review' end,'code','already_submitted'); end if;
    if o.state<>'claimed' then return jsonb_build_object('state',o.state,'code',o.code); end if;
    if o.lease_expires_at>now() then return jsonb_build_object('state','pending','code','lease_busy'); end if;
    if o.attempts>=5 then return public.sokile_agent_dispatch_decision(p_event_key,'needs_review','retry_limit'); end if;
    if o.content_hash is distinct from p_content_hash or o.template_id is distinct from p_template then
      return public.sokile_agent_dispatch_decision(p_event_key,'needs_review','template_changed');
    end if;
  end if;
  if exists(select 1 from public.sokile_agent_outbox x where x.inbox_id=v->>'inbox_id' and x.thread_id=v->>'thread_id'
    and x.inbound_email_id<>v->>'inbound_email_id' and x.submitted_at is not null and x.state<>'sent') then
    return public.sokile_agent_dispatch_decision(p_event_key,'needs_review','thread_submission_uncertain');
  end if;
  if exists(select 1 from public.sokile_agent_outbox x where x.inbox_id=v->>'inbox_id' and x.thread_id=v->>'thread_id'
    and x.inbound_email_id<>v->>'inbound_email_id' and x.state='claimed' and x.lease_expires_at>now()) then
    return jsonb_build_object('state','pending','code','thread_busy');
  end if;
  select * into c from public.sokile_agent_dispatch_config where id='commercial';
  select count(*) filter(where submitted_at>=now()-interval '1 hour' or (state='claimed' and lease_expires_at>now())),
    count(*) filter(where submitted_at>=now()-interval '24 hours' or (state='claimed' and lease_expires_at>now()))
    into hourly_used,daily_used from public.sokile_agent_outbox;
  if hourly_used>=c.hourly_limit or daily_used>=c.daily_limit then return jsonb_build_object('state','deferred','code','rate_limited'); end if;
  if o.id is null then
    insert into public.sokile_agent_outbox(inbox_id,inbound_email_id,thread_id,event_key,draft_id,agency_id,state,template_id,
      content_hash,lease_token,lease_expires_at,attempts)
    values(v->>'inbox_id',v->>'inbound_email_id',v->>'thread_id',p_event_key,v->>'draft_id',(v->>'agency_id')::uuid,
      'claimed',p_template,p_content_hash,gen_random_uuid(),now()+interval '2 minutes',1) returning * into o;
  else
    update public.sokile_agent_outbox set event_key=p_event_key,draft_id=v->>'draft_id',lease_token=gen_random_uuid(),
      lease_expires_at=now()+interval '2 minutes',attempts=attempts+1,code=null,updated_at=now()
      where id=o.id returning * into o;
  end if;
  return jsonb_build_object('state','claimed','id',o.id,'token',o.lease_token);
end;
$function$;

create function public.sokile_agent_dispatch_cancel(p_id uuid,p_token uuid,p_code text)
returns jsonb language plpgsql security invoker set search_path='' as $function$
declare o public.sokile_agent_outbox%rowtype;
begin
  if p_code is null or p_code !~ '^[a-z][a-z0-9_]{0,79}$' then raise exception 'invalid_dispatch_code'; end if;
  select * into o from public.sokile_agent_outbox where id=p_id for update;
  if not found or o.lease_token is distinct from p_token then return jsonb_build_object('state','stale_lease'); end if;
  if o.state='claimed' and o.submitted_at is null then
    update public.sokile_agent_outbox set state=case when p_code='pre_send_unavailable' then 'claimed' else 'needs_review' end,
      code=p_code,lease_expires_at=now()-interval '1 second',updated_at=now() where id=p_id;
  end if;
  return jsonb_build_object('state','released');
end;
$function$;

create function public.sokile_agent_dispatch_submit(p_id uuid,p_token uuid)
returns jsonb language plpgsql security invoker set search_path='' as $function$
declare o public.sokile_agent_outbox%rowtype; v jsonb; c public.sokile_agent_dispatch_config%rowtype; hourly_used integer; daily_used integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('sokile-agent-dispatch-budget',0));
  select * into o from public.sokile_agent_outbox where id=p_id;
  if not found then return jsonb_build_object('state','needs_review','code','unknown_outbox'); end if;
  perform pg_advisory_xact_lock(hashtextextended('sokile-agent:'||o.inbox_id||':'||o.thread_id,0));
  select * into o from public.sokile_agent_outbox where id=p_id for update;
  if o.state<>'claimed' or o.lease_token is distinct from p_token or o.lease_expires_at<=now() or o.submitted_at is not null then
    return jsonb_build_object('state','needs_review','code','stale_lease');
  end if;
  select * into c from public.sokile_agent_dispatch_config where id='commercial' for update;
  v:=public.sokile_agent_dispatch_context(o.event_key);
  if v->>'state'<>'ready' or not (v->>'enabled')::boolean or (v->>'is_test')::boolean or v->>'blocker' is not null then
    update public.sokile_agent_outbox set state='suppressed',code=coalesce(v->>'blocker',case when not (v->>'enabled')::boolean then 'dispatch_disabled' else 'unsafe_context' end),
      lease_expires_at=null,updated_at=now() where id=p_id;
    return jsonb_build_object('state','suppressed','code','final_gate_rejected');
  end if;
  select count(*) filter(where submitted_at>=now()-interval '1 hour' or (state='claimed' and lease_expires_at>now())),
    count(*) filter(where submitted_at>=now()-interval '24 hours' or (state='claimed' and lease_expires_at>now()))
    into hourly_used,daily_used from public.sokile_agent_outbox where id<>p_id;
  if hourly_used>=c.hourly_limit or daily_used>=c.daily_limit then
    update public.sokile_agent_outbox set code='rate_limited',lease_expires_at=now()-interval '1 second',updated_at=now() where id=p_id;
    return jsonb_build_object('state','deferred','code','rate_limited');
  end if;
  update public.sokile_agent_outbox set state='submitted',submitted_at=now(),updated_at=now() where id=p_id;
  return jsonb_build_object('state','submitted','idempotency_key','sokile-basic/'||p_id::text);
end;
$function$;

create function public.sokile_agent_dispatch_finish(p_id uuid,p_token uuid,p_provider_id text,p_code text)
returns jsonb language plpgsql security invoker set search_path='' as $function$
declare o public.sokile_agent_outbox%rowtype; m public.sokile_agent_messages%rowtype; proof uuid;
begin
  if (p_provider_id is not null and p_provider_id !~ '^[A-Za-z0-9_-]{1,200}$') or
    (p_code is not null and p_code !~ '^[a-z][a-z0-9_]{0,79}$') or
    (p_provider_id is null and p_code is null) then raise exception 'invalid_dispatch_result'; end if;
  select * into o from public.sokile_agent_outbox where id=p_id;
  if not found then raise exception 'unknown_outbox'; end if;
  perform pg_advisory_xact_lock(hashtextextended('sokile-agent:'||o.inbox_id||':'||o.thread_id,0));
  select * into o from public.sokile_agent_outbox where id=p_id for update;
  if o.lease_token is distinct from p_token or o.submitted_at is null then raise exception 'stale_dispatch_result'; end if;
  if o.state='sent' then
    if p_provider_id is distinct from o.provider_email_id then raise exception 'provider_result_conflict'; end if;
    return jsonb_build_object('state','sent');
  end if;
  if p_provider_id is null then
    update public.sokile_agent_outbox set state='needs_review',code=p_code,lease_expires_at=null,updated_at=now() where id=p_id;
    return jsonb_build_object('state','needs_review');
  end if;
  update public.sokile_agent_outbox set state='sent',code=null,provider_email_id=p_provider_id,sent_at=now(),lease_expires_at=null,updated_at=now() where id=p_id;
  select * into m from public.sokile_agent_messages where inbox_id=o.inbox_id and provider_email_id=o.inbound_email_id for update;
  if not m.is_test and m.answered_sales_event_id is null and o.agency_id is not null then
    insert into public.sales_events(agency_id,kind,channel,observed_at,evidence)
    values(o.agency_id,'answered','Email',now(),
      'Agent Sokilé : réponse acceptée par Resend ; modèle='||o.template_id||' ; inbox='||o.inbox_id||' ; email='||p_provider_id)
    returning id into proof;
    update public.sokile_agent_messages set state=case when stop_requested then 'stopped' else 'sent' end,
      answered_sales_event_id=proof,answered_provider_email_id=p_provider_id,updated_at=now()
      where inbox_id=o.inbox_id and provider_email_id=o.inbound_email_id;
  end if;
  return jsonb_build_object('state','sent');
end;
$function$;

revoke all on function public.sokile_agent_dispatch_readiness(),public.sokile_agent_dispatch_context(text),
  public.sokile_agent_dispatch_decision(text,text,text),public.sokile_agent_dispatch_claim(text,text,text),
  public.sokile_agent_dispatch_cancel(uuid,uuid,text),public.sokile_agent_dispatch_submit(uuid,uuid),
  public.sokile_agent_dispatch_finish(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.sokile_agent_dispatch_readiness(),public.sokile_agent_dispatch_context(text),
  public.sokile_agent_dispatch_decision(text,text,text),public.sokile_agent_dispatch_claim(text,text,text),
  public.sokile_agent_dispatch_cancel(uuid,uuid,text),public.sokile_agent_dispatch_submit(uuid,uuid),
  public.sokile_agent_dispatch_finish(uuid,uuid,text,text) to service_role;

comment on table public.sokile_agent_dispatch_config is 'Service-only immediate kill switch. Disabled at installation. Rolling caps across both inboxes: at most 20 submissions/24h and 5/hour.';
comment on table public.sokile_agent_outbox is 'No message bodies. One durable basic response per inbound provider ID. Never automatically retry submitted or uncertain rows, even after provider idempotency expiry.';
commit;
