-- Recurring agency catalogues. No source or credential is exposed publicly.
-- Clients can read their connections; mutations and run RPCs are server-only.
begin;
set local lock_timeout='5s';

create table public.catalog_connections (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references auth.users(id) on delete cascade,
 name text not null check(length(name) between 2 and 160),
 source_url text not null check(source_url like 'https://%' and length(source_url)<=2500),
 format text not null check(format in('website','json','csv','xml')),
 country text not null, city text not null default '',
 agency_name text not null, contact_name text not null, contact_email text not null, contact_phone text not null,
 status text not null default 'draft' check(status in('draft','active','paused')),
 consent_at timestamptz, consent_version integer,
 last_run_at timestamptz,last_status text,last_summary jsonb not null default '{}',
 next_run_at timestamptz, running_run_id uuid,lease_expires_at timestamptz,
 failure_count integer not null default 0 check(failure_count>=0),
 revision bigint not null default 1,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(owner_id,source_url),
 check(status<>'active' or (consent_at is not null and consent_version=1))
);
create function public.catalog_connection_revision() returns trigger language plpgsql security invoker set search_path='' as $$
begin new.revision:=old.revision+1;new.updated_at:=clock_timestamp();return new;end $$;
create trigger catalog_connection_revision before update on public.catalog_connections for each row execute function public.catalog_connection_revision();
revoke all on function public.catalog_connection_revision() from public,anon,authenticated;
grant execute on function public.catalog_connection_revision() to service_role;
create table public.catalog_runs (
 id uuid primary key default gen_random_uuid(),
 connection_id uuid not null references public.catalog_connections(id) on delete cascade,
 status text not null default 'running' check(status in('running','completed','failed')),
 started_at timestamptz not null default now(),finished_at timestamptz,
 summary jsonb not null default '{}',error_code text
);
create table public.catalog_items (
 connection_id uuid not null references public.catalog_connections(id) on delete cascade,
 external_id text not null check(length(external_id) between 1 and 200),
 property_id bigint references public.properties(id) on delete set null,
 content_hash text,material_hash text,
 source_photos jsonb not null default '[]',uploaded_photos text[] not null default '{}',
 source_status text not null default 'unknown' check(source_status in('available','unavailable','unknown')),
 payload jsonb not null default '{}',warnings jsonb not null default '[]',
 last_seen_run_id uuid references public.catalog_runs(id),last_seen_at timestamptz not null default now(),
 last_attempt_at timestamptz,
 missing_runs integer not null default 0 check(missing_runs>=0),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 primary key(connection_id,external_id)
);
create unique index catalog_one_mapping_per_property on public.catalog_items(property_id) where property_id is not null;
create index catalog_connections_due on public.catalog_connections(next_run_at) where status='active';
create index catalog_runs_history on public.catalog_runs(connection_id,started_at desc);
alter table public.catalog_connections enable row level security;
alter table public.catalog_runs enable row level security;
alter table public.catalog_items enable row level security;
revoke all on public.catalog_connections,public.catalog_runs,public.catalog_items from public,anon,authenticated;
grant select on public.catalog_connections,public.catalog_runs,public.catalog_items to authenticated;
grant all on public.catalog_connections,public.catalog_runs,public.catalog_items to service_role;
create policy catalog_connection_read on public.catalog_connections for select to authenticated using(owner_id=(select auth.uid()) or (select public.sokile_is_admin()));
create policy catalog_runs_read on public.catalog_runs for select to authenticated using(exists(select 1 from public.catalog_connections c where c.id=connection_id and (c.owner_id=(select auth.uid()) or (select public.sokile_is_admin()))));
create policy catalog_items_read on public.catalog_items for select to authenticated using(exists(select 1 from public.catalog_connections c where c.id=connection_id and (c.owner_id=(select auth.uid()) or (select public.sokile_is_admin()))));

