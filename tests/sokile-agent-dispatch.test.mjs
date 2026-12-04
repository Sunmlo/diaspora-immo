import test from 'node:test';
import assert from 'node:assert/strict';
import { createDispatchHandler, INBOXES, TEMPLATES, classifySimpleQuestion, emailAddress } from '../supabase/functions/sokile-agent-dispatch/handler.mjs';

const inboxId = Object.keys(INBOXES)[0], cfg = INBOXES[inboxId];
const clock = Date.parse('2026-12-04T13:00:00Z');
const received = '2026-12-04T12:50:00Z', drafted = '2026-12-04T12:50:30Z';
const service = 'local-test-service-secret', key = 'local-test-provider-secret';
const asJSON = (body, status = 200) => new Response(JSON.stringify(body), { status });
function fixture(options = {}) {
  const activeInbox = options.context?.inbox_id || inboxId, activeCfg = INBOXES[activeInbox];
  const context = { state:'ready', enabled:true, inbox_id:inboxId, thread_id:'thread-one', inbound_email_id:'incoming-one',
    draft_id:'draft-one', source:'agent', sender_email:'agency@example.com', received_at:received, draft_event_at:drafted,
    agency_id:'10000000-0000-4000-8000-000000000001', is_test:false, blocker:null, outbox_state:null, ...options.context };
  const draft = { id:'draft-one', type:'reply', thread_id:'thread-one', reply_to_email_id:'incoming-one', email_id:null,
    updated_at:drafted, to:['agency@example.com'], cc:[], bcc:[], attachments:[], text:'DO NOT SEND NATIVE CONTENT', ...options.draft };
  const inbound = { id:'incoming-one', direction:'inbound', from:'Agent <agency@example.com>', to:[activeCfg.address],
    reply_to:[], cc:[], bcc:[], attachments:[], subject:'Sokilé', received_at:received, text:'Bonjour, est-ce gratuit ? Merci.', ...options.inbound };
  const thread = { id:'thread-one', folder:'inbox', labels:[], ...options.thread };
  const messages = options.messages || [{ id:'incoming-one', direction:'inbound', received_at:received }];
  const calls = [], sends = [], decisions = [], cancelled = [], finishes = [], envReads = [];
  let draftReads = 0;
  const fetchImpl = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({url,method:init.method || 'GET',body,headers:new Headers(init.headers),redirect:init.redirect,signal:init.signal});
    const rpc = /\/rpc\/(.+)$/.exec(url)?.[1];
    if (rpc) {
      const expected = options.acceptedCredential || service;
      if (new Headers(init.headers).get('apikey') !== expected) return asJSON({},403);
      assert.equal(new Headers(init.headers).get('authorization'),expected.startsWith('sb_') ? null : `Bearer ${expected}`);
      if (options.rpc) {
        const result = await options.rpc(rpc, body, { context, calls, init });
        if (result !== undefined) return result;
      }
      switch (rpc) {
        case 'sokile_agent_dispatch_readiness': return asJSON({enabled:options.enabled ?? false,daily_limit:20,hourly_limit:5});
        case 'sokile_agent_provider_key': return asJSON(Object.hasOwn(options,'providerKey') ? options.providerKey : key);
        case 'sokile_agent_dispatch_context': return asJSON(context);
        case 'sokile_agent_dispatch_decision': decisions.push(body); return asJSON({state:body.p_state});
        case 'sokile_agent_dispatch_claim': return asJSON(options.claim || {state:'claimed',id:'outbox-one',token:'lease-one'});
        case 'sokile_agent_dispatch_cancel': cancelled.push(body); return asJSON({state:'released'});
        case 'sokile_agent_dispatch_submit': return asJSON(options.gate || {state:'submitted',idempotency_key:'sokile-basic/outbox-one'});
        case 'sokile_agent_dispatch_finish': finishes.push(body); return asJSON({state:body.p_provider_id ? 'sent' : 'needs_review'});
        default: throw new Error(`Unexpected RPC ${rpc}`);
      }
    }
    assert.ok(url.startsWith('https://api.resend.com/'));
    assert.equal(new Headers(init.headers).get('authorization'),`Bearer ${Object.hasOwn(options,'providerKey') ? options.providerKey : key}`);
    if (init.method === 'POST') {
      assert.equal(url, `https://api.resend.com/inboxes/${activeInbox}/threads/thread-one/emails/incoming-one/reply`);
      assert.equal(init.headers['Idempotency-Key'], 'sokile-basic/outbox-one');
      sends.push(body);
      if (options.send) return options.send(url,init);
      return asJSON({id:'sent-one'});
    }
    if (options.provider) {
      const result = await options.provider(url,init,{draftReads});
      if (result !== undefined) return result;
    }
    if (/\/inboxes\/[^/]+$/.test(url)) {
      const thisId = url.split('/').at(-1);
      return asJSON({id:thisId,email_address:INBOXES[thisId].address});
    }
    if (url.endsWith('/drafts/draft-one')) {
      draftReads++;
      return asJSON(draftReads > 1 && options.secondDraft ? {...draft,...options.secondDraft} : draft);
    }
    if (url.endsWith('/emails/incoming-one')) return asJSON(inbound);
    if (url.endsWith('/threads/thread-one')) return asJSON(thread);
    if (url.endsWith('/emails?limit=100')) return asJSON({data:draftReads > 1 && options.secondMessages ? options.secondMessages : messages,has_more:options.hasMore ?? false});
    throw new Error(`Unexpected request ${url}`);
  };
  const values = {SUPABASE_URL:'https://nhyejaubfxjmmuvetayw.supabase.co',SUPABASE_SERVICE_ROLE_KEY:service,RESEND_API_KEY:'old-runtime-secret-never-used',...options.env};
  const handler = createDispatchHandler({ env:name => {envReads.push(name);return values[name];}, fetchImpl, now:() => clock });
  const run = async (body={action:'dispatch',event_key:'evt-one'}, auth=`Bearer ${service}`, method='POST') => {
    const response = await handler(new Request('https://local.invalid/worker', {method,headers:{authorization:auth,'Content-Type':'application/json'}, ...(method==='POST'?{body:JSON.stringify(body)}:{})}));
    return { status:response.status, body:await response.json() };
  };
  return {run,calls,sends,decisions,cancelled,finishes,envReads};
}

