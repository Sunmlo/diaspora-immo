// Local, fictitious PSP contract. No network, credentials, actual money or card data.
// An eventual real adapter needs a separate server-only, authenticated implementation.
export const SIMULATION_COMMISSION_BPS=2000
const currencies=new Set(['EUR','USD','CAD','GBP','CHF','XAF','XOF'])
const methods=new Set(['card','orange_money','wave','mtn','moov'])
const minor=(n,min=0)=>Number.isSafeInteger(n)&&n>=min&&n<=99999999999
const validKey=k=>typeof k==='string'&&k.length>0&&k.length<=500
const fail=()=>{throw Error('Simulation incohérente.')}
const same=(a,b)=>a===b
export function splitMinor(total,bps=SIMULATION_COMMISSION_BPS){
 if(!minor(total)||!Number.isInteger(bps)||bps<0||bps>10000)fail()
 const fee=Math.floor((total*bps+5000)/10000)
 return {total,fee,net:total-fee}
}

// Fake events are generated in process, never from an HTTP/webhook endpoint.
export function mockPaymentAdapter(){
 return Object.freeze({simulation:true,collect(intent,outcome='captured'){
  if(!['captured','failed'].includes(outcome))fail()
  return {id:intent.reference+':'+outcome,reference:intent.reference,
   total:intent.total,unit:intent.unit,method:intent.method,outcome}
 }})
}

export function paymentSimulation({adapter=mockPaymentAdapter(),commissionBps=SIMULATION_COMMISSION_BPS,clock=()=>new Date()}={}){
 if(adapter?.simulation!==true||typeof adapter.collect!=='function')fail()
 splitMinor(0,commissionBps)
 const ledger=new Map(),eventIds=new Map(),refundIds=new Map(),attempts=[]
 let sequence=0
 const snapshot=r=>{
  if(!r)return null
  const retained=r.state==='captured'?r.total-r.refunded:0
  const {fee,net}=splitMinor(retained,r.bps)
  return Object.freeze({simulation:true,reference:r.reference,time:r.time,
   unit:r.unit,method:r.method,total:r.total,commissionBps:r.bps,
   fee:splitMinor(r.total,r.bps).fee,net:splitMinor(r.total,r.bps).net,
   state:r.state,refunded:r.refunded,retained,commissionGross:fee,providerShare:net,
   // Unknown processor, tax and FX amounts are not treated as zero in the launch plan.
   platformNet:null,processorCost:null,tax:null,payout:r.released&&!r.held?'split':'held',held:r.held})
 }
 const get=key=>{const r=ledger.get(key);if(!r)fail();return r}
 function start(key,{total,unit,method='card'}){
  if(!validKey(key)||!minor(total,5)||!currencies.has(unit)||!methods.has(method))fail()
  if(method!=='card'&&!['XOF','XAF'].includes(unit))fail()
  const existing=ledger.get(key)
  if(existing){
   if(existing.total!==total||existing.unit!==unit||existing.method!==method)fail()
   return snapshot(existing)
  }
  const r={reference:'ESSAI-'+String(++sequence).padStart(4,'0'),time:clock().toISOString(),
   total,unit,method,bps:commissionBps,state:'pending',refunded:0,held:false,released:false}
  ledger.set(key,r);attempts.push(r);return snapshot(r)
 }
 function acceptEvent(key,event){
  const r=get(key)
  if(!event||!validKey(event.id)||event.reference!==r.reference||event.total!==r.total||
    event.unit!==r.unit||event.method!==r.method||!['captured','failed'].includes(event.outcome))fail()
  const fingerprint=JSON.stringify([key,event.reference,event.total,event.unit,event.method,event.outcome])
  if(eventIds.has(event.id)){
   if(!same(eventIds.get(event.id),fingerprint))fail()
   return snapshot(r)
  }
  // An outcome is terminal in this model; no silent double charge or contradictory event.
  if(r.state!=='pending'&&r.state!==event.outcome)fail()
  r.state=event.outcome;eventIds.set(event.id,fingerprint)
  return snapshot(r)
 }
 function collect(key,outcome='captured'){
  const r=get(key)
  if(r.state!=='pending')return snapshot(r)
  return acceptEvent(key,adapter.collect(snapshot(r),outcome))
 }
 // The failed attempt remains immutable in the history. A stale re-try click
 // cannot create a second intent: it must identify the currently failed attempt.
 function retry(key,{reference,method}={}){
  const r=get(key)
  if(r.state!=='failed'||r.held||reference!==r.reference)fail()
  if(method!==undefined&&(!methods.has(method)||(method!=='card'&&!['XOF','XAF'].includes(r.unit))))fail()
  ledger.delete(key)
  return start(key,{total:r.total,unit:r.unit,method:method??r.method})
 }
 function hold(key,held){
  const r=get(key)
  if(typeof held!=='boolean')fail()
  r.held=held;return snapshot(r)
 }
 function release(key,{validated=false}={}){
  const r=get(key)
  if(validated!==true||r.held||r.state!=='captured'||r.refunded===r.total)fail()
  r.released=true;return snapshot(r)
 }
 function refund(key,{id,amount,unit}){
  const r=get(key)
  if(!validKey(id)||!minor(amount,1)||unit!==r.unit||r.state!=='captured')fail()
  const fingerprint=JSON.stringify([key,amount,unit])
  if(refundIds.has(id)){
   if(refundIds.get(id)!==fingerprint)fail()
   return snapshot(r)
  }
  if(amount>r.total-r.refunded)fail()
  r.refunded+=amount
  if(r.refunded===r.total)r.released=false
  refundIds.set(id,fingerprint)
  return snapshot(r)
 }
 return Object.freeze({start,collect,acceptEvent,retry,hold,release,refund,view:key=>snapshot(ledger.get(key)),history:()=>Object.freeze(attempts.map(snapshot))})
}
