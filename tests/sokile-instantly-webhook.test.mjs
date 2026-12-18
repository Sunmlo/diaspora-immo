import test from 'node:test';
import assert from 'node:assert/strict';
import { checkInstantlyApi } from '../scripts/check-instantly-api.mjs';
import { Readable } from 'node:stream';
import {
  readConfig, authenticate, normalizeWake, normalizeEmail, explicitRefusal,
  createInstantlyClient, synchronizeWake, protectRefusal, createInstantlyWebhookHandler,
} from '../server/sokile-instantly-webhook.mjs';

const id = n => `10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const workspace=id(1), campaign=id(2), inbox='sender@example.com', lead='agency@example.com';
const now=Date.parse('2026-12-09T14:00:00Z');
const env={SOKILE_INSTANTLY_ENABLED:'true',SOKILE_INSTANTLY_API_KEY:'fixture-api-key',
  SOKILE_INSTANTLY_WEBHOOK_SECRET:'x'.repeat(43),SUPABASE_SERVICE_ROLE_KEY:'fixture-db-key',
  SUPABASE_URL:'https://nhyejaubfxjmmuvetayw.supabase.co',
  SOKILE_INSTANTLY_CONFIG:JSON.stringify({workspaceId:workspace,campaignIds:[campaign],
    accounts:[inbox],since:'2026-12-09T12:00:00Z',testEmails:['internal@example.com']})};
const cfg=readConfig(env);
const rawWake=(overrides={})=>({event_type:'reply_received',workspace,campaign_id:campaign,
  lead_email:lead,email_account:inbox,email_id:id(3),timestamp:'2026-12-09T13:00:00Z',
  reply_text:'Can you explain your offer?',...overrides});
const wake=(overrides={})=>normalizeWake(rawWake(overrides),cfg,now);
const incoming=(overrides={})=>({id:id(3),organization_id:workspace,campaign_id:campaign,
  eaccount:inbox,lead,lead_id:id(4),thread_id:id(5),ue_type:2,is_auto_reply:0,
  from_address_email:lead,to_address_email_list:inbox,
  timestamp_created:'2026-12-09T13:00:00Z',timestamp_email:'2026-12-09T12:59:55Z',
  subject:'Private subject',body:{text:'Can you explain your offer?'},...overrides});
const sent=(overrides={})=>incoming({id:id(6),ue_type:1,is_auto_reply:null,
  from_address_email:inbox,to_address_email_list:lead,...overrides});
const block={id:id(7),organization_id:workspace,bl_value:lead,is_domain:false};
const pages=items=>async function*(){yield items;};
const response=(body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers});
const okRpc=async()=>({ok:true});

async function request(payload=rawWake(),{environment=env,headers={},method='POST',fetchImpl=async()=>{throw Error('unexpected network');}}={}){
  const req=Readable.from([typeof payload==='string'?payload:JSON.stringify(payload)]);
  req.method=method;
  req.headers={'x-sokile-instantly-secret':env.SOKILE_INSTANTLY_WEBHOOK_SECRET,...headers};
  const res={headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;}};
  await createInstantlyWebhookHandler({env:environment,fetchImpl,now:()=>now})(req,res);
  return res;
}

test('route is closed by default, requires a valid secret and rejects oversized or invalid input before network',async()=>{
  const closed=await request(undefined,{environment:{}});
  assert.equal(closed.statusCode,503); assert.equal(closed.body.error,'integration_disabled');
  assert.equal((await request(undefined,{headers:{'x-sokile-instantly-secret':'wrong'}})).statusCode,401);
  assert.throws(()=>authenticate(new Headers({'x-sokile-instantly-secret':'wrong'}),env.SOKILE_INSTANTLY_WEBHOOK_SECRET),/unauthorized/);
  authenticate(new Headers({'x-sokile-instantly-secret':env.SOKILE_INSTANTLY_WEBHOOK_SECRET}),env.SOKILE_INSTANTLY_WEBHOOK_SECRET);
  assert.equal((await request('invalid JSON')).statusCode,400);
  assert.equal((await request('x'.repeat(262145))).statusCode,413);
  assert.equal((await request(undefined,{method:'GET'})).statusCode,405);
  assert.equal(closed.headers['Cache-Control'],'no-store');
  assert.throws(()=>readConfig({...env,SUPABASE_URL:'https://unrelated.example.com'}),/configuration_unavailable/);
  assert.throws(()=>readConfig({...env,SOKILE_INSTANTLY_CONFIG:'{}'}),/configuration_unavailable/);
});

test('wake scope and time boundary ignore unrelated events without fetching them',async()=>{
  for(const delta of [{workspace:id(99)},{campaign_id:id(99)},{email_account:'other@example.com'},
    {event_type:'lead_interested'},{timestamp:'2026-12-08T14:00:00Z'}]){
    const result=await request(rawWake(delta));
    assert.equal(result.statusCode,200); assert.equal(result.body.ignored,true);
  }
  assert.equal((await request(rawWake({timestamp:'2026-12-09T14:05:01Z'}))).statusCode,400);
  assert.equal((await request(rawWake({timestamp:'2026-12-09T13:00:00'}))).statusCode,400);
  assert.equal((await request(rawWake({email_id:'https://private.example.com/'}))).statusCode,400);
});

test('only API evidence reaches CRM; forged payload content and URLs have no effect',async()=>{
  const calls=[];
  const result=await request(rawWake({reply_text:'Unsubscribe me',subject:'private webhook text',
    unibox_url:'https://private.example.com/secret',state:'sent'}),{fetchImpl:async(url,options)=>{
      calls.push({url:String(url),options});
      if(String(url).startsWith('https://api.instantly.ai/api/v2/emails/')) return response(incoming());
      return response({ok:true});
    }});
  assert.equal(result.statusCode,200); assert.equal(calls.length,2);
  assert.equal(calls[0].options.method,'GET'); assert.equal(calls[0].options.redirect,'error');
  assert.equal(calls[0].options.headers['User-Agent'],'SokileIntegration/1.0');
  assert.equal(calls[1].options.headers['User-Agent'],undefined);
  assert.match(calls[1].url,/\/rpc\/sokile_instantly_record_event$/);
  const metadata=JSON.parse(calls[1].options.body).payload;
  assert.equal(metadata.state,'received'); assert.equal(metadata.provider_email_id,id(3));
  assert.equal(metadata.occurred_at,'2026-12-09T13:00:00.000Z');
  for(const privateText of ['Unsubscribe me','Private subject','Can you explain','private.example.com']) assert.ok(!calls[1].options.body.includes(privateText));
  assert.deepEqual(result.body,{ok:true});
});

test('Instantly requests identify the integration, including the permitted block-list POST',async()=>{
  const calls=[];
  const client=createInstantlyClient({key:'fixture-api-key',fetchImpl:async(url,options)=>{
    calls.push({url:String(url),options}); return response({});
  }});
  await client.createBlock(lead);
  assert.equal(calls.length,1);
  assert.equal(calls[0].options.method,'POST');
  assert.equal(calls[0].options.headers['User-Agent'],'SokileIntegration/1.0');
});

test('manual diagnostic makes one fixed read and reveals no credentials or provider objects',async()=>{
  const calls=[];
  const result=await checkInstantlyApi({env,fetchImpl:async(url,options)=>{
    calls.push({url,options}); return response({items:[{url:'https://private.example.com/secret'}]});
  }});
  assert.deepEqual(result,{ok:true,status:200,returned_items:1});
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://api.instantly.ai/api/v2/webhooks?limit=1');
  assert.equal(calls[0].options.method,'GET');
  assert.equal(calls[0].options.redirect,'error');
  assert.equal(calls[0].options.headers['User-Agent'],'SokileIntegration/1.0');
  assert.equal(calls[0].options.headers.Authorization,'Bearer fixture-api-key');
  assert.ok(calls[0].options.signal instanceof AbortSignal);
  let attempts=0;
  const denied=await checkInstantlyApi({env,fetchImpl:async()=>{
    attempts++; return response({secret:'private'},403,{'cf-ray':'abc123-CDG'});
  }});
  assert.deepEqual(denied,{ok:false,status:403,ray:'abc123-CDG'});
  assert.equal(attempts,1);
  assert.deepEqual(await checkInstantlyApi({env:{},fetchImpl:()=>{throw Error('must not fetch');}}),{ok:false,code:'credential_unavailable'});
  assert.deepEqual(await checkInstantlyApi({env,fetchImpl:()=>{throw Error('secret in error');}}),{ok:false,code:'request_failed'});
  assert.deepEqual(await checkInstantlyApi({env,fetchImpl:async()=>response({})}),{ok:false,status:200,code:'unexpected_response'});
});

test('provider workspace, campaign, sender, recipient and account must all match',()=>{
  for(const delta of [{organization_id:id(99)},{campaign_id:id(99)},{eaccount:'other@example.com'},
    {from_address_email:'other@example.com'},{to_address_email_list:'other@example.com'},
    {lead:'other@example.com'},{lead:'invalid'},{timestamp_created:'2026-12-08T13:00:00Z'},
    {timestamp_created:'2026-12-10T13:00:00Z'},{ue_type:4}]) assert.equal(normalizeEmail(incoming(delta),wake(),cfg),null);
  assert.equal(normalizeEmail(sent({to_address_email_list:`${lead},invalid`}),wake(),cfg),null);
  assert.equal(normalizeEmail(sent({cc_address_email_list:'other@example.com'}),wake(),cfg),null);
  const metadata=normalizeEmail(incoming({timestamp_email:'2099-01-01T00:00:00Z'}),wake(),cfg)[0];
  assert.equal(metadata.occurred_at,'2026-12-09T13:00:00.000Z');
});

test('sent, manual sent, auto reply and unknown reply remain distinct facts',()=>{
  assert.equal(normalizeEmail(sent(),wake(),cfg)[0].state,'campaign_sent');
  assert.equal(normalizeEmail(sent({ue_type:3}),wake(),cfg)[0].state,'manual_sent');
  assert.equal(normalizeEmail(incoming({is_auto_reply:1}),wake(),cfg)[0].state,'auto_reply');
  assert.equal(normalizeEmail(incoming({is_auto_reply:null}),wake(),cfg)[0].state,'unclassified_reply');
  assert.equal(normalizeEmail(incoming(),wake(),cfg)[0].event_key,normalizeEmail(incoming(),wake(),cfg)[0].event_key);
});

test('reply hook containing initial sent ID falls back to actual provider messages',async()=>{
  const recorded=[];
  const result=await synchronizeWake(wake({email_id:id(6)}),cfg,{getEmail:async()=>sent(),
    emails:pages([sent(),incoming()])},async(name,args)=>{recorded.push(args.payload);return {ok:true};});
  assert.equal(result.recorded,2);
  assert.deepEqual(recorded.map(e=>[e.state,e.provider_email_id]),[['campaign_sent',id(6)],['received',id(3)]]);
  await assert.rejects(synchronizeWake(wake({email_id:id(6)}),cfg,{getEmail:async()=>sent(),emails:pages([sent()])},okRpc),/provider_event_not_confirmed/);
});

test('fallback cannot acknowledge an older reply, an auto reply or a body that differs from the current wake',async()=>{
  for(const item of [incoming({timestamp_created:'2026-12-09T12:59:59.999Z'}),
    incoming({is_auto_reply:1}),incoming({body:{text:'An older message'}}),
    incoming({timestamp_created:'2026-12-09T13:05:00.001Z'}),incoming({body_fallback_reason:'unavailable'})]){
    const client={emails:pages([item]),getEmail:async()=>item};
    await assert.rejects(synchronizeWake(wake({email_id:null}),cfg,client,async()=>({ok:true,duplicate:true})),/provider_event_not_confirmed/);
  }
  // A sender-forged Date header cannot make the old provider record look new.
  const old=incoming({timestamp_created:'2026-12-09T12:30:00Z',timestamp_email:'2026-12-09T13:00:00Z'});
  await assert.rejects(synchronizeWake(wake({email_id:null}),cfg,{emails:pages([old])},okRpc),/provider_event_not_confirmed/);
  await assert.rejects(synchronizeWake(wake({email_id:null,reply_text:null}),cfg,{emails:pages([incoming()])},okRpc),/provider_event_not_confirmed/);
});

test('fallback requires one full-content match; duplicate delivery of that same ID is safe',async()=>{
  const w=wake({email_id:null});
  await assert.rejects(synchronizeWake(w,cfg,{emails:pages([incoming(),incoming({id:id(8)})])},okRpc),/provider_event_ambiguous/);
  const result=await synchronizeWake(w,cfg,{emails:pages([incoming(),incoming()])},okRpc);
  assert.equal(result.recorded,2);
  // HTML is compared without following its URLs or storing the content.
  await synchronizeWake(wake({email_id:null,reply_text:null,reply_html:'<p>New message</p>'}),cfg,
    {emails:pages([incoming({body:{html:'<p>New message</p>'}})])},okRpc);
  await synchronizeWake(wake({email_id:null,event_type:'auto_reply_received'}),cfg,
    {emails:pages([incoming({is_auto_reply:1})])},okRpc);
});

test('refusal detection ignores quoted history, signatures, ordinary interest and unrelated stop wording',()=>{
  for(const s of ['Unsubscribe me','Please remove me from your list.','Bonjour, ne me contactez plus.',
    'Je ne suis pas intéressé.','Not interested','STOP','Stop emailing me','Merci de supprimer notre contact']) {
    assert.equal(explicitRefusal(s),true,s);
  }
  for(const s of ['Interested, please send details.','Stop by the office tomorrow.',
    'Thanks\nOn Monday someone wrote:\nUnsubscribe me','On Monday someone wrote:\nUnsubscribe me',
    '> Unsubscribe me','Thanks\n-- \nUnsubscribe','Do not unsubscribe me']) assert.equal(explicitRefusal(s),false,s);
  assert.equal(normalizeEmail(incoming({body:{text:'Unsubscribe me'},is_auto_reply:1}),wake(),cfg).length,1);
  assert.deepEqual(normalizeEmail(incoming({body:{text:'Unsubscribe me'},is_auto_reply:null}),wake(),cfg).map(x=>x.state),['unclassified_reply','stopped']);
});

test('CRM stop precedes external block and a later pagination error cannot postpone suppression',async()=>{
  const order=[];
  const client={emails:async function*(){yield [incoming({body:{text:'Please unsubscribe me'}})];throw Error('next page failed');},
    blocks:async function*(){order.push('block-read');yield [];},createBlock:async()=>{order.push('block-create');return block;}};
  const rpc=async(name,args)=>{order.push(name==='sokile_instantly_record_event'?args.payload.state:name);return {ok:true,claimed:true};};
  await assert.rejects(synchronizeWake(wake({email_id:null}),cfg,client,rpc),/next page failed/);
  assert.deepEqual(order,['received','stopped','block-read','sokile_instantly_claim_suppression','block-create','sokile_instantly_confirm_suppression']);
});

test('uncertain block POST is never blindly repeated; later readback confirms the same block',async()=>{
  let state='pending',created=0,exists=false;
  const client={blocks:async function*(){yield exists?[block]:[];},createBlock:async()=>{created++;throw Error('network timeout after create');}};
  const rpc=async(name)=>{
    if(name==='sokile_instantly_claim_suppression'){const claimed=state==='pending';if(claimed)state='submitting';return {claimed};}
    state='confirmed';return {ok:true};
  };
  await assert.rejects(protectRefusal(wake(),client,rpc),/network timeout/);
  await assert.rejects(protectRefusal(wake(),client,rpc),/suppression_reconciliation_required/);
  assert.equal(created,1); assert.equal(state,'submitting');
  exists=true; await protectRefusal(wake(),client,rpc);
  assert.equal(created,1); assert.equal(state,'confirmed');
});

test('status hooks require a current matching provider lead; tests never mutate the blocklist',async()=>{
  const statusWake=wake({event_type:'lead_unsubscribed'});
  const providerLead={id:id(4),organization:workspace,campaign,email:lead,status:1,lt_interest_status:null};
  await assert.rejects(synchronizeWake(statusWake,cfg,{leads:pages([providerLead])},okRpc),/provider_event_not_confirmed/);
  const saved=[];
  await synchronizeWake(statusWake,cfg,{leads:pages([{...providerLead,status:-2}]),blocks:pages([block])},async(name,args)=>{
    if(name==='sokile_instantly_record_event') saved.push(args.payload);return {ok:true};
  });
  assert.equal(saved[0].state,'stopped'); assert.equal(saved[0].stop_reason,'provider_unsubscribed');
  const testWake=wake({lead_email:'internal@example.com'});
  const result=await synchronizeWake(testWake,cfg,{getEmail:async()=>incoming({lead:'internal@example.com',
    from_address_email:'internal@example.com',body:{text:'Unsubscribe me'}})},okRpc);
  assert.equal(result.suppressed,false); assert.equal(result.recorded,2);
});

test('read-only lead POST, scoped pagination and explicit incomplete coverage never start campaigns or send emails',async()=>{
  const calls=[];
  const client=createInstantlyClient({key:'fixture-api-key',fetchImpl:async(url,options)=>{
    calls.push({url:new URL(url),options});return response({items:[],next_starting_after:'same-cursor'});
  }});
  await assert.rejects(async()=>{for await(const _ of client.emails(wake(),cfg)){}},/invalid_provider_cursor/);
  assert.equal(calls[0].options.method,'GET');
  assert.equal(calls[0].url.searchParams.get('lead'),lead);
  assert.equal(calls[0].url.searchParams.get('campaign_id'),campaign);
  assert.equal(calls[0].url.searchParams.get('min_timestamp_created'),cfg.since);
  assert.equal(calls[1].url.searchParams.get('starting_after'),'same-cursor');
  calls.length=0;
  await assert.rejects(async()=>{for await(const _ of client.leads(wake())){}},/invalid_provider_cursor/);
  assert.equal(calls[0].url.pathname,'/api/v2/leads/list');
  assert.deepEqual(JSON.parse(calls[0].options.body).contacts,[lead]);
  let n=0;
  const bounded=createInstantlyClient({key:'fixture-api-key',fetchImpl:async()=>response({items:[],next_starting_after:`cursor-${++n}`})});
  await assert.rejects(async()=>{for await(const _ of bounded.emails(wake(),cfg)){}},/coverage_incomplete/);
  assert.equal(n,3);
});

test('429 retry-after and provider/database failures are redacted and never acknowledged as success',async()=>{
  const limited=await request(undefined,{fetchImpl:async()=>response({secret:'private provider body'},429,{'Retry-After':'60'})});
  assert.equal(limited.statusCode,503); assert.equal(limited.headers['Retry-After'],'60');
  assert.deepEqual(limited.body,{error:'provider_rate_limited'});
  const failed=await request(undefined,{fetchImpl:async(url)=>String(url).startsWith('https://api.instantly.ai/')
    ?response(incoming()):response({private:'database detail'},500)});
  assert.equal(failed.statusCode,503); assert.deepEqual(failed.body,{error:'database_unavailable'});
  const thrown=await request(undefined,{fetchImpl:async()=>{throw Error('fixture-api-key private transport detail');}});
  assert.deepEqual(thrown.body,{error:'temporarily_unavailable'});
});

