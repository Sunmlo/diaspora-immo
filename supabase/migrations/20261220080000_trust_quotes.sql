-- Private versioned quotes in the isolated pilot. A quote is for one intervention.
-- Accepting it assigns the mission, but never creates a charge or authorization.
create table public.trust_quotes_history (
 mission uuid not null,
 provider uuid not null,
 version integer not null check(version>0),
 currency text not null check(currency in ('EUR','CAD','GBP','USD','CHF','XOF','XAF')),
 total_minor bigint not null check(total_minor between 5 and 99999999999),
 scope text not null check(length(btrim(scope)) between 10 and 800),
 proposed_at timestamptz not null default clock_timestamp(),
 accepted_at timestamptz,
 primary key(mission,provider,version),
 foreign key(mission,provider) references public.trust_applications(mission,provider) on delete cascade
);
create unique index trust_one_accepted_quote on public.trust_quotes_history(mission,provider) where accepted_at is not null;
alter table public.trust_quotes_history enable row level security;
revoke all on public.trust_quotes_history from public,anon,authenticated;

create function public.trust_quote_assignment_guard() returns trigger
 language plpgsql security definer set search_path='' as $$
begin
 if old.phase='pending' and new.phase='assigned' and not exists(
  select 1 from public.trust_quotes_history q where q.mission=new.mission and q.provider=new.provider and q.accepted_at is not null
 ) then raise exception 'accept quote first'; end if;
 return new;
end $$;
revoke all on function public.trust_quote_assignment_guard() from public,anon,authenticated;
create trigger trust_quote_assignment before update of phase on public.trust_applications
for each row execute function public.trust_quote_assignment_guard();

create function public.trust_quotes(op text, job uuid, svc uuid, expected_version integer default null,
 amount_minor bigint default null, unit text default null, description text default null)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid();
 pair record;
 q public.trust_quotes_history%rowtype;
 txt text:=btrim(description);
 current_version integer;
begin
 if me is null or op is null or op not in ('view','offer','accept') then raise exception 'unavailable'; end if;
 -- All mutations of the quote and assignment share the application lock.
 select a.provider,a.phase,a.shortlisted,m.owner_id as customer,m.country
 into pair from public.trust_applications a
 join public.trust_requests m on m.id=a.mission and m.kind='mission'
 join public.trust_requests s on s.id=a.service and s.kind='service' and s.owner_id=a.provider
 where a.mission=job and a.service=svc and me in (a.provider,m.owner_id)
 for update of a;
 if not found then raise exception 'unavailable'; end if;
 select * into q from public.trust_quotes_history h where h.mission=job and h.provider=pair.provider order by h.version desc limit 1;
 current_version:=coalesce(q.version,0);
 if op='offer' then
  if me<>pair.provider or pair.phase<>'pending' or expected_version is distinct from current_version then raise exception 'quote unavailable or stale'; end if;
  if amount_minor is null or amount_minor not between 5 and 99999999999
   or unit is null or unit not in ('EUR','CAD','GBP','USD','CHF','XOF','XAF')
   or (unit='XOF' and pair.country not in ('Bénin','Burkina Faso','Côte d''Ivoire','Mali','Niger','Sénégal','Togo'))
   or (unit='XAF' and pair.country not in ('Cameroun','Centrafrique','Congo','Gabon','Tchad'))
   or txt is null or length(txt) not between 10 and 800 then raise exception 'invalid quote'; end if;
  insert into public.trust_quotes_history(mission,provider,version,currency,total_minor,scope)
   values(job,pair.provider,current_version+1,unit,amount_minor,txt) returning * into q;
  -- An internal notice only; the price and scope stay in the private quote.
  insert into public.trust_thread(mission,provider,by_client,kind,body)
   values(job,pair.provider,false,'message','Devis proposé ou actualisé. Consultez le devis de la candidature.');
 elsif op='accept' then
  if me<>pair.customer or pair.phase<>'pending' or not pair.shortlisted or q.version is null
   or expected_version is distinct from q.version or q.accepted_at is not null then raise exception 'quote unavailable or stale'; end if;
  update public.trust_quotes_history h set accepted_at=clock_timestamp()
   where h.mission=job and h.provider=pair.provider and h.version=q.version returning * into q;
  perform public.trust_matches('assign',job,svc,null);
  pair.phase:='assigned';
 end if;
 return jsonb_build_object('phase',pair.phase,'shortlisted',pair.shortlisted,'version',coalesce(q.version,0),
  'unit',q.currency,'total',q.total_minor,'scope',q.scope,'proposedAt',q.proposed_at,'acceptedAt',q.accepted_at);
