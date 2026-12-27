-- Pilot only: read-only reconciliation of immutable simulated receipts.
-- No staff enrollment, payments, real settlement, refunds or production migration.
create schema trust_finance_private;
revoke all on schema trust_finance_private from public,anon,authenticated;
create table trust_finance_private.staff (
 account_id uuid primary key references auth.users(id) on delete cascade
);
alter table trust_finance_private.staff enable row level security;
revoke all on trust_finance_private.staff from public,anon,authenticated;

create index trust_mock_receipts_report on public.trust_mock_receipts(simulated_at desc,reference);

-- The exposed RPC deliberately crosses participant RLS only for explicitly
-- enrolled finance readers. A mediator or verified provider is not finance staff.
create function public.trust_finance_report(
 period_start timestamptz, period_end timestamptz,
 country_filter text default null, currency_filter text default null,
 page_size integer default 50, page_offset integer default 0
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 me uuid := auth.uid();
 result jsonb;
begin
 if me is null or not exists(select 1 from trust_finance_private.staff s where s.account_id=me) then
  raise exception 'unavailable' using errcode='42501';
 end if;
 if period_start is null or period_end is null or
    not isfinite(period_start) or not isfinite(period_end) or
    period_end<=period_start or period_end-period_start>interval '366 days' or
    page_size is null or page_size not between 1 and 100 or
    page_offset is null or page_offset not between 0 and 100000 or
    (country_filter is not null and country_filter not in
      ('Bénin','Burkina Faso','Côte d''Ivoire','Mali','Niger','Sénégal','Togo',
       'Cameroun','Centrafrique','Congo','Gabon','Tchad')) or
    (currency_filter is not null and currency_filter not in ('EUR','CAD','GBP','USD','CHF','XOF','XAF')) then
  raise exception 'invalid filters' using errcode='22023';
 end if;
 -- Period is the receipt creation date, not settlement date. State is current
 -- at this snapshot; it is not a historical balance or actual release of funds.
 with filtered as materialized (
  select r.reference,r.simulated_at,m.country,r.currency,r.total_minor,r.fee_minor,
   r.total_minor-r.fee_minor as provider_minor,
   case when exists(select 1 from public.trust_dispute_cases d
      where d.mission=r.mission and d.provider=r.provider and d.resolved_at is null)
     then 'disputed'
     when a.phase='done' then 'split'
     else 'held' end as state
  from public.trust_mock_receipts r
  join public.trust_requests m on m.id=r.mission and m.kind='mission'
  join public.trust_applications a on a.mission=r.mission and a.provider=r.provider
  where r.simulated_at>=period_start and r.simulated_at<period_end
   and (country_filter is null or m.country=country_filter)
   and (currency_filter is null or r.currency=currency_filter)
 ), totals as (
  select currency,count(*) as receipts,
   sum(total_minor)::text as total_minor,
   sum(fee_minor)::text as gross_commission_minor,
   sum(provider_minor)::text as provider_minor,
   coalesce(sum(total_minor) filter(where state='split'),0)::text as split_total_minor,
   coalesce(sum(total_minor) filter(where state<>'split'),0)::text as held_total_minor,
   coalesce(sum(total_minor) filter(where state='disputed'),0)::text as disputed_total_minor
  from filtered group by currency
 ), entries as (
  select reference,simulated_at,country,currency,total_minor::text as total_minor,
   fee_minor::text as gross_commission_minor,provider_minor::text as provider_minor,state
  from filtered order by simulated_at desc,reference
  limit page_size offset page_offset
 )
 select jsonb_build_object(
   'simulation',true,'scope','legacy_mock_receipts','state_at',statement_timestamp(),
   'period_start',period_start,'period_end',period_end,'country_filter',country_filter,
   'currency_filter',currency_filter,'page_size',page_size,'page_offset',page_offset,
   'total_count',(select count(*) from filtered),
   'processor_cost_minor',null,'tax_minor',null,'platform_net_minor',null,
   'refunds_supported',false,'real_settlement',false,
   'totals',coalesce((select jsonb_agg(to_jsonb(t) order by t.currency) from totals t),'[]'::jsonb),
   'entries',coalesce((select jsonb_agg(to_jsonb(e) order by e.simulated_at desc,e.reference) from entries e),'[]'::jsonb)
 ) into result;
 return result;
end $$;
revoke all on function public.trust_finance_report(timestamptz,timestamptz,text,text,integer,integer)
 from public,anon,authenticated;
grant execute on function public.trust_finance_report(timestamptz,timestamptz,text,text,integer,integer)
 to authenticated;
