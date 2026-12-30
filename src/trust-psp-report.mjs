import {units,isCfa} from './trust-money.mjs'
import {splitMinor} from './trust-psp-simulation.mjs'

const countries=['Bénin','Burkina Faso',"Côte d'Ivoire",'Mali','Niger','Sénégal','Togo','Cameroun','Centrafrique','Congo','Gabon','Tchad']
export const movementFields=[
 ['captured_delta','Collecté fictivement'],['refunded_delta','Remboursé fictivement'],
 ['held_delta','Variation en attente'],['commission_delta','Variation commission brute'],
 ['provider_delta','Variation part prestataire']
]
const keys=movementFields.map(([key])=>key)
export const movementOperations={prepare:'Préparation',fail:'Échec',capture:'Collecte simulée',release:'Répartition simulée',
 dispute_open:'Ouverture de litige',dispute_close:'Clôture de litige',refund:'Remboursement simulé'}
export const movementStates={prepared:'Préparé',failed:'Échec',held:'En attente',split:'Réparti fictivement',refunded:'Remboursé'}
export const movementMethods={card:'Carte',orange_money:'Orange Money',wave:'Wave',mtn:'MTN',moov:'Moov'}
const integer=v=>typeof v==='string'&&/^(0|-?[1-9]\d{0,29})$/.test(v)
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
const invalid=()=>{throw Error('Journal de mouvements fictifs indisponible ou incohérent.')}
const validCounts=v=>Number.isSafeInteger(v)&&v>=0
const checkAmounts=r=>{
 if(!keys.every(k=>integer(r[k])))invalid()
 const [captured,refunded,held,fee,provider]=keys.map(k=>BigInt(r[k]))
 if(captured<0n||refunded<0n||captured-refunded!==held+fee+provider)invalid()
 return [captured,refunded,held,fee,provider]
}
const amounts=r=>Object.fromEntries(keys.map(k=>[k,r[k]]))
const matching=(r,f)=>!((f.country_filter&&r.country!==f.country_filter)||(f.currency_filter&&r.currency!==f.currency_filter))
const sumRows=rows=>{
 const totals=new Map()
 for(const r of rows){
  const t=totals.get(r.currency)||{currency:r.currency,events:0,failures:0,...Object.fromEntries(keys.map(k=>[k,'0']))}
  t.events++;if(r.operation==='fail')t.failures++
  for(const key of keys)t[key]=String(BigInt(t[key])+BigInt(r[key]))
  totals.set(r.currency,t)
 }
 return [...totals.values()].sort((a,b)=>a.currency.localeCompare(b.currency))
}
export function formatMovement(value,unit){
 if(!integer(value)||!units.includes(unit))return 'Non déterminé'
 const n=BigInt(value),abs=n<0n?-n:n,digits=isCfa(unit)?0:2,scale=digits?100n:1n
 return (n<0n?'−':n>0n?'+':'')+(abs/scale).toLocaleString('fr-FR')+(digits?','+String(abs%scale).padStart(2,'0'):'')+' '+unit
}

// Examples only, disconnected from real accounts, legacy receipts and mission entries.
// Each row is a movement, not an end-of-period balance.
export function demoMovementReport(filters,clock=()=>new Date()){
 const now=clock().toISOString(),rows=[]
 const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
 function attempt(i,country,currency,method,total,failed=false,refund=0){
  const add=(op,state,deltas=[0,0,0,0,0],disputed=false)=>rows.push({
   event_id:uid(1000+rows.length),reference:uid(i),occurred_at:now,operation:op,state_after:state,disputed_after:disputed,
   country,currency,method,...Object.fromEntries(keys.map((k,j)=>[k,String(deltas[j])]))})
  add('prepare','prepared')
  if(failed){add('fail','failed');return}
  add('capture','held',[total,0,total,0,0])
  add('dispute_open','held',undefined,true)
  add('dispute_close','held')
  const {fee,net}=splitMinor(total)
  add('release','split',[0,0,-total,fee,net])
  if(refund){
   const next=splitMinor(total-refund)
   add('refund',refund===total?'refunded':'split',[0,refund,0,next.fee-fee,next.net-net])
  }
 }
 attempt(1,'Sénégal','XOF','wave',25003,false,10002)
 attempt(2,'Cameroun','CAD','card',1023,true)
 attempt(3,'Gabon','EUR','card',10000,false,10000)
 const selected=rows.reverse().filter(r=>matching(r,filters)&&Date.parse(r.occurred_at)>=Date.parse(filters.period_start)&&Date.parse(r.occurred_at)<Date.parse(filters.period_end))
 return {...filters,simulation:true,real_settlement:false,scope:'demo_synthetic_psp_movements',total_count:selected.length,
  processor_cost_minor:null,tax_minor:null,platform_net_minor:null,entries:selected.slice(filters.page_offset,filters.page_offset+filters.page_size),totals:sumRows(selected)}
}

