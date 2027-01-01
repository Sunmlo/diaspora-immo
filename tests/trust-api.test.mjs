import test from 'node:test'
import assert from 'node:assert/strict'
import {trustApi} from '../src/trust-api.mjs'

function harness(t){
 const ctrl=new AbortController()
 const h={
  session:{id:'account-A',token:'session-A'},
  calls:[],prompts:0,ctrl,
  reply:()=>Response.json({ok:true})
 }
 const previous=globalThis.fetch
 t.after(()=>{globalThis.fetch=previous})
 globalThis.fetch=async (url,options)=>{
  h.calls.push({url,options})
  return h.reply()
 }
 h.api=trustApi({
  url:'https://test.invalid',key:'public-key',session:()=>h.session,
  signin:()=>{h.prompts++;throw Error('login requested')},signal:ctrl.signal
 })
 return h
}

test('Trust visitor counter performs no network request or sign-in',async t=>{
 const h=harness(t)
 h.session=null
 assert.deepEqual(await h.api({action:'count'},'counter'),{total:0,staff:false})
 assert.equal(h.prompts,0)
 await assert.rejects(h.api(),/login requested/)
 assert.equal(h.prompts,1)
 assert.equal(h.calls.length,0)
})

test('Trust API uses authenticated REST reads and writes and maps each private RPC',async t=>{
 const h=harness(t)
 assert.deepEqual(await h.api(),{ok:true})
 const first=h.calls[0]
 assert.match(first.url,/^https:\/\/test\.invalid\/rest\/v1\/trust_requests\?select=.*&order=created_at.desc$/)
 assert.equal(first.options.method,'GET')
 assert.equal(first.options.body,undefined)
 const payload={kind:'service'}
 h.reply=()=>new Response(null,{status:201})
 assert.equal(await h.api(payload),null)
 assert.equal(h.calls[1].url,'https://test.invalid/rest/v1/trust_requests')
 h.reply=()=>Response.json({ok:true})
 for(const [rpc,fn] of [[true,'matches'],['access','photo_access'],['calendar','calendar'],['checks','checks'],['quotes','quotes'],['disputes','disputes'],['payments','payments'],['finance','finance_report'],['movements','simulated_psp_report'],['alerts','alerts'],['counter','alerts']]){
  assert.deepEqual(await h.api(payload,rpc),{ok:true})
  assert.equal(h.calls.at(-1).url,'https://test.invalid/rest/v1/rpc/trust_'+fn)
 }
 for(const {options} of h.calls){
  assert.equal(options.cache,'no-store')
  assert.equal(options.signal,h.ctrl.signal)
  assert.equal(options.headers.apikey,'public-key')
  assert.equal(options.headers.Authorization,'Bearer session-A')
  assert.equal(options.headers['Content-Type'],'application/json')
  if(options!==first.options){
   assert.equal(options.method,'POST')
   assert.equal(options.body,JSON.stringify(payload))
  }
 }
 assert.equal(h.prompts,0)
})

test('Trust gallery always uses the public credential even when signed in',async t=>{
 const h=harness(t)
 for(const session of [h.session,null]){
  h.session=session
  await h.api({svc:'demo'},'gallery')
  const call=h.calls.at(-1)
  assert.equal(call.url,'https://test.invalid/rest/v1/rpc/trust_gallery')
  assert.equal(call.options.headers.Authorization,'Bearer public-key')
  assert.equal(call.options.headers.apikey,'public-key')
 }
 assert.equal(h.prompts,0)
})

test('Trust ignores responses from an earlier account, sign-out or aborted screen',async t=>{
 const h=harness(t)
 const initial=h.session
 for(const next of [{id:'account-B',token:'session-B'},null]){
  h.session=initial
  const pending=h.api()
  h.session=next
  await assert.rejects(pending,/Session modifiée/)
 }
 h.session=initial
 const pending=h.api()
 h.ctrl.abort()
 await assert.rejects(pending,/Session modifiée/)
})

test('Trust handles 401 without disrupting public or background requests, and explains 403 and 409',async t=>{
 const h=harness(t)
 h.reply=()=>new Response(null,{status:401})
 for(const rpc of ['gallery','counter'])await assert.rejects(h.api({},rpc),/indisponible/)
 assert.equal(h.prompts,0)
 await assert.rejects(h.api({},'checks'),/login requested/)
 assert.equal(h.prompts,1)
 h.reply=()=>new Response(null,{status:403})
 await assert.rejects(h.api(),/ne pouvez pas accéder/)
 h.reply=()=>new Response(null,{status:409})
 await assert.rejects(h.api({},true),/existe déjà/)
 assert.equal(h.prompts,1)
})

test('Trust rejects unknown and inherited RPCs without fetching and handles transport errors',async t=>{
 const h=harness(t)
 for(const rpc of ['other','__proto__','constructor','trust_simulated_psp_event'])await assert.rejects(h.api({},rpc),/Action indisponible/)
 assert.equal(h.calls.length,0)
 h.reply=()=>{throw new TypeError('network failure')}
 await assert.rejects(h.api({},true),/Connexion interrompue/)
 assert.equal(h.calls.length,1)
})

test('Trust checks the session after reading the response body and fails closed if sign-in returns',async t=>{
 const h=harness(t)
 h.reply=()=>({ok:true,status:200,async json(){h.session=null;return {private:true}}})
 await assert.rejects(h.api(),/Session modifiée/)
 const api=trustApi({url:'https://test.invalid',key:'public',session:()=>null,signin:()=>{},signal:h.ctrl.signal})
 await assert.rejects(api(),/Connexion requise/)
 assert.equal(h.calls.length,1)
})

test('Both private finance reports reject a response for a replaced token, including body parsing',async t=>{
 const h=harness(t)
 for(const rpc of ['finance','movements']){
  h.session={id:'account-A',token:'old'}
  h.reply=()=>Response.json({private:true})
  const pending=h.api({},rpc)
  h.session.token='renewed' // even if the session object was mutated in place
  await assert.rejects(pending,/Session modifiée/)
  h.reply=()=>({ok:true,status:200,async json(){
   h.session={id:'account-A',token:'next'};return {private:true}
  }})
  await assert.rejects(h.api({},rpc),/Session modifiée/)
  h.reply=()=>Response.json({fresh:true})
  assert.deepEqual(await h.api({},rpc),{fresh:true})
 }
 assert.equal(h.prompts,0)
})