create function public.catalog_claim_run(p_connection_id uuid,p_force boolean default false)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.catalog_connections%rowtype;r public.catalog_runs%rowtype;
begin
 select * into c from public.catalog_connections where id=p_connection_id for update;
 if not found or c.status<>'active' or c.consent_at is null then raise exception 'catalog_not_active';end if;
 if c.running_run_id is not null and c.lease_expires_at>now() then raise exception 'catalog_busy';end if;
 if c.running_run_id is not null then update public.catalog_runs set status='failed',finished_at=now(),error_code='lease_expired' where id=c.running_run_id and status='running';end if;
 if not p_force and (c.next_run_at is null or c.next_run_at>now()) then return jsonb_build_object('skipped',true);end if;
 if c.last_run_at>now()-interval '60 seconds' then raise exception 'catalog_busy';end if;
 insert into public.catalog_runs(connection_id) values(c.id) returning * into r;
 update public.catalog_connections set running_run_id=r.id,lease_expires_at=now()+interval '8 minutes',updated_at=now() where id=c.id;
 return to_jsonb(r)||jsonb_build_object('connection',to_jsonb(c));
end $$;

create function public.catalog_fail_run(p_run_id uuid,p_error_code text)
returns void language plpgsql security invoker set search_path='' as $$
declare r public.catalog_runs%rowtype;
begin
 select * into r from public.catalog_runs where id=p_run_id;
 if not found then return;end if;
 perform 1 from public.catalog_connections where id=r.connection_id for update;
 select * into r from public.catalog_runs where id=p_run_id for update;
 if not found or r.status<>'running' then return;end if;
 update public.catalog_runs set status='failed',finished_at=now(),error_code=case when p_error_code ~ '^[a-z0-9_]{1,60}$' then p_error_code else 'sync_failed' end where id=r.id;
 update public.catalog_connections set running_run_id=null,lease_expires_at=null,last_run_at=now(),last_status='failed',failure_count=failure_count+1,last_summary=jsonb_build_object('error_code',case when p_error_code ~ '^[a-z0-9_]{1,60}$' then p_error_code else 'sync_failed' end),next_run_at=case when status='active' then now()+make_interval(mins=>least(1440,(15*power(2,least(failure_count,6)))::integer)) else null end,updated_at=now() where id=r.connection_id and running_run_id=r.id;
end $$;

create function public.catalog_apply_run(p_run_id uuid,p_items jsonb,p_complete boolean default false,p_warnings jsonb default '[]')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 r public.catalog_runs%rowtype;c public.catalog_connections%rowtype;m public.catalog_items%rowtype;
 p public.properties%rowtype;i jsonb;ref text;v_details jsonb;v_photos text[];matching bigint[];v_summary jsonb;
 n_created integer:=0;n_updated integer:=0;n_withdrawn integer:=0;n_unchanged integer:=0;n_blocked integer:=0;n_deferred integer:=0;n_linked integer:=0;
 n_known integer:=0;n_missing integer:=0;missing_guard boolean:=false;material_changed boolean;linking boolean;
