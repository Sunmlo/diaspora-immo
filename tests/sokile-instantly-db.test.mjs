import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const {PGlite}=await import(process.env.SOKILE_PGLITE_PATH || '@electric-sql/pglite');
const db=new PGlite();
const id=n=>`20000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const workspace=id(1),campaign=id(2),admin=id(3);
await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  grant usage on schema auth to authenticated;
  create function public.sokile_is_admin() returns boolean language sql stable as $$
    select auth.uid()='${admin}'::uuid $$;
  create table public.sales_agencies(id uuid primary key default gen_random_uuid(),email text not null);
  create table public.sales_events(id uuid primary key default gen_random_uuid(),
    agency_id uuid not null references sales_agencies(id),
    kind text not null check(kind in ('sent','declared','inbound','interest','answered','link_sent','stop','resolved')),
    channel text not null check(channel in ('Instagram','Email','WhatsApp','LinkedIn','Autre')),
    observed_at timestamptz not null default now(), evidence text not null check(length(btrim(evidence)) between 1 and 700));
  alter table sales_agencies enable row level security;
  alter table sales_events enable row level security;
  grant select on sales_agencies to service_role;
  grant select,insert on sales_events to service_role;
  insert into sales_agencies(id,email) values ('${id(10)}','agency@example.com'),
    ('${id(11)}','duplicate@example.com'),('${id(12)}',' DUPLICATE@example.com '),
    ('${id(13)}','internal@example.com'),('${id(14)}','prior-stop@example.com');
`);
await db.exec(await readFile(new URL('../supabase/migrations/20261209134857_add_private_instantly_event_ledger.sql',import.meta.url),'utf8'));
after(()=>db.close());

const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
async function as(role,operation,sub=''){
  await db.exec(`set role ${role}`);
  await q("select set_config('request.jwt.claim.sub',$1,false)",[sub]);
  try{return await operation();}finally{await db.exec('reset role');}
}
function event(n,overrides={}){
  const p={workspace_id:workspace,campaign_id:campaign,provider_email_id:id(n),provider_lead_id:id(4),
    thread_id:id(5),account_email:'sender@example.com',lead_email:'agency@example.com',state:'received',
    occurred_at:'2026-12-09T13:00:00Z',provider_created_at:'2026-12-09T13:00:00Z',stop_reason:null,is_test:false,...overrides};
  return {event_key:`instantly_${createHash('sha256').update(`${p.workspace_id}:${p.provider_email_id||p.provider_lead_id}:${p.state}`).digest('hex')}`,...p};
}
const record=async p=>(await as('service_role',()=>q('select sokile_instantly_record_event($1::jsonb) result',[JSON.stringify(p)])))[0].result;
const ledger=async p=>(await q('select * from sokile_instantly_events where event_key=$1',[p.event_key]))[0];
const crm=async p=>q('select * from sales_events where evidence like $1',[`%email=${p.provider_email_id}%`]);
const claim=async email=>(await as('service_role',()=>q('select sokile_instantly_claim_suppression($1::uuid,$2) result',[workspace,email])))[0].result;
const confirm=async(email,block)=>(await as('service_role',()=>q('select sokile_instantly_confirm_suppression($1::uuid,$2,$3::uuid) result',[workspace,email,block])))[0].result;

test('one API email creates one inbound proof; replays tolerate optional lead ID enrichment',async()=>{
  const p=event(100,{provider_lead_id:null});
  assert.equal((await record(p)).crm_events_created,1);
  assert.deepEqual(await record({...p,provider_lead_id:id(4)}),{ok:true,duplicate:true,crm_events_created:0});
  await record(p);
  assert.equal((await crm(p)).length,1); assert.equal((await ledger(p)).deliveries,3);
  assert.equal((await ledger(p)).provider_lead_id,id(4));
  await assert.rejects(record({...p,lead_email:'other@example.com'}),/event_identity_conflict/);
  await assert.rejects(record({...p,provider_lead_id:id(99)}),/event_identity_conflict/);
});