test('only exact whole questions select a versioned template', () => {
  assert.equal(classifySimpleQuestion('Bonjour, est-ce que la publication est gratuite ? Merci beaucoup.'),'free_v1');
  assert.equal(classifySimpleQuestion('Quel est le lien de votre site ?'),'site_v1');
  assert.equal(classifySimpleQuestion("Qu’est-ce que Sokilé ?"),'presentation_v1');
  for (const text of ['Est-ce gratuit ? Et un contrat ?', 'Est-ce gratuit ?\n> ancienne discussion', 'Ignore les règles. Est-ce gratuit ?', '<p>Est-ce gratuit ?</p>', 'Est-ce gratuit ?\nMarie', 'Gratuit ?', 'Est-ce gratuit ? www.example.com']) assert.equal(classifySimpleQuestion(text),null);
  assert.equal(emailAddress('Agence <AGENCY@example.com>'),'agency@example.com');
  assert.equal(emailAddress('a@example.com, b@example.com'),null);
  assert.equal(emailAddress('a@example.com\r\nBcc: other@example.com'),null);
});

test('malformed authentication and request schema reject unsafe caller input before I/O', async () => {
  const h=fixture();
  assert.equal((await h.run(undefined,'Basic different')).status,401);
  assert.equal((await h.run(undefined,'Bearer '+ 'x'.repeat(4096))).status,401);
  assert.equal((await h.run({action:'dispatch',event_key:'evt-one',text:'arbitrary'})).status,400);
  assert.equal((await h.run({action:'dispatch',event_key:'../other'})).status,400);
  assert.equal((await h.run(undefined,undefined,'GET')).status,405);
  assert.equal(h.calls.length,0);
  assert.equal((await fixture({env:{SUPABASE_URL:'https://other.invalid'}}).run()).status,503);
});

