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

test('Company data and private photo updates stay scoped to the signed-in account',async t=>{
 const previous=global.fetch
 t.after(()=>{global.fetch=previous})
 const calls=[]
 global.fetch=async (url,options)=>{
  const data=JSON.parse(options.body)
  calls.push({url,method:options.method,data})
  return Response.json([{owner_id:'one',...data}])
 }
 const api=providerApi({url:'https://test.invalid',key:'public',session:()=>({id:'one',token:'session'}),signal:new AbortController().signal})
 const row={alias:'Saly Agriculture',country:'Sénégal',city:'Mbour',sector:'Agriculture',training:'Études',languages:'Français',tools:'GPS',mobility:'20 km',frequency:'Récurrente',price:'25000 XOF',details:'Surveiller des cultures',provider_type:'company',contact_name:'  Awa D. ',contact_role:' Gérante ',authorized_representative:true,photo_jpeg:null}
 await assert.rejects(api.saveProfile({...row,authorized_representative:false}),/représentant/)
 await assert.rejects(api.savePhoto('data:image/jpeg;base64,abc'),/image/)
 await assert.rejects(api.savePhoto('/9j/'+'A'.repeat(196608)),/image/)
 assert.equal(calls.length,0)
 const company=await api.saveProfile({...row,verified:true,owner_id:'two'})
 assert.deepEqual(company,{...row,owner_id:'one',contact_role:'Gérante',contact_name:'Awa D.'})
 const individual=await api.saveProfile({...row,provider_type:'individual'})
 const person=await api.saveProfile({...row,payout_preference:'mobile_money',bank_account:'ignored'})
 assert.equal(person.payout_preference,'mobile_money')
 assert.ok(!Object.hasOwn(person,'bank_account'))
 for(const choice of ['cash_pickup','bank_transfer','mobile_money',null]){
  await api.savePreference(choice)
  assert.equal(calls.at(-1).method,'PATCH')
  assert.match(calls.at(-1).url,/owner_id=eq.one&select=\*$/)
  assert.deepEqual(calls.at(-1).data,{payout_preference:choice})
 }
 const before=calls.length
 for(const invalid of ['wire','',{},false,undefined]){
  await assert.rejects(api.savePreference(invalid),/versement/)
  await assert.rejects(api.saveProfile({...row,payout_preference:invalid}),/versement/)
 }
 assert.equal(calls.length,before)
 assert.equal(individual.contact_name,null)
 assert.equal(individual.contact_role,null)
 assert.equal(individual.authorized_representative,false)
 for(const value of ['/9j/AAAA',null]){
  await api.savePhoto(value)
  const call=calls.at(-1)
  assert.equal(call.method,'PATCH')
  assert.match(call.url,/owner_id=eq.one&select=\*$/)
  assert.deepEqual(call.data,{photo_jpeg:value})
 }
})
