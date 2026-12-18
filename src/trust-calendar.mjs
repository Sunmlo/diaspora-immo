// Fixed local offsets of the twelve supported territories. All instants sent
// to the server are ISO UTC; viewer times use the device's own time zone.
const calendarDemos=new WeakMap()

export const fieldOffset=country=>['Bénin','Cameroun','Centrafrique','Congo','Gabon','Niger','Tchad'].includes(country)?3600000:0

export function demoReservations(root){
 return (calendarDemos.get(root)?.slots||[]).filter(s=>s.booking).map(s=>({...s}))
}

export function calendar(ctx){
  const {root,body,open,add,action,status,api,back}=ctx
  const hour=3600000
  const pad=n=>String(n).padStart(2,'0')
  const clock=n=>pad(Math.floor(n/60))+':'+pad(n%60)
  const offset=fieldOffset
  const fieldTime=(instant,shift)=>new Date(instant+shift).toISOString()
  const day=(instant,shift)=>fieldTime(instant,shift).slice(0,10)
  const duration=n=>({30:'30 min',60:'1 h',90:'1 h 30',120:'2 h'})[n]
  const display=(instant,shift)=>new Date(instant+shift).toLocaleString('fr-FR',{
    timeZone:'UTC',weekday:'short',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'
  })
  const errors={
    overlap:'Vous avez déjà un créneau à cette heure, sur cette activité ou une autre.',
    changed:'Ce créneau a changé. Vérifiez le planning actualisé.',
    invalid:'Choisissez une date et une heure futures, à l’heure ou à la demi-heure.'
  }
  if(!api&&!calendarDemos.has(root)){
    const tomorrow=Date.parse(day(Date.now()+24*hour,0)+'T00:00:00Z')
    calendarDemos.set(root,{counter:3,slots:[9,14,34].map((h,i)=>({
      svc:0,id:'slot'+i,starts:new Date(tomorrow+h*hour).toISOString(),minutes:i===1?90:60
    }))})
  }

  function simulate({op,svc,job,slot_id,starts,duration:mins,booking},place,phase){
    const store=calendarDemos.get(root)
    const future=store.slots.filter(s=>Date.parse(s.starts)>Date.now())
    if(op==='list'){
      // Return snapshots, not references, to make stale selections detectable.
      return future.filter(s=>s.svc===svc&&(job==null||s.job===job||s.job==null&&phase==='assigned'))
        .sort((a,b)=>a.starts.localeCompare(b.starts)).map(s=>({...s}))
    }
    if(op==='add'){
      const from=Date.parse(starts),to=from+mins*60000
      if(!(from>Date.now())||from%1800000!==0)return {error:'invalid'}
      if(store.slots.some(s=>s.svc===svc&&from<Date.parse(s.starts)+s.minutes*60000&&to>Date.parse(s.starts)))return {error:'overlap'}
      store.slots.push({svc,id:'slot'+store.counter++,starts,minutes:mins})
      return true
    }
    const s=future.find(x=>x.id===slot_id&&x.svc===svc)
    if(!s)return {error:'changed'}
    const mission=job??s.job
    if(op==='book'&&!s.booking&&job!=null&&phase==='assigned'){
      Object.assign(s,{job,booking:'demo'+store.counter++,city:place.city,sector:place.sector})
    }else if(op==='cancel'&&s.booking&&s.booking===booking&&(job==null||job===s.job)){
      if(job==null)store.slots=store.slots.filter(x=>x!==s)
      else Object.assign(s,{booking:null,job:null,city:null,sector:null})
    }else if(op==='remove'&&!s.booking&&job==null){
      store.slots=store.slots.filter(x=>x!==s)
    }else return {error:'changed'}
    if(op==='book'||op==='cancel'){
      const label=op==='book'?'Rendez-vous confirmé':'Rendez-vous annulé'
      ctx.appointment?.(mission,svc,job!=null,label+' · '+display(Date.parse(s.starts),offset(place.country))+' (heure locale) · '+s.minutes+' min')
    }
    return true
  }

  async function render(place,application,notice=''){
    const owner=application==null
    const svc=owner?place.id:application.id
    const job=owner?null:place.id
    const shift=offset(place.country)
    function title(value){
      open(value)
      root.querySelector('.tag').textContent=api?'Sokilé Trust · Agenda':'Agenda · Simulation'
    }
    title(owner?'Mes disponibilités':'Planifier une visite')
    const line=add(body,'div','','row')
    const returnToList=()=>render(place,application)
    action(line,'‹ Retour',back,'back')
    action(line,'Actualiser',returnToList,'back')
    const context=[!owner&&application.profile?.alias,place.city,place.country].filter(Boolean).join(' · ')
    add(body,'b',context)
    add(body,'p','Heure sur place · UTC'+(shift?'+1':'+0'),'hint')

    const call=(op,fields={})=>{
      const payload={op,svc,job,...fields}
      return api?api(payload,'calendar'):simulate(payload,place,application?.phase)
    }
    function describe(parent,s){
      const start=Date.parse(s.starts)
      const end=start+s.minutes*60000
      const endLabel=day(start,shift)===day(end,shift)?fieldTime(end,shift).slice(11,16):display(end,shift)
      add(parent,'p',display(start,shift)+' – '+endLabel)
      if(-new Date(start).getTimezoneOffset()*60000!==shift){
        add(parent,'p','Chez vous · '+new Date(start).toLocaleString('fr-FR',{
          weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'
        }),'hint')
      }
      if(owner&&s.booking)add(parent,'p',[s.sector,s.city].filter(Boolean).join(' · '))
    }
    async function mutate(parent,op,fields,success){
      const result=await call(op,fields)
      if(!body.contains(parent))return
      if(result?.error&&result.error!=='changed'){
        status.textContent=errors[result.error]||'Opération impossible.'
        return
      }
      await render(place,application,errors[result?.error]||success)
    }
    function confirm(s,op){
      const book=op==='book',remove=op==='remove'
      title(book?'Réserver ce créneau ?':remove?'Retirer cette disponibilité ?':'Annuler ce rendez-vous ?')
      add(body,'b',context)
      const box=add(body,'div','','tile')
      describe(box,s)
      add(body,'p',book?'Le rendez-vous sera inscrit dans la conversation. Aucun paiement.':
        remove?'Ce créneau ne sera plus proposé.':
        owner?'Le client verra l’annulation dans la conversation. Ce créneau sera retiré.':
        'Le créneau redeviendra disponible. Le prestataire verra l’annulation dans la conversation.','hint')
      action(body,book?'Confirmer le rendez-vous':remove?'Retirer le créneau':'Confirmer l’annulation',
        ()=>mutate(box,op,{slot_id:s.id,booking:s.booking||null},
          book?'Rendez-vous confirmé.':remove?'Créneau retiré.':'Rendez-vous annulé.'))
      action(body,'Retour',returnToList,'back')
    }
    if(owner){
      const fields=add(body,'div','','tile')
      const date=add(add(fields,'label','Jour sur place'),'input','')
      date.type='date'
      date.min=day(Date.now(),shift)
      date.value=day(Date.now()+24*hour,shift)
      const pair=add(fields,'div','','pair')
      const time=add(add(pair,'label','Début'),'select','')
      const length=add(add(pair,'label','Durée'),'select','')
      for(let m=0;m<1440;m+=30)add(time,'option',clock(m))
      time.value='09:00'
      for(const m of [30,60,90,120])add(length,'option',duration(m)).value=String(m)
      length.value='60'
      action(fields,'Ajouter un créneau',async()=>{
        const instant=Date.parse(date.value+'T'+time.value+':00Z')-shift
        if(!Number.isFinite(instant)||instant<=Date.now()){status.textContent=errors.invalid;return}
        await mutate(fields,'add',{starts:new Date(instant).toISOString(),duration:Number(length.value)},'Créneau ajouté.')
      })
    }
    if(notice)add(body,'p',notice,'context').setAttribute('role','status')
    const section=add(body,'div','Chargement…')
    try{
      const rows=await call('list')
      if(!body.contains(section))return
      section.replaceChildren()
      if(!rows.length){
        add(section,'p',owner?'Aucun créneau à venir.':'Aucun créneau à venir. Contactez le prestataire dans la messagerie.','tile')
      }
      for(const reserved of [true,false]){
        const items=rows.filter(s=>!!s.booking===reserved)
        if(!items.length)continue
        add(section,'p',reserved?'Rendez-vous confirmés':'Créneaux disponibles','context')
        for(const s of items){
          const box=add(section,'div','',reserved?'quote':'tile')
          describe(box,s)
          const operation=reserved?'cancel':owner?'remove':'book'
          action(box,reserved?'Annuler le rendez-vous':owner?'Retirer':'Choisir cet horaire',
            ()=>confirm(s,operation),operation==='book'?'btn':'back')
        }
      }
    }catch(error){
      if(body.contains(section))section.textContent=error.message||'Planning indisponible.'
    }
  }
  return {manage:service=>render(service,null),book:(mission,application)=>render(mission,application)}
}
