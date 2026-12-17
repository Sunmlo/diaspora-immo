import React,{useEffect,useRef,useState} from 'react'
import {currentEndpoint,enablePhone,disablePhone,phoneSupport} from './trust-phone.mjs'
import {parsePrice,formatMoney} from './trust-money.mjs'
import './trust-opportunities.css'

function Phone({rpc}){
 const [on,setOn]=useState(false)
 const [busy,setBusy]=useState(true)
 const [message,setMessage]=useState('')
 const support=phoneSupport()
 useEffect(()=>{
  let active=true
  currentEndpoint().then(async addr=>{
   if(!active||!addr)return
   const enabled=await rpc('phone',{op:'status',addr})
   if(!active)return
   if(enabled)setOn(true)
   else await disablePhone(async()=>true)
  }).catch(()=>{if(active)setMessage('Impossible de vérifier les alertes sur cet appareil.')})
    .finally(()=>{if(active)setBusy(false)})
  return ()=>{active=false}
 },[rpc])
 async function toggle(){
  if(busy)return
  setBusy(true);setMessage('')
  try{
   if(on)await disablePhone(addr=>rpc('phone',{op:'disable',addr}))
   else await enablePhone(addr=>rpc('phone',{op:'enable',addr}))
   setOn(!on)
   setMessage(on?'Alertes désactivées sur cet appareil.':'Alertes activées sur cet appareil.')
  }catch(e){setMessage(e.message)}
  finally{setBusy(false)}
 }
 return <div className="sto-phone">
  {support==='ios-install'?<p>Sur iPhone ou iPad, ouvrez ce lien dans Safari. Touchez « Partager », puis « Sur l’écran d’accueil ». Ouvrez Sokilé Trust depuis son icône pour activer les alertes.</p>:
   support==='unsupported'&&!on?<p>Les notifications ne sont pas disponibles sur ce navigateur. Vos demandes apparaîtront ici.</p>:<>
    {support==='denied'&&<p>Les notifications sont bloquées. Autorisez-les dans les réglages pour recevoir les alertes.</p>}
    {(support!=='denied'||on)&&<button type="button" className={on?'stp-secondary':'stp-primary'} disabled={busy} onClick={toggle}>
     {on?'Désactiver les alertes':'Activer les alertes sur cet appareil'}
    </button>}
    {!on&&support==='supported'&&<small>Facultatif. L’alerte masque les informations du client.</small>}
   </>}
  {message&&<p role="status">{message}</p>}
 </div>
}

function budget(price){
 const money=parsePrice(price)
 return money?formatMoney(money.total,money.unit)+' par intervention':'Budget à convenir'
}
export function TrustOpportunities({rpc,profile}){
 const [items,setItems]=useState(null)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const [busy,setBusy]=useState(false)
 const [selected,select]=useState(null)
 const [confirm,ask]=useState(null)
 const [opened,open]=useState(()=>new URLSearchParams(location.search).get('missions')==='1')
 const box=useRef(null),active=useRef(false),serial=useRef(0),working=useRef(false)
 const unseen=items?.filter(x=>!x.seen&&!x.applied).length||0
 async function request(op='list',target=null,silent=false){
  if(working.current)return
  const n=++serial.current
  if(!silent){working.current=true;setBusy(true);setNotice('')}
  try{
   const next=await rpc('opportunities',{op,target})
   if(!active.current||n!==serial.current)return
   if(!Array.isArray(next))throw Error()
   setItems(next);setError('')
   if(op==='apply'){
    if(!next.some(x=>x.id===target&&x.applied))throw Error()
    ask(null);setNotice('Candidature envoyée au client.')
   }
  }catch{
   if(active.current&&n===serial.current)setError(op==='list'?'Actualisation impossible. Réessayez.':
    'Cette demande a pu changer. Actualisez la liste avant de réessayer.')
  }finally{
   if(!silent&&active.current){working.current=false;setBusy(false)}
  }
 }
 useEffect(()=>{
  active.current=true
  const refresh=()=>{if(!document.hidden)request('list',null,true)}
  refresh()
  const timer=setInterval(refresh,60000)
  document.addEventListener('visibilitychange',refresh)
  window.addEventListener('focus',refresh)
  if(new URLSearchParams(location.search).get('missions')==='1')box.current?.scrollIntoView({block:'start'})
  return ()=>{active.current=false;serial.current++;clearInterval(timer);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('focus',refresh)}
 },[rpc])
 return <section className="sto-panel" ref={box} aria-label="Demandes correspondant à mon profil">
  <button type="button" aria-expanded={opened} className="sto-toggle" onClick={()=>open(!opened)}>
   <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
     <path d="M5 10a7 7 0 1114 0c0 3 1 5 2 7H3c1-2 2-4 2-7M10 20a2 2 0 004 0"/>
   </svg>
   <span>Mes alertes</span>
   <span aria-live="polite" className={unseen?'sto-number':'sto-count'}>{unseen?unseen+(unseen===1?' nouvelle':' nouvelles'):items?.length?items.length+' au total':''}</span>
   <span aria-hidden="true">{opened?'−':'+'}</span>
  </button>
  <small>{profile.sector} · {profile.city}, {profile.country}</small>
  <Phone rpc={rpc}/>
  {opened&&<div className="sto-list">
   <div className="stp-meta"><b>Demandes reçues</b><button type="button" className="stp-photo-link" disabled={busy} onClick={()=>request()}>Actualiser</button></div>
   {error&&<p role="alert" className="stp-error">{error}</p>}
   {notice&&<p role="status" className="stp-notice">{notice}</p>}
   {!error&&!items&&<small>Chargement…</small>}
   {items?.length===0&&<p>Aucune demande pour le moment. Les nouvelles missions correspondant à votre activité et à votre ville apparaîtront ici.</p>}
   {items?.map(item=><article key={item.id}>
    <small>{item.applied?'Candidature envoyée':item.seen?'Consultée':'Nouvelle demande'} · {new Date(item.created_at).toLocaleDateString('fr-FR')}</small>
    <h3>{item.required_skill||item.sector} · {item.city}</h3>
    <p>{item.frequency} · {budget(item.price)}</p>
    <button type="button" className="stp-photo-link" disabled={busy} aria-expanded={selected===item.id}
     onClick={()=>{ask(null);select(selected===item.id?null:item.id);if(!item.seen)request('read',item.id)}}>
     {selected===item.id?'Fermer le détail':'Voir la demande'}
    </button>
    {selected===item.id&&<>
     <p className="sto-description">{item.details}</p>
     {!item.accepting?<b>Demande clôturée</b>:!item.applied&&(confirm!==item.id?
      <button type="button" className="stp-primary" disabled={busy||!!error} onClick={()=>ask(item.id)}>Postuler</button>:
      <div className="sto-confirm">
       <b>Envoyer ma candidature ?</b>
       <p>Le client recevra votre nom professionnel, votre statut, votre ville, vos compétences, vos services, vos conditions et votre tarif. Votre photo, votre e-mail et les champs du représentant restent privés.</p>
       <div className="stp-actions">
        <button type="button" className="stp-secondary" disabled={busy} onClick={()=>ask(null)}>Annuler</button>
        <button type="button" className="stp-primary" disabled={busy||!!error} onClick={()=>request('apply',item.id)}>Confirmer ma candidature</button>
       </div>
      </div>)}
    </>}
   </article>)}
  </div>}
 </section>
}
