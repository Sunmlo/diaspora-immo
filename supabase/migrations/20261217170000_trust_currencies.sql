-- Preserve sandbox receipts in their original currency. No FX conversion.
alter table public.trust_mock_receipts
  drop constraint trust_mock_receipts_currency_check,
  add constraint trust_mock_receipts_currency_check
    check (currency in ('EUR','CAD','GBP','USD','CHF','XOF','XAF'));

create or replace function public.trust_payments(
  op text, job uuid, svc uuid, expected_minor bigint default null, expected_unit text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  me uuid := auth.uid();
  pair record;
  receipt public.trust_mock_receipts%rowtype;
  chunks text[];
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
  select a.phase, a.provider, m.owner_id as customer, s.price
    into pair
    from public.trust_applications a
    join public.trust_requests m on m.id=a.mission and m.kind='mission'
    join public.trust_requests s on s.id=a.service and s.kind='service' and s.owner_id=a.provider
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
    -- Read only the assigned provider's per-intervention rate, not the mission budget.
    chunks:=regexp_match(btrim(pair.price),'^([0-9]{1,9}([.,][0-9]{1,2})?) (EUR|CAD|GBP|USD|CHF|XOF|XAF)$');
    unit:=chunks[3];
    if chunks is null or (unit in ('XOF','XAF') and chunks[2] is not null) then
      raise exception 'invalid rate';
    end if;
    amount:=(replace(chunks[1],',','.')::numeric * case when unit in ('XOF','XAF') then 1 else 100 end)::bigint;
    if amount<5 then raise exception 'invalid rate'; end if;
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