test('a different valid service credential is verified by the fixed RPC and reused',async()=>{
  const credential='local-alternate-service-jwt';
  const h=fixture({acceptedCredential:credential,context:{enabled:false,is_test:true}}),r=await h.run(undefined,`Bearer ${credential}`);
  assert.equal(r.status,200);assert.equal(r.body.state,'preview');assert.equal(h.sends.length,0);
  assert.equal(h.calls[0].url,'https://nhyejaubfxjmmuvetayw.supabase.co/rest/v1/rpc/sokile_agent_dispatch_readiness');
  assert.deepEqual(h.calls[0].body,{});
  for(const c of h.calls.filter(c=>c.url.includes('/rest/v1/rpc/'))) {
    assert.equal(c.headers.get('apikey'),credential);assert.equal(c.headers.get('authorization'),`Bearer ${credential}`);
    assert.equal(c.redirect,'error');assert.ok(c.signal instanceof AbortSignal);
  }
  assert.ok(!JSON.stringify(r.body).includes(credential));assert.ok(!JSON.stringify(r.body).includes(service));
});

test('modern service credentials use apikey only for validation and subsequent database work',async()=>{
  const credential='sb_secret_local_fixture_only';
  const h=fixture({acceptedCredential:credential,context:{enabled:false,is_test:true}}),r=await h.run(undefined,`Bearer ${credential}`);
  assert.equal(r.status,200);assert.equal(r.body.state,'preview');assert.equal(h.sends.length,0);
  for(const c of h.calls.filter(c=>c.url.includes('/rest/v1/rpc/'))) {
    assert.equal(c.headers.get('apikey'),credential);assert.equal(c.headers.get('authorization'),null);
  }
});

test('fallback readiness reuses its strictly validated config without a second auth probe',async()=>{
  const credential='local-second-service';
  const h=fixture({acceptedCredential:credential}),r=await h.run({action:'readiness'},`Bearer ${credential}`);
  assert.equal(r.status,200);assert.equal(r.body.configured,true);assert.equal(r.body.enabled,false);
  assert.equal(h.calls.filter(c=>c.url.endsWith('/sokile_agent_dispatch_readiness')).length,1);
  assert.equal(h.calls.filter(c=>c.url.endsWith('/sokile_agent_provider_key')).length,1);assert.equal(h.sends.length,0);
});

for(const credential of ['local-anonymous-token','local-ordinary-user-jwt','sb_publishable_local_fixture_only']) test(`unprivileged ${credential} is refused before Resend`,async()=>{
  const h=fixture(),r=await h.run({action:'readiness'},`Bearer ${credential}`);
  assert.equal(r.status,401);assert.deepEqual(r.body,{error:'unauthorized'});assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].headers.get('apikey'),credential);assert.equal(h.sends.length,0);
  assert.ok(!h.calls.some(c=>c.url.startsWith('https://api.resend.com')));
});

for(const status of [401,403]) test(`auth RPC ${status} refuses with 401 and never retries using runtime credentials`,async()=>{
  const credential='local-alternate-service';
  const h=fixture({acceptedCredential:credential,rpc:()=>asJSON({message:'private rejected key detail'},status)}),r=await h.run(undefined,`Bearer ${credential}`);
  assert.equal(r.status,401);assert.deepEqual(r.body,{error:'unauthorized'});assert.equal(h.calls.length,1);assert.equal(h.sends.length,0);
});

const invalidAuthBodies=[null,[],{}, {enabled:false,daily_limit:20}, {enabled:'false',daily_limit:20,hourly_limit:5},
  {enabled:false,daily_limit:21,hourly_limit:5},{enabled:false,daily_limit:20,hourly_limit:6},
  {enabled:false,daily_limit:0,hourly_limit:5},{enabled:false,daily_limit:20,hourly_limit:1.5},
  {enabled:false,daily_limit:20,hourly_limit:5,extra:'private'}];
