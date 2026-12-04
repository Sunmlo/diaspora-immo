// Deliberately dependency-free: the provider and database origins are fixed,
// and the only outgoing prose comes from the versioned templates below.
export const INBOXES = Object.freeze({
  '12e5e1ce-f693-42b1-9fe1-e806975c6230': Object.freeze({
    address: 'commercial@agent.sokile.com', stopLabel: 'c8b39335-a60b-4464-b0b9-6d182cf6152f',
    reviewLabels: ['177f97c5-e039-4e79-b6ca-54e7078801b5', '0cffcb0d-6b8b-444f-9dbc-0841f5030450'],
  }),
  'ae9b8ad5-54ec-4953-92d4-7b50db5b73c2': Object.freeze({
    address: 'contact@notifications.sokile.com', stopLabel: '0e249fae-0682-41ae-8b33-3674455b7c96',
    incomingAliases: ['899354f3@yoonexo.resend.app'],
    reviewLabels: ['01e4c3e1-0f75-484b-972a-0c6919871f0a', '4b49523f-66c2-41b7-bbb5-e4a1f2ffa28b'],
  }),
});
const DATABASE = 'https://nhyejaubfxjmmuvetayw.supabase.co';
const PROVIDER = 'https://api.resend.com';
const MAX_BYTES = 262144;
const SIGNATURE = '\n\nJoël Ateba\nChargé de développement — Sokilé';
export const TEMPLATES = Object.freeze({
  free_v1: 'Bonjour,\n\nLa publication de vos annonces sur Sokilé est gratuite. Vous pouvez découvrir la plateforme ici : https://www.sokile.com.\n\nSi vous souhaitez être accompagné, vous pouvez nous communiquer le lien de votre site ou de votre page professionnelle.' + SIGNATURE,
  site_v1: 'Bonjour,\n\nVoici le lien pour accéder à Sokilé : https://www.sokile.com.\n\nLa publication des annonces est gratuite.' + SIGNATURE,
  presentation_v1: 'Bonjour,\n\nSokilé est une plateforme de mise en relation immobilière en Afrique. Les agences et les particuliers peuvent y présenter leurs biens. La publication des annonces est gratuite.\n\nVous pouvez découvrir le site ici : https://www.sokile.com.' + SIGNATURE,
});
const QUESTIONS = new Map([
  ...['est ce gratuit', 'est ce que c est gratuit', 'c est gratuit', 'la publication est elle gratuite',
    'est ce que la publication est gratuite', 'est ce que la publication des annonces est gratuite',
    'la publication des annonces est elle gratuite', 'est ce gratuit de publier une annonce',
    'est ce gratuit de publier des annonces', 'la publication sur sokile est elle gratuite'].map(q => [q, 'free_v1']),
  ...['quel est le lien du site', 'quel est le lien de votre site', 'pouvez vous me donner le lien du site',
    'pouvez vous nous donner le lien du site', 'pouvez vous m envoyer le lien du site',
    'pouvez vous nous envoyer le lien du site', 'quel est le site de sokile'].map(q => [q, 'site_v1']),
  ...['qu est ce que sokile', 'pouvez vous me presenter sokile', 'pouvez vous nous presenter sokile'].map(q => [q, 'presentation_v1']),
]);
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: {
  'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
} });
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);
const normalize = text => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
export function emailAddress(value) {
  if (typeof value !== 'string' || value.length > 400 || /[\r\n\0]/.test(value)) return null;
  const s = value.trim(), m = /^[^<>]*<([^<>]+)>$/.exec(s);
  const address = (m ? m[1] : s).trim().toLowerCase();
  return address.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(address) ? address : null;
}
export function classifySimpleQuestion(text) {
  if (typeof text !== 'string' || text.length > 500 || /[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) return null;
  // Whole-message allowlist. Quoted histories, signatures, extra requests, links,
  // instructions and vague questions all require review instead of inference.
  let q = normalize(text).replace(/[’'?!.,;:\-\u2013\u2014]/g, ' ').replace(/\s+/g, ' ').trim();
  q = q.replace(/^(bonjour|bonsoir|salut)\s+/, '').replace(/\s+(merci|merci beaucoup|cordialement|bonne journee)$/, '').trim();
  return QUESTIONS.get(q) || null;
}
export const explicitlyStops = text => typeof text === 'string' && /(?:\b(?:stop|unsubscribe|desinscri\w*)\b|ne (?:me|nous) contactez plus|ne (?:m|nous) envoyez plus|retirez (?:moi|nous)|supprimez (?:mon|notre) (?:adresse|contact))/i.test(normalize(text));
export async function hashText(value) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return [...digest].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function sameSecret(actual, expected) {
  if (!actual || actual.length > 4096 || typeof expected !== 'string' || !expected) return false;
  const a = await hashText(actual), b = await hashText(expected);
  let different = 0;
  for (let i = 0; i < a.length; i++) different |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return different === 0;
}
class Fault extends Error {
  constructor(code, status = 503) { super(code); this.code = code; this.status = status; }
}
async function boundedJSON(response, max = MAX_BYTES) {
  if (Number(response.headers.get('content-length')) > max) throw new Fault('provider_data_too_large', 422);
  const reader = response.body?.getReader();
  if (!reader) throw new Fault('invalid_provider_data', 422);
  let total = 0, text = '';
  const decoder = new TextDecoder();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await reader.cancel(); throw new Fault('provider_data_too_large', 422); }
    text += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(text + decoder.decode()); } catch { throw new Fault('invalid_provider_data', 422); }
}
function safeContext(context) {
  return context && id(context.inbox_id) && Object.hasOwn(INBOXES, context.inbox_id)
    && id(context.thread_id) && id(context.inbound_email_id) && id(context.draft_id)
    && context.source === 'agent';
}
function validDispatchConfig(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === 3 && Object.keys(value).every(k => ['enabled', 'daily_limit', 'hourly_limit'].includes(k))
    && typeof value.enabled === 'boolean'
    && Number.isInteger(value.daily_limit) && value.daily_limit >= 1 && value.daily_limit <= 20
    && Number.isInteger(value.hourly_limit) && value.hourly_limit >= 1 && value.hourly_limit <= 5;
}
function databaseHeaders(credential) {
  // Modern API keys belong on apikey; legacy service JWTs also use Authorization.
  return { apikey: credential, 'Content-Type': 'application/json',
    ...(credential.startsWith('sb_') ? {} : { Authorization: `Bearer ${credential}` }) };
}
function stopLabel(thread, cfg) {
  return !Array.isArray(thread.labels) || thread.labels.some(label => label?.id === cfg.stopLabel
    || (typeof label?.name === 'string' && normalize(label.name).trim() === 'desinscription'));
}
function validateProviderState(context, cfg, draft, inbound, thread, messages, now) {
  if (draft.id !== context.draft_id || draft.type !== 'reply' || draft.thread_id !== context.thread_id
      || draft.reply_to_email_id !== context.inbound_email_id || draft.email_id != null) return 'draft_changed';
  if (!Number.isFinite(Date.parse(draft.updated_at)) || !Number.isFinite(Date.parse(context.draft_event_at))
      || Date.parse(draft.updated_at) > Date.parse(context.draft_event_at)) return 'draft_changed';
  if (inbound.id !== context.inbound_email_id || inbound.direction !== 'inbound') return 'invalid_inbound';
  if (thread.id !== context.thread_id || thread.folder !== 'inbox') return 'thread_not_active';
  if (stopLabel(thread, cfg) || explicitlyStops(inbound.text)) return 'opt_out';
  if (thread.labels.some(label => cfg.reviewLabels.includes(label?.id)
      || ['validation requise', 'hors perimetre'].includes(typeof label?.name === 'string' ? normalize(label.name).trim() : '')))
    return 'review_label';
  if (typeof inbound.subject !== 'string' || /(?:agiicam|\b(?:juridique|avocat|plainte|litige|contrat|facture|paiement|remboursement|garantie|automatique|pdf|rgpd|confidentiel|desinscription|unsubscribe|automatic reply|out of office)\b)/i.test(normalize(inbound.subject)))
    return 'subject_out_of_scope';
  const sender = emailAddress(inbound.from), recipient = context.sender_email;
  if (!sender || sender !== recipient || Object.values(INBOXES).some(x => x.address === sender)) return 'sender_mismatch';
  if (!Array.isArray(inbound.to) || inbound.to.length !== 1
      || (emailAddress(inbound.to[0]) !== cfg.address && !cfg.incomingAliases?.includes(emailAddress(inbound.to[0])))) return 'multiple_recipients';
  if (!Array.isArray(inbound.reply_to) || (inbound.reply_to.length && (inbound.reply_to.length !== 1 || emailAddress(inbound.reply_to[0]) !== sender))) return 'reply_to_mismatch';
  if (![inbound.cc, inbound.bcc, inbound.attachments, draft.cc, draft.bcc, draft.attachments].every(x => Array.isArray(x) && x.length === 0)) return 'copies_or_attachments';
  if (!Array.isArray(draft.to) || draft.to.length !== 1 || emailAddress(draft.to[0]) !== sender) return 'draft_recipient_mismatch';
  const received = Date.parse(inbound.received_at);
  if (!Number.isFinite(received) || received > now + 300000 || now - received > 86400000
      || !Number.isFinite(Date.parse(context.received_at))
      || Math.abs(received - Date.parse(context.received_at)) > 300000) return 'stale_or_changed_message';
  if (!Array.isArray(messages) || !messages.length || messages.some(m => !id(m.id) || !Number.isFinite(Date.parse(m.received_at))
      || !['inbound', 'outbound'].includes(m.direction))) return 'incomplete_thread';
  if (!messages.some(m => m.id === inbound.id && m.direction === 'inbound')) return 'incomplete_thread';
  if (messages.some(m => m.id !== inbound.id && Date.parse(m.received_at) >= received)) return 'newer_thread_message';
  return null;
}

export function createDispatchHandler({ env = name => globalThis.Deno?.env.get(name), fetchImpl = fetch, now = Date.now } = {}) {
  return async request => {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
    const service = env('SUPABASE_SERVICE_ROLE_KEY');
    if (!service || env('SUPABASE_URL')?.replace(/\/$/, '') !== DATABASE) return json({ error: 'configuration_unavailable' }, 503);
    const authorization = request.headers.get('authorization') || '';
    const credential = authorization.length <= 4096 ? /^Bearer ([!-~]+)$/.exec(authorization)?.[1] : null;
    if (!credential) return json({ error: 'unauthorized' }, 401);
    let authenticatedConfig = null;
    if (!await sameSecret(authorization, `Bearer ${service}`)) {
      // Validate the caller's effective service_role privileges on this fixed,
      // read-only RPC. Never substitute the runtime credential for this probe.
      let response;
      try {
        response = await fetchImpl(`${DATABASE}/rest/v1/rpc/sokile_agent_dispatch_readiness`, {
          method: 'POST', headers: databaseHeaders(credential), body: '{}', redirect: 'error', signal: AbortSignal.timeout(10000),
        });
      } catch { return json({ error: 'database_unavailable' }, 503); }
      if ([401, 403].includes(response.status)) return json({ error: 'unauthorized' }, 401);
      if (response.status !== 200) return json({ error: 'database_unavailable' }, 503);
      try { authenticatedConfig = await boundedJSON(response, 1024); }
      catch { return json({ error: 'database_unavailable' }, 503); }
      if (!validDispatchConfig(authenticatedConfig)) return json({ error: 'database_unavailable' }, 503);
    }
    let input;
    try { input = await boundedJSON(request, 4096); } catch { return json({ error: 'invalid_request' }, 400); }
    if (!input || Array.isArray(input) || !['readiness', 'dispatch'].includes(input.action)
        || Object.keys(input).some(k => !['action', 'event_key'].includes(k))
        || (input.action === 'dispatch' && !id(input.event_key))) return json({ error: 'invalid_request' }, 400);
    let resend = null;
    const rpc = async (name, body = {}, maxBytes = MAX_BYTES) => {
      let response;
      try { response = await fetchImpl(`${DATABASE}/rest/v1/rpc/${name}`, { method: 'POST',
        headers: databaseHeaders(credential),
        body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000) }); }
      catch { throw new Fault('database_unavailable'); }
      if (!response.ok) throw new Fault('database_unavailable');
      try { return await boundedJSON(response, maxBytes); } catch { throw new Fault('database_unavailable'); }
    };
    const loadProviderKey = async () => {
      // This no-argument RPC exposes only the dedicated Vault secret to service_role.
      // It is reached only after caller authorization; never fall back to runtime keys.
      const value = await rpc('sokile_agent_provider_key', {}, 1024);
      return typeof value === 'string' && value.length >= 16 && value.length <= 512 && /^[!-~]+$/.test(value) ? value : null;
    };
    const getProvider = async path => {
      let response;
      try { response = await fetchImpl(`${PROVIDER}${path}`, { headers: { Authorization: `Bearer ${resend}` }, redirect: 'error', signal: AbortSignal.timeout(10000) }); }
      catch { throw new Fault('provider_unavailable'); }
      if ([401, 403].includes(response.status)) throw new Fault('key_scope', response.status);
      if (response.status === 404) throw new Fault('provider_item_missing', 404);
      if (!response.ok) throw new Fault('provider_unavailable');
      return boundedJSON(response);
    };
    let claim = null, submitted = false;
    try {
      if (input.action === 'readiness') {
        const config = authenticatedConfig || await rpc('sokile_agent_dispatch_readiness');
        if (!validDispatchConfig(config)) throw new Fault('database_unavailable');
        resend = await loadProviderKey();
        const checks = [];
        for (const [inboxId, cfg] of Object.entries(INBOXES)) {
          let check = { readable: false, address_matches: false, http_status: null };
          if (resend) {
            try {
              const inbox = await getProvider(`/inboxes/${inboxId}`);
              check = { readable: true, address_matches: inbox.id === inboxId && emailAddress(inbox.email_address) === cfg.address, http_status: 200 };
            } catch (error) { check.http_status = error instanceof Fault ? error.status : 503; }
          }
          checks.push(check);
        }
        const capable = !!resend && checks.every(x => x.readable && x.address_matches);
        return json({ ok: true, action: 'readiness', configured: capable, enabled: config.enabled === true,
          ready: capable && config.enabled === true, resend_key_present: !!resend, database_ready: true,
          inbox_checks: checks, daily_limit: config.daily_limit, hourly_limit: config.hourly_limit,
          send_test_performed: false, send_permission_verified: false });
      }
      const context = await rpc('sokile_agent_dispatch_context', { p_event_key: input.event_key });
      if (context.state === 'pending') throw new Fault('event_not_ready');
      if (context.state === 'ignored') return json({ ok: true, state: 'ignored' });
      if (!safeContext(context)) return json({ ok: true, state: 'needs_review', reason: 'invalid_ledger_context' });
      if (!context.enabled && !context.is_test) return json({ ok: true, state: 'disabled' });
      if (context.outbox_state && context.outbox_state !== 'claimed') {
        return json({ ok: true, state: context.outbox_state === 'submitted' ? 'needs_review' : context.outbox_state,
          reason: context.outbox_state === 'submitted' ? 'submission_unknown' : 'already_processed' });
      }
      const decision = async (state, reason, template = null) => {
        await rpc('sokile_agent_dispatch_decision', { p_event_key: input.event_key, p_state: state, p_code: reason });
        return json({ ok: true, state, reason, ...(template ? { template_id: template } : {}) });
      };
      if (!context.is_test && context.blocker) return decision(context.blocker === 'opt_out' || context.blocker === 'already_answered' ? 'suppressed' : 'needs_review', context.blocker);
      resend = await loadProviderKey();
      if (!resend) return decision('needs_review', 'key_unavailable');
      const cfg = INBOXES[context.inbox_id], base = `/inboxes/${context.inbox_id}`;
      const readState = async () => {
        const draft = await getProvider(`${base}/drafts/${context.draft_id}`);
        const inbound = await getProvider(`${base}/threads/${context.thread_id}/emails/${context.inbound_email_id}`);
        const thread = await getProvider(`${base}/threads/${context.thread_id}`);
        const page = await getProvider(`${base}/threads/${context.thread_id}/emails?limit=100`);
        // A long or paginated conversation is deliberately escalated, not partly checked.
        if (page.has_more !== false || !Array.isArray(page.data)) throw new Fault('incomplete_thread', 422);
        return { draft, inbound, thread, messages: page.data };
      };
      let current;
      try { current = await readState(); } catch (error) {
        if (error instanceof Fault && error.status !== 503) return decision('needs_review', error.code);
        throw error;
      }
      const reason = validateProviderState(context, cfg, current.draft, current.inbound, current.thread, current.messages, now());
      if (reason) return decision(reason === 'opt_out' || reason === 'newer_thread_message' ? 'suppressed' : 'needs_review', reason);
      const template = classifySimpleQuestion(current.inbound.text);
      if (!template) return decision('needs_review', 'question_out_of_scope');
      if (context.is_test) return decision('preview', 'test_no_send', template);
      const initialDraftVersion = current.draft.updated_at;
      const text = TEMPLATES[template], hash = await hashText(text);
      claim = await rpc('sokile_agent_dispatch_claim', { p_event_key: input.event_key, p_template: template, p_content_hash: hash });
      if (claim.state === 'pending' || claim.state === 'deferred') throw new Fault(claim.code || 'temporarily_unavailable');
      if (claim.state !== 'claimed') return json({ ok: true, state: claim.state, reason: claim.code || 'not_claimed' });
      // Re-read immediately before the final database gate: a manual answer,
      // unsubscribe, newer request or changed draft invalidates this send.
      try { current = await readState(); } catch (error) {
        if (error instanceof Fault && error.status !== 503) {
          await rpc('sokile_agent_dispatch_cancel', { p_id: claim.id, p_token: claim.token, p_code: error.code });
          claim = null; return decision('needs_review', error.code);
        }
        throw error;
      }
      const changed = validateProviderState(context, cfg, current.draft, current.inbound, current.thread, current.messages, now())
        || (current.draft.updated_at !== initialDraftVersion ? 'draft_changed' : null)
        || (classifySimpleQuestion(current.inbound.text) !== template ? 'inbound_changed' : null);
      if (changed) {
        await rpc('sokile_agent_dispatch_cancel', { p_id: claim.id, p_token: claim.token, p_code: changed });
        claim = null; return decision(changed === 'opt_out' || changed === 'newer_thread_message' ? 'suppressed' : 'needs_review', changed);
      }
      const gate = await rpc('sokile_agent_dispatch_submit', { p_id: claim.id, p_token: claim.token });
      if (gate.state === 'pending' || gate.state === 'deferred') throw new Fault(gate.code || 'temporarily_unavailable');
      if (gate.state !== 'submitted') { claim = null; return json({ ok: true, state: gate.state, reason: gate.code || 'not_submitted' }); }
      // From this point onwards no exception can cause automatic re-submission.
      submitted = true;
      const payload = { text, cc: [], bcc: [],
        headers: { 'Auto-Submitted': 'auto-replied', 'X-Sokile-Action': claim.id } };
      let response, sent;
      try {
        response = await fetchImpl(`${PROVIDER}${base}/threads/${context.thread_id}/emails/${context.inbound_email_id}/reply`, {
          method: 'POST', headers: { Authorization: `Bearer ${resend}`, 'Content-Type': 'application/json', 'Idempotency-Key': gate.idempotency_key },
          body: JSON.stringify(payload), redirect: 'error', signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Fault([401, 403].includes(response.status) ? 'key_scope' : 'submission_unknown', response.status);
        sent = await boundedJSON(response);
        if (!id(sent?.id)) throw new Fault('submission_unknown');
      } catch (error) {
        const code = error instanceof Fault && error.code === 'key_scope' ? 'key_scope' : 'submission_unknown';
        await rpc('sokile_agent_dispatch_finish', { p_id: claim.id, p_token: claim.token, p_provider_id: null, p_code: code }).catch(() => {});
        return json({ ok: true, state: 'needs_review', reason: code });
      }
      try { await rpc('sokile_agent_dispatch_finish', { p_id: claim.id, p_token: claim.token, p_provider_id: sent.id, p_code: null }); }
      catch { return json({ ok: true, state: 'needs_review', reason: 'sent_acknowledgement_pending' }); }
      return json({ ok: true, state: 'sent', provider_email_id: sent.id, template_id: template });
    } catch (error) {
      if (submitted) return json({ ok: true, state: 'needs_review', reason: 'submission_unknown' });
      // Leases can be safely reclaimed only while no provider submission exists.
      if (claim?.id) await rpc('sokile_agent_dispatch_cancel', { p_id: claim.id, p_token: claim.token, p_code: 'pre_send_unavailable' }).catch(() => {});
      return json({ error: error instanceof Fault ? error.code : 'temporarily_unavailable' }, 503);
    }
  };
}
