import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import { verifySignature, normalizedEmail, normalizeEvent, createWebhookHandler, MAX_BODY_BYTES } from '../server/sokile-agent-webhook.mjs';

const inbox = '12e5e1ce-f693-42b1-9fe1-e806975c6230';
const emailId = 'c829ab5f-a879-43ee-948b-a321808a5311';
const threadId = '3b87530f-7c47-4787-a762-7ceee9d82f46';
const secret = 'whsec_' + Buffer.from('local-test-secret-only-not-a-real-key').toString('base64');
const now = Date.parse('2026-12-04T13:00:00Z');
const config = { [inbox]: { address: 'commercial@agent.sokile.com', testSender: 'alertes@notifications.sokile.com', stopLabel: 'stop-label' } };
const env = { SOKILE_AGENT_WEBHOOK_SECRET: secret, SUPABASE_SERVICE_ROLE_KEY: 'test-service-role', SUPABASE_URL: 'https://nhyejaubfxjmmuvetayw.supabase.co', SOKILE_AGENT_INBOX_CONFIG: JSON.stringify(config) };
function event(type = 'inbox.email.received') {
  return { type, created_at: new Date(now).toISOString(), data: {
    source: 'system', inbox_id: inbox, thread_id: threadId, email_id: emailId,
    thread: { id: threadId, labels: [], folder: 'inbox', subject: 'Must not be persisted' },
    email: { id: emailId, direction: 'inbound', from: 'Agence <hello@agency.example>', to: ['commercial@agent.sokile.com'], subject: 'Publication gratuite', text: 'Must not be persisted' },
  } };
}
function headers(body, age = 0) {
  const timestamp = String(Math.floor(now / 1000) + age), id = 'msg_local_fixture';
  const signature = createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${id}.${timestamp}.`).update(body).digest('base64');
  return { 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': 'v1,' + signature };
}
function response() {
  return { headers: {}, statusCode: 0, setHeader(k,v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(value) { this.jsonBody = value; return this; } };
}
async function call(body, options = {}) {
  const req = Readable.from([Buffer.from(body)]);
  req.method = options.method || 'POST'; req.headers = options.headers || headers(body);
  const res = response();
  const calls = [];
  const fetchImpl = options.fetchImpl || (async (url, init) => { calls.push({url: String(url),init}); return {ok:true}; });
  await createWebhookHandler({env: options.env || env,fetchImpl,now: () => now})(req,res);
  return {res,calls};
}

test('Svix public reference vector and key rotation signatures verify', () => {
  const body = '{"event_type":"ping","data":{"success":true}}';
  const h = {'svix-id':'msg_loFOjxBNrRLzqYUf','svix-timestamp':'1731705121','svix-signature':'v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0='};
  assert.equal(verifySignature(Buffer.from(body),h,'whsec_plJ3nmyCDGBKInavdOK15jsl',1731705121000),h['svix-id']);
  const data = '{}', signed = headers(data);
  signed['svix-signature'] = 'v1,' + Buffer.alloc(32).toString('base64') + ' ' + signed['svix-signature'];
  assert.equal(verifySignature(Buffer.from(data),signed,secret,now),'msg_local_fixture');
});

test('bad signature, body tampering, old and future attempts make no database request', async () => {
  const body = JSON.stringify(event());
  for (const h of [headers(body, -301), headers(body,301), {...headers(body),'svix-signature':'v1,invalid'},headers(body+' ')]) {
    const {res,calls} = await call(body,{headers:h});
    assert.equal(res.statusCode,401); assert.equal(calls.length,0);
  }
});

test('only signed selected inbox metadata reaches the transactional RPC', async () => {
  const {res,calls} = await call(JSON.stringify(event()));
  assert.equal(res.statusCode,200); assert.equal(calls.length,1);
  assert.match(calls[0].url,/\/rpc\/sokile_agent_record_event$/);
  const payload = JSON.parse(calls[0].init.body).payload;
  assert.equal(payload.sender_email,'hello@agency.example');
  assert.equal(payload.provider_email_id,emailId);
  assert.equal(payload.direction,'inbound');
  assert.equal(payload.is_test,false);
  assert.equal(payload.state,'received');
  assert.equal(payload.subject,undefined); assert.equal(payload.text,undefined);
  assert.doesNotMatch(calls[0].init.body,/Must not be persisted/);
});

test('unrelated inbox and unrelated event are acknowledged without collecting data', async () => {
  for (const fixture of [{...event(),type:'contact.created'},{...event(),data:{...event().data,inbox_id:'not-authorized'}}]) {
    const {res,calls} = await call(JSON.stringify(fixture));
    assert.equal(res.statusCode,200); assert.equal(calls.length,0); assert.equal(res.jsonBody.ignored,true);
  }
});

test('draft created by an agent is a draft with the inbound reply pointer, never sent', () => {
  const fixture = event('inbox.draft.created');
  fixture.data.source = 'agent'; fixture.data.draft_id = 'draft-1'; delete fixture.data.email_id;
  delete fixture.data.email;
  fixture.data.draft = {id:'draft-1',type:'reply',reply_to_email_id:emailId,text:'never store generated prose'};
  const payload = normalizeEvent(fixture,'msg_1',config);
  assert.equal(payload.state,'drafted'); assert.equal(payload.source,'agent');
  assert.equal(payload.provider_email_id,null); assert.equal(payload.reply_to_email_id,emailId); assert.equal(payload.sender_email,null);
  assert.notEqual(payload.direction,'inbound');
});

test('internal test exclusion requires actual sender, subject marker and dedicated recipient', () => {
  const fixture = event(); fixture.data.email.subject = 'TEST INTERNE SOKILE — publication gratuite';
  assert.equal(normalizeEvent(fixture,'msg_1',config).is_test,false);
  fixture.data.email.from = 'alertes@notifications.sokile.com';
  assert.equal(normalizeEvent(fixture,'msg_1',config).is_test,true);
  fixture.data.email.to = ['another@example.com'];
  assert.equal(normalizeEvent(fixture,'msg_1',config).is_test,false);
  const withAlias = {...config,[inbox]:{...config[inbox],testRecipients:['internal-alias@example.com']}};
  fixture.data.email.to = ['internal-alias@example.com'];
  assert.equal(normalizeEvent(fixture,'msg_1',withAlias).is_test,true);
  fixture.data.email.from = 'stranger@example.com';
  assert.equal(normalizeEvent(fixture,'msg_1',withAlias).is_test,false);
});

test('only the configured opt-out label triggers stop, not arbitrary name or subject', () => {
  const fixture = event('inbox.thread.labels.updated');
  fixture.data.thread.labels = [{id:'arbitrary',name:'Désinscription'}];
  assert.equal(normalizeEvent(fixture,'msg_1',config).stop_requested,false);
  fixture.data.thread.labels = [{id:'stop-label',name:'renamed'}];
  assert.equal(normalizeEvent(fixture,'msg_1',config).stop_requested,true);
  delete fixture.data.thread;
  fixture.data.added = [{id:'stop-label'}];
  assert.equal(normalizeEvent(fixture,'msg_1',config).stop_requested,true);
});

test('standalone compose drafts are ignored and sent drafts preserve recipient metadata', () => {
  const compose = event('inbox.draft.created'); compose.data.thread_id = null;
  assert.equal(normalizeEvent(compose,'msg_compose',config),null);
  const sent = event('inbox.draft.sent'); delete sent.data.email;
  sent.data.draft_id = 'draft-1';
  sent.data.draft = {to:['hello@agency.example'],email_id:emailId,reply_to_email_id:'inbound-1'};
  const result = normalizeEvent(sent,'msg_sent',config);
  assert.equal(result.recipient_email,'hello@agency.example');
  assert.equal(result.provider_email_id,emailId);
  assert.equal(result.reply_to_email_id,'inbound-1');
  assert.equal(result.state,'sent');
});

test('database failure and timeout return retryable status instead of losing event', async () => {
  for (const fetchImpl of [async () => ({ok:false}), async () => { throw new Error('test network failure'); }]) {
    const {res} = await call(JSON.stringify(event()),{fetchImpl});
    assert.equal(res.statusCode,503); assert.doesNotMatch(JSON.stringify(res.jsonBody),/test network|test-service/);
  }
});

test('only a committed native agent draft wakes the worker and retry remains possible', async () => {
  const fixture = event('inbox.draft.created');
  fixture.data.source = 'agent'; fixture.data.draft_id = 'draft-1'; delete fixture.data.email_id;
  delete fixture.data.email; fixture.data.draft = {reply_to_email_id:emailId};
  const {res,calls} = await call(JSON.stringify(fixture));
  assert.equal(res.statusCode,200); assert.equal(calls.length,2);
  assert.match(calls[0].url,/\/rpc\/sokile_agent_record_event$/);
  assert.match(calls[1].url,/\/functions\/v1\/sokile-agent-dispatch$/);
  assert.deepEqual(JSON.parse(calls[1].init.body),{action:'dispatch',event_key:'msg_local_fixture'});
  fixture.data.source = 'api';
  assert.equal((await call(JSON.stringify(fixture))).calls.length,1);
});

test('maintenance readiness is signed and cannot inject a dispatch recipient or body', async () => {
  const calls = [];
  const fetchImpl = async (url,init) => { calls.push({url:String(url),body:JSON.parse(init.body)}); return {ok:true,json:async()=>({configured:true})}; };
  const {res} = await call(JSON.stringify({type:'sokile.agent.readiness',to:'other@example.com'}),{fetchImpl});
  assert.equal(res.statusCode,200);
  assert.deepEqual(calls[0].body,{action:'readiness'});
  assert.equal(calls.length,1);
});

test('missing configuration, malformed signed payload and oversized body fail closed', async () => {
  assert.equal((await call('{}',{env:{}})).res.statusCode,503);
  assert.equal((await call('{broken')).res.statusCode,400);
  assert.equal((await call('x'.repeat(MAX_BODY_BYTES+1))).res.statusCode,413);
  assert.equal((await call('{}',{method:'GET'})).res.statusCode,405);
});

test('signed readiness exposes only fixed diagnostic codes for upstream failures', async () => {
  for (const [details,expected] of [[{error:'unauthorized'},'unauthorized'],[{message:'Invalid JWT'},'Invalid JWT'],[{error:'private upstream content'},'unclassified']]) {
    const fetchImpl = async () => ({ok:false,status:401,json:async()=>details});
    const {res} = await call(JSON.stringify({type:'sokile.agent.readiness'}),{fetchImpl});
    assert.equal(res.statusCode,503);
    assert.deepEqual(res.jsonBody,{error:'dispatch_unavailable',upstream_status:401,code:expected});
    assert.doesNotMatch(JSON.stringify(res.jsonBody),/private upstream/);
  }
});

test('email parser refuses lists, headers and lookalike wrappers', () => {
  assert.equal(normalizedEmail(' Agency <TEST@agency.example> '),'test@agency.example');
  for (const value of ['a@example.com,b@example.com','a@example.com\nBcc: other@example.com','One <a@example.com> <b@example.com>','a@example.com trailing','not-an-email']) assert.equal(normalizedEmail(value),null);
});