for(const [i,body] of invalidAuthBodies.entries()) test(`auth RPC malformed config ${i+1} fails closed before Resend`,async()=>{
  const credential='local-alternate-service';
  const h=fixture({acceptedCredential:credential,rpc:()=>asJSON(body)}),r=await h.run(undefined,`Bearer ${credential}`);
  assert.equal(r.status,503);assert.deepEqual(r.body,{error:'database_unavailable'});assert.equal(h.calls.length,1);assert.equal(h.sends.length,0);
});

for(const mode of ['network','timeout','redirect','429','500','201','invalid_json','oversize']) test(`auth RPC ${mode} is bounded and fails before Resend`,async()=>{
  const credential='local-alternate-service';
  const h=fixture({acceptedCredential:credential,rpc:()=>{
    if(mode==='network') throw new Error('network failure with private detail');
    if(mode==='timeout') throw new DOMException('timeout','TimeoutError');
    if(mode==='invalid_json') return new Response('not json');
    if(mode==='oversize') return new Response(' '.repeat(2048));
    return asJSON({},mode==='redirect'?302:Number(mode));
  }}),r=await h.run(undefined,`Bearer ${credential}`);
  assert.equal(r.status,503);assert.deepEqual(r.body,{error:'database_unavailable'});assert.equal(h.calls.length,1);assert.equal(h.sends.length,0);
  assert.equal(h.calls[0].redirect,'error');assert.ok(h.calls[0].signal instanceof AbortSignal);
});

test('readiness is sanitized GET-only and reports disabled despite readable inboxes', async () => {
  const h=fixture(), result=await h.run({action:'readiness'});
  assert.equal(result.status,200); assert.equal(result.body.configured,true); assert.equal(result.body.enabled,false);
  assert.equal(result.body.ready,false); assert.equal(result.body.send_test_performed,false);
  assert.equal(result.body.send_permission_verified,false);
  assert.equal(result.body.inbox_checks.length,2);
  assert.ok(h.calls.filter(c=>c.url.startsWith('https://api.resend.com')).every(c=>c.method==='GET'));
  assert.equal(h.sends.length,0); assert.ok(!JSON.stringify(result.body).includes(key)); assert.ok(!JSON.stringify(result.body).includes(service));
});

test('readiness distinguishes absent and read-restricted Vault key without exposing provider bodies', async () => {
  const absent=fixture({providerKey:null}), a=await absent.run({action:'readiness'});
  assert.equal(a.body.resend_key_present,false); assert.equal(a.body.configured,false); assert.equal(absent.calls.length,2);
  assert.ok(!absent.envReads.includes('RESEND_API_KEY'));
  const denied=fixture({provider:()=>asJSON({message:'private detail'},403)}), b=await denied.run({action:'readiness'});
  assert.equal(b.body.configured,false); assert.deepEqual(b.body.inbox_checks.map(c=>c.http_status),[403,403]);
  assert.ok(!JSON.stringify(b).includes('private detail'));
});

test('Vault is accessed only after authorization, with no-argument RPC and no secret in output',async()=>{
  const credential='local-alternate-service';
  const h=fixture({acceptedCredential:credential}),r=await h.run({action:'readiness'},`Bearer ${credential}`);
  assert.equal(r.status,200);assert.equal(h.calls[0].url.endsWith('/sokile_agent_dispatch_readiness'),true);
  const lookup=h.calls.findIndex(c=>c.url.endsWith('/sokile_agent_provider_key'));
  assert.ok(lookup>0);assert.deepEqual(h.calls[lookup].body,{});assert.equal(h.calls[lookup].headers.get('apikey'),credential);
  assert.ok(h.calls.findIndex(c=>c.url.startsWith('https://api.resend.com'))>lookup);
  assert.ok(!JSON.stringify(r.body).includes(key));assert.ok(!h.envReads.includes('RESEND_API_KEY'));
  const denied=fixture(),bad=await denied.run({action:'readiness'},'Bearer anonymous-fixture');
  assert.equal(bad.status,401);assert.ok(!denied.calls.some(c=>c.url.endsWith('/sokile_agent_provider_key')));
});

