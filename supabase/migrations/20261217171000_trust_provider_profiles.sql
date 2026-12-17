-- Standalone provider onboarding. This table has no dependency on the marketplace pilot.
create table public.trust_provider_profiles (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  alias text not null check (length(alias)<=45 and length(btrim(alias,E' \t\r\n'))>=2),
  country text not null check (country in ('Bénin','Burkina Faso','Côte d''Ivoire','Mali','Niger','Sénégal','Togo','Cameroun','Centrafrique','Congo','Gabon','Tchad')),
  sector text not null check (sector in ('Agriculture','Commerce et boutiques','Construction et travaux','Immobilier','Élevage','Restauration','Hôtellerie et tourisme','Transport et location','Import-export et logistique','Industrie et production','Entreprises et bureaux','Démarches administratives','Vérification et investissement','Achats et approvisionnement','Études de marché','Représentation locale','Autres missions')),
  city text not null check (length(city)<=80 and length(btrim(city,E' \t\r\n'))>=1),
  training text not null check (length(training)<=120 and length(btrim(training,E' \t\r\n'))>=2),
  languages text not null check (length(languages)<=80 and length(btrim(languages,E' \t\r\n'))>=2),
  mobility text not null check (length(mobility)<=120 and length(btrim(mobility,E' \t\r\n'))>=2),
  tools text not null check (length(tools)<=120 and length(btrim(tools,E' \t\r\n'))>=2),
  details text not null check (length(details)<=1600 and length(btrim(details,E' \t\r\n'))>=20),
  frequency text not null check (frequency in ('Ponctuelle','Récurrente','Longue durée')),
  price text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trust_provider_rate check (
    case
      when price ~ '^(0|[1-9][0-9]{0,8})([.][0-9]{1,2})? (EUR|USD|GBP|CAD|CHF)$'
        then split_part(price,' ',1)::numeric>=0.05
      when price ~ '^[1-9][0-9]{0,8} (XOF|XAF)$'
        then split_part(price,' ',1)::integer>=5 and right(price,3)=
          case when country in ('Cameroun','Centrafrique','Congo','Gabon','Tchad') then 'XAF' else 'XOF' end
      else false
    end
  )
);

create function public.trust_provider_stamp() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.owner_id is distinct from old.owner_id then raise exception 'owner change prohibited'; end if;
  new.updated_at:=clock_timestamp();
  return new;
end $$;
revoke all on function public.trust_provider_stamp() from public,anon,authenticated;
create trigger trust_provider_update before update on public.trust_provider_profiles
  for each row execute function public.trust_provider_stamp();

-- Friday 18 December 2026, 00:00 in Europe/Paris. Only the wait time is public.
create function public.trust_registration_delay() returns integer
language sql stable security invoker set search_path='' as $$
  select greatest(0,ceil(extract(epoch from
    (timestamptz '2026-12-17 23:00:00+00' - statement_timestamp()))))::integer
$$;
revoke all on function public.trust_registration_delay() from public,anon,authenticated;
grant execute on function public.trust_registration_delay() to anon,authenticated;

alter table public.trust_provider_profiles enable row level security;
revoke all on public.trust_provider_profiles from public,anon,authenticated;
-- PostgREST merge-duplicates includes the natural key in SET even if unchanged.
-- Both RLS and the trigger forbid transferring a profile to a different owner.
grant select, delete,
  insert(owner_id,alias,country,sector,city,training,languages,mobility,tools,details,frequency,price),
  update(owner_id,alias,country,sector,city,training,languages,mobility,tools,details,frequency,price)
  on public.trust_provider_profiles to authenticated;
create policy trust_provider_read on public.trust_provider_profiles for select to authenticated
  using (owner_id=(select auth.uid()));
create policy trust_provider_create on public.trust_provider_profiles for insert to authenticated
  with check (owner_id=(select auth.uid()) and (select public.trust_registration_delay())=0);
create policy trust_provider_modify on public.trust_provider_profiles for update to authenticated
  using (owner_id=(select auth.uid())) with check (owner_id=(select auth.uid()) and (select public.trust_registration_delay())=0);
create policy trust_provider_remove on public.trust_provider_profiles for delete to authenticated
  using (owner_id=(select auth.uid()));