test('late received and manual send stay separate; sent never means answered or delivered',async()=>{
  const outgoing=event(101,{state:'manual_sent',occurred_at:'2026-12-09T13:02:00Z'}),inbound=event(102);
  await record(outgoing); await record(inbound); await record(outgoing); await record(inbound);
  assert.deepEqual((await crm(outgoing)).map(x=>x.kind),['sent']);
  assert.deepEqual((await crm(inbound)).map(x=>x.kind),['inbound']);
  assert.match((await crm(outgoing))[0].evidence,/livraison non établie/);
  // If the provider later calls the same outgoing message a campaign send, its
  // exact email proof is reused rather than increasing the sent count.
  await record(event(101,{state:'campaign_sent'}));
  assert.equal((await crm(outgoing)).length,1);
  assert.equal((await q("select count(*)::int n from sales_events where kind='answered'"))[0].n,0);
});

test('unknown and ambiguous addresses are retained for review without inventing agencies or CRM matches',async()=>{
  const before=(await q('select count(*)::int n from sales_agencies'))[0].n;
  const unknown=event(103,{lead_email:'unknown@example.com'}),ambiguous=event(104,{lead_email:'duplicate@example.com'});
  await record(unknown); await record(ambiguous);
  assert.equal((await ledger(unknown)).match_status,'unmatched');
  assert.equal((await ledger(ambiguous)).match_status,'ambiguous');
  assert.equal((await crm(unknown)).length,0); assert.equal((await crm(ambiguous)).length,0);
  assert.equal((await q('select count(*)::int n from sales_agencies'))[0].n,before);
  await db.query('insert into sales_agencies(email) values($1)',['unknown@example.com']);
  assert.equal((await record(unknown)).crm_events_created,1);
  assert.equal((await ledger(unknown)).match_status,'matched');
});

test('auto replies, unclassified replies and bounce statuses do not increase human CRM counters',async()=>{
  for(const [n,state] of [[105,'auto_reply'],[106,'unclassified_reply'],[107,'bounced']]){
    const p=event(n,{state}); await record(p);
    assert.ok(await ledger(p)); assert.equal((await crm(p)).length,0);
  }
});

test('a refusal is sticky and creates at most one CRM stop and one external block claim',async()=>{
  const stopped=event(108,{state:'stopped',stop_reason:'explicit_reply'});
  assert.equal((await record(stopped)).crm_events_created,1);
  await record(stopped);
  await record(event(109,{state:'stopped',stop_reason:'explicit_reply'}));
  await record(event(110));
  assert.equal((await q("select count(*)::int n from sales_events where agency_id=$1 and kind='stop'",[id(10)]))[0].n,1);
  assert.equal((await q('select count(*)::int n from sokile_instantly_suppressions where lead_email=$1',['agency@example.com']))[0].n,1);
  assert.equal((await claim('agency@example.com')).claimed,true);
  assert.equal((await claim('agency@example.com')).claimed,false);
  assert.equal((await q('select provider_state from sokile_instantly_suppressions where lead_email=$1',['agency@example.com']))[0].provider_state,'submitting');
  await confirm('agency@example.com',id(200));
  await confirm('agency@example.com',id(200));
  await assert.rejects(confirm('agency@example.com',id(201)),/unknown_or_conflicting_suppression/);
  assert.equal((await claim('agency@example.com')).claimed,false);
  assert.equal((await q('select provider_state from sokile_instantly_suppressions where lead_email=$1',['agency@example.com']))[0].provider_state,'confirmed');
});

