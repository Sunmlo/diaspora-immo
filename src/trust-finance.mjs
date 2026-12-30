import {paymentSimulation} from './trust-psp-simulation.mjs'
import {units,isCfa} from './trust-money.mjs'
import {movementFields,movementOperations,movementStates,movementMethods,formatMovement,demoMovementReport,movementReport,movementCsv} from './trust-psp-report.mjs'

const countries=['Bénin','Burkina Faso',"Côte d'Ivoire",'Mali','Niger','Sénégal','Togo','Cameroun','Centrafrique','Congo','Gabon','Tchad']
const day=86400000
const datePattern=/^\d{4}-\d{2}-\d{2}$/
const validDate=value=>typeof value==='string'&&datePattern.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value
const dayText=d=>d.toISOString().slice(0,10)
const fields=['total_minor','gross_commission_minor','provider_minor','split_total_minor','held_total_minor','disputed_total_minor']
const states={held:'En attente',split:'Répartition simulée',disputed:'Litige',failed:'Échec',refunded:'Remboursé',pending:'En cours'}
const invalid=()=>{throw Error('Rapport fictif indisponible ou incohérent.')}

export function financeFilters(start,end,country='',currency='',offset=0){
 if(!validDate(start)||!validDate(end)||Date.parse(end)<Date.parse(start)||Date.parse(end)-Date.parse(start)>=366*day||
    country&&!countries.includes(country)||currency&&!units.includes(currency)||!Number.isInteger(offset)||offset<0||offset>100000)
  throw Error('Vérifiez la période (366 jours maximum) et les filtres.')
 return {period_start:start+'T00:00:00.000Z',period_end:new Date(Date.parse(end)+day).toISOString(),
  country_filter:country||null,currency_filter:currency||null,page_size:20,page_offset:offset}
}

const integer=v=>typeof v==='string'&&/^(0|[1-9]\d{0,29})$/.test(v)
export function formatFinance(value,unit){
 if(!integer(value)||!units.includes(unit))return 'Non déterminé'
 const digits=isCfa(unit)?0:2, n=BigInt(value), scale=digits?100n:1n
 return (n/scale).toLocaleString('fr-FR')+(digits?','+String(n%scale).padStart(2,'0'):'')+' '+unit
}

// Derive examples through the actual mock PSP, not through an external service or live balances.
export function demoFinanceReport(filters,clock=()=>new Date()){
 const model=paymentSimulation({clock})
 const scenarios=[
  ['Sénégal','XOF',25003,'orange_money','split',0],
  ["Côte d'Ivoire",'XOF',30000,'wave','held',10000],
  ['Cameroun','XAF',15000,'mtn','disputed',0],
  ['Bénin','XOF',12000,'moov','failed',0],
  ['Gabon','CAD',1023,'card','refunded',1023],
  ['Congo','EUR',10000,'card','held',0]
 ]
 const rows=scenarios.map(([country,currency,total,method,state,refund],i)=>{
  const key='finance-demo-'+i
  model.start(key,{unit:currency,total,method})
  let r=model.collect(key,state==='failed'?'failed':'captured')
  if(refund)r=model.refund(key,{id:key+':refund',amount:refund,unit:currency})
  if(state==='split')r=model.release(key,{validated:true})
  if(state==='disputed')r=model.hold(key,true)
  return {reference:r.reference,simulated_at:r.time,country,currency,state,
   total_minor:String(r.retained),gross_commission_minor:String(r.commissionGross),provider_minor:String(r.providerShare),
   attempted_minor:String(r.total),refunded_minor:String(r.refunded)}
 }).filter(r=>Date.parse(r.simulated_at)>=Date.parse(filters.period_start)&&Date.parse(r.simulated_at)<Date.parse(filters.period_end)&&
 (!filters.country_filter||r.country===filters.country_filter)&&(!filters.currency_filter||r.currency===filters.currency_filter))
 .sort((a,b)=>b.simulated_at.localeCompare(a.simulated_at)||a.reference.localeCompare(b.reference))
 const sums=new Map()
 for(const r of rows){
  const t=sums.get(r.currency)||{currency:r.currency,receipts:0,...Object.fromEntries([...fields,'attempted_minor','refunded_minor'].map(k=>[k,'0']))}
  t.receipts++
  for(const k of ['total_minor','gross_commission_minor','provider_minor','attempted_minor','refunded_minor'])t[k]=String(BigInt(t[k])+BigInt(r[k]))
  for(const [k,applies] of [['split_total_minor',r.state==='split'],['held_total_minor',r.state==='held'||r.state==='disputed'],['disputed_total_minor',r.state==='disputed']])
   if(applies)t[k]=String(BigInt(t[k])+BigInt(r.total_minor))
  sums.set(r.currency,t)
 }
 return {...filters,simulation:true,real_settlement:false,scope:'demo_mock_scenarios',refunds_supported:true,state_at:clock().toISOString(),
  processor_cost_minor:null,tax_minor:null,platform_net_minor:null,total_count:rows.length,
  entries:rows.slice(filters.page_offset,filters.page_offset+filters.page_size),totals:[...sums.values()].sort((a,b)=>a.currency.localeCompare(b.currency))}
}

