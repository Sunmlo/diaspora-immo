-- Private metadata ledger for the explicitly enabled Instantly integration.
-- No sender, campaign, cron, provider secret or listing mutation is installed.
begin;

create table public.sokile_instantly_events (
  event_key text primary key check(event_key ~ '^instantly_[a-f0-9]{64}$'),
  workspace_id uuid not null,
  campaign_id uuid not null,
  provider_email_id uuid,
  provider_lead_id uuid,
  thread_id uuid,
  account_email text,
  lead_email text not null,
  state text not null check(state in ('received','auto_reply','unclassified_reply','campaign_sent','manual_sent','stopped','bounced')),
  occurred_at timestamptz not null,
  provider_created_at timestamptz,
  stop_reason text check(stop_reason in ('explicit_reply','provider_unsubscribed','provider_not_interested')),
  is_test boolean not null default false,
  agency_id uuid references public.sales_agencies(id),
  match_status text not null default 'unmatched' check(match_status in ('unmatched','ambiguous','matched','test')),
  crm_event_id uuid references public.sales_events(id),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  deliveries integer not null default 1,
  check(provider_email_id is not null or provider_lead_id is not null),
  check((state='stopped') = (stop_reason is not null)),
  check(lead_email=lower(btrim(lead_email)) and length(lead_email)<=254 and lead_email ~ '^[^[:space:]<>@,;]+@[^[:space:]<>@,;]+\.[^[:space:]<>@,;]+$')
);
create index sokile_instantly_events_contact on public.sokile_instantly_events(workspace_id,lead_email,occurred_at);
create unique index sokile_instantly_events_email_state on public.sokile_instantly_events(workspace_id,provider_email_id,state)
  where provider_email_id is not null;

create table public.sokile_instantly_suppressions (
  workspace_id uuid not null,
  lead_email text not null,
  source_event_key text not null references public.sokile_instantly_events(event_key),
  provider_state text not null default 'pending' check(provider_state in ('pending','submitting','confirmed')),
  provider_block_id uuid,
  attempted_at timestamptz,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  primary key(workspace_id,lead_email),
  check((provider_state='confirmed')=(provider_block_id is not null))
);

alter table public.sokile_instantly_events enable row level security;
alter table public.sokile_instantly_suppressions enable row level security;
revoke all on public.sokile_instantly_events,public.sokile_instantly_suppressions from public,anon,authenticated,service_role;
grant select,insert,update on public.sokile_instantly_events,public.sokile_instantly_suppressions to service_role;
grant select on public.sokile_instantly_events,public.sokile_instantly_suppressions to authenticated;
create policy sokile_instantly_events_admin_read on public.sokile_instantly_events for select to authenticated
  using((select auth.uid()) is not null and (select public.sokile_is_admin()));
create policy sokile_instantly_suppressions_admin_read on public.sokile_instantly_suppressions for select to authenticated
  using((select auth.uid()) is not null and (select public.sokile_is_admin()));

