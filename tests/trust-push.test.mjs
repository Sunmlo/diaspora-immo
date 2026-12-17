import test from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,verify} from 'node:crypto'
import handler from '../api/trust-push.mjs'

const {privateKey, publicKey} = generateKeyPairSync('ec',{namedCurve:'prime256v1'})
const jwk = privateKey.export({format:'jwk'})
const subscriptionKey = Buffer.concat([Buffer.of(4),Buffer.from(jwk.x,'base64url'),Buffer.from(jwk.y,'base64url')]).toString('base64url')
const env = {
  SUPABASE_URL:'https://test.invalid/',
  SUPABASE_SERVICE_ROLE_KEY:'server-key-fixture',
  CRON_SECRET:'cron-fixture',
  TRUST_VAPID_JWK:JSON.stringify(jwk)
}
const cron = {headers:{authorization:'Bearer '+env.CRON_SECRET}}
const config = {url:'/api/trust-push?config=1'}
const job = (endpoint,i) => ({id:'job-'+i,lease:'lease-'+i,endpoint})
const apple = 'https://web.push.apple.com/A0_abc-def'
const db = 'https://test.invalid/rest/v1/rpc/'

function setup(t, respond=()=>{throw Error('Unexpected request')}) {
  const saved = {...process.env}
  const calls = []
  Object.assign(process.env,env)
  t.after(()=>{
    for (const key of Object.keys(env)) {
      if (key in saved) process.env[key]=saved[key]
      else delete process.env[key]
    }
  })
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    calls.push({url,...opts})
    return respond(url,opts)
  })
  return calls
}

async function request(req={}) {
  const res = {
    headers:{},
    setHeader(name,value){this.headers[name]=value},
    status(code){this.code=code;return this},
    json(data){this.data=data}
  }
  await handler({method:'GET',url:'/api/trust-push',...req},res)
  assert.match(res.headers['Cache-Control'],/no-store/)
  return res
}

test('Push config exposes only the uncompressed public key, and never invokes the queue',async t=>{
  const calls=setup(t)
  const response=await request(config)
  assert.equal(response.code,200)
  assert.deepEqual(response.data,{publicKey:subscriptionKey})
  assert.deepEqual((await request({...cron,query:{config:'1'}})).data,response.data)
  for (const malformed of ['{',JSON.stringify({...jwk,x:jwk.y}),JSON.stringify({...jwk,d:undefined})]) {
    process.env.TRUST_VAPID_JWK=malformed
    const r=await request(config)
    assert.equal(r.code,503)
    assert.deepEqual(r.data,{error:'push_unavailable'})
  }
  assert.equal(calls.length,0)
})

test('Push cron fails closed for invalid methods, authorization and missing server configuration',async t=>{
  const calls=setup(t)
  assert.equal((await request({...cron,method:'POST'})).code,405)
  for(const authorization of [undefined,'Bearer undefined','Bearer cron-fixturE','Basic cron-fixture',['Bearer cron-fixture']])
    assert.equal((await request({headers:{authorization}})).code,401)
  for(const key of Object.keys(env)) {
    delete process.env[key]
    assert.equal((await request(cron)).code,key==='CRON_SECRET'?401:503)
    process.env[key]=env[key]
  }
  assert.equal(calls.length,0)
})

