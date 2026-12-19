-- Only the reviewer controls the visibility of each photo.
alter table public.trust_reviews add column shared_slots smallint[] not null default '{}';
create index trust_portfolio_service on public.trust_applications(service,mission);

create function public.trust_photo_access(job uuid,svc uuid,slot integer default null,visible boolean default null)
returns smallint[] language plpgsql security definer set search_path='' as $$
declare
 slots smallint[];
begin
 if slot is null and visible is null then
  select v.shared_slots into slots from public.trust_reviews v
  join public.trust_applications a using(mission,provider)
  join public.trust_requests m on m.id=a.mission
  where a.mission=job and a.service=svc and auth.uid() in (m.owner_id,a.provider);
 elsif slot between 0 and 2 and visible is not null then
  update public.trust_reviews v set shared_slots=case
    when not visible then array_remove(v.shared_slots,slot::smallint)
    when slot=any(v.shared_slots) then v.shared_slots
    else array_append(v.shared_slots,slot::smallint) end
  from public.trust_applications a join public.trust_requests m on m.id=a.mission
  where a.mission=job and a.service=svc and a.phase='done' and m.owner_id=auth.uid()
    and v.mission=a.mission and v.provider=a.provider and slot<jsonb_array_length(v.photos)
  returning v.shared_slots into slots;
 end if;
 if slots is null then raise exception 'unavailable'; end if;
 return slots;
end $$;
revoke all on function public.trust_photo_access(uuid,uuid,integer,boolean) from public,anon;
grant execute on function public.trust_photo_access(uuid,uuid,integer,boolean) to authenticated;

-- Public gallery contains approved photo bytes only. No account or mission details.
create function public.trust_gallery(svc uuid,skip_count integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(g.pic),'[]'::jsonb) from (
  select v.photos->n.pos::integer as pic
  from public.trust_applications a join public.trust_reviews v using(mission,provider)
  cross join lateral unnest(v.shared_slots) as n(pos)
  where a.service=svc and a.phase='done'
  order by v.created_at desc,v.mission,n.pos limit 6 offset greatest(0,skip_count)
 ) g;
$$;
revoke all on function public.trust_gallery(uuid,integer) from public;
grant execute on function public.trust_gallery(uuid,integer) to anon,authenticated;