test('an existing CRM stop is reused; unknown contacts still receive an exact-email suppression',async()=>{
  await q("insert into sales_events(agency_id,kind,channel,evidence) values($1,'stop','Instagram','Previously verified refusal')",[id(14)]);
  const prior=event(111,{lead_email:'prior-stop@example.com',state:'stopped',stop_reason:'explicit_reply'});
  assert.equal((await record(prior)).crm_events_created,0);
  assert.ok((await ledger(prior)).crm_event_id);
  const unknown=event(112,{lead_email:'unmatched-stop@example.com',state:'stopped',stop_reason:'explicit_reply'});
  await record(unknown);
  assert.equal((await ledger(unknown)).match_status,'unmatched');
  assert.equal((await claim('unmatched-stop@example.com')).claimed,true);
});

test('internal tests have a visible ledger and never write CRM or provider suppression state',async()=>{
  for(const [n,state,stop_reason] of [[113,'received',null],[114,'manual_sent',null],[115,'stopped','explicit_reply']]){
    const p=event(n,{lead_email:'internal@example.com',state,stop_reason,is_test:true});await record(p);
    assert.equal((await ledger(p)).match_status,'test');assert.equal((await crm(p)).length,0);
  }
  assert.equal((await q('select count(*)::int n from sokile_instantly_suppressions where lead_email=$1',['internal@example.com']))[0].n,0);
});

test('exact historical provider evidence is reused, while a generic summary is not treated as proof',async()=>{
  const exact=event(116),generic=event(117);
  await q("insert into sales_events(agency_id,kind,channel,evidence) values($1,'inbound','Email',$2)",[id(10),`Instantly : email=${id(116)} ; verified`]);
  await q("insert into sales_events(agency_id,kind,channel,evidence) values($1,'inbound','Email',$2)",[id(10),`A summary mentions ${id(117)} without an exact provider reference`]);
  assert.equal((await record(exact)).crm_events_created,0);
  assert.equal((await record(generic)).crm_events_created,1);
  assert.equal((await crm(exact)).length,1);
});

test('payload whitelist and transaction rollback prevent content leaks or a ledger without its CRM proof',async()=>{
  await assert.rejects(record(event(118,{body:'private text'})),/invalid_metadata/);
  await assert.rejects(record(event(118,{subject:'private subject'})),/invalid_metadata/);
  await db.exec(`create function fail_instantly_fixture() returns trigger language plpgsql as $$
    begin if new.evidence like '%email=${id(119)}%' then raise exception 'test_failure'; end if; return new; end $$;
    create trigger fail_instantly_fixture before insert on sales_events for each row execute function fail_instantly_fixture();`);
  const p=event(119);
  await assert.rejects(record(p),/test_failure/);
  assert.equal(await ledger(p),undefined);
  await db.exec('drop trigger fail_instantly_fixture on sales_events; drop function fail_instantly_fixture();');
  assert.equal((await record(p)).crm_events_created,1);
});

test('all RPCs are invoker-only and service-only; admin table access is read-only through RLS',async()=>{
  for(const name of ['sokile_instantly_record_event','sokile_instantly_claim_suppression','sokile_instantly_confirm_suppression']){
    const [f]=await q('select prosecdef from pg_proc where proname=$1',[name]);assert.equal(f.prosecdef,false);
    assert.equal((await q("select has_function_privilege('authenticated',oid,'EXECUTE') allowed from pg_proc where proname=$1",[name]))[0].allowed,false);
    assert.equal((await q("select has_function_privilege('anon',oid,'EXECUTE') allowed from pg_proc where proname=$1",[name]))[0].allowed,false);
  }
  await assert.rejects(as('authenticated',()=>q('select sokile_instantly_record_event($1::jsonb)',[JSON.stringify(event(120))]),admin));
  await assert.rejects(as('anon',()=>q('select * from sokile_instantly_events')));
  assert.equal((await as('authenticated',()=>q('select * from sokile_instantly_events'),id(99))).length,0);
  assert.ok((await as('authenticated',()=>q('select * from sokile_instantly_events'),admin)).length>0);
  await assert.rejects(as('authenticated',()=>q("update sokile_instantly_suppressions set provider_state='pending'"),admin));
  await assert.rejects(as('service_role',()=>q('delete from sokile_instantly_events')));
});
