-- PILOT ONLY: synthetic PSP exercise. Deliberately separate from mission receipts,
-- user accounts (except the finance permission check), actual PSPs and webhooks.
-- No staff enrollment, actual money, card/account details or outbound transport.
-- Reading financial reports does not grant the right to create scenarios.
create table trust_finance_private.simulation_operators (
 account_id uuid primary key references trust_finance_private.staff(account_id) on delete cascade
);
alter table trust_finance_private.simulation_operators enable row level security;
revoke all on trust_finance_private.simulation_operators from public,anon,authenticated;

create table trust_finance_private.simulated_attempts (
 reference uuid primary key,
 created_at timestamptz not null default clock_timestamp(),
 country text not null check (country in ('Bénin','Burkina Faso','Côte d''Ivoire','Mali','Niger','Sénégal','Togo','Cameroun','Centrafrique','Congo','Gabon','Tchad')),
 currency text not null check (currency in ('EUR','CAD','GBP','USD','CHF','XOF','XAF')),
 method text not null check (method in ('card','orange_money','wave','mtn','moov')),
 attempted_minor bigint not null check (attempted_minor between 5 and 99999999999),
 state text not null default 'prepared' check (state in ('prepared','failed','held','split','refunded')),
 disputed boolean not null default false,
 captured_minor bigint not null default 0,
 refunded_minor bigint not null default 0,
 held_minor bigint not null default 0,
 commission_minor bigint not null default 0,
 provider_minor bigint not null default 0,
 check (captured_minor in (0,attempted_minor) and refunded_minor between 0 and captured_minor),
 check (held_minor>=0 and commission_minor>=0 and provider_minor>=0),
 check (captured_minor-refunded_minor=held_minor+commission_minor+provider_minor),
 check ((state in ('prepared','failed') and captured_minor=0 and not disputed) or
        (state='held' and captured_minor>refunded_minor and held_minor=captured_minor-refunded_minor) or
        (state='split' and captured_minor>refunded_minor and held_minor=0 and commission_minor=(captured_minor-refunded_minor+2)/5) or
        (state='refunded' and captured_minor=refunded_minor and captured_minor>0 and not disputed))
);
create table trust_finance_private.simulated_events (
 seq bigint generated always as identity primary key,
 event_id uuid not null unique,
 reference uuid not null references trust_finance_private.simulated_attempts(reference),
 occurred_at timestamptz not null default clock_timestamp(),
 operation text not null check (operation in ('prepare','fail','capture','release','dispute_open','dispute_close','refund')),
 input_minor bigint,
 captured_delta bigint not null,
 refunded_delta bigint not null,
 held_delta bigint not null,
 commission_delta bigint not null,
 provider_delta bigint not null,
 state_after text not null,
 disputed_after boolean not null,
 check (captured_delta>=0 and refunded_delta>=0 and
        captured_delta-refunded_delta=held_delta+commission_delta+provider_delta)
);
create index trust_simulated_events_period on trust_finance_private.simulated_events(occurred_at desc,seq desc);
create index trust_simulated_events_reference on trust_finance_private.simulated_events(reference,seq);
alter table trust_finance_private.simulated_attempts enable row level security;
alter table trust_finance_private.simulated_events enable row level security;
revoke all on trust_finance_private.simulated_attempts,trust_finance_private.simulated_events from public,anon,authenticated;

