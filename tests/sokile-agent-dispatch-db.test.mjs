import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const {PGlite}=await import(process.env.SOKILE_PGLITE_PATH || '@electric-sql/pglite');
const db=new PGlite();
const INBOX='12e5e1ce-f693-42b1-9fe1-e806975c6230', INBOX2='ae9b8ad5-54ec-4953-92d4-7b50db5b73c2';
const HASH='a'.repeat(64);
await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  grant usage on schema auth to authenticated;
  create function public.sokile_is_admin() returns boolean language sql stable as $$ select false $$;
  create table public.sales_agencies(id uuid primary key default gen_random_uuid(),email text not null);
  create table public.sales_events(id uuid primary key default gen_random_uuid(),agency_id uuid not null references sales_agencies(id),
    kind text not null check(kind in ('sent','declared','inbound','interest','answered','link_sent','stop','resolved')),
    channel text not null check(channel in ('Instagram','Email','WhatsApp','LinkedIn','Autre')),
    observed_at timestamptz not null default now(), evidence text not null check(length(btrim(evidence)) between 1 and 700));
  alter table sales_agencies enable row level security; alter table sales_events enable row level security;
  grant select on sales_agencies to service_role; grant select,insert on sales_events to service_role;
`);
for(const name of ['20261204124419_sokile_agent_event_ledger.sql','20261204124900_sokile_agent_dispatch_outbox.sql'])
  await db.exec(await readFile(new URL(`../supabase/migrations/${name}`,import.meta.url),'utf8'));
after(()=>db.close());
const q=async(sql,args=[]) => (await db.query(sql,args)).rows;
async function as(role, operation) { await db.exec(`set role ${role}`); try{return await operation();}finally{await db.exec('reset role');} }
const rpc=async(name,args=[]) => (await as('service_role',()=>q(`select public.${name}(${args.map((_,i)=>`$${i+1}`).join(',')}) result`,args)))[0].result;
const record=p=>rpc('sokile_agent_record_event',[JSON.stringify(p)]);
const claim=key=>rpc('sokile_agent_dispatch_claim',[key,'free_v1',HASH]);
const submit=c=>rpc('sokile_agent_dispatch_submit',[c.id,c.token]);
const finish=(c,provider='provider-sent')=>rpc('sokile_agent_dispatch_finish',[c.id,c.token,provider,provider?null:'submission_unknown']);
const context=key=>rpc('sokile_agent_dispatch_context',[key]);
const outbox=async()=>q('select * from sokile_agent_outbox order by created_at,id');
const enabled=()=>db.exec("update sokile_agent_dispatch_config set enabled=true");
beforeEach(async()=>{
  await db.exec("truncate sales_agencies cascade; truncate sokile_agent_events cascade; update sokile_agent_dispatch_config set enabled=false,daily_limit=20,hourly_limit=5; insert into sales_agencies(email) values('agency@example.com'),('duplicate@example.com'),(' DUPLICATE@example.com ')");
});
async function seed(thread='one', overrides={}) {
  const timestamp=new Date(Date.now()-60000).toISOString();
  const inbound={event_key:`received-${thread}`,event_type:'inbox.email.received',inbox_id:INBOX,thread_id:thread,
    provider_email_id:`${thread}-email`,reply_to_email_id:null,draft_id:null,occurred_at:timestamp,
    sender_email:'agency@example.com',recipient_email:null,direction:'inbound',state:'received',source:'system',labels:[],stop_requested:false,is_test:false,...overrides};
  await record(inbound);
  const draft={...inbound,event_key:`draft-${thread}`,event_type:'inbox.draft.created',provider_email_id:null,
    reply_to_email_id:inbound.provider_email_id,draft_id:`${thread}-draft`,occurred_at:new Date(Date.parse(timestamp)+1000).toISOString(),
    sender_email:null,direction:'metadata',state:'drafted',source:'agent'};
  await record(draft);
  return {key:draft.event_key,inbound,draft};
}

test('installation is disabled, constrained to twenty daily and five hourly, service-only',async()=>{
  assert.deepEqual(await rpc('sokile_agent_dispatch_readiness'),{enabled:false,daily_limit:20,hourly_limit:5});
  for(const sql of ['update sokile_agent_dispatch_config set daily_limit=21','update sokile_agent_dispatch_config set hourly_limit=6']) await assert.rejects(db.exec(sql));
  for(const role of ['anon','authenticated']) {
    await assert.rejects(as(role,()=>q('select sokile_agent_dispatch_readiness()')));
    await assert.rejects(as(role,()=>q('select * from sokile_agent_dispatch_config')));
    await assert.rejects(as(role,()=>q('select * from sokile_agent_outbox')));
    await assert.rejects(as(role,()=>q("select sokile_agent_dispatch_context('x')")));
  }
  assert.ok((await q("select prosecdef from pg_proc where proname like 'sokile_agent_dispatch_%'")).every(x=>x.prosecdef===false));
});

test('disabled dispatch cannot reserve an outbox entry',async()=>{
  const s=await seed();assert.equal((await claim(s.key)).state,'disabled');assert.equal((await outbox()).length,0);
});

test('unknown and ambiguous contacts have no sendable claim',async()=>{
  await enabled();
  for(const [thread,email,reason] of [['unknown','nobody@example.com','unknown_contact'],['ambiguous','duplicate@example.com','ambiguous_contact']]) {
    const s=await seed(thread,{sender_email:email});assert.equal((await context(s.key)).blocker,reason);
    assert.equal((await claim(s.key)).state,'needs_review');
  }
  assert.ok((await outbox()).every(x=>x.submitted_at===null));
});

test('CRM opt-out and later human modification block a stale agent event',async()=>{
  await enabled();const s=await seed();
  await record({...s.draft,event_key:'dashboard-change',event_type:'inbox.draft.updated',source:'dashboard',occurred_at:new Date(Date.parse(s.draft.occurred_at)+1000).toISOString()});
  assert.equal((await context(s.key)).blocker,'draft_changed');assert.equal((await claim(s.key)).state,'needs_review');
  await db.exec("insert into sales_events(agency_id,kind,channel,evidence) select id,'stop','Email','fixture optout' from sales_agencies where email='agency@example.com'");
  const t=await seed('stopped');assert.equal((await context(t.key)).blocker,'opt_out');assert.equal((await claim(t.key)).state,'suppressed');
});

test('internal tests can only preview and never create answered CRM proofs',async()=>{
  await enabled();const s=await seed('test',{is_test:true});assert.equal((await claim(s.key)).state,'preview');
  assert.equal((await outbox())[0].submitted_at,null);assert.equal((await q('select * from sales_events')).length,0);
  await assert.rejects(rpc('sokile_agent_dispatch_submit',[(await outbox())[0].id,'00000000-0000-4000-8000-000000000001']).then(result=>{assert.equal(result.state,'submitted');}));
});

test('repeated claims have one lease, stale tokens cannot submit, and a pre-send failure can retry',async()=>{
  await enabled();const s=await seed(), first=await claim(s.key);
  assert.equal(first.state,'claimed');assert.equal((await claim(s.key)).code,'lease_busy');assert.equal((await outbox()).length,1);
  await rpc('sokile_agent_dispatch_cancel',[first.id,first.token,'pre_send_unavailable']);
  const second=await claim(s.key);assert.equal(second.state,'claimed');assert.equal(second.id,first.id);assert.notEqual(second.token,first.token);
  assert.equal((await submit(first)).code,'stale_lease');assert.equal((await submit(second)).state,'submitted');
  assert.equal((await outbox())[0].attempts,2);
});

test('submitted or uncertain attempts never re-submit even after twenty-four hours',async()=>{
  await enabled();const s=await seed(), c=await claim(s.key);await submit(c);
  await rpc('sokile_agent_dispatch_cancel',[c.id,c.token,'pre_send_unavailable']);
  assert.equal((await outbox())[0].state,'submitted');assert.equal((await claim(s.key)).code,'already_submitted');
  await finish(c,null);await db.exec("update sokile_agent_outbox set submitted_at=now()-interval '48 hours',lease_expires_at=now()-interval '48 hours'");
  assert.equal((await claim(s.key)).code,'already_submitted');assert.equal((await outbox())[0].state,'needs_review');
  assert.equal((await q("select * from sales_events where kind='answered'")).length,0);
});

test('successful provider acknowledgement is permanent and creates exactly one CRM answer',async()=>{
  await enabled();const s=await seed(), c=await claim(s.key);await submit(c);await finish(c);await finish(c);
  assert.equal((await outbox())[0].state,'sent');assert.equal((await q("select * from sales_events where kind='answered'")).length,1);
  assert.equal((await q('select answered_provider_email_id from sokile_agent_messages'))[0].answered_provider_email_id,'provider-sent');
  await rpc('sokile_agent_dispatch_decision',[s.key,'needs_review','later_change']);assert.equal((await outbox())[0].state,'sent');
  await assert.rejects(finish(c,'different-provider'),/provider_result_conflict/);
  assert.notEqual((await claim(s.key)).state,'claimed');
});

test('a provider opt-out is sticky and its CRM proof is written once',async()=>{
  const s=await seed();
  await rpc('sokile_agent_dispatch_decision',[s.key,'suppressed','opt_out']);
  await rpc('sokile_agent_dispatch_decision',[s.key,'suppressed','opt_out']);
  assert.equal((await q("select * from sales_events where kind='stop'")).length,1);
  assert.equal((await context(s.key)).blocker,'opt_out');
});

test('a manual outbound email after claim invalidates the final database gate',async()=>{
  await enabled();const s=await seed(),c=await claim(s.key);
  await record({...s.inbound,event_key:'human-sent',event_type:'inbox.email.sent',provider_email_id:'human-out',direction:'outbound',state:'sent',
    sender_email:null,recipient_email:'agency@example.com',source:'dashboard',occurred_at:new Date().toISOString()});
  assert.equal((await submit(c)).state,'suppressed');assert.equal((await outbox())[0].submitted_at,null);
});

test('the kill switch is rechecked immediately before submission',async()=>{
  await enabled();const s=await seed(),c=await claim(s.key);await db.exec('update sokile_agent_dispatch_config set enabled=false');
  assert.equal((await submit(c)).state,'suppressed');assert.equal((await outbox())[0].submitted_at,null);
});

test('five active reservations exhaust the hourly budget across both inboxes',async()=>{
  await enabled();
  for(let i=0;i<5;i++){const s=await seed(`cap-${i}`,{inbox_id:i%2?INBOX:INBOX2});assert.equal((await claim(s.key)).state,'claimed');}
  const sixth=await seed('cap-six');assert.equal((await claim(sixth.key)).code,'rate_limited');assert.equal((await outbox()).length,5);
});

test('the twenty-in-twenty-four-hours cap includes older uncertain submissions',async()=>{
  await enabled();
  for(let i=0;i<20;i++){
    const s=await seed(`daily-${i}`),c=await claim(s.key);assert.equal(c.state,'claimed');await submit(c);await finish(c,null);
    await q("update sokile_agent_outbox set submitted_at=now()-interval '2 hours' where id=$1",[c.id]);
  }
  const next=await seed('daily-next');assert.equal((await claim(next.key)).code,'rate_limited');assert.equal((await outbox()).length,20);
});

test('lowered limits after reservation are enforced again at submit',async()=>{
  await enabled();const a=await seed('lower-a'),b=await seed('lower-b');const ca=await claim(a.key),cb=await claim(b.key);
  await db.exec('update sokile_agent_dispatch_config set hourly_limit=1');
  assert.equal((await submit(ca)).code,'rate_limited');assert.equal((await submit(cb)).state,'submitted');
  assert.equal((await outbox()).filter(x=>x.submitted_at!==null).length,1);
});

test('changed content after a released lease requires review',async()=>{
  await enabled();const s=await seed(),c=await claim(s.key);await rpc('sokile_agent_dispatch_cancel',[c.id,c.token,'pre_send_unavailable']);
  const changed=await rpc('sokile_agent_dispatch_claim',[s.key,'free_v1','b'.repeat(64)]);assert.equal(changed.state,'needs_review');
  assert.equal((await outbox())[0].submitted_at,null);
});