// Project only known report fields: no participant, banking or arbitrary metadata enters the DOM/export.
export function financeReport(raw,filters,connected){
 const scope=connected?'legacy_mock_receipts':'demo_mock_scenarios'
 if(!raw||raw.simulation!==true||raw.real_settlement!==false||raw.scope!==scope||
  raw.refunds_supported!==!connected||!Number.isSafeInteger(raw.total_count)||raw.total_count<0||
  !Array.isArray(raw.entries)||raw.entries.length>filters.page_size||!Array.isArray(raw.totals)||raw.totals.length>units.length||
  raw.processor_cost_minor!==null||raw.tax_minor!==null||raw.platform_net_minor!==null||
  !Number.isFinite(Date.parse(raw.state_at)))invalid()
 for(const key of ['period_start','period_end'])if(Date.parse(raw[key])!==Date.parse(filters[key]))invalid()
 for(const key of ['country_filter','currency_filter','page_size','page_offset'])if(raw[key]!==filters[key])invalid()
 if(raw.entries.length!==Math.min(filters.page_size,Math.max(0,raw.total_count-filters.page_offset)))invalid()
 const keys=connected?fields:[...fields,'attempted_minor','refunded_minor']
 const rowKeys=connected?fields.slice(0,3):[...fields.slice(0,3),'attempted_minor','refunded_minor']
 const totals=raw.totals.map(t=>{
  if(!t||!units.includes(t.currency)||!Number.isSafeInteger(t.receipts)||t.receipts<1||!keys.every(k=>integer(t[k]))||
   BigInt(t.total_minor)!==BigInt(t.gross_commission_minor)+BigInt(t.provider_minor)||
   BigInt(t.total_minor)!==BigInt(t.split_total_minor)+BigInt(t.held_total_minor)||
   BigInt(t.disputed_total_minor)>BigInt(t.held_total_minor)||
   filters.currency_filter&&t.currency!==filters.currency_filter)invalid()
  return {currency:t.currency,receipts:t.receipts,...Object.fromEntries(keys.map(k=>[k,t[k]]))}
 })
 if(new Set(totals.map(t=>t.currency)).size!==totals.length||totals.reduce((n,t)=>n+t.receipts,0)!==raw.total_count)invalid()
 const entries=raw.entries.map(r=>{
  if(!r||typeof r.reference!=='string'||!r.reference||r.reference.length>100||!countries.includes(r.country)||!units.includes(r.currency)||
   !totals.some(t=>t.currency===r.currency)||!Object.hasOwn(states,r.state)||connected&&!['held','split','disputed'].includes(r.state)||
   !rowKeys.every(k=>integer(r[k]))||BigInt(r.total_minor)!==BigInt(r.gross_commission_minor)+BigInt(r.provider_minor)||
   !Number.isFinite(Date.parse(r.simulated_at))||Date.parse(r.simulated_at)<Date.parse(filters.period_start)||Date.parse(r.simulated_at)>=Date.parse(filters.period_end)||
   filters.country_filter&&r.country!==filters.country_filter||filters.currency_filter&&r.currency!==filters.currency_filter)invalid()
  return {reference:r.reference,simulated_at:r.simulated_at,country:r.country,currency:r.currency,state:r.state,...Object.fromEntries(rowKeys.map(k=>[k,r[k]]))}
 })
 return {scope,total_count:raw.total_count,totals,entries,state_at:raw.state_at,filters}
}

