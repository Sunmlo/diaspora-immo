import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {PGlite}=await import(process.env.SOKILE_PGLITE_PATH || '@electric-sql/pglite');
const db=new PGlite();
// Model Vault's protected decrypted view with inert fixture strings. These tests
// validate SQL scope/privileges, not Vault's encryption implementation.
await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create schema vault;
  create table vault.fixture_secrets(name text,decrypted_secret text);
  create view vault.decrypted_secrets as select name,decrypted_secret from vault.fixture_secrets;
  revoke all on schema vault from public,anon,authenticated,service_role;
  revoke all on vault.fixture_secrets,vault.decrypted_secrets from public,anon,authenticated,service_role;
`);
await db.exec(await readFile(new URL('../supabase/migrations/20261204131520_sokile_agent_provider_vault.sql',import.meta.url),'utf8'));
after(()=>db.close());
const q=async(sql,args=[]) => (await db.query(sql,args)).rows;
async function as(role, operation) {await db.exec(`set role ${role}`);try{return await operation();}finally{await db.exec('reset role');}}
const read=async()=> (await as('service_role',()=>q('select public.sokile_agent_provider_key() value')))[0].value;
beforeEach(async()=>{
  await db.exec(`truncate vault.fixture_secrets;
    insert into vault.fixture_secrets values
      ('sokile_agent_resend_api_key','fixture_dedicated_value_only'),
      ('other_provider','fixture_unrelated_value'),
      ('SOKILE_AGENT_RESEND_API_KEY','fixture_wrong_case'),
      ('sokile_agent_resend_api_key ','fixture_trailing_space');`);
});

test('only service_role executes the provider key RPC, without general Vault access',async()=>{
  assert.equal(await read(),'fixture_dedicated_value_only');
  for(const role of ['anon','authenticated']){
    await assert.rejects(as(role,()=>q('select public.sokile_agent_provider_key()')));
    const [acl]=await q("select has_function_privilege($1,'public.sokile_agent_provider_key()','execute') allowed",[role]);
    assert.equal(acl.allowed,false);
  }
  await assert.rejects(as('service_role',()=>q('select * from vault.decrypted_secrets')));
  assert.equal((await q("select has_function_privilege('service_role','public.sokile_agent_provider_key()','execute') allowed"))[0].allowed,true);
  assert.equal((await q("select count(*)::int n from pg_proc p, lateral aclexplode(p.proacl) a where p.oid='public.sokile_agent_provider_key()'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'"))[0].n,0);
});

test('the function has no arguments, security definer and an empty fixed search_path',async()=>{
  const [f]=await q("select prosecdef,pronargs,proconfig from pg_proc where oid='public.sokile_agent_provider_key()'::regprocedure");
  assert.equal(f.prosecdef,true);assert.equal(f.pronargs,0);assert.deepEqual(f.proconfig,['search_path=""']);
  await assert.rejects(as('service_role',()=>q("select public.sokile_agent_provider_key('other_provider')")));
});

test('only one exact named secret is returned and unrelated secrets remain unchanged',async()=>{
  const before=await q('select * from vault.fixture_secrets order by name');
  assert.equal(await read(),'fixture_dedicated_value_only');
  assert.deepEqual(await q('select * from vault.fixture_secrets order by name'),before);
  await db.exec("delete from vault.fixture_secrets where name='sokile_agent_resend_api_key'");
  assert.equal(await read(),null);
});

test('duplicate exact names fail closed instead of picking an arbitrary secret',async()=>{
  await db.exec("insert into vault.fixture_secrets values('sokile_agent_resend_api_key','fixture_duplicate_value')");
  assert.equal(await read(),null);
});

test('a caller search path cannot redirect the lookup to a different object',async()=>{
  await db.exec("create table public.decrypted_secrets(name text,decrypted_secret text); insert into public.decrypted_secrets values('sokile_agent_resend_api_key','fixture_shadow_value'); set search_path=public,pg_temp");
  assert.equal(await read(),'fixture_dedicated_value_only');
  await db.exec('drop table public.decrypted_secrets; reset search_path');
});