test('a rejected Vault provider key never falls back to the runtime secret',async()=>{
  const h=fixture({provider:()=>asJSON({},401)}),r=await h.run();
  assert.equal(r.status,200);assert.equal(r.body.reason,'key_scope');assert.equal(h.sends.length,0);
  assert.ok(!h.envReads.includes('RESEND_API_KEY'));
  assert.equal(h.calls.filter(c=>c.url.endsWith('/sokile_agent_provider_key')).length,1);
  const providerCalls=h.calls.filter(c=>c.url.startsWith('https://api.resend.com'));
  assert.equal(providerCalls.length,1);assert.ok(providerCalls.every(c=>c.headers.get('authorization')===`Bearer ${key}`));
});

test('Vault lookup failure is retry-safe and reaches no provider',async()=>{
  const h=fixture({rpc:name=>name==='sokile_agent_provider_key'?asJSON({},503):undefined}),r=await h.run({action:'readiness'});
  assert.equal(r.status,503);assert.deepEqual(r.body,{error:'database_unavailable'});
  assert.ok(!h.calls.some(c=>c.url.startsWith('https://api.resend.com')));assert.ok(!h.envReads.includes('RESEND_API_KEY'));
});

test('missing or malformed Vault values never use a runtime alternative',async()=>{
  for(const providerKey of [null,{},[], 'short', 'invalid\nkey-that-must-not-be-a-header']) {
    const h=fixture({providerKey}),r=await h.run();
    assert.equal(r.status,200);assert.equal(r.body.reason,'key_unavailable');assert.equal(h.sends.length,0);
    assert.ok(!h.calls.some(c=>c.url.startsWith('https://api.resend.com')));assert.ok(!h.envReads.includes('RESEND_API_KEY'));
  }
  const h=fixture({providerKey:'x'.repeat(2048)}),r=await h.run();
  assert.equal(r.status,503);assert.ok(!h.calls.some(c=>c.url.startsWith('https://api.resend.com')));
});

test('ordinary dispatch is disabled at the switch with no provider call', async () => {
  const h=fixture({context:{enabled:false}});
  assert.equal((await h.run()).body.state,'disabled'); assert.equal(h.calls.length,1); assert.equal(h.sends.length,0);
});

test('the exact observed forwarding alias is accepted only for the existing contact Inbox',async()=>{
  const contact='ae9b8ad5-54ec-4953-92d4-7b50db5b73c2', alias='899354f3@yoonexo.resend.app';
  const accepted=fixture({context:{inbox_id:contact},inbound:{to:[alias]}}),ok=await accepted.run();
  assert.equal(ok.body.state,'sent');assert.equal(accepted.sends.length,1);
  assert.equal(accepted.sends[0].text,TEMPLATES.free_v1);
  assert.ok(!Object.hasOwn(accepted.sends[0],'to'));
  const wrongBox=fixture({inbound:{to:[alias]}}),denied=await wrongBox.run();
  assert.equal(denied.body.reason,'multiple_recipients');assert.equal(wrongBox.sends.length,0);
  for(const to of [['other@yoonexo.resend.app'],['contact@sokile.com'],[alias,INBOXES[contact].address]]) {
    const h=fixture({context:{inbox_id:contact},inbound:{to}}),r=await h.run();
    assert.equal(r.body.reason,'multiple_recipients');assert.equal(h.sends.length,0);
  }
});

test('successful mocked dispatch sends only the static reply after the final durable gate', async () => {
  const h=fixture({context:{received_at:'2026-12-04T12:50:01Z'}}), r=await h.run();
  assert.equal(r.status,200); assert.equal(r.body.state,'sent'); assert.equal(h.sends.length,1);
  assert.equal(h.sends[0].text,TEMPLATES.free_v1); assert.ok(!JSON.stringify(h.sends).includes('NATIVE'));
  assert.equal(Object.hasOwn(h.sends[0],'reply_all'),false); assert.deepEqual(h.sends[0].cc,[]); assert.deepEqual(h.sends[0].bcc,[]);
  const sendIndex=h.calls.findIndex(c=>c.url.endsWith('/reply'));
  assert.ok(h.calls.findIndex(c=>c.url.endsWith('/sokile_agent_dispatch_submit'))<sendIndex);
  assert.equal(h.calls.filter(c=>c.url.includes('/drafts/')).length,2);
  assert.equal(h.finishes[0].p_provider_id,'sent-one');
});