test('Signed empty Web Push sends are limited to known endpoints and acked with the correct lease and code',async t=>{
  const valid = [
    apple,'https://fcm.googleapis.com/fcm/send/Ab_C:de-f',
    'https://fcm.googleapis.com/wp/abc','https://fcm.googleapis.com/v1/projects/abc/messages:send',
    'https://updates.push.services.mozilla.com/wpush/v2/a-B_c==',
    'https://wns2-pn1p.notify.windows.com/w/?token=BQYAAABC%2B%3D'
  ]
  const invalid = [
    'https://unrelated.invalid/x','http://web.push.apple.com/abc','https://web.push.apple.com@unrelated.invalid/abc',
    'https://web.push.apple.com.unrelated.invalid/x','https://web.push.apple.com:443/x','https://web.push.apple.com/%2e%2e',
    'https://fcm.googleapis.com/v1/abc/../fcm','https://fcm.googleapis.com/fcm/send/abc?secret=foo',
    'https://updates.push.services.mozilla.com/wpush/v2/a#fragment',apple+'\n',apple+'a'.repeat(2048),null
  ]
  const jobs = [...valid,...invalid].map(job)
  const codes = [201,404,410,429,503,0]
  const calls=setup(t,async(url,opts)=>{
    if(url===db+'trust_claim_push')return Response.json(jobs)
    if(url===db+'trust_finish_push')return new Response(null,{status:204})
    const status=codes[valid.indexOf(url)]
    if(!status)throw Error('Internal transport failure '+url)
    return new Response('Ignored remote body',{status})
  })
  const result=await request(cron)
  assert.equal(result.code,200)
  assert.deepEqual(result.data,{processed:jobs.length,accepted:1,unfinished:0})
  const sent=calls.filter(c=>!c.url.startsWith(db))
  assert.deepEqual(sent.map(c=>c.url),valid)
  for(const c of calls) {
    assert.equal(c.method,'POST')
    assert.equal(c.redirect,'error')
    assert.ok(c.signal instanceof AbortSignal)
    if(c.url.startsWith(db)) {
      assert.equal(c.headers.Authorization,'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY)
      assert.equal(c.headers.apikey,env.SUPABASE_SERVICE_ROLE_KEY)
      continue
    }
    assert.equal(c.body,undefined)
    assert.equal(c.headers['Content-Length'],'0')
    assert.ok(Number(c.headers.TTL)>0)
    assert.equal(c.headers.apikey,undefined)
    const [,jwt,k]=/^vapid t=([\w.-]+), k=([\w-]+)$/.exec(c.headers.Authorization)
    assert.equal(k,subscriptionKey)
    const [head,payload,sig]=jwt.split('.')
    assert.deepEqual(JSON.parse(Buffer.from(head,'base64url')),{typ:'JWT',alg:'ES256'})
    assert.equal(verify('sha256',Buffer.from(head+'.'+payload),{key:publicKey,dsaEncoding:'ieee-p1363'},Buffer.from(sig,'base64url')),true)
    const claims=JSON.parse(Buffer.from(payload,'base64url'))
    assert.equal(claims.aud,new URL(c.url).origin)
    assert.equal(claims.sub,'mailto:contact@sokile.com')
    assert.ok(claims.exp>Date.now()/1000 && claims.exp<=Date.now()/1000+600)
  }
  assert.deepEqual(JSON.parse(calls[0].body),{})
  const completed=calls.filter(c=>c.url===db+'trust_finish_push').map(c=>JSON.parse(c.body))
  assert.equal(completed.length,jobs.length)
  jobs.forEach(({id,lease},i)=>assert.deepEqual(completed.find(r=>r.job_id===id),
    {job_id:id,lease_key:lease,result_code:codes[i]??410}))
})

test('Push cron bounds concurrency, drains the batch after a failed acknowledgment and conceals errors',async t=>{
  let active=0, peak=0
  const jobs=Array.from({length:50},(_,i)=>job(apple+i,i))
  const calls=setup(t,async(url,opts)=>{
    if(url===db+'trust_claim_push')return Response.json(jobs)
    if(url===db+'trust_finish_push') {
      if(JSON.parse(opts.body).job_id===jobs[0].id)throw Error(env.SUPABASE_SERVICE_ROLE_KEY)
      return Response.json(null)
    }
    active++
    peak=Math.max(peak,active)
    await new Promise(resolve=>setImmediate(resolve))
    active--
    return new Response(null,{status:201})
  })
  const result=await request(cron)
  assert.equal(result.code,503)
  assert.deepEqual(result.data,{processed:50,accepted:50,unfinished:1})
  assert.ok(peak>1 && peak<=8)
  assert.equal(calls.length,101)
})
