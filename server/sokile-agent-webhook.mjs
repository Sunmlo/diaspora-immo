import { createHmac, timingSafeEqual } from 'node:crypto';

export const MAX_BODY_BYTES = 262144;
export const EVENT_STATES = Object.freeze({
  'inbox.email.received': ['inbound', 'received'],
  'inbox.email.sent': ['outbound', 'sent'],
  'inbox.draft.created': ['metadata', 'drafted'],
  'inbox.draft.updated': ['metadata', 'drafted'],
  'inbox.draft.sent': ['outbound', 'sent'],
  'inbox.draft.deleted': ['metadata', 'draft_deleted'],
  'inbox.thread.labels.updated': ['metadata', 'triaged'],
});

export class InputError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}

function header(headers, name) {
  const value = typeof headers?.get === 'function' ? headers.get(name) : headers?.[name];
  return typeof value === 'string' ? value : '';
}

// Svix specification: HMAC-SHA256 over ID.timestamp.UNMODIFIED_BODY.
// A timestamp is fresh for each retry; the stable event ID is deduplicated in SQL.
export function verifySignature(body, headers, secret, now = Date.now()) {
  const id = header(headers, 'svix-id');
  const timestamp = header(headers, 'svix-timestamp');
  const signatures = header(headers, 'svix-signature');
  if (!/^whsec_[A-Za-z0-9+/=_-]+$/.test(secret || '')) throw new InputError('unavailable', 503);
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(id) || !/^\d{10,12}$/.test(timestamp)
      || !signatures || signatures.length > 4096
      || Math.abs(Math.floor(now / 1000) - Number(timestamp)) > 300) {
    throw new InputError('invalid_signature', 401);
  }
  const expected = createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
    .update(`${id}.${timestamp}.`).update(body).digest();
  const valid = signatures.trim().split(/\s+/).some(part => {
    const match = /^v1,([A-Za-z0-9+/]{43}=)$/.exec(part);
    if (!match) return false;
    const actual = Buffer.from(match[1], 'base64');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  });
  if (!valid) throw new InputError('invalid_signature', 401);
  return id;
}

export function normalizedEmail(value) {
  if (typeof value !== 'string' || value.length > 400 || /[\r\n]/.test(value)) return null;
  const input = value.trim();
  const bracket = /^[^<>]*<([^<>]+)>$/.exec(input);
  const email = (bracket ? bracket[1] : input).trim().toLowerCase();
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(email)
    && email.length <= 254 ? email : null;
}

const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value) ? value : null;

export function normalizeEvent(event, eventKey, inboxConfig) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) throw new InputError('invalid_event');
  if (!Object.hasOwn(EVENT_STATES, event.type)) return null;
  const data = event.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new InputError('invalid_event');
  const inboxId = identifier(data.inbox_id);
  // Signed account events for unrelated inboxes never enter Sokile's CRM.
  if (!inboxId || !Object.hasOwn(inboxConfig, inboxId)) return null;
  const cfg = inboxConfig[inboxId];
  const threadId = identifier(data.thread_id);
  // A standalone compose draft has no conversation to sync; it is not an inbound request.
  if (!threadId && event.type.startsWith('inbox.draft.') && data.thread_id == null) return null;
  if (!threadId) throw new InputError('invalid_event');
  const timestamp = Date.parse(event.created_at);
  if (!Number.isFinite(timestamp)) throw new InputError('invalid_event');
  const [direction, state] = EVENT_STATES[event.type];
  const email = data.email && typeof data.email === 'object' ? data.email : {};
  const draft = data.draft && typeof data.draft === 'object' ? data.draft : {};
  const draftId = identifier(data.draft_id || draft.id);
  const isDraft = event.type.startsWith('inbox.draft.');
  const providerEmailId = isDraft
    ? identifier(event.type === 'inbox.draft.sent' ? (data.email_id || draft.email_id) : null)
    : identifier(data.email_id || email.id);
  const replyToEmailId = identifier(draft.reply_to_email_id || data.reply_to_email_id || email.reply_to_email_id);
  if ((event.type.startsWith('inbox.email.') && !providerEmailId) || (isDraft && !draftId)) {
    throw new InputError('invalid_event');
  }
  const labels = Array.isArray(data.thread?.labels)
    ? [...new Set(data.thread.labels.map(label => identifier(label?.id)).filter(Boolean))].slice(0,100) : [];
  const addedLabels = event.type === 'inbox.thread.labels.updated' && Array.isArray(data.added)
    ? data.added.map(label => identifier(label?.id)).filter(Boolean).slice(0,100) : [];
  const sender = direction === 'inbound' ? normalizedEmail(email.from) : null;
  const subject = typeof email.subject === 'string' ? email.subject : '';
  const testRecipients = [cfg.address, ...(Array.isArray(cfg.testRecipients) ? cfg.testRecipients : [])];
  // This flag excludes internal fixtures from statistics only; it grants no privilege.
  const isTest = direction === 'inbound' && cfg.testSender && sender === cfg.testSender
    && subject.startsWith('TEST INTERNE SOKILE')
    && Array.isArray(email.to) && email.to.some(to => testRecipients.includes(normalizedEmail(to)));
  const recipients = Array.isArray(email.to) ? email.to : draft.to;
  const recipient = direction === 'outbound' && Array.isArray(recipients) && recipients.length === 1
    ? normalizedEmail(recipients[0]) : null;
  return {
    event_key: eventKey,
    event_type: event.type,
    provider_email_id: providerEmailId,
    reply_to_email_id: replyToEmailId,
    inbox_id: inboxId,
    thread_id: threadId,
    draft_id: draftId,
    occurred_at: new Date(timestamp).toISOString(),
    sender_email: sender,
    recipient_email: recipient,
    direction,
    state,
    source: ['agent','api','dashboard','system'].includes(data.source) ? data.source : 'system',
    labels,
    stop_requested: !!cfg.stopLabel && (labels.includes(cfg.stopLabel) || addedLabels.includes(cfg.stopLabel)),
    is_test: !!isTest,
  };
}