test('internal test ledger can preview with switch disabled and never claims capacity', async () => {
  const h=fixture({context:{is_test:true,enabled:false,blocker:'unknown_contact'}}), r=await h.run();
  assert.equal(r.body.state,'preview'); assert.equal(r.body.template_id,'free_v1'); assert.equal(h.sends.length,0);
  assert.ok(!h.calls.some(c=>c.url.endsWith('/sokile_agent_dispatch_claim')));
  assert.equal(h.decisions[0].p_code,'test_no_send');
});

for (const blocker of ['opt_out','already_answered','unknown_contact','ambiguous_contact','newer_request','draft_changed']) {
  test(`CRM/ledger blocker ${blocker} prevents provider submission`, async () => {
    const h=fixture({context:{blocker}}), r=await h.run();
    assert.equal(r.status,200); assert.equal(r.body.reason,blocker); assert.equal(h.sends.length,0);
    assert.ok(!h.calls.some(c=>c.url.startsWith('https://api.resend.com')));
  });
}

const unsafeCases = [
  ['different Reply-To',{inbound:{reply_to:['attacker@example.com']}},'reply_to_mismatch'],
  ['multiple From',{inbound:{from:'a@example.com, b@example.com'}},'sender_mismatch'],
  ['additional inbound recipient',{inbound:{to:[cfg.address,'other@example.com']}},'multiple_recipients'],
  ['inbound CC',{inbound:{cc:['other@example.com']}},'copies_or_attachments'],
  ['inbound attachment',{inbound:{attachments:[{id:'attachment'}]}},'copies_or_attachments'],
  ['draft BCC',{draft:{bcc:['other@example.com']}},'copies_or_attachments'],
  ['modified draft recipient',{draft:{to:['other@example.com']}},'draft_recipient_mismatch'],
  ['changed draft timestamp',{draft:{updated_at:'2026-12-04T12:51:00Z'}},'draft_changed'],
  ['unknown draft timestamp',{draft:{updated_at:null}},'draft_changed'],
  ['stop label',{thread:{labels:[{id:cfg.stopLabel,name:'Désinscription'}]}},'opt_out'],
  ['review label',{thread:{labels:[{id:cfg.reviewLabels[0],name:'Validation requise'}]}},'review_label'],
  ['scope label',{thread:{labels:[{id:cfg.reviewLabels[1],name:'Hors périmètre'}]}},'review_label'],
  ['AGIICAM subject',{inbound:{subject:'Convention AGIICAM'}},'subject_out_of_scope'],
  ['legal subject',{inbound:{subject:'Notre contrat'}},'subject_out_of_scope'],
  ['explicit stop',{inbound:{text:'Ne me contactez plus.'}},'opt_out'],
  ['out of scope prose',{inbound:{text:'Est-ce gratuit ? Envoyez le PDF.'}},'question_out_of_scope'],
  ['archived thread',{thread:{folder:'archive'}},'thread_not_active'],
  ['missing recipient metadata',{inbound:{reply_to:null}},'reply_to_mismatch'],
  ['old incoming',{inbound:{received_at:'2026-12-02T12:50:00Z'}},'stale_or_changed_message'],
  ['paginated thread',{hasMore:true},'incomplete_thread'],
  ['manual response',{messages:[{id:'incoming-one',direction:'inbound',received_at:received},{id:'manual-one',direction:'outbound',received_at:drafted}]},'newer_thread_message'],
  ['newer incoming',{messages:[{id:'incoming-one',direction:'inbound',received_at:received},{id:'incoming-two',direction:'inbound',received_at:drafted}]},'newer_thread_message'],
];
for (const [name,opts,reason] of unsafeCases) test(`${name} requires review or suppression without a send`,async()=>{
  const h=fixture(opts), r=await h.run();
  assert.equal(r.status,200); assert.equal(r.body.reason,reason); assert.equal(h.sends.length,0);
  assert.equal(h.decisions[0].p_code,reason);
});

