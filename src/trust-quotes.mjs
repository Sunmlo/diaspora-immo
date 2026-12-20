import {estimate,formatMoney,localUnit,parsePrice,isCfa,labels} from './trust-money.mjs'

const currencies=country=>[localUnit(country),'EUR','CAD','GBP','USD','CHF'].filter(Boolean)
export function quotes({root,body,open,add,action,status,api,money,match,demoChanged}){
 const demo=new Map()
 const drafts=new Map()
 const pending=new Set()
 const keyOf=(r,a)=>JSON.stringify(r.kind==='mission'?[r.id,a.id]:[a.id,r.id])
 function example(r,a){
  const job=r.kind==='mission'?r:a
  const service=r.kind==='mission'?a:r
  const key=keyOf(r,a)
  if(!demo.has(key)){
   const price=parsePrice(service.price)
   demo.set(key,{version:price?1:0,total:price?.total,unit:price?.unit,
    scope:'Une intervention : contrôle des installations et compte rendu.',acceptedAt:a.phase&&a.phase!=='pending'?new Date().toISOString():null})
  }
  return demo.get(key)
 }
 function accepted(r,a){
  const q=example(r,a)
  return q.acceptedAt?{...q,fee:Math.round(q.total/5),net:q.total-Math.round(q.total/5)}:null
 }
 async function manage(r,a,pro,back=()=>{},edit=false){
  const job=r.kind==='mission'?r:a
  const service=r.kind==='mission'?a:r
  const key=keyOf(r,a)
  const draftKey=key+':'+pro
  const country=r.country
  open('Devis de la mission')
  const pane=add(body,'section','','tile')
  const active=()=>body.contains(pane)&&root.querySelector('dialog').open
  const title=root.querySelector('#title')
  title.tabIndex=-1;title.focus({preventScroll:true})
  root.querySelector('.tag').textContent=api?'Devis privé':'Démo · Aucun engagement'
  action(pane,'‹ Retour',back,'back')
  add(pane,'p',job.city+' · '+job.frequency,'hint')
  async function get(op,fields={}){
   if(api)return api({op,job:job.id,svc:service.id,...fields},'quotes')
   const current=example(r,a)
   if(op==='offer'){
    if(!pro||current.acceptedAt||fields.expected_version!==current.version)throw Error('Devis modifié.')
    Object.assign(current,{version:current.version+1,total:fields.amount_minor,unit:fields.unit,scope:fields.description})
    demoChanged?.(r,a,pro,'offer')
   }else if(op==='accept'){
    if(pro||!a.shortlisted||current.acceptedAt||fields.expected_version!==current.version)throw Error('Devis modifié.')
    current.acceptedAt=new Date().toISOString()
    await match(r,'assign',a.id)
    demoChanged?.(r,a,pro,'accept')
   }
   return {...current,phase:a.phase||'pending',shortlisted:a.shortlisted}
  }
  status.textContent='Chargement…'
  try{
   const data=await get('view')
   if(!active())return
   if(!data||!Number.isInteger(data.version))throw Error()
   status.textContent=''
   const accepted=Boolean(data.acceptedAt)
   const writable=pro&&data.phase==='pending'&&!accepted
   if(data.version){
    add(pane,'b',accepted?'Devis accepté · Version '+data.version:'Devis proposé · Version '+data.version)
    add(pane,'p',data.scope)
    money.selector(pane)
    const detail=add(pane,'div','','quote')
    const fee=Math.round(data.total/5)
    money.quote(detail,data.unit,country,{total:data.total,fee,net:data.total-fee},pro)
    add(pane,'small','Montant pour une intervention. Commission simulée, hors frais et fiscalité. Les visites récurrentes ne sont pas facturées automatiquement.')
   }else add(pane,'p','Aucun devis proposé. Le tarif du profil est indicatif, pas un montant accepté.')
   if(accepted){
    drafts.delete(draftKey)
    add(pane,'p','Montant accepté, verrouillé pour le règlement simulé. Aucun débit ni engagement réel.','context')
    return
   }
   if(!writable){
    if(!pro&&data.version&&data.phase==='pending'){
     if(!data.shortlisted)add(pane,'p','Présélectionnez ce prestataire avant de confier la mission.','hint')
     else action(pane,'Accepter le devis et confier la mission',()=>{
      if(!active())return
      if(pane.querySelector('.quote-confirm'))return
      const confirm=add(pane,'div','','quote quote-confirm')
      add(confirm,'b','Confirmer le devis de '+formatMoney(data.total,data.unit)+' ?')
      add(confirm,'p','Une intervention · Aucun paiement réel. Une modification du devis nécessitera une nouvelle confirmation.')
      action(confirm,'Confirmer sans payer',async()=>{
       if(pending.has(key))return
       pending.add(key)
       try{
        await get('accept',{expected_version:data.version})
        if(active())await back()
       }catch{if(active())status.textContent='Devis non confirmé. Il a peut-être changé : fermez puis rouvrez le devis.'}
       finally{pending.delete(key)}
      })
      action(confirm,'Annuler',()=>manage(r,a,pro,back),'back')
     })
    }
    return
   }
   if(!edit){
    action(pane,data.version?'Modifier mon devis':'Proposer un devis',()=>manage(r,a,pro,back,true))
    return
   }
   const proposed=parsePrice(service.price)
   const draft=drafts.get(draftKey)
   const initial=draft?.version===data.version?draft:
    {version:data.version,unit:data.unit||proposed?.unit||localUnit(country)||'EUR',
     price:data.version?String(data.total/(isCfa(data.unit)?1:100)):proposed?String(proposed.total/proposed.scale):'',
     description:data.scope||''}
   const form=add(pane,'form','')
   const labelUnit=add(form,'label','Devise du devis')
   const unit=add(labelUnit,'select','')
   unit.name='quote_unit'
   for(const code of currencies(country))add(unit,'option',code+' · '+labels[code]).value=code
   unit.value=currencies(country).includes(initial.unit)?initial.unit:localUnit(country)||'EUR'
   const labelAmount=add(form,'label','Montant client pour une intervention')
   const amount=add(labelAmount,'input','')
   amount.name='quote_amount';amount.required=true;amount.maxLength=18
   amount.value=unit.value===initial.unit?initial.price:''
   const labelScope=add(form,'label','Ce que comprend le devis')
   const scope=add(labelScope,'textarea','')
   scope.name='quote_scope';scope.required=true;scope.minLength=10;scope.maxLength=800;scope.rows=3;scope.value=initial.description
   add(form,'small','Décrivez les tâches et frais inclus, sans adresse précise ni coordonnées. Si la devise change, ressaisissez le montant.')
   const breakdown=add(form,'div','','quote')
   breakdown.setAttribute('aria-live','polite')
   const remember=()=>drafts.set(draftKey,{version:data.version,unit:unit.value,price:amount.value,description:scope.value})
   function draw(){
    amount.inputMode=isCfa(unit.value)?'numeric':'decimal'
    const est=estimate(amount.value,unit.value)
    if(est)money.quote(breakdown,unit.value,country,est,true)
    else breakdown.textContent='Indiquez un montant valide dans la devise choisie.'
    return est
   }
   form.oninput=()=>{remember();draw()}
   unit.onchange=()=>{amount.value='';remember();draw()}
   draw()
   action(form,'Transmettre le devis',async()=>{
    if(pending.has(key))return
    const est=draw(),description=scope.value.trim()
    if(!est){status.textContent='Montant invalide.';amount.focus();return}
    if(description.length<10||description.length>800){status.textContent='Description de 10 à 800 caractères.';scope.focus();return}
    remember()
    pending.add(key)
    unit.disabled=amount.disabled=scope.disabled=true
    try{
     await get('offer',{expected_version:data.version,amount_minor:est.total,unit:unit.value,description})
     drafts.delete(draftKey)
     if(active())await manage(r,a,pro,back)
    }catch{if(active())status.textContent='Devis non transmis. Vérifiez la version actuelle avant de réessayer.'}
    finally{pending.delete(key);unit.disabled=amount.disabled=scope.disabled=false}
   })
   form.onsubmit=e=>e.preventDefault()
  }catch{if(active())status.textContent='Devis indisponible. Rouvrez la candidature.'}
 }
 return {manage,accepted}
}
