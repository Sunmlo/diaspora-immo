import { createHash, timingSafeEqual } from 'node:crypto';
import { InputError, normalizedEmail, readRawBody } from './sokile-agent-webhook.mjs';

const API = 'https://api.instantly.ai/api/v2/';
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const EVENTS = new Set(['email_sent', 'reply_received', 'auto_reply_received', 'lead_unsubscribed', 'lead_not_interested', 'email_bounced']);
const email = value => typeof value === 'string' && !/[<>\s,;]/.test(value) ? normalizedEmail(value) : null;
const uuid = value => typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;
const fail = (code = 'provider_unavailable', status = 503) => { throw new InputError(code, status); };
const hash = value => createHash('sha256').update(value).digest('hex');
const fingerprint = value => typeof value === 'string' && value.trim()
  ? hash(value.replace(/\r\n?/g,'\n').trim()) : null;
const stamp = value => typeof value === 'string' && /(Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : null;

export function readConfig(env) {
  if (env.SOKILE_INSTANTLY_ENABLED !== 'true') fail('integration_disabled', 503);
  if (!env.SOKILE_INSTANTLY_API_KEY || !env.SUPABASE_SERVICE_ROLE_KEY || !env.SUPABASE_URL
    || !/^[A-Za-z0-9_-]{43,128}$/.test(env.SOKILE_INSTANTLY_WEBHOOK_SECRET || '')) fail('configuration_unavailable');
  let c;
  try { c = JSON.parse(env.SOKILE_INSTANTLY_CONFIG); } catch { fail('configuration_unavailable'); }
  if (!c || !uuid(c.workspaceId) || !Array.isArray(c.campaignIds) || !c.campaignIds.length
    || c.campaignIds.length > 30 || c.campaignIds.some(x => !uuid(x))
    || !Array.isArray(c.accounts) || !c.accounts.length || c.accounts.length > 12 || c.accounts.some(x => !email(x))
    || !stamp(c.since) || !Array.isArray(c.testEmails || []) || (c.testEmails || []).some(x => !email(x))) fail('configuration_unavailable');
  let db;
  try { db = new URL(env.SUPABASE_URL); } catch { fail('configuration_unavailable'); }
  if (db.origin !== 'https://nhyejaubfxjmmuvetayw.supabase.co' || db.username || db.password || db.search || db.hash
    || (db.pathname !== '/' && db.pathname !== '')) fail('configuration_unavailable');
  return { workspaceId: uuid(c.workspaceId), campaignIds: c.campaignIds.map(uuid), accounts: c.accounts.map(email),
    since: stamp(c.since), testEmails: (c.testEmails || []).map(email), database: db.origin };
}

export function authenticate(headers, secret) {
  const raw = typeof headers?.get === 'function' ? headers.get('x-sokile-instantly-secret') : headers?.['x-sokile-instantly-secret'];
  if (typeof raw !== 'string' || raw.length > 256 || !timingSafeEqual(Buffer.from(hash(raw)), Buffer.from(hash(secret)))) fail('unauthorized', 401);
}

export function normalizeWake(body, config, now = Date.now()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('invalid_event', 400);
  if (!EVENTS.has(body.event_type)) return null;
  if (uuid(body.workspace) !== config.workspaceId || !config.campaignIds.includes(uuid(body.campaign_id))) return null;
  const lead = email(body.lead_email), at = stamp(body.timestamp);
  if (!lead || !at || Date.parse(at) > now + 300000) fail('invalid_event', 400);
  if (Date.parse(at) < Date.parse(config.since)) return null;
  const account = body.email_account == null ? null : email(body.email_account);
  if (body.email_account != null && (!account || !config.accounts.includes(account))) return null;
  if (body.email_id != null && !uuid(body.email_id)) fail('invalid_event', 400);
  // Full body fingerprints stay in request memory only, for API correlation.
  // No body, subject, name, attachment or Unibox URL is written or logged.
  const isReply=body.event_type==='reply_received'||body.event_type==='auto_reply_received';
  return { type: body.event_type, workspaceId: config.workspaceId, campaignId: uuid(body.campaign_id),
    lead, at, account, emailId: uuid(body.email_id), checkedAt: new Date(now).toISOString(),
    textFingerprint:fingerprint(isReply?body.reply_text:body.email_text),
    htmlFingerprint:fingerprint(isReply?body.reply_html:body.email_html) };
}

// Only clear requests in the NEW plain-text portion are acted on. Quoted history,
// HTML-only bodies and ambiguous sentiment are left to the existing review task.
export function explicitRefusal(text) {
  if (typeof text !== 'string') return false;
  const fresh = text.slice(0,12000).split(/(?:^|\r?\n)(?:\s*>|On .{0,180}wrote:|Le .{0,180}(?:écrit|ecrit)\s*:|From:|De\s*:|[-_]{5,}|--[ \t]*(?:\r?\n|$))/i)[0]
    .normalize('NFKD').replace(/\p{M}/gu,'').replace(/[’']/g,"'").toLowerCase();
  return fresh.split(/\r?\n|[.!?]\s+/).slice(0,8).some(line =>
    /^(?:bonjour[, ]*|hello[, ]*|hi[, ]*)?(?:(?:please|merci de)\s+)?(?:unsubscribe(?:\s+me)?|desinscri(?:vez-moi|vez[- ]nous|ption)|(?:me|nous) desinscrire|remove (?:me|us) from|stop(?=\s*[.!]*$|\s+(?:emailing|contacting|sending)\b)|ne (?:me|nous) contactez plus|ne plus (?:me|nous) contacter|ne (?:m'|nous )envoyez plus|retirez (?:moi|nous)|(?:supprimez|supprimer) (?:mon|notre) (?:adresse|contact)|je ne suis pas interesse|nous ne sommes pas interesses|pas interesses?|not interested)\b/i.test(line.trim()));
}

function recipients(value) {
  if (typeof value !== 'string') return null;
  const values=value.split(',').map(x => email(x.trim()));
  return values.length && values.every(Boolean) ? values : null;
}

export function normalizeEmail(item, wake, config) {
  if (!item || uuid(item.organization_id) !== config.workspaceId || uuid(item.campaign_id) !== wake.campaignId) return null;
  const id = uuid(item.id), account = email(item.eaccount), created = stamp(item.timestamp_created);
  if (!id || !account || !config.accounts.includes(account) || (wake.account && wake.account !== account)
    || !created || Date.parse(created) < Date.parse(config.since)
    || Date.parse(created) > Date.parse(wake.checkedAt) + 300000) return null;
  if (![1,2,3].includes(item.ue_type)) return null; // 4 is scheduled, never sent.
  const from = email(item.from_address_email), to = recipients(item.to_address_email_list);
  const lead = email(item.lead), inbound = item.ue_type === 2;
  if (!to || (item.lead != null && (!lead || lead !== wake.lead))) return null;
  if (inbound ? from !== wake.lead || !to.includes(account) : from !== account || to.length !== 1 || to[0] !== wake.lead) return null;
  if (!inbound && (item.cc_address_email_list || item.bcc_address_email_list)) return null;
  const state = inbound ? item.is_auto_reply === 1 ? 'auto_reply' : item.is_auto_reply === 0 ? 'received' : 'unclassified_reply'
    : item.ue_type === 1 ? 'campaign_sent' : 'manual_sent';
  const isTest = config.testEmails.includes(wake.lead);
  const base = { workspace_id: config.workspaceId, campaign_id: wake.campaignId, provider_email_id: id,
    provider_lead_id: uuid(item.lead_id), thread_id: uuid(item.thread_id), account_email: account,
    // timestamp_email is controlled by the original sender. CRM dates use the
    // provider's creation timestamp, not that untrusted Date header.
    lead_email: wake.lead, occurred_at: created, provider_created_at: created, is_test: isTest };
  const make = (state, reason = null) => ({...base, event_key: `instantly_${hash(`${config.workspaceId}:${id}:${state}`)}`, state, stop_reason: reason});
  const out = [make(state)];
  if (inbound && item.is_auto_reply !== 1 && !item.body_fallback_reason && explicitRefusal(item.body?.text)) out.push(make('stopped','explicit_reply'));
  return out;
}

async function jsonResponse(response) {
  if (!response.ok) {
    const err = new InputError(response.status === 429 ? 'provider_rate_limited' : 'provider_unavailable', 503);
    const retry = response.headers?.get?.('retry-after');
    if (/^\d{1,6}$/.test(retry || '')) err.retryAfter = Math.min(86400, Math.max(1, Number(retry)));
    throw err;
  }
  let value;
  try { value = await response.json(); } catch { fail('invalid_provider_response'); }
  return value;
}

// Instantly support's explicit client configuration, confirmed 9 December 2026.
// Identify this integration honestly; do not impersonate a browser.
export const INSTANTLY_USER_AGENT = 'SokileIntegration/1.0';

export function createInstantlyClient({ key, fetchImpl = fetch }) {
  async function call(path, { query = {}, body } = {}) {
    const url = new URL(path, API);
    for (const [k,v] of Object.entries(query)) if (v != null) url.searchParams.set(k,String(v));
    return jsonResponse(await fetchImpl(url, { method: body === undefined ? 'GET' : 'POST', redirect:'error',
      headers: { Authorization:`Bearer ${key}`, 'User-Agent':INSTANTLY_USER_AGENT, ...(body === undefined ? {} : {'Content-Type':'application/json'}) },
      ...(body === undefined ? {} : {body:JSON.stringify(body)}), signal:AbortSignal.timeout(10000) }));
  }
  async function* pages(path, query, body) {
    let cursor = null;
    const seen = new Set();
    for (let page=0;page<3;page++) {
      const options = body === undefined ? {query:{...query,limit:100,starting_after:cursor}}
        : {body:{...body,limit:100,...(cursor ? {starting_after:cursor} : {})}};
      const value = await call(path,options);
      if (!Array.isArray(value?.items)) fail('invalid_provider_response');
      yield value.items;
      cursor = value.next_starting_after;
      if (!cursor) return;
      if (typeof cursor !== 'string' || cursor.length>200 || seen.has(cursor)) fail('invalid_provider_cursor');
      seen.add(cursor);
    }
    fail('coverage_incomplete');
  }
  return {
    getEmail: id => { if (!uuid(id)) fail('invalid_identifier',400); return call(`emails/${id}`); },
    emails: (wake,config) => pages('emails',{lead:wake.lead,campaign_id:wake.campaignId,
      eaccount:wake.account || config.accounts.join(','),min_timestamp_created:config.since,
      mode:'emode_all',latest_of_thread:false,sort_order:'asc',preview_only:false}),
    leads: wake => pages('leads/list',{}, {campaign:wake.campaignId,contacts:[wake.lead],distinct_contacts:false}),
    blocks: lead => pages('block-lists-entries',{search:lead}),
    createBlock: lead => { if (!email(lead)) fail('invalid_identifier',400); return call('block-lists-entries',{body:{bl_value:lead}}); },
  };
}

function blockMatches(b, wake) {
  return uuid(b?.id) && uuid(b?.organization_id)===wake.workspaceId && b.is_domain===false && email(b.bl_value)===wake.lead;
}

function expectedMessage(item,wake) {
  if(wake.type==='email_sent') return [1,3].includes(item.ue_type);
  return item.ue_type===2 && (wake.type==='auto_reply_received' ? item.is_auto_reply===1 : item.is_auto_reply!==1);
}

function correlatesWithoutId(item,wake) {
  if(!expectedMessage(item,wake) || item.body_fallback_reason) return false;
  const created=Date.parse(item.timestamp_created), eventTime=Date.parse(wake.at);
  // No tolerance BEFORE the event: even an identical older reply cannot prove
  // that this new wake was processed. This intentionally fails closed if the
  // provider uses incompatible clocks; a real fixture is required to enable it.
  if(created<eventTime || created>eventTime+300000) return false;
  return !!((wake.textFingerprint && wake.textFingerprint===fingerprint(item.body?.text))
    || (wake.htmlFingerprint && wake.htmlFingerprint===fingerprint(item.body?.html)));
}

export async function protectRefusal(wake, client, rpc) {
  async function confirm(id) {
    const result=await rpc('sokile_instantly_confirm_suppression', {p_workspace:wake.workspaceId,p_email:wake.lead,p_block_id:id});
    if(result?.ok!==true) fail('database_unavailable');
  }
  // Always reconcile the provider before a new attempt. A timeout after POST can
  // leave a real block in place; it must never cause a blind repeat POST.
  for await (const items of client.blocks(wake.lead)) {
    const found = items.find(b=>blockMatches(b,wake));
    if (found) return confirm(found.id);
  }
  const claim = await rpc('sokile_instantly_claim_suppression', {p_workspace:wake.workspaceId,p_email:wake.lead});
  if (claim?.claimed !== true) fail('suppression_reconciliation_required');
  const block = await client.createBlock(wake.lead);
  if (!blockMatches(block,wake)) fail('suppression_reconciliation_required');
  await confirm(block.id);
}

export async function synchronizeWake(wake,config,client,rpc) {
  let recorded = 0, suppressed = false, protectedRefusal = false;
  async function record(metadata) {
    const result = await rpc('sokile_instantly_record_event',{payload:metadata});
    if (result?.ok !== true) fail('database_unavailable');
    recorded++;
    if (metadata.state==='stopped' && !metadata.is_test) {
      suppressed=true;
      // Protect the contact before another API page can fail or time out.
      if (!protectedRefusal) { await protectRefusal(wake,client,rpc); protectedRefusal=true; }
    }
  }
  const statusEvent=['lead_unsubscribed','lead_not_interested','email_bounced'].includes(wake.type);
  if (statusEvent) {
    let verified=false;
    for await (const items of client.leads(wake)) {
      for (const lead of items) {
        if (uuid(lead.organization)!==config.workspaceId || uuid(lead.campaign)!==wake.campaignId || email(lead.email)!==wake.lead || !uuid(lead.id)) continue;
        const stopped=lead.status===-2 || lead.lt_interest_status===-1;
        if (!(wake.type==='email_bounced' ? lead.status===-1 : stopped)) continue;
        verified=true;
        const state=wake.type==='email_bounced' ? 'bounced' : 'stopped';
        await record({event_key:`instantly_${hash(`${config.workspaceId}:${lead.id}:${state}`)}`,
          workspace_id:config.workspaceId,campaign_id:wake.campaignId,provider_email_id:null,provider_lead_id:uuid(lead.id),
          thread_id:null,account_email:wake.account,lead_email:wake.lead,state,occurred_at:wake.checkedAt,
          provider_created_at:null,is_test:config.testEmails.includes(wake.lead),
          stop_reason:state==='stopped' ? (lead.status===-2?'provider_unsubscribed':'provider_not_interested') : null});
      }
    }
    if(!verified) fail('provider_event_not_confirmed');
  } else {
    // Reply hooks sometimes contain the initial sent-email ID. Do not equate it
    // with an inbound reply: use a scoped API listing when the direction differs.
    let direct=false;
    const candidates=new Set();
    if(wake.emailId) {
      const item=await client.getEmail(wake.emailId);
      const events=normalizeEmail(item,wake,config);
      if(events && uuid(item.id)===wake.emailId && expectedMessage(item,wake)) {
        for(const e of events) await record(e);
        direct=true;
      }
    }
    if(!direct) {
      for await(const items of client.emails(wake,config)) {
        for(let item of items) {
          if(!normalizeEmail(item,wake,config)) continue;
          // A truncated body is not enough to decide an opt-out.
          if(item.ue_type===2 && item.body_fallback_reason) item=await client.getEmail(item.id);
          const events=normalizeEmail(item,wake,config);
          if (events && correlatesWithoutId(item,wake)) candidates.add(item.id);
          for(const e of events||[]) await record(e);
        }
      }
      if(candidates.size!==1) fail(candidates.size>1?'provider_event_ambiguous':'provider_event_not_confirmed');
    }
  }
  return {recorded,suppressed};
}

export function createInstantlyWebhookHandler({env=process.env,fetchImpl=fetch,now=Date.now}={}) {
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({error:'method_not_allowed'});}
    try {
      const cfg=readConfig(env);
      authenticate(req.headers,env.SOKILE_INSTANTLY_WEBHOOK_SECRET);
      let raw;
      try {raw=JSON.parse((await readRawBody(req)).toString('utf8'));}catch(e){if(e instanceof InputError)throw e;fail('invalid_event',400);}
      const wake=normalizeWake(raw,cfg,now());
      raw=null;
      if(!wake)return res.status(200).json({ok:true,ignored:true});
      const rpc=async(name,args)=>{
        const result=await fetchImpl(`${cfg.database}/rest/v1/rpc/${name}`,{method:'POST',redirect:'error',
          headers:{'Content-Type':'application/json',apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:`Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`},
          body:JSON.stringify(args),signal:AbortSignal.timeout(10000)});
        if(!result.ok)fail('database_unavailable');
        try{return await result.json();}catch{fail('database_unavailable');}
      };
      await synchronizeWake(wake,cfg,createInstantlyClient({key:env.SOKILE_INSTANTLY_API_KEY,fetchImpl}),rpc);
      return res.status(200).json({ok:true});
    }catch(error){
      if(error instanceof InputError){if(error.retryAfter)res.setHeader('Retry-After',String(error.retryAfter));return res.status(error.status).json({error:error.code});}
      // Never log a provider response, credential, email text or exception body.
      return res.status(503).json({error:'temporarily_unavailable'});
    }
  };
}