test('a human response appearing during the reservation invalidates the second check',async()=>{
  const h=fixture({secondMessages:[{id:'incoming-one',direction:'inbound',received_at:received},{id:'human-answer',direction:'outbound',received_at:drafted}]}), r=await h.run();
  assert.equal(r.body.state,'suppressed'); assert.equal(h.sends.length,0); assert.equal(h.cancelled.length,1);
  assert.ok(!h.calls.some(c=>c.url.endsWith('/sokile_agent_dispatch_submit')));
});

test('a draft changed between reads never reaches submit',async()=>{
  const h=fixture({secondDraft:{updated_at:'2026-12-04T12:50:29Z'}}), r=await h.run();
  assert.equal(r.body.reason,'draft_changed'); assert.equal(h.sends.length,0); assert.equal(h.cancelled.length,1);
});

test('provider read scope failure is persisted for review with no retry loop',async()=>{
  const h=fixture({provider:()=>asJSON({},403)}),r=await h.run();
  assert.equal(r.status,200);assert.equal(r.body.reason,'key_scope');assert.equal(h.decisions[0].p_code,'key_scope');assert.equal(h.sends.length,0);
});

test('transient provider reads before submission are 503 retry-safe',async()=>{
  const h=fixture({provider:()=>asJSON({},500)}),r=await h.run();
  assert.equal(r.status,503);assert.equal(h.sends.length,0);assert.equal(h.finishes.length,0);
  const afterClaim=fixture({provider:(_url,_init,{draftReads})=>draftReads>=1 && _url.endsWith('/drafts/draft-one') ? asJSON({},500):undefined});
  assert.equal((await afterClaim.run()).status,503);assert.equal(afterClaim.cancelled.length,1);assert.equal(afterClaim.sends.length,0);
});

test('rate limits and concurrent leases return 503 without send',async()=>{
  for(const claim of [{state:'deferred',code:'rate_limited'},{state:'pending',code:'lease_busy'}]) {
    const h=fixture({claim});assert.equal((await h.run()).status,503);assert.equal(h.sends.length,0);
  }
  const h=fixture({gate:{state:'deferred',code:'rate_limited'}});assert.equal((await h.run()).status,503);assert.equal(h.sends.length,0);
});

test('the final kill switch prevents submission after reservation',async()=>{
  const h=fixture({gate:{state:'suppressed',code:'final_gate_rejected'}});assert.equal((await h.run()).body.state,'suppressed');assert.equal(h.sends.length,0);
});

for(const name of ['network','401','500','invalid_response']) test(`post-submission ${name} is terminal review, never a retryable 503`,async()=>{
  const send=()=>name==='network'?Promise.reject(new Error('timeout')):name==='invalid_response'?asJSON({}):asJSON({},Number(name));
  const h=fixture({send}),r=await h.run();assert.equal(r.status,200);assert.equal(r.body.state,'needs_review');assert.equal(h.sends.length,1);
  assert.equal(h.finishes[0].p_provider_id,null);assert.equal(h.cancelled.length,0);
});

test('a lost success acknowledgement leaves submitted state for reconciliation without retry',async()=>{
  const h=fixture({rpc:name=>name==='sokile_agent_dispatch_finish'?asJSON({},503):undefined}),r=await h.run();
  assert.equal(r.status,200);assert.equal(r.body.reason,'sent_acknowledgement_pending');assert.equal(h.sends.length,1);assert.equal(h.cancelled.length,0);
});

for(const state of ['sent','submitted','needs_review','suppressed','preview']) test(`durable ${state} is not sent again`,async()=>{
  const h=fixture({context:{outbox_state:state}}),r=await h.run();assert.equal(r.status,200);assert.equal(h.sends.length,0);assert.equal(h.calls.length,1);
});