create function public.sokile_instantly_record_event(payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $function$
declare
  p public.sokile_instantly_events%rowtype;
  old public.sokile_instantly_events%rowtype;
  matches uuid[];
  proof uuid;
  crm_kind text;
  duplicate boolean:=false;
  created_count integer:=0;
  k text;
begin
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>8192
    or exists(select 1 from jsonb_object_keys(payload) x where x not in
      ('event_key','workspace_id','campaign_id','provider_email_id','provider_lead_id','thread_id','account_email',
       'lead_email','state','occurred_at','provider_created_at','stop_reason','is_test')) then
    raise exception 'invalid_metadata' using errcode='22023';
  end if;
  foreach k in array array['event_key','workspace_id','campaign_id','lead_email','state','occurred_at'] loop
    if jsonb_typeof(payload->k) is distinct from 'string' then raise exception 'invalid_metadata' using errcode='22023'; end if;
  end loop;
  if jsonb_typeof(payload->'is_test') is distinct from 'boolean' then raise exception 'invalid_metadata' using errcode='22023'; end if;
  p.event_key:=payload->>'event_key'; p.workspace_id:=(payload->>'workspace_id')::uuid;
  p.campaign_id:=(payload->>'campaign_id')::uuid; p.provider_email_id:=(payload->>'provider_email_id')::uuid;
  p.provider_lead_id:=(payload->>'provider_lead_id')::uuid; p.thread_id:=(payload->>'thread_id')::uuid;
  p.account_email:=lower(btrim(payload->>'account_email')); p.lead_email:=lower(btrim(payload->>'lead_email'));
  p.state:=payload->>'state'; p.occurred_at:=(payload->>'occurred_at')::timestamptz;
  p.provider_created_at:=(payload->>'provider_created_at')::timestamptz;
  p.stop_reason:=payload->>'stop_reason'; p.is_test:=(payload->>'is_test')::boolean;
  if (payload->>'occurred_at') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$'
    or (p.account_email is not null and (length(p.account_email)>254 or p.account_email !~ '^[^[:space:]<>@,;]+@[^[:space:]<>@,;]+\.[^[:space:]<>@,;]+$'))
    or (p.state not in ('stopped','bounced') and (p.provider_email_id is null or p.provider_created_at is null or p.account_email is null)) then
    raise exception 'invalid_metadata' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('sokile-instantly:'||p.workspace_id||':'||p.lead_email,0));
  select * into old from public.sokile_instantly_events where event_key=p.event_key;
  if found then
    if row(old.workspace_id,old.campaign_id,old.provider_email_id,old.lead_email,old.state,old.is_test)
      is distinct from row(p.workspace_id,p.campaign_id,p.provider_email_id,p.lead_email,p.state,p.is_test)
      or (p.provider_email_id is null and old.provider_lead_id is distinct from p.provider_lead_id)
      or (old.provider_lead_id is not null and p.provider_lead_id is not null and old.provider_lead_id<>p.provider_lead_id) then
      raise exception 'event_identity_conflict' using errcode='22023';
    end if;
    duplicate:=true;
    -- Provider status timestamps can advance. Preserve the first verified event;
    -- a later interested/active status can never clear an earlier refusal.
    update public.sokile_instantly_events set deliveries=deliveries+1,last_seen_at=now(),
      provider_lead_id=coalesce(provider_lead_id,p.provider_lead_id) where event_key=p.event_key;
  else
    insert into public.sokile_instantly_events(event_key,workspace_id,campaign_id,provider_email_id,provider_lead_id,
      thread_id,account_email,lead_email,state,occurred_at,provider_created_at,stop_reason,is_test)
    values(p.event_key,p.workspace_id,p.campaign_id,p.provider_email_id,p.provider_lead_id,p.thread_id,p.account_email,
      p.lead_email,p.state,p.occurred_at,p.provider_created_at,p.stop_reason,p.is_test);
  end if;
  select * into p from public.sokile_instantly_events where event_key=p.event_key;
  if p.is_test then
    update public.sokile_instantly_events set match_status='test' where event_key=p.event_key;
  elsif p.agency_id is null then
    select array_agg(id) into matches from public.sales_agencies where lower(btrim(email))=p.lead_email;
    p.match_status:=case coalesce(cardinality(matches),0) when 0 then 'unmatched' when 1 then 'matched' else 'ambiguous' end;
    if cardinality(matches)=1 then p.agency_id:=matches[1]; end if;
    update public.sokile_instantly_events set match_status=p.match_status,agency_id=p.agency_id where event_key=p.event_key;
  end if;
  if p.state='stopped' and not p.is_test then
    insert into public.sokile_instantly_suppressions(workspace_id,lead_email,source_event_key)
      values(p.workspace_id,p.lead_email,p.event_key) on conflict(workspace_id,lead_email) do nothing;
  end if;
  crm_kind:=case p.state when 'received' then 'inbound' when 'campaign_sent' then 'sent'
    when 'manual_sent' then 'sent' when 'stopped' then 'stop' else null end;
  if not p.is_test and p.agency_id is not null and p.crm_event_id is null and crm_kind is not null then
    if crm_kind='stop' then
      select id into proof from public.sales_events where agency_id=p.agency_id and kind='stop' order by observed_at limit 1;
    else
      -- Adopt only an exact old provider proof, never a name, count or free-form summary.
      select id into proof from public.sales_events where agency_id=p.agency_id and channel='Email'
        and kind=crm_kind and evidence ~ ('(^|[ ;])email='||p.provider_email_id::text||'([ ;]|$)')
        and evidence like 'Instantly%' order by observed_at limit 1;
    end if;
    if proof is null then
      proof:=md5('sokile-instantly-crm:'||p.event_key)::uuid;
      insert into public.sales_events(id,agency_id,kind,channel,observed_at,evidence)
      values(proof,p.agency_id,crm_kind,'Email',p.occurred_at,
        'Instantly API v2 : type='||p.state||' ; campagne='||p.campaign_id||
        case when p.provider_email_id is not null then ' ; email='||p.provider_email_id else ' ; lead='||p.provider_lead_id end||
        case when crm_kind='sent' then ' ; envoi constaté, livraison non établie' else '' end);
      created_count:=1;
    end if;
    update public.sokile_instantly_events set crm_event_id=proof where event_key=p.event_key;
  end if;
  return jsonb_build_object('ok',true,'duplicate',duplicate,'crm_events_created',created_count);
end;
$function$;

create function public.sokile_instantly_claim_suppression(p_workspace uuid,p_email text)
returns jsonb language plpgsql security invoker set search_path='' as $function$
declare changed integer;
begin
  update public.sokile_instantly_suppressions set provider_state='submitting',attempted_at=now()
    where workspace_id=p_workspace and lead_email=p_email and provider_state='pending';
  get diagnostics changed=row_count;
  return jsonb_build_object('claimed',changed=1);
end;
$function$;

create function public.sokile_instantly_confirm_suppression(p_workspace uuid,p_email text,p_block_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $function$
declare changed integer;
begin
  if p_block_id is null then raise exception 'invalid_block_reference'; end if;
  update public.sokile_instantly_suppressions set provider_state='confirmed',provider_block_id=p_block_id,confirmed_at=coalesce(confirmed_at,now())
    where workspace_id=p_workspace and lead_email=p_email and (provider_block_id is null or provider_block_id=p_block_id);
  get diagnostics changed=row_count;
  if changed<>1 then raise exception 'unknown_or_conflicting_suppression'; end if;
  return jsonb_build_object('ok',true);
end;
$function$;

revoke all on function public.sokile_instantly_record_event(jsonb),public.sokile_instantly_claim_suppression(uuid,text),
  public.sokile_instantly_confirm_suppression(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.sokile_instantly_record_event(jsonb),public.sokile_instantly_claim_suppression(uuid,text),
  public.sokile_instantly_confirm_suppression(uuid,text,uuid) to service_role;

comment on table public.sokile_instantly_events is 'Metadata verified through Instantly API v2. No message bodies. Sent is not delivered; manual_sent is not proof of a correlated reply. Tests excluded from CRM.';
comment on table public.sokile_instantly_suppressions is 'Sticky exact-email refusals. Read provider blocklist before any new claim. Never repeat an uncertain POST; reconcile by readback. No unblocking function.';
commit;