-- Idempotency is scoped to the synthetic event UUID, and conflicting replays
-- fail. A row lock serializes events on one attempt. A failed attempt is final;
-- retry requires a fresh synthetic reference. No endpoint receives PSP webhooks.
create function public.trust_simulated_psp_event(
 simulation boolean, attempt_ref uuid, event_ref uuid, op text,
 amount_minor bigint default null, country_input text default null,
 currency_input text default null, method_input text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid := auth.uid();
 a trust_finance_private.simulated_attempts%rowtype;
 old_a trust_finance_private.simulated_attempts%rowtype;
 prior trust_finance_private.simulated_events%rowtype;
 fee bigint;
 duplicate_event boolean := false;
begin
 if simulation is distinct from true or me is null or not exists(
   select 1 from trust_finance_private.simulation_operators s where s.account_id=me
 ) then raise exception 'unavailable' using errcode='42501'; end if;
 if attempt_ref is null or event_ref is null or op is null or
    op not in ('prepare','fail','capture','release','dispute_open','dispute_close','refund') then
   raise exception 'invalid event' using errcode='22023';
 end if;
 if op='prepare' then
   if amount_minor is null or amount_minor not between 5 and 99999999999 or
      country_input is null or currency_input is null or method_input is null then
      raise exception 'invalid event' using errcode='22023';
   end if;
   insert into trust_finance_private.simulated_attempts(reference,country,currency,method,attempted_minor)
    values(attempt_ref,country_input,currency_input,method_input,amount_minor)
    on conflict(reference) do nothing;
 elsif country_input is not null or currency_input is not null or method_input is not null or
       (op='refund' and (amount_minor is null or amount_minor<=0)) or
       (op<>'refund' and amount_minor is not null) then
   raise exception 'invalid event' using errcode='22023';
 end if;
 select * into a from trust_finance_private.simulated_attempts where reference=attempt_ref for update;
 if not found then raise exception 'unknown synthetic attempt' using errcode='22023'; end if;
 old_a:=a;
 if op='prepare' and (a.country is distinct from country_input or a.currency is distinct from currency_input or
                     a.method is distinct from method_input or a.attempted_minor is distinct from amount_minor) then
    raise exception 'conflicting attempt' using errcode='22023';
 end if;
 select * into prior from trust_finance_private.simulated_events where event_id=event_ref;
 if found then
   if prior.reference is distinct from attempt_ref or prior.operation is distinct from op or
      prior.input_minor is distinct from amount_minor then
      raise exception 'conflicting event' using errcode='22023';
   end if;
   duplicate_event:=true;
 else
   case op
    when 'prepare' then
      if exists(select 1 from trust_finance_private.simulated_events where reference=attempt_ref) then
       raise exception 'attempt already prepared' using errcode='22023';
      end if;
    when 'fail' then
      if a.state<>'prepared' then raise exception 'invalid transition' using errcode='22023'; end if;
      a.state:='failed';
    when 'capture' then
      if a.state<>'prepared' then raise exception 'invalid transition' using errcode='22023'; end if;
      a.state:='held'; a.captured_minor:=a.attempted_minor; a.held_minor:=a.attempted_minor;
    when 'release' then
      if a.state<>'held' or a.disputed then raise exception 'invalid transition' using errcode='22023'; end if;
      a.state:='split'; a.commission_minor:=(a.held_minor+2)/5;
      a.provider_minor:=a.held_minor-a.commission_minor; a.held_minor:=0;
    when 'dispute_open' then
      if a.state not in ('held','split') or a.disputed then raise exception 'invalid transition' using errcode='22023'; end if;
      a.disputed:=true;
    when 'dispute_close' then
      if a.state not in ('held','split') or not a.disputed then raise exception 'invalid transition' using errcode='22023'; end if;
      a.disputed:=false;
    when 'refund' then
      if a.state not in ('held','split') or a.disputed or amount_minor>a.captured_minor-a.refunded_minor then
       raise exception 'invalid refund' using errcode='22023';
      end if;
      a.refunded_minor:=a.refunded_minor+amount_minor;
      if a.state='held' then
        a.held_minor:=a.held_minor-amount_minor;
      else
        -- Recompute the target commission on the exact remainder. The delta is
        -- the contra entry, avoiding cumulative rounding from separate refunds.
        fee:=(a.captured_minor-a.refunded_minor+2)/5;
        a.commission_minor:=fee;
        a.provider_minor:=a.captured_minor-a.refunded_minor-fee;
      end if;
      if a.captured_minor=a.refunded_minor then a.state:='refunded'; end if;
   end case;
   update trust_finance_private.simulated_attempts set
      state=a.state,disputed=a.disputed,captured_minor=a.captured_minor,refunded_minor=a.refunded_minor,
      held_minor=a.held_minor,commission_minor=a.commission_minor,provider_minor=a.provider_minor
    where reference=attempt_ref;
   insert into trust_finance_private.simulated_events
    (event_id,reference,operation,input_minor,captured_delta,refunded_delta,held_delta,commission_delta,provider_delta,state_after,disputed_after)
    values(event_ref,attempt_ref,op,amount_minor,a.captured_minor-old_a.captured_minor,a.refunded_minor-old_a.refunded_minor,
    a.held_minor-old_a.held_minor,a.commission_minor-old_a.commission_minor,a.provider_minor-old_a.provider_minor,a.state,a.disputed);
 end if;
 -- Replay returns latest snapshot, not an instruction to apply another movement.
 return jsonb_build_object('simulation',true,'real_settlement',false,'duplicate',duplicate_event,
    'reference',a.reference,'currency',a.currency,'state',a.state,'disputed',a.disputed,
    'attempted_minor',a.attempted_minor::text,'captured_minor',a.captured_minor::text,
    'refunded_minor',a.refunded_minor::text,'held_minor',a.held_minor::text,
    'commission_allocated_minor',a.commission_minor::text,'provider_allocated_minor',a.provider_minor::text,
    'processor_cost_minor',null,'tax_minor',null,'platform_net_minor',null);
end $$;
revoke all on function public.trust_simulated_psp_event(boolean,uuid,uuid,text,bigint,text,text,text) from public,anon,authenticated;
grant execute on function public.trust_simulated_psp_event(boolean,uuid,uuid,text,bigint,text,text,text) to authenticated;

-- Reporting movements over a UTC period, not period-end balances. Signed
-- deltas may be negative (e.g. refund after split). Never aggregate currencies.
create function public.trust_simulated_psp_report(
 period_start timestamptz, period_end timestamptz,
 country_filter text default null, currency_filter text default null,
 page_size integer default 50, page_offset integer default 0
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); result jsonb;
begin
 if me is null or not exists(select 1 from trust_finance_private.staff s where s.account_id=me) then
   raise exception 'unavailable' using errcode='42501';
 end if;
 if period_start is null or period_end is null or not isfinite(period_start) or not isfinite(period_end) or
    period_end<=period_start or period_end-period_start>interval '366 days' or
    page_size is null or page_size not between 1 and 100 or page_offset is null or page_offset not between 0 and 100000 or
    (country_filter is not null and country_filter not in ('Bénin','Burkina Faso','Côte d''Ivoire','Mali','Niger','Sénégal','Togo','Cameroun','Centrafrique','Congo','Gabon','Tchad')) or
    (currency_filter is not null and currency_filter not in ('EUR','CAD','GBP','USD','CHF','XOF','XAF')) then
    raise exception 'invalid filters' using errcode='22023';
 end if;
 with filtered as materialized (
   select e.seq,e.event_id,e.reference,e.occurred_at,e.operation,e.state_after,e.disputed_after,
     a.country,a.currency,a.method,e.captured_delta,e.refunded_delta,e.held_delta,e.commission_delta,e.provider_delta
   from trust_finance_private.simulated_events e join trust_finance_private.simulated_attempts a on a.reference=e.reference
   where e.occurred_at>=period_start and e.occurred_at<period_end and
     (country_filter is null or a.country=country_filter) and (currency_filter is null or a.currency=currency_filter)
 ), totals as (
   select currency,count(*) as events,
    count(*) filter(where operation='fail') as failures,
    sum(captured_delta)::text as captured_delta,sum(refunded_delta)::text as refunded_delta,
    sum(held_delta)::text as held_delta,sum(commission_delta)::text as commission_delta,sum(provider_delta)::text as provider_delta
   from filtered group by currency
 ), entries as (
    select seq,event_id,reference,occurred_at,operation,state_after,disputed_after,country,currency,method,
      captured_delta::text,refunded_delta::text,held_delta::text,commission_delta::text,provider_delta::text
    from filtered order by occurred_at desc,seq desc limit page_size offset page_offset
 )
 select jsonb_build_object('simulation',true,'real_settlement',false,'scope','synthetic_psp_movements',
    'period_start',period_start,'period_end',period_end,'country_filter',country_filter,'currency_filter',currency_filter,
    'page_size',page_size,'page_offset',page_offset,'total_count',(select count(*) from filtered),
    'processor_cost_minor',null,'tax_minor',null,'platform_net_minor',null,
    'totals',coalesce((select jsonb_agg(to_jsonb(t) order by t.currency) from totals t),'[]'::jsonb),
    'entries',coalesce((select jsonb_agg(to_jsonb(e)-'seq' order by e.occurred_at desc,e.seq desc) from entries e),'[]'::jsonb))
 into result;
 return result;
end $$;
revoke all on function public.trust_simulated_psp_report(timestamptz,timestamptz,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.trust_simulated_psp_report(timestamptz,timestamptz,text,text,integer,integer) to authenticated;