begin
 select * into r from public.catalog_runs where id=p_run_id;
 if not found then raise exception 'catalog_run_expired';end if;
 -- Always lock connection before run; this is the same order as claim/pause.
 select * into c from public.catalog_connections where id=r.connection_id for update;
 select * into r from public.catalog_runs where id=p_run_id for update;
 if r.status='completed' then return r.summary;end if;
 if r.status<>'running' or c.running_run_id is distinct from r.id or c.lease_expires_at<now() then raise exception 'catalog_run_expired';end if;
 if c.status<>'active' or c.consent_at is null then raise exception 'catalog_not_active';end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>500 or octet_length(p_items::text)>10000000 then raise exception 'catalog_invalid_items';end if;
 for i in select value from jsonb_array_elements(p_items) loop
  ref:=i->>'external_id';
  if ref is null or length(ref) not between 1 and 200 then n_blocked:=n_blocked+1;continue;end if;
  select * into m from public.catalog_items where connection_id=c.id and external_id=ref for update;
  insert into public.catalog_items(connection_id,external_id,source_status,payload,warnings,last_seen_run_id)
   values(c.id,ref,case when i->>'status' in('available','unavailable') then i->>'status' else 'unknown' end,i,coalesce(i->'warnings','[]'),r.id)
   on conflict(connection_id,external_id) do update set source_status=excluded.source_status,payload=excluded.payload,warnings=excluded.warnings,last_seen_run_id=r.id,last_seen_at=now(),missing_runs=0,updated_at=now();
  if coalesce((i->>'attempted')::boolean,false) then update public.catalog_items set last_attempt_at=now() where connection_id=c.id and external_id=ref;end if;
  if not coalesce((i->>'valid')::boolean,false) then n_blocked:=n_blocked+1;continue;end if;
  if coalesce((i->>'deferred')::boolean,false) then n_deferred:=n_deferred+1;continue;end if;
  linking:=false;
  if m.property_id is null and i->>'status'<>'unavailable' then
   -- An exact property URL takes precedence over reusable software references.
   -- Reference-only matches also require the same agency, country and source
   -- host when the legacy import recorded one. Never reassign an identity.
   select array_agg(id) into matching from public.properties where owner_id=c.owner_id and nullif(i->>'source_url','') is not null and details->>'import_source_url'=i->>'source_url';
   if coalesce(cardinality(matching),0)=0 then
    select array_agg(id) into matching from public.properties where owner_id=c.owner_id and details->>'import_reference'=ref
     and lower(trim(agency_name))=lower(trim(c.agency_name)) and country=coalesce(nullif(i->>'country',''),c.country)
     and (nullif(details->>'import_source_url','') is null or
      lower(regexp_replace(substring(details->>'import_source_url' from '^https?://([^/:?#]+)'),'^www[.]',''))=lower(regexp_replace(substring(coalesce(nullif(i->>'source_url',''),c.source_url) from '^https?://([^/:?#]+)'),'^www[.]','')));
    if coalesce(cardinality(matching),0)=0 and exists(select 1 from public.properties where owner_id=c.owner_id and details->>'import_reference'=ref) then
     update public.catalog_items set warnings=warnings||jsonb_build_array('Référence déjà utilisée pour une autre identité ou origine : rattachement manuel requis.') where connection_id=c.id and external_id=ref;
     n_blocked:=n_blocked+1;continue;
    end if;
   end if;
   if coalesce(cardinality(matching),0)>1 or (coalesce(cardinality(matching),0)=1 and exists(select 1 from public.catalog_items where property_id=matching[1])) then
    update public.catalog_items set warnings=warnings||jsonb_build_array('Doublon existant à examiner : aucun bien modifié.') where connection_id=c.id and external_id=ref;
    n_blocked:=n_blocked+1;continue;
   elsif cardinality(matching)=1 then
    m.property_id:=matching[1];linking:=true;
   end if;
  end if;
  p:=null;
  if m.property_id is not null then
   select * into p from public.properties where id=m.property_id and owner_id=c.owner_id for update;
   if not found or p.assisted_agency_id is not null or lower(trim(p.agency_name)) is distinct from lower(trim(c.agency_name)) or p.country is distinct from coalesce(nullif(i->>'country',''),c.country) or
    (nullif(p.details->>'import_source_url','') is not null and (linking or nullif(i->>'source_url','') is not null) and lower(regexp_replace(substring(p.details->>'import_source_url' from '^https?://([^/:?#]+)'),'^www[.]','')) is distinct from lower(regexp_replace(substring(coalesce(nullif(i->>'source_url',''),c.source_url) from '^https?://([^/:?#]+)'),'^www[.]',''))) then
    update public.catalog_items set warnings=warnings||jsonb_build_array('Rattachement existant à examiner par Sokilé.') where connection_id=c.id and external_id=ref;
    n_blocked:=n_blocked+1;continue;
   end if;
   if linking then
    update public.catalog_items set property_id=m.property_id where connection_id=c.id and external_id=ref;
    n_linked:=n_linked+1;
   end if;
  end if;
  if i->>'status'='unavailable' then
   if p.id is not null and (p.status is distinct from 'retiree' or p.active is distinct from false or p.verified is distinct from false) then
    update public.properties set status='retiree',active=false,verified=false,validated_at=null,moderation_note='Retiré du catalogue source : ne pas publier sans une nouvelle confirmation de disponibilité.',updated_at=now() where id=p.id;
    n_withdrawn:=n_withdrawn+1;
   else n_unchanged:=n_unchanged+1;end if;
  elsif m.content_hash is not distinct from i->>'content_hash' and p.id is not null and m.source_status<>'unavailable' then n_unchanged:=n_unchanged+1;
  else
   if coalesce(i->>'title','')='' or i->>'transaction' not in('vente','location') or (i->>'price')::numeric<=0 or (i->>'price')::numeric<>trunc((i->>'price')::numeric) or nullif(i->>'country','') is null or nullif(i->>'city','') is null then raise exception 'catalog_invalid_item';end if;
   select coalesce(array_agg(value),array[]::text[]) into v_photos from jsonb_array_elements_text(coalesce(i->'uploaded_photos','[]'));
   if cardinality(v_photos)>20 or exists(select 1 from unnest(v_photos) u where u not like 'https://%/storage/v1/object/public/photos-verified/annonces/'||c.owner_id::text||'/catalog/'||c.id::text||'/%') then raise exception 'catalog_invalid_photos';end if;
   v_details:=jsonb_build_object('import_reference',ref,'import_method','catalog','catalog_connection_id',c.id,'import_source_url',i->>'source_url','publication_authorized',true,'publication_authorized_at',c.consent_at,'rent_period',i->>'price_period');
   if p.id is null then
    insert into public.properties(owner_id,user_email,user_name,user_phone,agency_name,advertiser_type,professional_activity,title,type,transaction,nature,country,city,neighborhood,price,price_eur,surface,rooms,bathrooms,description,tags,details,photos,status,active,verified,moderation_note)
    values(c.owner_id,c.contact_email,c.contact_name,c.contact_phone,c.agency_name,'pro','agence',i->>'title',case when i->>'transaction'='location' then 'Location' else 'Vente' end,i->>'transaction',i->>'nature',i->>'country',i->>'city',coalesce(i->>'neighborhood',''),(i->>'price')::bigint,round((i->>'price')::numeric/655.957)::integer,(i->>'surface')::integer,(i->>'rooms')::integer,(i->>'bathrooms')::integer,i->>'description',array[]::text[],v_details,v_photos,'en_attente',false,false,'Catalogue connecté : vérifier le bien, les informations et les photos avant publication.') returning * into p;
    n_created:=n_created+1;
   else
    material_changed:=m.material_hash is distinct from i->>'material_hash' or m.source_status='unavailable';
    if material_changed then
     update public.properties set title=i->>'title',type=case when i->>'transaction'='location' then 'Location' else 'Vente' end,transaction=i->>'transaction',nature=i->>'nature',country=i->>'country',city=i->>'city',neighborhood=coalesce(i->>'neighborhood',''),price=(i->>'price')::bigint,price_eur=round((i->>'price')::numeric/655.957)::integer,surface=(i->>'surface')::integer,rooms=(i->>'rooms')::integer,bathrooms=(i->>'bathrooms')::integer,description=i->>'description',photos=v_photos,details=coalesce(p.details,'{}')||v_details,status='en_attente',active=false,verified=false,validated_at=null,moderation_note='Catalogue actualisé : les informations ou photos ont changé. Vérification requise avant publication.',motif_rejet=null,submitted_at=now(),updated_at=now() where id=p.id;
    else
     -- Price-only updates preserve the existing review decision and expiry.
     -- In particular, they never re-enable a withdrawn/rejected property.
     begin
      update public.properties set price=(i->>'price')::bigint,price_eur=round((i->>'price')::numeric/655.957)::integer,updated_at=now() where id=p.id and price is distinct from (i->>'price')::bigint;
     exception when others then
      -- An expired professional dossier can reject even a price-only edit of
      -- an approved property. Keep the new price pending instead of bypassing
      -- that guard or failing every other property in the batch.
      update public.properties set price=(i->>'price')::bigint,price_eur=round((i->>'price')::numeric/655.957)::integer,status='en_attente',active=false,verified=false,validated_at=null,moderation_note='Prix actualisé : la validation du bien ou du dossier professionnel doit être renouvelée.',updated_at=now() where id=p.id;
     end;
    end if;
    n_updated:=n_updated+1;
   end if;
  end if;
  update public.catalog_items set property_id=coalesce(p.id,m.property_id),content_hash=i->>'content_hash',material_hash=i->>'material_hash',source_photos=coalesce(i->'photos','[]'),uploaded_photos=case when i->>'status'='unavailable' then uploaded_photos else array(select jsonb_array_elements_text(coalesce(i->'uploaded_photos','[]'))) end,updated_at=now() where connection_id=c.id and external_id=ref;
 end loop;
 -- Absence is meaningful only in a non-empty, complete structured snapshot.
 -- Two consecutive snapshots are required. Large disappearances remain held.
 if p_complete and c.format in('json','xml') and jsonb_array_length(p_items)>0 and n_blocked=0 then
  select count(*),count(*) filter(where last_seen_run_id is distinct from r.id) into n_known,n_missing from public.catalog_items where connection_id=c.id and property_id is not null and source_status<>'unavailable';
  missing_guard:=n_missing>0 and n_missing::numeric/greatest(n_known,1)>0.5;
  if not missing_guard then
   update public.catalog_items set missing_runs=missing_runs+1 where connection_id=c.id and property_id is not null and last_seen_run_id is distinct from r.id and source_status<>'unavailable';
   for m in select * from public.catalog_items where connection_id=c.id and property_id is not null and missing_runs>=2 and source_status<>'unavailable' loop
    select * into p from public.properties where id=m.property_id and owner_id=c.owner_id for update;
    if not found or p.assisted_agency_id is not null or lower(trim(p.agency_name)) is distinct from lower(trim(c.agency_name)) or p.country is distinct from coalesce(nullif(m.payload->>'country',''),c.country) then
     update public.catalog_items set warnings=warnings||jsonb_build_array('Identité du bien modifiée : retrait automatique suspendu.') where connection_id=c.id and external_id=m.external_id;
     n_blocked:=n_blocked+1;continue;
    end if;
    update public.properties set status='retiree',active=false,verified=false,validated_at=null,moderation_note='Absent de deux catalogues complets : nouvelle confirmation de disponibilité requise.',updated_at=now() where id=m.property_id and (status is distinct from 'retiree' or active is distinct from false or verified is distinct from false);
    if found then n_withdrawn:=n_withdrawn+1;end if;
    update public.catalog_items set source_status='unavailable',updated_at=now() where connection_id=c.id and external_id=m.external_id;
   end loop;
  end if;
 end if;
 v_summary:=jsonb_build_object('received',jsonb_array_length(p_items),'created',n_created,'updated',n_updated,'withdrawn',n_withdrawn,'unchanged',n_unchanged,'blocked',n_blocked,'deferred',n_deferred,'linked',n_linked,'complete',p_complete,'missing_guard',missing_guard,'warnings',coalesce(p_warnings,'[]'));
 update public.catalog_runs set status='completed',finished_at=now(),summary=v_summary where id=r.id;
 update public.catalog_connections set running_run_id=null,lease_expires_at=null,last_run_at=now(),last_status=case when n_blocked+n_deferred>0 or missing_guard then 'attention' else 'completed' end,last_summary=v_summary,failure_count=0,next_run_at=now()+case when n_deferred>0 then interval '15 minutes' else interval '1 day' end,updated_at=now() where id=c.id;
 return v_summary;
end $$;

revoke all on function public.catalog_claim_run(uuid,boolean),public.catalog_fail_run(uuid,text),public.catalog_apply_run(uuid,jsonb,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.catalog_claim_run(uuid,boolean),public.catalog_fail_run(uuid,text),public.catalog_apply_run(uuid,jsonb,boolean,jsonb) to service_role;
commit;
