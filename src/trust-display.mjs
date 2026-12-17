import {convert, formatMoney, isCfa, labels, localUnit, parsePrice, preferredUnit, snapshot, units, validRates} from './trust-money.mjs'

const key='sokile.trust.display.v1'
const today=()=>Date.now()
export function currencyDisplay(root,add){
 let display=preferredUnit(navigator.language)
 try{
  const saved=localStorage.getItem(key)
  if(units.includes(saved))display=saved
 }catch{}
 let rates=snapshot
 const offline=location.protocol==='file:'
 let stopped=false
 const ctl=new AbortController()
 const selector=(parent,caption='Afficher en')=>{
  const label=add(parent,'label','','fx-selector')
  add(label,'span',caption)
  const select=add(label,'select','','fx-unit')
  for(const code of units)add(select,'option',code+' · '+labels[code]).value=code
  select.value=display
  select.onchange=()=>{
   if(!units.includes(select.value))return
   display=select.value
   try{localStorage.setItem(key,display)}catch{}
   refresh()
  }
 }
 function description(src,dest){
  const fixed=[src,dest].every(code=>isCfa(code)||code==='EUR')
  if(fixed)return 'Estimation · 1 € = 655,957 FCFA'
  const date=rates.date.split('-').reverse().join('/')
  return (offline?'Exemple':'Estimation')+' · BCE du '+date+(validRates(rates,today())?'':' · Taux ancien')
 }
 function alternate(src,country){
  const local=localUnit(country)
  if(display!==src)return display
  return local&&local!==src?local:null
 }
 function paint(node){
  const {src,country,style}=node.dataset
  const to=style==='local'?localUnit(country):alternate(src,country)
  node.replaceChildren()
  node.hidden=!to||src===to||style==='local'&&(display===src||display===to)
  if(node.hidden)return
  const floating=[src,to].some(code=>code!=='EUR'&&!isCfa(code))
  if(floating&&!offline&&!validRates(rates)){
   node.textContent='Conversion en '+to+' indisponible'
   return
  }
  const lines=JSON.parse(node.dataset.amounts)
  for(const [name,value] of lines){
   const n=convert(value,src,to,rates)
   if(n==null)continue
   const text=n<1&&value>0?'< '+formatMoney(1,to):'≈ '+formatMoney(n,to)
   const row=add(node,'div','','fx-line')
   if(name)add(row,'span',name)
   add(row,'b',text)
  }
  add(node,'span',description(src,to),'fx-source')
 }
 function refresh(){
  if(stopped)return
  root.querySelectorAll('.fx-unit').forEach(el=>{el.value=display})
  root.querySelectorAll('.fx-output').forEach(paint)
 }
 function output(parent,src,country,amounts,style='alt'){
  const node=add(parent,'div','','fx-output')
  Object.assign(node.dataset,{src,country,style,amounts:JSON.stringify(amounts)})
  paint(node)
 }
 function price(parent,raw,country,caption='par intervention'){
  const p=parsePrice(raw)
  if(!p){add(parent,'p','Tarif à préciser');return}
  const group=add(parent,'div','','fx-price')
  add(group,'strong',formatMoney(p.total,p.unit))
  if(caption)add(group,'span',' '+caption)
  output(group,p.unit,country,[['',p.total]])
 }
 function quote(parent,unit,country,data,pro=false){
  parent.replaceChildren()
  const amounts=[['Prix client',data.total],['Commission · 20 %',data.fee],[pro?'Votre part':'Part du prestataire',data.net]]
  for(const [name,value] of amounts){
   const row=add(parent,'div','','row')
   add(row,'span',name)
   add(row,'b',formatMoney(value,unit))
  }
  const box=add(parent,'section','','fx-breakdown')
  output(box,unit,country,[['Prix client',data.total],[pro?'Votre part':'Part du prestataire',data.net]])
  if(!isCfa(unit)){
   output(box,unit,country,[['Sur place',data.total]],'local')
  }
 }
 let fetching=false
 async function update(){
  if(offline||location.protocol!=='https:'||stopped||fetching||document.hidden)return
  fetching=true
  try{
   const res=await fetch('/api/trust-rates',{credentials:'omit',signal:ctl.signal,referrerPolicy:'no-referrer'})
   if(!res.ok)return
   const data=await res.json()
   if(validRates(data)&&data.date>=rates.date)rates=data
  }catch{/* The dated, bundled ECB reference is only used while fresh. */}
  finally{fetching=false;refresh()}
 }
 update()
 const timer=offline?null:setInterval(update,3*60*60*1000)
 return {selector,price,quote,preferred:()=>display,stop(){
  stopped=true
  ctl.abort()
  if(timer)clearInterval(timer)
 }}
}
