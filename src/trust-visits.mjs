import {demoReservations,fieldOffset} from './trust-calendar.mjs'

const day=86400000
export const recurring=frequency=>['Récurrente','Longue durée'].includes(frequency)
export const localMinute=(instant,country)=>new Date(instant+fieldOffset(country)).toISOString().slice(0,16)
export function instantOf(value,country){
 const t=Date.parse(value+':00Z')-fieldOffset(country)
 return Number.isFinite(t)&&localMinute(t,country)===value?t:NaN
}
function label(iso,country){
 const [date,time]=localMinute(Date.parse(iso),country).split('T')
 return date.split('-').reverse().join('/')+' à '+time
}
export function visitQueue(slots,notes,now){
 const recorded=new Set(notes.map(n=>n.booking).filter(Boolean))
 return slots.filter(s=>s.booking&&!recorded.has(s.booking)&&Date.parse(s.starts)<=now+day)
  .sort((a,b)=>Date.parse(a.starts)-Date.parse(b.starts))
}

export function visits({root,body,open,add,action,status,api,compress,photo,simulateMessage,missionFor}){
 const history=[],drafts=new Map()
 const owned=(entry,key)=>entry.job===key.job&&entry.svc===key.svc
 function demoQueue(){
  return visitQueue(demoReservations(root),history,Date.now()).filter(s=>{
   const m=missionFor(s)
   return m?.phase==='assigned'&&recurring(m.frequency)
  }).map(s=>({...s,pro:true,country:missionFor(s).country}))
 }
 async function reminders(host,back){
  try{
   const rows=api?await api({op:'reminders'},'visits'):demoQueue()
   if(!body.contains(host)||!rows.length)return
   add(host,'h3','Rappels de visite','hub-group')
   for(const row of rows){
    const past=Date.parse(row.starts)<=Date.now()
    const box=add(host,'div','','visit-reminder')
    add(box,'b',past?'Compte rendu attendu':'Dans les 24 heures')
    add(box,'p',row.sector+' · '+row.city+' · '+label(row.starts,row.country)+' (heure locale)')
    action(box,'Voir les visites',()=>show(row,back),'back')
   }
  }catch{if(body.contains(host))add(host,'p','Rappels indisponibles. Rouvrez votre espace pour réessayer.','hint')}
 }
 function demoList(pair){
   const notes=history.filter(n=>owned(n,pair)).sort((a,b)=>Date.parse(b.starts)-Date.parse(a.starts))
   const slots=demoReservations(root).filter(s=>owned(s,pair)&&!notes.some(n=>n.booking===s.booking))
    .sort((a,b)=>Date.parse(a.starts)-Date.parse(b.starts))
   return {phase:missionFor(pair)?.phase,notes,slots}
  }
 async function pending(pair){
  const data=api?await api({op:'list',...pair},'visits'):demoList(pair)
  return data.slots.length
 }
 async function show(key,back,notice=''){
  const {job,svc,pro,country,city,sector}=key
  const pair={job,svc}
  const call=(op,args={})=>api({op,...pair,...args},'visits')
  open('Mes visites')
  root.querySelector('.tag').textContent=(api?'':'Démo · ')+(pro?'Prestataire':'Client')
  const box=add(body,'section','','visits')
  box.setAttribute('aria-label','Visites de la mission')
  const active=()=>body.contains(box)&&root.querySelector('dialog').open
  const refresh=()=>show(key,back)
  const bar=add(box,'div','','row')
  action(bar,'‹ Retour',back,'back')
  action(bar,'Actualiser',refresh,'back')
  add(box,'b',sector+' · '+city+', '+country)
  add(box,'p','Heure sur place · '+(fieldOffset(country)?'UTC+1':'UTC'),'hint')
  if(notice)add(box,'p',notice,'visit-success').setAttribute('role','status')
  const title=root.querySelector('#title')
  title.tabIndex=-1
  title.focus({preventScroll:true})
  const data=api?await call('list'):demoList(pair)
  if(!active())return
  const writable=pro&&data.phase==='assigned'
  const {notes,slots}=data
  if(writable){
   action(box,drafts.has(draftKey())?'Reprendre ma visite':'Ajouter une visite',()=>edit())
   add(box,'p','Pour une visite sans rendez-vous. La mission reste ouverte.','hint')
  }
  if(slots.length)add(box,'h3','Rendez-vous','hub-group')
  for(const slot of slots){
   const el=add(box,'article','','visit-reminder')
   const delta=Date.parse(slot.starts)-Date.now()
   add(el,'b',delta<=0?'Compte rendu attendu':delta<=day?'Dans les 24 heures':'À venir')
   add(el,'p',label(slot.starts,country))
   if(writable&&delta<=0)action(el,drafts.has(draftKey(slot))?'Reprendre la saisie':'Documenter cette visite',()=>edit(slot),'back')
  }
  add(box,'h3','Historique ('+notes.length+')','hub-group')
  if(!notes.length)add(box,'p','Aucune visite documentée.','hint')
  for(const n of notes){
   const card=add(box,'article','','visit-note')
   const time=add(card,'time',label(n.starts,country))
   time.dateTime=n.starts
   add(card,'p',n.body)
   if(n.count)action(card,'Photos privées ('+n.count+')',async()=>{
    const pics=api?await call('photos',{visit_id:n.id}):n.photos
    if(!active())return
    for(const pic of pics)photo(card,pic).className='fullphoto'
    card.querySelector('button').remove()
   },'back')
  }
  function draftKey(slot){return JSON.stringify([job,svc,slot?.booking])}
  function edit(slot){
   const id=draftKey(slot)
   const draft=drafts.get(id)||{value:localMinute(Date.now(),country),text:'',photos:[]}
   open('Compte rendu de visite')
   const form=add(body,'section','','visits')
   const valid=()=>body.contains(form)&&root.querySelector('dialog').open
   action(form,'‹ Mes visites',refresh,'back')
   add(form,'b',city+', '+country+' · Heure sur place')
   let date
   if(slot){add(form,'p',label(slot.starts,country),'context');add(form,'p','Si le rendez-vous n’a pas eu lieu, indiquez-le et précisez la raison.','hint')}
   else{
    date=add(add(form,'label','Date et heure de la visite'),'input','')
    date.type='datetime-local'
    date.min=localMinute(Date.UTC(2000,0,1),country)
    date.max=localMinute(Date.now(),country)
    date.value=draft.value
    date.oninput=()=>{draft.value=date.value;drafts.set(id,draft)}
   }
   const input=add(add(form,'label','Observations et suite à donner'),'textarea','')
   input.rows=4
   input.maxLength=2000
   input.value=draft.text
   input.oninput=()=>{draft.text=input.value;drafts.set(id,draft)}
   const help=add(form,'p','20 caractères minimum. Brouillon conservé jusqu’au rechargement de la page.','hint')
   help.id='visit-help'
   input.setAttribute('aria-describedby',help.id)
   const strip=add(form,'div','','strip')
   function redraw(){
    strip.replaceChildren()
    draft.photos.forEach((v,i)=>{
     const frame=add(strip,'div','')
     photo(frame,v)
     action(frame,'Retirer',()=>{draft.photos.splice(i,1);redraw()},'back')
     frame.lastChild.setAttribute('aria-label','Retirer la photo '+(i+1))
    })
   }
   redraw()
   const upload=add(form,'input','')
   upload.type='file';upload.multiple=true;upload.accept='image/*';upload.hidden=true
   action(form,'Ajouter des photos privées (3 max.)',()=>upload.click(),'back')
   const picker=form.lastChild
   upload.onchange=async()=>{
    const files=[...upload.files];upload.value=''
    if(files.length+draft.photos.length>3){status.textContent='3 photos maximum.';return}
    picker.disabled=submit.disabled=true
    status.textContent='Préparation des photos…'
    try{
     const pics=await Promise.all(files.map(f=>compress(f)))
     if(!valid())return
     draft.photos.push(...pics);drafts.set(id,draft);redraw()
     status.textContent=''
    }catch{if(valid())status.textContent='Photo illisible ou supérieure à 20 Mo.'}
    finally{picker.disabled=submit.disabled=false}
   }
   action(form,'Transmettre la visite',async()=>{
    const t=slot?Date.parse(slot.starts):instantOf(draft.value,country)
    const note=draft.text.trim()
    function invalid(el,text){status.textContent=text;el.setAttribute('aria-invalid','true');el.focus()}
    date?.removeAttribute('aria-invalid')
    input.removeAttribute('aria-invalid')
    if(!Number.isFinite(t)||t>Date.now()||t<Date.UTC(2000,0,1))return invalid(date||input,'Indiquez une date passée, à l’heure locale.')
    if(!slot&&slots.some(s=>Date.parse(s.starts)===t))return invalid(date,'Ouvrez ce rendez-vous dans Mes visites.')
    if(notes.some(n=>Date.parse(n.starts)===t))return invalid(date||input,'Cette visite figure déjà dans l’historique.')
    if(note.length<20)return invalid(input,'Décrivez la visite en 20 caractères minimum.')
    const starts=new Date(t).toISOString()
    const booking=slot?.booking||null
    const pictures=[...draft.photos]
    const controls=form.querySelectorAll('button,input,textarea')
    controls.forEach(el=>el.disabled=true)
    try{
     if(api)await call('record',{booking,visited:slot?null:starts,note,pictures})
     else{
      if(missionFor(pair)?.phase!=='assigned')throw Error('Mission indisponible.')
      history.push({...pair,booking,starts,body:note,count:pictures.length,photos:pictures})
      simulateMessage(job,svc,false,'Visite du '+label(starts,country)+' · Compte rendu dans Mes visites.')
     }
     drafts.delete(id)
     if(valid())await show(key,back,'Visite transmise. La mission reste en cours.')
    }finally{controls.forEach(el=>el.disabled=false)}
   })
   const submit=form.lastChild
   action(form,'Effacer le brouillon',()=>{drafts.delete(id);return refresh()},'back')
   const focusTarget=date||input
   focusTarget.focus({preventScroll:true})
  }
 }
 return {show,reminders,pending}
}
