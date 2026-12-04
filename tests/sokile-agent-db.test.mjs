import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const { PGlite } = await import(process.env.SOKILE_PGLITE_PATH || '@electric-sql/pglite');
const db = new PGlite();
const admin = '10000000-0000-4000-8000-000000000001';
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
  insert into sales_agencies(email) values ('unique@example.com'),('duplicate@example.com'),
    (' DUPLICATE@example.com '),('internal@example.com');
`);
await db.exec(await readFile(new URL('../supabase/migrations/20261204124419_sokile_agent_event_ledger.sql', import.meta.url), 'utf8'));
after(() => db.close());

const q = async (sql, args=[]) => (await db.query(sql,args)).rows;
async function as(role, operation, sub='') {
  await db.exec(`set role ${role}`);
  await q("select set_config('request.jwt.claim.sub',$1,false)",[sub]);
  try { return await operation(); } finally { await db.exec('reset role'); }
}
const at = n => new Date(Date.UTC(2026,11,4,10,0,n)).toISOString();
function event(key,thread,overrides={}) {
  return {event_key:key,event_type:'inbox.email.received',inbox_id:'inbox-one',thread_id:thread,
    provider_email_id:`${thread}-email`,reply_to_email_id:null,draft_id:null,occurred_at:at(0),
    sender_email:'unique@example.com',recipient_email:null,direction:'inbound',state:'received',
    source:'system',labels:[],stop_requested:false,is_test:false,...overrides};
}
const record = async payload => (await as('service_role',()=>q('select public.sokile_agent_record_event($1::jsonb) result',[JSON.stringify(payload)])))[0].result;
const message = async thread => (await q('select * from sokile_agent_messages where thread_id=$1',[thread]))[0];
const crm = async thread => q('select * from sales_events where evidence like $1 order by kind',[`%${thread}-email%`]);
function draft(key,thread,overrides={}) {
  return event(key,thread,{event_type:'inbox.draft.created',provider_email_id:null,
    reply_to_email_id:`${thread}-email`,draft_id:`${thread}-draft`,occurred_at:at(1),
    sender_email:null,direction:'metadata',state:'drafted',source:'agent',...overrides});
}

test('received replays and different delivery IDs produce one inbound CRM proof',async()=>{
  const p=event('evt-one','one');
  assert.equal((await record(p)).crm_events_created,1);
  assert.equal((await record(p)).duplicate,true);
  await record({...p,event_key:'evt-one-again'});
  assert.equal((await crm('one')).length,1);
  assert.equal((await q("select count(*)::int n from sokile_agent_messages where thread_id='one'"))[0].n,1);
  assert.equal((await q("select deliveries from sokile_agent_events where event_key='evt-one'"))[0].deliveries,2);
  await assert.rejects(record({...p,sender_email:'another@example.com'}),/event_replay_conflict/);
});

test('exact address matching refuses ambiguous and unknown agencies',async()=>{
  await record(event('evt-ambiguous','ambiguous',{sender_email:'duplicate@example.com'}));
  await record(event('evt-unknown','unknown',{sender_email:'unknown@example.com'}));
  assert.equal((await message('ambiguous')).match_status,'ambiguous');
  assert.equal((await message('unknown')).match_status,'unmatched');
  assert.equal((await crm('ambiguous')).length,0);
  assert.equal((await crm('unknown')).length,0);
});

test('a late incoming event reconciles a draft and never claims it was sent',async()=>{
  await record(draft('evt-draft-first','draftfirst'));
  assert.equal(await message('draftfirst'),undefined);
  await record(event('evt-inbound-late','draftfirst'));
  const m=await message('draftfirst');
  assert.equal(m.state,'drafted');
  assert.equal(m.draft_id,'draftfirst-draft');
  assert.equal(m.answered_sales_event_id,null);
  assert.deepEqual((await crm('draftfirst')).map(x=>x.kind),['inbound']);
});

test('a late draft preceding a label change projects identically to chronological delivery',async()=>{
  const label = (key,thread) => event(key,thread,{event_type:'inbox.thread.labels.updated',provider_email_id:null,
    sender_email:null,direction:'metadata',state:'triaged',occurred_at:at(2),labels:['label-interested']});
  await record(event('evt-late-incoming','late-order'));
  await record(label('evt-late-label','late-order'));
  await record(draft('evt-late-draft','late-order',{occurred_at:at(1)}));
  await record(event('evt-order-incoming','chronological'));
  await record(draft('evt-order-draft','chronological',{occurred_at:at(1)}));
  await record(label('evt-order-label','chronological'));
  const late=await message('late-order'), chronological=await message('chronological');
  for(const m of [late,chronological]) {
    assert.equal(m.state,'drafted');
    assert.ok(m.draft_id);
    assert.deepEqual(m.labels,['label-interested']);
    assert.equal(m.last_event_at.getTime(),Date.parse(at(2)));
    assert.equal(m.answered_sales_event_id,null);
  }
  assert.equal(late.draft_id,'late-order-draft');
  assert.equal(chronological.draft_id,'chronological-draft');
  assert.equal((await crm('late-order')).length,1);
  assert.equal((await crm('chronological')).length,1);
});

test('email.sent then draft.sent correlate once with the exact reply recipient',async()=>{
  await record(event('evt-received-send','send'));
  await record(draft('evt-created-send','send'));
  const sent=event('evt-email-sent','send',{event_type:'inbox.email.sent',provider_email_id:'outgoing-one',
    sender_email:null,recipient_email:'unique@example.com',direction:'outbound',state:'sent',source:'agent',occurred_at:at(3)});
  await record(sent);
  assert.equal((await message('send')).answered_sales_event_id,null);
  await record({...sent,event_key:'evt-draft-sent',event_type:'inbox.draft.sent',draft_id:'send-draft',reply_to_email_id:'send-email'});
  await record(sent);
  const m=await message('send');
  assert.equal(m.state,'sent');
  assert.ok(m.answered_sales_event_id);
  assert.equal((await q("select count(*)::int n from sales_events where kind='answered' and evidence like '%outgoing-one%'"))[0].n,1);
  await record(draft('evt-delete-sent','send',{event_type:'inbox.draft.deleted',state:'draft_deleted',occurred_at:at(4)}));
  assert.equal((await message('send')).state,'sent');
});

test('an unrelated recipient or an orphan send never counts as an answered agency',async()=>{
  await record(event('evt-received-wrong','wrong'));
  await record(draft('evt-wrong-sent','wrong',{event_type:'inbox.draft.sent',state:'sent',direction:'outbound',
    provider_email_id:'wrong-outgoing',recipient_email:'another@example.com'}));
  assert.equal((await message('wrong')).answered_sales_event_id,null);
  await record(event('evt-orphan','orphan',{event_type:'inbox.email.sent',direction:'outbound',state:'sent',sender_email:null,
    provider_email_id:'orphan-outgoing',recipient_email:'unique@example.com'}));
  assert.equal(await message('orphan'),undefined);
});

test('unsubscribe labels without sender are sticky and deduplicated',async()=>{
  await record(event('evt-received-stop','stop'));
  const stop=event('evt-stop','stop',{event_type:'inbox.thread.labels.updated',provider_email_id:null,
    sender_email:null,state:'triaged',direction:'metadata',occurred_at:at(2),labels:['label-stop'],stop_requested:true});
  await record(stop);
  await record({...stop,event_key:'evt-stop-clear',occurred_at:at(3),labels:[],stop_requested:false});
  await record(stop);
  const m=await message('stop');
  assert.equal(m.state,'stopped'); assert.equal(m.stop_requested,true); assert.ok(m.stop_sales_event_id);
  assert.equal((await crm('stop')).filter(x=>x.kind==='stop').length,1);
});

test('test flags retroactively cover earlier drafts and labels without erasing stop state',async()=>{
  await record(draft('evt-test-draft','test'));
  await record(event('evt-test-label','test',{event_type:'inbox.thread.labels.updated',provider_email_id:null,
    sender_email:null,state:'triaged',direction:'metadata',occurred_at:at(2),labels:['label-stop'],stop_requested:true}));
  await record(event('evt-test-incoming','test',{sender_email:'internal@example.com',is_test:true}));
  await record(draft('evt-test-delete','test',{event_type:'inbox.draft.deleted',state:'draft_deleted',occurred_at:at(4)}));
  const m=await message('test');
  assert.equal(m.is_test,true); assert.equal(m.state,'stopped'); assert.equal(m.match_status,'test');
  assert.equal((await crm('test')).length,0);
  assert.ok((await q("select effective_is_test from sokile_agent_events where thread_id='test'")).every(x=>x.effective_is_test));
});

test('metadata whitelist rejects content and rolls the entire transaction back on CRM failure',async()=>{
  await assert.rejects(record(event('evt-body','body',{body:'private body'})),/unknown_metadata_field/);
  await db.exec(`create function fail_agent_fixture() returns trigger language plpgsql as $$
    begin if new.evidence like '%rollback-email%' then raise exception 'test_failure'; end if; return new; end $$;
    create trigger fail_agent_fixture before insert on sales_events for each row execute function fail_agent_fixture();`);
  await assert.rejects(record(event('evt-rollback','rollback')),/test_failure/);
  assert.equal((await q("select count(*)::int n from sokile_agent_events where event_key='evt-rollback'"))[0].n,0);
  assert.equal(await message('rollback'),undefined);
  await db.exec('drop trigger fail_agent_fixture on sales_events; drop function fail_agent_fixture();');
  assert.equal((await record(event('evt-rollback','rollback'))).crm_events_created,1);
});

test('only service_role executes the invoker RPC; authenticated access is admin read only',async()=>{
  const [f]=await q("select prosecdef from pg_proc where oid='public.sokile_agent_record_event(jsonb)'::regprocedure");
  assert.equal(f.prosecdef,false);
  for(const role of ['anon','authenticated']) {
    await assert.rejects(as(role,()=>q('select sokile_agent_record_event($1::jsonb)',[JSON.stringify(event(`denied-${role}`,'denied'))])));
  }
  await assert.rejects(as('anon',()=>q('select * from sokile_agent_events')));
  assert.equal((await as('authenticated',()=>q('select * from sokile_agent_events'),'10000000-0000-4000-8000-000000000009')).length,0);
  assert.ok((await as('authenticated',()=>q('select * from sokile_agent_events'),admin)).length>0);
  await assert.rejects(as('authenticated',()=>q("update sokile_agent_messages set state='sent'"),admin));
});
