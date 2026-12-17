import {createECDH, createHash, createPrivateKey, sign, timingSafeEqual} from 'node:crypto'

// Keep in sync with the database endpoint check. Match the raw string before
// parsing so that URL normalization cannot hide a port, userinfo, or traversal.
const PUSH_URL = /^https:\/\/(?:fcm\.googleapis\.com\/(?:fcm\/send|wp|v1)\/[A-Za-z0-9_~:-]+(?:\/[A-Za-z0-9_~:-]+)*={0,2}|updates\.push\.services\.mozilla\.com\/wpush\/v2\/[A-Za-z0-9_-]+={0,2}|web\.push\.apple\.com\/[A-Za-z0-9_~-]+={0,2}|[a-z0-9][a-z0-9-]{0,62}\.notify\.windows\.com\/(?:w\/)?\?token=(?:[A-Za-z0-9_~+/=-]|%[0-9A-Fa-f]{2})+)$/
const MAX_JOBS = 50
const CONCURRENCY = 8
const digest = value => createHash('sha256').update(value).digest()
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')

function isCron(authorization) {
  const secret = process.env.CRON_SECRET
  return Boolean(secret?.trim() && typeof authorization === 'string' &&
    timingSafeEqual(digest(authorization), digest('Bearer ' + secret)))
}

function vapidKeys() {
  const {kty, crv, x, y, d} = JSON.parse(process.env.TRUST_VAPID_JWK)
  if (kty !== 'EC' || crv !== 'P-256' ||
      ![x,y,d].every(v => typeof v === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(v)))
    throw Error('VAPID unavailable')
  // Verify that the public point really belongs to this private scalar before
  // publishing a subscription key. A mismatch would strand all new devices.
  const ec = createECDH('prime256v1')
  ec.setPrivateKey(Buffer.from(d,'base64url'))
  const point = ec.getPublicKey()
  if (point.subarray(1,33).toString('base64url') !== x ||
      point.subarray(33).toString('base64url') !== y) throw Error('VAPID unavailable')
  const privateKey = createPrivateKey({key:{kty,crv,x,y,d},format:'jwk'})
  return {publicKey:point.toString('base64url'), privateKey}
}

function vapidHeader({publicKey, privateKey}, aud) {
  const header = encode({typ:'JWT',alg:'ES256'})
  const claims = encode({aud,exp:Math.floor(Date.now()/1000)+600,sub:'mailto:contact@sokile.com'})
  const input = header + '.' + claims
  const sig = sign('sha256',Buffer.from(input),{key:privateKey,dsaEncoding:'ieee-p1363'})
  return 'vapid t=' + input + '.' + sig.toString('base64url') + ', k=' + publicKey
}

function database() {
  const base = new URL(process.env.SUPABASE_URL)
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key?.trim() || base.protocol !== 'https:' || base.username || base.password)
    throw Error('Database unavailable')
  return async (name, body) => {
    const claim = name === 'trust_claim_push'
    const response = await fetch(base.origin + '/rest/v1/rpc/' + name,{
      method:'POST', redirect:'error', signal:AbortSignal.timeout(claim ? 4000 : 2500),
      headers:{apikey:key,Authorization:'Bearer ' + key,'Content-Type':'application/json'},
      body:JSON.stringify(body)
    })
    if (!response.ok || !claim) {
      await response.body?.cancel()
      if (!response.ok) throw Error('Queue unavailable')
      return
    }
    const jobs = await response.json()
    if (!Array.isArray(jobs) || jobs.length > MAX_JOBS || jobs.some(job =>
      typeof job?.id !== 'string' || !job.id || typeof job.lease !== 'string' || !job.lease))
      throw Error('Invalid batch')
    return jobs
  }
}

async function notify(endpoint, keys) {
  if (typeof endpoint !== 'string' || endpoint.length < 24 || endpoint.length > 2048 ||
      !PUSH_URL.test(endpoint)) return 410
  try {
    // No push payload, identifiers, session material, or application data.
    // The device opens the authenticated page to retrieve current matches.
    const response = await fetch(endpoint,{
      method:'POST', redirect:'error', signal:AbortSignal.timeout(3000),
      headers:{Authorization:vapidHeader(keys,new URL(endpoint).origin),TTL:'900','Content-Length':'0'}
    })
    await response.body?.cancel().catch(()=>{})
    return response.status
  } catch {
    return 0
  }
}

export default async function trustPush(req,res) {
  res.setHeader('Cache-Control','private, no-store')
  if (req.method !== 'GET') {
    res.setHeader('Allow','GET')
    return res.status(405).json({error:'method_not_allowed'})
  }
  const config = req.query?.config === '1' ||
    new URL(req.url || '/', 'https://www.sokile.com').searchParams.get('config') === '1'
  if (!config && !isCron(req.headers?.authorization))
    return res.status(401).json({error:'unauthorized'})
  try {
    const keys = vapidKeys()
    if (config) return res.status(200).json({publicKey:keys.publicKey})
    const rpc = database()
    const jobs = await rpc('trust_claim_push',{})
    let cursor = 0, accepted = 0, unfinished = 0
    async function worker() {
      while (cursor < jobs.length) {
        const {id,endpoint,lease} = jobs[cursor++]
        const code = await notify(endpoint,keys)
        if (code >= 200 && code < 300) accepted++
        try {
          await rpc('trust_finish_push',{job_id:id,lease_key:lease,result_code:code})
        } catch {
          // Keep the remaining workers alive. The expired lease can be reclaimed.
          unfinished++
        }
      }
    }
    await Promise.all(Array.from({length:Math.min(CONCURRENCY,jobs.length)},worker))
    return res.status(unfinished ? 503 : 200).json({processed:jobs.length,accepted,unfinished})
  } catch {
    return res.status(503).json({error:'push_unavailable'})
  }
}
