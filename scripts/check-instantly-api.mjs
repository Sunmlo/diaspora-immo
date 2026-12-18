import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { INSTANTLY_USER_AGENT } from '../server/sokile-instantly-webhook.mjs';

// Manual, one-request diagnostic approved by Instantly support. No mutation,
// redirect, retry, response body logging or integration activation.
export async function checkInstantlyApi({ env = process.env, fetchImpl = fetch } = {}) {
  if (!env.SOKILE_INSTANTLY_API_KEY) return { ok:false, code:'credential_unavailable' };
  try {
    const response = await fetchImpl('https://api.instantly.ai/api/v2/webhooks?limit=1', {
      method:'GET', redirect:'error', signal:AbortSignal.timeout(10000),
      headers:{ Authorization:`Bearer ${env.SOKILE_INSTANTLY_API_KEY}`, 'User-Agent':INSTANTLY_USER_AGENT },
    });
    const ray = response.headers.get('cf-ray');
    const result = { ok:false, status:response.status,
      ...(ray && /^[a-zA-Z0-9-]{1,80}$/.test(ray) ? { ray } : {}) };
    if (response.status !== 200) {
      await response.body?.cancel();
      return result;
    }
    const body = await response.json();
    if (!Array.isArray(body?.items)) return { ...result, code:'unexpected_response' };
    return { ...result, ok:true, returned_items:body.items.length };
  } catch {
    return { ok:false, code:'request_failed' };
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await checkInstantlyApi();
  console.log(JSON.stringify({ diagnostic:'instantly_api', checked_at:new Date().toISOString(), ...result }));
  process.exitCode = result.ok ? 0 : 1;
}
