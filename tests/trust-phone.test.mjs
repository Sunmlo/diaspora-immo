import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {phoneSupport,currentEndpoint,enablePhone,disablePhone} from '../src/trust-phone.mjs'

const origin='https://test.invalid'
const scope=origin+'/trust/'
const key=Uint8Array.of(4,...Array(64).fill(255))
const endpoint='https://web.push.apple.com/testing'
const tag='sokile-trust-missions'

function fake(t){
 const calls=[]
 const replace=(name,value)=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,name)
  Object.defineProperty(globalThis,name,{value,configurable:true,writable:true})
  t.after(()=>prior?Object.defineProperty(globalThis,name,prior):delete globalThis[name])
 }
 const state={subscription:null,reg:null}
 const reg={
  scope,active:{scriptURL:scope+'trust-push-sw.js',state:'activated'},
  pushManager:{
   async getSubscription(){return state.subscription},
   async subscribe(options){
    calls.push('subscribe')
    assert.deepEqual(options,{applicationServerKey:key,userVisibleOnly:true})
    state.subscription={endpoint,options,async unsubscribe(){
     calls.push('unsubscribe');state.subscription=null;return true
    }}
    return state.subscription
   }
  },
  async getNotifications(opts){
   assert.deepEqual(opts,{tag})
   return [{tag,close(){calls.push('close')}},{tag:'other',close(){calls.push('wrong')}}]
  }
 }
 const sw={
  async getRegistration(path){assert.equal(path,'/trust/');return state.reg},
  async register(src,opts){
   assert.equal(src,'/trust/trust-push-sw.js')
   assert.equal(opts.scope,'/trust/')
   calls.push('worker')
   state.reg=reg
   return reg
  }
 }
 replace('location',{origin})
 replace('isSecureContext',true)
 replace('navigator',{userAgent:'test',serviceWorker:sw})
 replace('PushManager',class {})
 replace('Notification',{permission:'default',requestPermission(){
  calls.push('permission');Notification.permission='granted';return Promise.resolve('granted')
 }})
 replace('fetch',async(url,params)=>{
  calls.push('config')
  assert.equal(url,'/api/trust-push?config=1')
  assert.equal(params.cache,'no-store')
  return Response.json({publicKey:Buffer.from(key).toString('base64url')})
 })
 return {state,reg,sw,calls}
}

test('Phone support detects Apple installation, unsupported and denied states without prompting',async t=>{
 const {calls}=fake(t)
 assert.equal(phoneSupport(),'supported')
 assert.equal(await currentEndpoint(),null)
 navigator.userAgent='iPhone'
 assert.equal(phoneSupport(),'ios-install')
 await assert.rejects(enablePhone(()=>{}),/écran/)
 navigator.userAgent='desktop'
 navigator.platform='MacIntel'
 navigator.maxTouchPoints=5
 assert.equal(phoneSupport(),'ios-install')
 navigator.standalone=true
 assert.equal(phoneSupport(),'supported')
 Notification.permission='denied'
 assert.equal(phoneSupport(),'denied')
 await assert.rejects(enablePhone(()=>{}),/réglages/)
 globalThis.isSecureContext=false
 assert.equal(phoneSupport(),'unsupported')
 assert.deepEqual(calls,[])
})

test('Permission comes first, subscription is idempotent and can be disabled',async t=>{
 const {calls}=fake(t)
 const save=async url=>{assert.equal(url,endpoint);calls.push('save')}
 const activation=enablePhone(save)
 assert.deepEqual(calls,['permission'])
 assert.equal(await activation,endpoint)
 assert.deepEqual(calls,['permission','config','worker','subscribe','save'])
 assert.equal(await currentEndpoint(),endpoint)
 await enablePhone(save)
 assert.equal(calls.filter(x=>x==='subscribe').length,1)
 await disablePhone(async url=>{assert.equal(url,endpoint);calls.push('remove')})
 assert.equal(await currentEndpoint(),null)
 assert.ok(calls.includes('remove')&&calls.includes('unsubscribe')&&calls.includes('close'))
 assert.ok(!calls.includes('wrong'))
})

test('Refusal, cancellation and logout cannot enable alerts',async t=>{
 const {calls}=fake(t)
 Notification.requestPermission=async()=>{Notification.permission='denied';return 'denied'}
 await assert.rejects(enablePhone(()=>{}),/réglages/)
 Notification.permission='default'
 Notification.requestPermission=async()=>'default'
 await assert.rejects(enablePhone(()=>{}),/autorisées/)
 let release
 Notification.requestPermission=()=>new Promise(resolve=>{release=resolve})
 const pending=enablePhone(()=>calls.push('unexpected'))
 await disablePhone(()=>{})
 Notification.permission='granted'
 release('granted')
 await assert.rejects(pending,/indisponibles/)
 assert.deepEqual(calls,[])
})

