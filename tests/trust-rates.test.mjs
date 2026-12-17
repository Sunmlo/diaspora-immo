import {test} from 'node:test'
import assert from 'node:assert/strict'
import trustRates from '../api/trust-rates.js'

const url = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml'
const today = Date.parse('2026-03-02T10:00:00Z')
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01"
 xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
 <gesmes:subject>Reference rates</gesmes:subject>
 <gesmes:Sender><gesmes:name>European Central Bank</gesmes:name></gesmes:Sender>
 <Cube>
  <Cube time='2026-02-27'>
    <Cube currency="USD" rate="1.0704"/>
    <Cube currency='JPY' rate='158.22'/>
    <Cube currency='GBP' rate='0.83885'/>
    <Cube rate="1.5461" currency="CAD" />
    <Cube currency='CHF' rate='0.9326'/>
  </Cube>
 </Cube>
</gesmes:Envelope>`

function setup(t,request) {
  t.mock.method(Date,'now',()=>today)
  return t.mock.method(globalThis,'fetch',request)
}
async function call(method='GET'){
  const res = {
    headers:{},
    setHeader(name,value){this.headers[name]=value},
    status(code){this.code=code;return this},
    json(data){this.data=data}
  }
  await trustRates({method,query:{url:'https://example.invalid/'},headers:{authorization:'never forward'}},res)
  return res
}
async function unavailable() {
  const res=await call()
  assert.equal(res.code,503)
  assert.equal(res.headers['Cache-Control'],'no-store')
  assert.deepEqual(res.data,{error:'rates_unavailable'})
}

test('Trust rates: fixed ECB URL, previous Friday on Monday, four units per EUR, CDN cache',async t=>{
  const fetchMock=setup(t,()=>new Response(xml))
  const res=await call()
  assert.equal(res.code,200)
  assert.deepEqual(res.data,{date:'2026-02-27',rates:{CAD:1.5461,GBP:0.83885,USD:1.0704,CHF:0.9326}})
  assert.match(res.headers['Cache-Control'],/s-maxage=7200/)
  assert.equal(fetchMock.mock.callCount(),1)
  const [target,options]=fetchMock.mock.calls[0].arguments
  assert.equal(target,url)
  assert.equal(options.redirect,'error')
  assert.equal(options.method,'GET')
  assert.ok(options.signal instanceof AbortSignal)
  assert.deepEqual(Object.keys(options.headers),['Accept'])
})

test('Trust rates: unsupported methods never call the upstream',async t=>{
  const fetchMock=setup(t,()=>new Response(xml))
  for(const method of ['POST','PUT','PATCH','HEAD','DELETE','OPTIONS']){
    const res=await call(method)
    assert.equal(res.code,405)
    assert.equal(res.headers.Allow,'GET')
    assert.equal(res.headers['Cache-Control'],'no-store')
  }
  assert.equal(fetchMock.mock.callCount(),0)
})

test('Trust rates: reject future, stale, impossible and malformed dates',async t=>{
  let day
  setup(t,()=>new Response(xml.replace('2026-02-27',day)))
  for(day of ['2026-03-03','2026-01-08','2026-02-29','2026-02-31','2026-02-2','02/27/2026','']){
    await unavailable()
  }
  day='2026-03-02'
  assert.equal((await call()).code,200)
})

test('Trust rates: reject invalid, incomplete or ambiguous quotes',async t=>{
  let body
  setup(t,()=>new Response(body))
  for(const bad of ['0','-0.123','NaN','Infinity','1,21','1e2','1.2usd','1000','0.00001','']){
    body=xml.replace('1.0704',bad)
    await unavailable()
  }
  for(body of [
    xml.replace('CHF','AUD'),
    xml.replace('JPY','USD'),
    xml.replace('</gesmes:Envelope>',''),
    xml.replace('<Cube time=',"<Cube time='2026-03-01'/><Cube time="),
    '<!DOCTYPE xml>'+xml,
    '<html>Unavailable</html>',
    ''
  ]) await unavailable()
})

test('Trust rates: bound streamed and declared body sizes; errors never return stale rates',async t=>{
  let response
  setup(t,()=>response())
  for(response of [
    ()=>new Response(xml,{headers:{'Content-Length':'6666666'}}),
    ()=>new Response(xml+' '.repeat(65536)),
    ()=>new Response(new Uint8Array([0xFF])),
    ()=>new Response(xml,{status:500}),
    ()=>new Response(null,{status:204}),
    ()=>Promise.reject(new DOMException('timeout','TimeoutError')),
    ()=>Promise.reject(new Error('private upstream diagnostics'))
  ]) await unavailable()
})