export async function readRawBody(req) {
  const length = header(req.headers, 'content-length');
  if (length && Number(length) > MAX_BODY_BYTES) throw new InputError('too_large', 413);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += part.length;
    if (size > MAX_BODY_BYTES) throw new InputError('too_large', 413);
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

export function createWebhookHandler({ env = process.env, fetchImpl = fetch, now = Date.now } = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'method_not_allowed' });
    }
    try {
      if (!env.SOKILE_AGENT_WEBHOOK_SECRET || !env.SUPABASE_SERVICE_ROLE_KEY || !env.SUPABASE_URL
          || !env.SOKILE_AGENT_INBOX_CONFIG) throw new InputError('unavailable', 503);
      let config;
      try { config = JSON.parse(env.SOKILE_AGENT_INBOX_CONFIG); } catch { throw new InputError('unavailable', 503); }
      if (!config || Array.isArray(config) || !Object.keys(config).length) throw new InputError('unavailable', 503);
      const body = await readRawBody(req);
      const eventKey = verifySignature(body, req.headers, env.SOKILE_AGENT_WEBHOOK_SECRET, now());
      let event;
      try { event = JSON.parse(body.toString('utf8')); } catch { throw new InputError('invalid_event'); }
      const database = new URL(env.SUPABASE_URL);
      if (database.protocol !== 'https:' || database.hostname !== 'nhyejaubfxjmmuvetayw.supabase.co') {
        throw new InputError('unavailable', 503);
      }
      const callWorker = async action => {
        const worker = await fetchImpl(new URL('/functions/v1/sokile-agent-dispatch', database), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
          body: JSON.stringify(action), signal: AbortSignal.timeout(20000),
        });
        if (!worker.ok && action.action !== 'readiness') throw new InputError('temporarily_unavailable', 503);
        return worker;
      };
      // Maintenance still requires the dedicated raw-body signature. No unauthenticated health leak.
      if (event?.type === 'sokile.agent.readiness') {
        const worker = await callWorker({action:'readiness'});
        if (!worker.ok) {
          let details = {};
          try { details = await worker.json(); } catch { /* No free-form upstream content is exposed. */ }
          const code = details?.error || details?.message;
          const allowed = new Set(['unauthorized', 'configuration_unavailable', 'database_unavailable', 'Invalid JWT', 'Missing authorization header']);
          return res.status(503).json({error:'dispatch_unavailable',upstream_status:worker.status,
            code:allowed.has(code) ? code : 'unclassified'});
        }
        const readiness = await worker.json();
        return res.status(200).json({ok:true,readiness});
      }
      const payload = normalizeEvent(event, eventKey, config);
      if (!payload) return res.status(200).json({ ok: true, ignored: true });
      const result = await fetchImpl(new URL('/rest/v1/rpc/sokile_agent_record_event', database), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        },
        body: JSON.stringify({ payload }),
        signal: AbortSignal.timeout(10000),
      });
      if (!result.ok) throw new InputError('temporarily_unavailable', 503);
      if (payload.source === 'agent' && ['inbox.draft.created','inbox.draft.updated'].includes(payload.event_type)) {
        // The worker reloads the committed ledger, rechecks all conditions, and owns its durable outbox.
        await callWorker({action:'dispatch',event_key:eventKey});
      }
      // Ack only after the transactional journal commit. A retry is always safe.
      return res.status(200).json({ ok: true });
    } catch (error) {
      if (error instanceof InputError) return res.status(error.status).json({ error: error.code });
      return res.status(503).json({ error: 'temporarily_unavailable' });
    }
  };
}
