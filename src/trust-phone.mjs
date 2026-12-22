// Device subscriptions are scoped to this app. Never use serviceWorker.ready,
// which can resolve to the main site's registration on a shared origin.
const scope='/trust/'
const script=scope+'trust-push-sw.js'
const tag='sokile-trust-missions'
const denied='Autorisez les notifications dans les réglages de cet appareil.'
const unavailable='Les alertes sont indisponibles pour le moment. Réessayez.'
let generation=0, starting=false, stopping=false, saving=null

export function phoneSupport(){
 const nav=globalThis.navigator
 if(!nav||!globalThis.isSecureContext)return 'unsupported'
 const apple=/iPhone|iPad|iPod/.test(nav.userAgent)||(/Mac/.test(nav.platform)&&nav.maxTouchPoints>1)
 if(apple&&!nav.standalone&&!globalThis.matchMedia?.('(display-mode: standalone)').matches)return 'ios-install'
 if(!nav.serviceWorker||!globalThis.PushManager||!globalThis.Notification?.requestPermission)return 'unsupported'
 return Notification.permission==='denied'?'denied':'supported'
}

function ours(reg){
 if(reg?.scope!==new URL(scope,location.origin).href)return false
 const expected=new URL(script,location.origin).href
 const workers=[reg.active,reg.installing,reg.waiting].filter(Boolean)
 return workers.length>0&&workers.every(w=>w.scriptURL===expected)
}
async function registration(){
 if(!globalThis.navigator?.serviceWorker)return null
 const reg=await navigator.serviceWorker.getRegistration(scope)
 return ours(reg)?reg:null
}
export async function currentEndpoint(){
 try{
  const reg=await registration()
  return reg?(await reg.pushManager.getSubscription())?.endpoint??null:null
 }catch{return null}
}

async function activeRegistration(){
 const sw=navigator.serviceWorker
 const existing=await sw.getRegistration(scope)
 if(existing?.scope===new URL(scope,location.origin).href&&!ours(existing))throw Error()
 const reg=await sw.register(script,{scope,updateViaCache:'none'})
 if(!ours(reg))throw Error()
 if(reg.active?.state==='activated')return reg
 const worker=reg.installing||reg.waiting||reg.active
 await new Promise((resolve,reject)=>{
  const finish=ok=>{
   clearTimeout(timer)
   worker.removeEventListener('statechange',changed)
   if(ok)resolve()
   else reject(Error())
  }
  const changed=()=>{
   if(worker.state==='activated')finish(true)
   if(worker.state==='redundant')finish(false)
  }
  const timer=setTimeout(()=>finish(false),12000)
  worker.addEventListener('statechange',changed)
  changed()
 })
 return reg
}

async function serverKey(){
 const ctrl=new AbortController()
 const timer=setTimeout(()=>ctrl.abort(),10000)
 try{
  const res=await fetch('/api/trust-push?config=1',{
   cache:'no-store',credentials:'omit',redirect:'error',signal:ctrl.signal
  })
  if(!res.ok)throw Error()
  const {publicKey}=await res.json()
  if(typeof publicKey!=='string'||!/^[A-Za-z0-9_-]{87}=?$/.test(publicKey))throw Error()
  const key=Uint8Array.from(atob(publicKey.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
  if(key.length!==65||key[0]!==4)throw Error()
  return key
 }finally{clearTimeout(timer)}
}
async function clearLocal(reg,sub){
 if(sub&&!(await sub.unsubscribe())&&(await reg.pushManager.getSubscription())?.endpoint===sub.endpoint)
  throw Error()
 const visible=await reg.getNotifications?.({tag})
 for(const n of visible||[])if(n.tag===tag)n.close()
}

// Must be called directly from the click handler. No prompt during page load.
export async function enablePhone(register){
 const support=phoneSupport()
 if(support==='denied')throw Error(denied)
 if(support==='ios-install')throw Error('Ajoutez Sokilé Trust à l’écran d’accueil et ouvrez son icône.')
 if(support!=='supported')throw Error('Ce navigateur ne prend pas en charge les alertes.')
 if(starting||stopping)throw Error('Une opération est déjà en cours.')
 starting=true
 const attempt=++generation
 let reg,sub
 const stillCurrent=()=>{if(attempt!==generation)throw Error()}
 try{
  const permission=Notification.permission==='granted'?'granted':await Notification.requestPermission()
  if(permission!=='granted')throw Error()
  stillCurrent()
  const key=await serverKey()
  stillCurrent()
  reg=await activeRegistration()
  sub=await reg.pushManager.getSubscription()
  stillCurrent()
  if(sub){
   const old=new Uint8Array(sub.options?.applicationServerKey||[])
   if(old.length!==key.length||!key.every((n,i)=>n===old[i])){
    await clearLocal(reg,sub)
    sub=null
   }
  }
  stillCurrent()
  sub??=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key})
  stillCurrent()
  if(!sub?.endpoint)throw Error()
  // Keep the write visible to disablePhone until it settles. A sign-out
  // during registration must revoke AFTER the late registration, not before.
  const write={endpoint:sub.endpoint,done:Promise.resolve().then(()=>{
   stillCurrent()
   return register(sub.endpoint)
  })}
  saving=write
  try{if(await write.done===false)throw Error()}finally{if(saving===write)saving=null}
  stillCurrent()
  return sub.endpoint
 }catch{
  if(sub)await clearLocal(reg,sub).catch(()=>{})
  if(Notification.permission==='denied')throw Error(denied)
  if(Notification.permission!=='granted')throw Error('Les notifications n’ont pas été autorisées.')
  throw Error(unavailable)
 }finally{starting=false}
}

// Call before signing out, even while a permission dialog is open.
export async function disablePhone(unregister){
 generation++
 if(stopping)throw Error('Une opération est déjà en cours.')
 stopping=true
 try{
  const pending=saving
  const reg=await registration()
  const sub=reg?await reg.pushManager.getSubscription():null
  // Snapshot before clearing the subscription. Wait for any in-flight save
  // regardless of success or an ambiguous network error.
  const addresses=new Set([sub?.endpoint,pending?.endpoint].filter(Boolean))
  const [local,remote]=await Promise.allSettled([
   reg?clearLocal(reg,sub):Promise.resolve(),
   Promise.resolve().then(async()=>{
    if(pending)await pending.done.catch(()=>{})
    const results=await Promise.allSettled([...addresses].map(addr=>Promise.resolve().then(()=>unregister(addr))))
    if(results.some(r=>r.status==='rejected'||r.value===false))throw Error()
   })
  ])
  if(local.status==='rejected'||remote.status==='rejected'||remote.value===false)throw Error()
 }catch{
  throw Error('Désactivation non confirmée. Vérifiez les réglages des notifications.')
 }finally{stopping=false}
}