const csvCell=v=>{
 let s=String(v??'')
 if(/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(s))s="'"+s
 return '"'+s.replaceAll('"','""')+'"'
}
export function financeCsv(report){
 const header=['simulation','périmètre','référence','date_UTC','pays','devise','état','montant_du_reçu_ou_solde_simulé_unité_mineure','commission_brute_unité_mineure','part_prestataire_unité_mineure','montant_tenté_unité_mineure','remboursé_unité_mineure','frais_PSP','TVA','net_plateforme']
 const lines=report.entries.map(r=>['OUI',report.scope,r.reference,new Date(r.simulated_at).toISOString(),r.country,r.currency,states[r.state],
 r.total_minor,r.gross_commission_minor,r.provider_minor,r.attempted_minor??'Non couvert',r.refunded_minor??'Non couvert','Non déterminé','Non déterminé','Non déterminé'])
 return '\uFEFF'+[header,...lines].map(row=>row.map(csvCell).join(';')).join('\r\n')+'\r\n'
}

function downloadCsv(csv,kind){
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
 const a=document.createElement('a')
 a.href=url;a.download=kind==='movements'?'sokile-trust-mouvements-PSP-SIMULATION-page.csv':'sokile-trust-rapprochement-SIMULATION-page.csv';a.click()
 setTimeout(()=>URL.revokeObjectURL(url),1000)
}