test('Bad configuration and failed registration never retain a new local subscription',async t=>{
 const {calls}=fake(t)
 const getConfig=globalThis.fetch
 globalThis.fetch=async()=>Response.json({publicKey:'invalide'})
 await assert.rejects(enablePhone(()=>{}),/indisponibles/)
 assert.deepEqual(calls,['permission'])
 globalThis.fetch=getConfig
 await assert.rejects(enablePhone(async()=>{throw Error(endpoint)}),e=>!e.message.includes(endpoint))
 assert.equal(await currentEndpoint(),null)
 assert.equal(calls.filter(x=>x==='unsubscribe').length,1)
 await enablePhone(()=>true)
 await assert.rejects(disablePhone(async()=>{throw Error(endpoint)}),/Désactivation non confirmée/)
 assert.equal(await currentEndpoint(),null)
})

test('Unrelated registrations are never read, replaced or disabled',async t=>{
 const {state,reg,calls}=fake(t)
 const foreign={...reg,active:{state:'activated',scriptURL:origin+'/other.js'},
  pushManager:{async getSubscription(){calls.push('wrong')}}}
 for(const path of [origin+'/',scope]){
  state.reg={...foreign,scope:path}
  assert.equal(await currentEndpoint(),null)
  await disablePhone(()=>calls.push('wrong'))
 }
 await assert.rejects(enablePhone(()=>{}),/indisponibles/)
 assert.deepEqual(calls,['permission','config'])
})

test('A replacement VAPID key renews the local subscription and waits for worker activation',async t=>{
 const {reg,state,calls}=fake(t)
 const installing=Object.assign(new EventTarget(),{state:'installing',scriptURL:reg.active.scriptURL})
 reg.active=null
 reg.installing=installing
 state.subscription={endpoint,options:{applicationServerKey:new Uint8Array(65)},async unsubscribe(){
  calls.push('revoke');state.subscription=null;return true
 }}
 const pending=enablePhone(()=>true)
 await new Promise(resolve=>setImmediate(resolve))
 assert.equal(calls.includes('subscribe'),false)
 installing.state='activated'
 reg.active=installing
 reg.installing=null
 installing.dispatchEvent(new Event('statechange'))
 assert.equal(await pending,endpoint)
 assert.deepEqual(calls,['permission','config','worker','revoke','close','subscribe'])
})

test('Push ignores arbitrary payloads, opens only the private route and skips stale deliveries',async()=>{
 const events={},shown=[],opened=[]
 let existing=[],sub=true
 const self={
  location:{origin},addEventListener(key,fn){events[key]=fn},
  registration:{pushManager:{async getSubscription(){return sub}},
   async showNotification(title,opts){shown.push({title,opts})}},
  clients:{async matchAll(){return existing},async openWindow(url){opened.push(url)}}
 }
 runInNewContext(readFileSync(new URL('../public/trust/trust-push-sw.js',import.meta.url),'utf8'),{self,URL})
 assert.equal(events.fetch,undefined)
 const dispatch=async(name,extra={})=>{
  let done
  events[name]({...extra,waitUntil(pending){done=pending}})
  assert.ok(done)
  await done
 }
 await dispatch('push',{data:{text:()=>'private'}})
 assert.equal(shown[0].title,'Sokilé Trust')
 assert.equal(shown[0].opts.tag,tag)
 assert.doesNotMatch(JSON.stringify(shown),/private/)
 sub=false
 await dispatch('push')
 assert.equal(shown.length,1)
 const notification={data:{url:'https://external.invalid'},close(){}}
 await dispatch('notificationclick',{notification})
 assert.deepEqual(opened,[scope+'prestataire?missions=1'])
 existing=[{url:opened[0],async focus(){opened.push('focus')}}]
 await dispatch('notificationclick',{notification})
 assert.equal(opened[1],'focus')
 const manifest=JSON.parse(readFileSync(new URL('../public/trust/manifest.webmanifest',import.meta.url),'utf8'))
 assert.equal(manifest.scope,'/trust/')
 assert.equal(manifest.start_url,'/trust/prestataire')
 assert.equal(manifest.display,'standalone')
})

test('Disable waits for a concurrent server registration before revoking its endpoint',async t=>{
 const {calls}=fake(t)
 let release,start
 const remote=new Set()
 const ready=new Promise(r=>start=r)
 const pending=enablePhone(async addr=>{
  start()
  await new Promise(r=>release=r)
  remote.add(addr)
  calls.push('late-save')
  return true
 })
 const failed=assert.rejects(pending,/indisponibles/)
 await ready
 const stopped=disablePhone(async addr=>{
  calls.push('remote-disable')
  remote.delete(addr)
  return true
 })
 await new Promise(r=>setImmediate(r))
 assert.equal(calls.includes('remote-disable'),false)
 assert.equal(await currentEndpoint(),null)
 release()
 await stopped
 await failed
 assert.equal(remote.size,0)
 assert.ok(calls.indexOf('late-save')<calls.indexOf('remote-disable'))
 assert.equal(await currentEndpoint(),null)
})