end $$;
revoke all on function public.trust_quotes(text,uuid,uuid,integer,bigint,text,text) from public,anon;
grant execute on function public.trust_quotes(text,uuid,uuid,integer,bigint,text,text) to authenticated;

create or replace function public.trust_payments(
  op text, job uuid, svc uuid, expected_minor bigint default null, expected_unit text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  me uuid := auth.uid();
  pair record;
  receipt public.trust_mock_receipts%rowtype;
  unit text;
  amount bigint;
  fee bigint;
  paused boolean;
  state text := 'quote';
begin
  if me is null or op is null or op not in ('view','simulate') then
    raise exception 'unavailable';
  end if;
  -- Serializes concurrent submissions with assignment and completion.
  select a.phase, a.provider, m.owner_id as customer, q.currency as quote_unit, q.total_minor as quote_total
    into pair
    from public.trust_applications a
    join public.trust_requests m on m.id=a.mission and m.kind='mission'
    join public.trust_requests s on s.id=a.service and s.kind='service' and s.owner_id=a.provider
    left join public.trust_quotes_history q on q.mission=a.mission and q.provider=a.provider and q.accepted_at is not null
    where a.mission=job and a.service=svc and me in (m.owner_id,a.provider)
      and a.phase in ('assigned','delivered','done')
    for update of a;
  if not found or (op='simulate' and me<>pair.customer) then
    raise exception 'unavailable';
  end if;

  select exists(
    select 1 from public.trust_dispute_cases d
    where d.mission=job and d.provider=pair.provider and d.resolved_at is null
  ) into paused;
  select * into receipt from public.trust_mock_receipts where mission=job and provider=pair.provider;
  if not found then
    -- For new assignments the accepted quote is the immutable amount. Old
    -- assignments without an accepted quote cannot start a new simulation.
    unit:=pair.quote_unit;
    amount:=pair.quote_total;
    if unit is null or amount is null then raise exception 'accepted quote required'; end if;
    fee:=(amount+2)/5;
    if op='simulate' then
      if paused then raise exception 'dispute pending'; end if;
      if amount is distinct from expected_minor or unit is distinct from expected_unit then
        raise exception 'refresh quote';
      end if;
      insert into public.trust_mock_receipts(mission,provider,currency,total_minor)
        values(job,pair.provider,unit,amount) returning * into receipt;
    end if;
  end if;

  if receipt.reference is not null then
    unit:=receipt.currency;
    amount:=receipt.total_minor;
    fee:=receipt.fee_minor;
    if op='simulate' and (amount is distinct from expected_minor or unit is distinct from expected_unit) then
      raise exception 'refresh quote';
    end if;
    -- The split is a view of the existing receipt. Only the client's final
    -- validation (phase done) makes the simulated allocation visible as complete.
    state:=case when pair.phase='done' then 'split' else 'recorded' end;
  end if;
  return jsonb_build_object(
    'simulation',true,'paused',paused,'state',state,'phase',pair.phase,
    'unit',unit,'total',amount,'fee',fee,'net',amount-fee,
    'reference',receipt.reference,'time',receipt.simulated_at,
    'canSimulate',me=pair.customer and state='quote' and not paused
  );
end $$;
revoke all on function public.trust_payments(text,uuid,uuid,bigint,text) from public,anon;
grant execute on function public.trust_payments(text,uuid,uuid,bigint,text) to authenticated;