export function financePanel({root,body,open,add,action,status,api,back,download=downloadCsv,clock=()=>new Date()}){
 async function show(kind='receipts'){
  const movements=kind==='movements'
  open(movements?'Journal PSP simulé':'Rapprochement financier')
  const box=add(body,'section','','finance-panel')
  const current=()=>body.contains(box)&&root.querySelector('dialog').open
  action(box,'‹ Mon espace',back,'back')
  action(box,movements?'‹ Anciens reçus fictifs':'Voir les mouvements PSP fictifs',()=>show(movements?'receipts':'movements'),'back')
  add(box,'p',movements?'Journal synthétique distinct des anciens reçus et des missions. Ne pas additionner ces résultats.':api?'Administration privée · Reçus fictifs uniquement':'Démonstration · Scénarios fictifs indépendants des missions saisies','hint')
  add(box,'p','Aucun débit ni virement. Frais PSP, TVA éventuelle et net plateforme non déterminés.','hint')
  const inputs=add(box,'div','','pair')
  const now=clock()
  function date(labelText,value){
   const label=add(inputs,'label',labelText),input=add(label,'input','')
   input.type='date';input.value=value;return input
  }
  const start=date('Du (UTC)',dayText(new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1))))
  const end=date('Au inclus (UTC)',dayText(now))
  function select(labelText,choices){
   const label=add(inputs,'label',labelText),select=add(label,'select','')
   add(select,'option','Tous').value=''
   for(const v of choices)add(select,'option',v).value=v
   return select
  }
  const country=select('Pays',countries),currency=select('Devise',units)
  const result=add(box,'div','','finance-results')
  let run=0
  const filter=(offset=0)=>financeFilters(start.value,end.value,country.value,currency.value,offset)
  function clear(){run++;result.replaceChildren();if(current())status.textContent='Appliquez les filtres.'}
  for(const el of [start,end,country,currency])el.onchange=clear
  async function load(offset=0,exportPage=false){
   const id=++run
   result.replaceChildren();status.textContent='Chargement…'
   try{
    const f=filter(offset)
    const raw=api?await api(f,movements?'movements':'finance'):movements?demoMovementReport(f,clock):demoFinanceReport(f,clock)
    if(!current()||id!==run)return
    const report=movements?movementReport(raw,f,!!api):financeReport(raw,f,!!api)
    status.textContent=''
    if(exportPage)download(movements?movementCsv(report):financeCsv(report),movements?'movements':'receipts')
    movements?renderMovements(report):render(report)
   }catch(err){
    if(current()&&id===run){result.replaceChildren();status.textContent=err.message}
   }
  }
  function line(parent,label,value){
   const row=add(parent,'div','','finance-line')
   add(row,'span',label);add(row,'b',value)
  }
  function renderMovements(report){
   add(result,'p','Variations sur la période UTC, pas des soldes ni des versements. Un remboursement indique un montant remboursé positif et des contrepassations négatives.','hint')
   add(result,'h3','Totaux des mouvements par devise')
   if(!report.total_count){add(result,'p','Aucun mouvement fictif sur cette période.','tile');return}
   for(const t of report.totals){
    const card=add(result,'div','','finance-card')
    add(card,'h4',t.currency+' · '+t.events+' mouvement'+(t.events!==1?'s':'')+' · '+t.failures+' échec'+(t.failures!==1?'s':''))
    for(const [key,label] of movementFields)line(card,label,formatMovement(t[key],t.currency))
   }
   const first=report.filters.page_offset+1,last=report.filters.page_offset+report.entries.length
   add(result,'h3','Mouvements · '+(report.entries.length?first+'–'+last:'0')+' / '+report.total_count)
   for(const r of report.entries){
    const row=add(result,'article','','finance-card finance-receipt')
    add(row,'h4',movementOperations[r.operation]+' · '+movementStates[r.state_after])
    add(row,'p',r.country+' · '+movementMethods[r.method]+' · '+new Date(r.occurred_at).toISOString()+(r.disputed_after?' · Litige ouvert':''),'hint')
    add(row,'small','Réf. synthétique '+r.reference,'hint')
    for(const [key,label] of movementFields)line(row,label,formatMovement(r[key],r.currency))
   }
   const nav=add(result,'div','','actions')
   if(report.filters.page_offset>0)action(nav,'‹ Précédent',()=>load(Math.max(0,report.filters.page_offset-report.filters.page_size)),'back')
   if(last<report.total_count)action(nav,'Suivant ›',()=>load(last),'back')
   if(report.entries.length)action(result,'Exporter les mouvements · CSV fictif',()=>load(report.filters.page_offset,true))
  }
  function render(report){
   add(result,'small','État au '+new Date(report.state_at).toLocaleString('fr-FR')+' · période de création, pas un arrêté comptable.')
   if(api)add(result,'p','Périmètre : anciens reçus simulés. Remboursements, échecs et rapprochement PSP complet non couverts.','hint')
   add(result,'h3','Totaux par devise')
   if(!report.total_count){add(result,'p','Aucun reçu fictif sur cette période.','tile');return}
   for(const t of report.totals){
    const card=add(result,'div','','finance-card')
    add(card,'h4',t.currency+' · '+t.receipts+' reçu'+(t.receipts!==1?'s':''))
    for(const [key,label] of [['total_minor',api?'Montant des reçus':'Montant après remboursement'],['gross_commission_minor','Commission brute'],['provider_minor','Part prestataire'],['split_total_minor','Répartition simulée'],['held_total_minor','En attente (dont litiges)'],['disputed_total_minor','Dont litiges'],...(!api?[['attempted_minor','Montant tenté'],['refunded_minor','Remboursé']]:[])])
     line(card,label,formatFinance(t[key],t.currency))
   }
   const first=report.filters.page_offset+1,last=report.filters.page_offset+report.entries.length
   add(result,'h3','Reçus · '+(report.entries.length?first+'–'+last:'0')+' / '+report.total_count)
   for(const r of report.entries){
    const row=add(result,'article','','finance-card finance-receipt')
    add(row,'h4',r.reference+' · '+states[r.state])
    add(row,'p',r.country+' · '+new Date(r.simulated_at).toLocaleDateString('fr-FR'),'hint')
    for(const [key,label] of [['total_minor',api?'Montant du reçu':'Montant après remboursement'],['gross_commission_minor','Commission brute'],['provider_minor','Part prestataire'],...(!api?[['attempted_minor','Montant tenté'],['refunded_minor','Remboursé']]:[])])
     line(row,label,formatFinance(r[key],r.currency))
   }
   const nav=add(result,'div','','actions')
   if(report.filters.page_offset>0)action(nav,'‹ Précédent',()=>load(Math.max(0,report.filters.page_offset-report.filters.page_size)),'back')
   if(last<report.total_count)action(nav,'Suivant ›',()=>load(last),'back')
   if(report.entries.length)action(result,'Exporter cette page · CSV fictif',()=>load(report.filters.page_offset,true))
  }
  action(box,'Appliquer les filtres',()=>load())
  // Put the filter button above the results.
  box.insertBefore(box.lastElementChild,result)
  await load()
 }
 return {show:()=>show('receipts')}
}
