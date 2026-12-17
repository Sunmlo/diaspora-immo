create table public.trust_requests (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 created_at timestamptz not null default now(),
 kind text not null check (kind in ('service','mission')),
 sector text not null check (sector in ('Agriculture','Commerce et boutiques','Construction et travaux','Immobilier','Élevage','Restauration','Hôtellerie et tourisme','Transport et location','Import-export et logistique','Industrie et production','Entreprises et bureaux','Démarches administratives','Vérification et investissement','Achats et approvisionnement','Études de marché','Représentation locale','Autres missions')),
 country text not null check (country in ('Bénin','Burkina Faso','Côte d''Ivoire','Mali','Niger','Sénégal','Togo','Cameroun','Centrafrique','Congo','Gabon','Tchad')),
 city text not null check (length(trim(city)) between 1 and 80),
 frequency text not null check (frequency in ('Ponctuelle','Récurrente','Longue durée')),
 details text not null check (length(trim(details)) between 20 and 1600),
 price text check (length(price)<=55)
);
create index trust_owner_requests on public.trust_requests(owner_id,created_at desc);
alter table public.trust_requests enable row level security;
revoke all on public.trust_requests from public, anon, authenticated;
grant select,insert(kind,sector,country,city,frequency,details,price) on public.trust_requests to authenticated;
create policy own_requests on public.trust_requests for select to authenticated using (owner_id=(select auth.uid()));
create policy submit_own_request on public.trust_requests for insert to authenticated with check (owner_id=(select auth.uid()));

