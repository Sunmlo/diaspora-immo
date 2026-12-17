import test from 'node:test'
import assert from 'node:assert/strict'
import {providerApi} from '../src/trust-provider-api.mjs'

test('Provider API filters private operations, whitelists fields and checks the owner after every response',async t=>{
 let current=null
 const ctrl=new AbortController()
 const opts={url:'https://test.invalid',key:'public',session:()=>current,signal:ctrl.signal}
 const api=providerApi(opts)
 const calls=[]
 const previous=global.fetch
 let reply=()=>Response.json([])
 t.after(()=>{global.fetch=previous})
 global.fetch=async (url,options)=>{calls.push({url,...options});return reply()}
 await assert.rejects(api.loadProfile(),/Connectez-vous/)
 assert.equal(calls.length,0)
 current={id:'one',token:'session'}
 assert.equal(await api.loadProfile(),null)
 assert.match(calls[0].url,/owner_id=eq.one/)
 const row={alias:'Awa',country:'Sénégal',city:'Mbour',sector:'Agriculture',training:'Études',languages:'Français',tools:'GPS',mobility:'20 km',frequency:'Récurrente',price:'25000 XOF',details:'Surveiller des cultures'}
 reply=()=>Response.json([{...row,owner_id:'one'}])
 await api.saveProfile({...row,owner_id:'two',admin:true})
 assert.deepEqual(JSON.parse(calls.at(-1).body),{owner_id:'one',...row})
 assert.equal(calls.at(-1).headers.Prefer,'resolution=merge-duplicates,return=representation')
 await api.deleteProfile()
 assert.match(calls.at(-1).url,/owner_id=eq.one/)
 assert.equal(calls.at(-1).method,'DELETE')
 for(const call of calls){
  assert.equal(call.headers.Authorization,'Bearer session')
  assert.equal(call.cache,'no-store')
 }
 reply=()=>Response.json([{owner_id:'two'}])
 await assert.rejects(api.loadProfile(),/non confirmée/)
 reply=()=>Response.json([])
 await assert.rejects(api.deleteProfile(),/non confirmée/)
 reply=()=>new Response(null,{status:401})
 await assert.rejects(api.loadProfile(),/Session expirée/)
 reply=()=>{current=null;return Response.json([{owner_id:'one'}])}
 await assert.rejects(api.loadProfile(),/compte a changé/)
})
