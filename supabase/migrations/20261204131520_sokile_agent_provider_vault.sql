-- Expose one dedicated provider secret only to the backend service role.
-- Vault is already installed. No secret is created, changed or embedded here.
begin;

create function public.sokile_agent_provider_key()
returns text
language sql stable security definer
set search_path=''
as $function$
  select case when pg_catalog.count(*)=1 then pg_catalog.max(decrypted_secret) else null end
  from vault.decrypted_secrets
  where name='sokile_agent_resend_api_key';
$function$;

revoke all on function public.sokile_agent_provider_key() from public,anon,authenticated,service_role;
grant execute on function public.sokile_agent_provider_key() to service_role;

comment on function public.sokile_agent_provider_key() is
  'Service-only, no-argument lookup for the unique sokile_agent_resend_api_key Vault secret. Never expose its result in client responses or logs.';

commit;
