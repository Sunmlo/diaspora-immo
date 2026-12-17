-- Only this RPC can open requests in the public, limited onboarding release.
-- Do not disable the extended four-argument pilot when testing its full schema.
do $$ begin
 if to_regprocedure('public.trust_matches(text,uuid,uuid)') is not null then
  revoke execute on function public.trust_matches(text,uuid,uuid) from public,anon,authenticated;
  revoke insert(kind,sector,country,city,frequency,details,price,profile) on public.trust_requests from authenticated;
 end if;
end $$;

create function public.trust_client_requests(op text default 'list',payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 me uuid:=auth.uid();
 place text:=btrim(payload->>'city');
 skill text:=nullif(btrim(payload->>'required_skill'),'');
 body text:=btrim(payload->>'details');
 budget text:=nullif(btrim(payload->>'price'),'');
begin
 if me is null then raise exception 'authentication required'; end if;
 if op='open' then
  -- Serialize the quota and duplicate checks for this author.
  perform pg_advisory_xact_lock(hashtextextended('trust-client:'||me::text,0));
  if public.trust_skill_words(place) is null or (skill is not null and public.trust_skill_words(skill) is null)
   or concat_ws(' ',place,skill,body) ~* '(@|https?://|www[.]|wa[.]me/|t[.]me/|([0-9][ ()./-]*){7}[0-9])'
   or length(btrim(body,E' \r\n\t'))<20 then raise exception 'invalid request'; end if;
  if budget is not null then
   if budget !~ '^((0|[1-9][0-9]{0,8})([.][0-9]{1,2})? (EUR|USD|GBP|CAD|CHF)|[1-9][0-9]{0,8} (XOF|XAF))$'
    then raise exception 'invalid price'; end if;
   if right(budget,3) in ('XOF','XAF') then
    if split_part(budget,' ',1)::int<5 or right(budget,3)<>(
     case when payload->>'country' in ('Cameroun','Centrafrique','Congo','Gabon','Tchad') then 'XAF' else 'XOF' end)
     then raise exception 'invalid price'; end if;
   elsif split_part(budget,' ',1)::numeric<0.05 then raise exception 'invalid price';
   end if;
  end if;
  if (select count(*) from public.trust_requests where owner_id=me and kind='mission' and created_at>now()-interval '24 hours')>=10
    then raise exception 'quota'; end if;
  if exists(select from public.trust_requests m where m.owner_id=me and m.kind='mission'
    and m.accepting and m.country=payload->>'country' and m.sector=payload->>'sector'
    and public.trust_opportunity_city(m.city)=public.trust_opportunity_city(place)
    and lower(m.details)=lower(body)) then raise exception 'duplicate' using errcode='23505'; end if;
  insert into public.trust_requests(owner_id,kind,sector,country,city,frequency,details,price,required_skill,accepting)
   values(me,'mission',payload->>'sector',payload->>'country',place,payload->>'frequency',body,budget,skill,true);
 elsif op='close' then
  update public.trust_requests set accepting=false
   where id=(payload->>'id')::uuid and owner_id=me and kind='mission' and accepting;
  if not found then raise exception 'unavailable'; end if;
 elsif op is distinct from 'list' then raise exception 'unavailable';
 end if;
 return (
  select coalesce(jsonb_agg(jsonb_build_object(
   'id',m.id,'sector',m.sector,'country',m.country,'city',m.city,'frequency',m.frequency,
   'details',m.details,'price',m.price,'required_skill',m.required_skill,'created_at',m.created_at,
   'accepting',m.accepting,'candidates',(
    select coalesce(jsonb_agg(jsonb_build_object(
     'alias',s.profile->>'alias','training',s.profile->>'training','provider_type',s.profile->>'provider_type',
     'languages',s.profile->>'languages','tools',s.profile->>'tools','mobility',s.profile->>'mobility',
     'city',s.city,'details',s.details,'frequency',s.frequency,'price',s.price) order by a.created_at desc),'[]'::jsonb)
     from public.trust_applications a join public.trust_requests s on s.id=a.service and s.owner_id=a.provider
     where a.mission=m.id and s.kind='service'
   )) order by m.created_at desc),'[]'::jsonb)
   from public.trust_requests m where m.owner_id=me and m.kind='mission'
 );
end $$;
revoke all on function public.trust_client_requests(text,jsonb) from public,anon,authenticated;
-- A separate release grant opens this route to authenticated users.
create function public.trust_client_available() returns boolean language sql stable security definer set search_path='' as $$
 select has_function_privilege('authenticated','public.trust_client_requests(text,jsonb)','execute')
$$;
revoke all on function public.trust_client_available() from public,anon,authenticated;
grant execute on function public.trust_client_available() to anon,authenticated;