// Reject malformed or wrong-scope responses and project only the documented RPC fields.
export function movementReport(raw,filters,connected){
 const scope=connected?'synthetic_psp_movements':'demo_synthetic_psp_movements'
 if(!raw||raw.scope!==scope||raw.simulation!==true||raw.real_settlement!==false||
  raw.processor_cost_minor!==null||raw.tax_minor!==null||raw.platform_net_minor!==null||
  !validCounts(raw.total_count)||!Array.isArray(raw.entries)||!Array.isArray(raw.totals)||raw.totals.length>units.length)invalid()
 for(const k of ['period_start','period_end'])if(Date.parse(raw[k])!==Date.parse(filters[k]))invalid()
 for(const k of ['page_size','page_offset','country_filter','currency_filter'])if(raw[k]!==filters[k])invalid()
 if(raw.entries.length!==Math.min(filters.page_size,Math.max(0,raw.total_count-filters.page_offset)))invalid()
 const totals=raw.totals.map(t=>{
  if(!t||!units.includes(t.currency)||!validCounts(t.events)||t.events===0||!validCounts(t.failures)||t.failures>t.events||
   (filters.currency_filter&&t.currency!==filters.currency_filter))invalid()
  checkAmounts(t)
  return {currency:t.currency,events:t.events,failures:t.failures,...amounts(t)}
 })
 if(new Set(totals.map(t=>t.currency)).size!==totals.length||totals.reduce((n,t)=>n+t.events,0)!==raw.total_count)invalid()
 const entries=raw.entries.map(r=>{
  if(!r||!uuid(r.reference)||!uuid(r.event_id)||!countries.includes(r.country)||!units.includes(r.currency)||
   !totals.some(t=>t.currency===r.currency)||!Object.hasOwn(movementOperations,r.operation)||
   !Object.hasOwn(movementMethods,r.method)||!Object.hasOwn(movementStates,r.state_after)||typeof r.disputed_after!=='boolean'||
   !matching(r,filters)||!Number.isFinite(Date.parse(r.occurred_at))||Date.parse(r.occurred_at)<Date.parse(filters.period_start)||
   Date.parse(r.occurred_at)>=Date.parse(filters.period_end))invalid()
  const [cap,refund,held,fee,provider]=checkAmounts(r)
  if(['prepare','fail','dispute_open','dispute_close'].includes(r.operation)&&[cap,refund,held,fee,provider].some(n=>n!==0n))invalid()
  if(r.operation==='capture'&&(cap<=0n||refund!==0n||held!==cap||fee!==0n||provider!==0n||r.state_after!=='held'))invalid()
  if(r.operation==='release'&&(cap!==0n||refund!==0n||held>=0n||fee<0n||provider<0n||r.state_after!=='split'))invalid()
  if(r.operation==='refund'&&(cap!==0n||refund<=0n||held>0n||fee>0n||provider>0n||!['held','split','refunded'].includes(r.state_after)))invalid()
  if((r.operation==='prepare'&&r.state_after!=='prepared')||(r.operation==='fail'&&r.state_after!=='failed')||
     (r.operation==='dispute_open'&&!r.disputed_after)||(r.operation!=='dispute_open'&&r.disputed_after))invalid()
  return {event_id:r.event_id,reference:r.reference,occurred_at:r.occurred_at,operation:r.operation,state_after:r.state_after,
   disputed_after:r.disputed_after,country:r.country,currency:r.currency,method:r.method,...amounts(r)}
 })
 if(new Set(entries.map(r=>r.event_id)).size!==entries.length||
  entries.some((r,i)=>i>0&&Date.parse(entries[i-1].occurred_at)<Date.parse(r.occurred_at)))invalid()
 if(filters.page_offset===0&&entries.length===raw.total_count){
  const computed=sumRows(entries)
  for(const t of totals){
   const c=computed.find(r=>r.currency===t.currency)
   if(!c||['events','failures',...keys].some(k=>c[k]!==t[k]))invalid()
  }
 }
 return {scope,total_count:raw.total_count,totals,entries,filters}
}

const csvCell=v=>{
 let s=String(v??'')
 if(/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(s))s="'"+s
 return '"'+s.replaceAll('"','""')+'"'
}
export function movementCsv(report){
 const header=['simulation','périmètre','événement','référence_synthétique','date_UTC','pays','devise','moyen_fictif','opération','état_après','litige_après',
  ...keys.map(k=>k+'_unité_mineure'),'frais_PSP','TVA','net_plateforme']
 const lines=report.entries.map(r=>['OUI',report.scope,r.event_id,r.reference,new Date(r.occurred_at).toISOString(),
  r.country,r.currency,movementMethods[r.method],movementOperations[r.operation],movementStates[r.state_after],r.disputed_after?'OUI':'NON',
  ...keys.map(k=>r[k]),'Non déterminé','Non déterminé','Non déterminé'])
 return '\uFEFF'+[header,...lines].map(row=>row.map(csvCell).join(';')).join('\r\n')+'\r\n'
}
