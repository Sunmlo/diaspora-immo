-- Existing private profiles remain individual. The organization name uses alias.
-- Representation is self-declared; this flag does not grant any account privileges.
alter table public.trust_provider_profiles
  add column provider_type text not null default 'individual',
  add column contact_name text,
  add column contact_role text,
  add column authorized_representative boolean not null default false,
  add constraint trust_provider_type check (provider_type in ('individual','company')),
  add constraint trust_provider_representative check (
    (provider_type='individual' and contact_name is null and contact_role is null
      and not authorized_representative)
    or
    (provider_type='company' and authorized_representative
      and contact_name is not null and length(contact_name)<=100
      and length(btrim(contact_name,E' \t\r\n'))>=2
      and contact_role is not null and length(contact_role)<=80
      and length(btrim(contact_role,E' \t\r\n'))>=2)
  );

-- Owner-only RLS, registration time checks and owner immutability remain in force.
grant insert(provider_type,contact_name,contact_role,authorized_representative),
  update(provider_type,contact_name,contact_role,authorized_representative)
  on public.trust_provider_profiles to authenticated;
