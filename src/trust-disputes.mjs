// The demo lives only for the lifetime of this mount. No browser storage.
const disputeDemos=new WeakMap()
const disputeReasons={
 delay:'Retard ou absence',quality:'Prestation ou rapport incomplet',
 price:'Tarif ou frais contestés',conduct:'Comportement inapproprié',other:'Autre difficulté'
}
const disputeDate=value=>new Date(value).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})

export function disputes(ctx){
 const {root,body,open,add,action,status,api,back}=ctx
 if(!api&&!disputeDemos.has(root))disputeDemos.set(root,[])
 const demo=disputeDemos.get(root)
 const reasons=disputeReasons
 const roles={client:'Client',provider:'Prestataire',mediator:'Médiation'}
 function pair(r,a){
  return r.kind==='service'?{job:a.id,svc:r.id}:{job:r.id,svc:a.id}
 }
 async function request(payload,session){
  if(api)return api(payload,'disputes')
  const {action:op,category,message,ticket}=payload
  const p=session?.pair
  const viewer=session?.role||'mediator'
  const cases=demo.filter(d=>d.job===p?.job&&d.svc===p?.svc)
  if(op==='active')return cases.some(d=>!d.resolved)
  if(op==='queue')return demo.filter(d=>!d.resolved).reverse()
  if(op==='list')return {cases,phase:session.phase}
  let dossier=demo.find(d=>d.id===ticket)
  const now=new Date().toISOString()
  if(op==='open'){
   if(cases.some(d=>!d.resolved))throw Error('Un dossier est déjà ouvert.')
   dossier={...p,id:'ESSAI-'+(demo.length+1),sector:session.sector,city:session.city,
    reason:category,created:now,entries:[]}
   demo.unshift(dossier)
  }
  if(!dossier)throw Error('Dossier introuvable.')
  if(op==='read')return {...dossier,viewer}
  if(dossier.resolved)throw Error('Dossier clôturé.')
  if(op==='resolve'){
   if(viewer!=='mediator'||payload.last_entry!==dossier.entries.at(-1)?.id)throw Error('Actualisez le dossier.')
   dossier.resolved=now
  }
  dossier.entries.push({id:String(dossier.entries.length+1),body:message,created:now,role:viewer,decision:op==='resolve'})
  return op==='open'?dossier.id:true
 }
 async function isOpen(r,a){
  return request({action:'active',...pair(r,a)},{pair:pair(r,a)})
 }
 function frame(title){
  open(title)
  const tag=root.querySelector('.tag')
  if(tag)tag.textContent=api?'Médiation privée':'Démo · Aucun envoi'
  const area=add(body,'section','','dispute')
  return area
 }
 function entryForm(el,label,min,cta,send){
  const area=add(add(el,'label',label),'textarea','')
  area.rows=3
  area.required=true
  area.minLength=min
  area.maxLength=1500
  area.placeholder=min===10?'Décrivez les faits et la solution souhaitée.':'Votre réponse…'
  add(el,'small','Visible par le client, le prestataire et la médiation. Ne joignez ni coordonnées ni données bancaires.')
  action(el,cta,async()=>{
   const value=area.value.trim()
   if(value.length<min){
    status.textContent=min===10?'Saisissez au moins 10 caractères.':'Précisez votre réponse.'
    area.focus()
    return
   }
   status.textContent=''
   await send(value)
  })
 }
 function showList(el,cases,session){
  for(const d of cases){
   const tile=add(el,'article','','tile')
   add(tile,'b',reasons[d.reason])
   if(!session)add(tile,'p',d.sector+' · '+d.city)
   add(tile,'p',(d.resolved?'Clôturé':'En cours')+' · '+disputeDate(d.created),'hint')
   action(tile,'Consulter le dossier',()=>read(d.id,session),'back')
  }
 }
 function submit(session){
  const el=frame('Signaler une difficulté')
  action(el,'Retour',session.menu,'back')
  const reason=add(add(el,'label','Motif'),'select','')
  add(reason,'option','Choisir un motif').value=''
  for(const [code,label] of Object.entries(reasons))add(reason,'option',label).value=code
  add(el,'p','La validation de la prestation sera suspendue pendant la médiation.','hint')
  entryForm(el,'Votre signalement',10,'Ouvrir le dossier',async message=>{
   if(!reason.value){status.textContent='Choisissez un motif.';reason.focus();return}
   const id=await request({action:'open',...session.pair,category:reason.value,message},session)
   if(body.contains(el))await read(id,session)
  })
 }
 function decision(d){
  const el=frame('Clôturer le dossier')
  action(el,'Retour',()=>read(d.id),'back')
  add(el,'p','La clôture rétablit la possibilité de valider la mission. Elle ne déclenche aucun paiement.')
  entryForm(el,'Solution retenue',10,'Confirmer la clôture',async message=>{
   try{
    await request({action:'resolve',ticket:d.id,last_entry:d.entries.at(-1).id,message})
   }catch{
    status.textContent='Clôture impossible. Revenez au dossier pour vérifier les dernières réponses.'
    return
   }
   if(body.contains(el))await read(d.id)
  })
 }
 async function read(id,session){
  const el=frame('Dossier de médiation')
  const menu=session?back:admin
  action(el,'‹ Retour',menu,'back')
  const d=await request({action:'read',ticket:id},session)
  if(!body.contains(el))return
  add(el,'b',reasons[d.reason])
  add(el,'p',d.sector+' · '+d.city+' · '+(d.resolved?'Clôturé':'En cours'),'hint')
  const entries=add(el,'section','','stream')
  entries.setAttribute('aria-label','Échanges du dossier')
  for(const e of d.entries){
   const bubble=add(entries,'article','',e.decision?'document':d.viewer===e.role?'sent':'received')
   add(bubble,'small',roles[e.role]+' · '+disputeDate(e.created))
   if(e.decision)add(bubble,'b','Solution retenue')
   add(bubble,'p',e.body)
  }
  entries.scrollTop=entries.scrollHeight
  if(d.resolved){
   add(el,'p','Dossier clôturé le '+disputeDate(d.resolved)+'.','hint')
   if(session)action(el,'Revenir à la mission',back)
   return
  }
  add(el,'small','Validation suspendue pendant la médiation.')
  entryForm(el,'Ajouter une précision',1,'Envoyer',async message=>{
   await request({action:'reply',ticket:id,message},session)
   if(body.contains(el))await read(id,session)
  })
  action(el,'Actualiser',()=>read(id,session),'back')
  if(d.viewer==='mediator')action(el,'Clôturer le dossier',()=>decision(d),'back')
  else if(!api)action(el,'Simuler la médiation',()=>read(id),'back')
 }
 async function manage(r,a,pro){
  const session={pair:pair(r,a),phase:a.phase,role:pro?'provider':'client',sector:r.sector,
   city:r.kind==='mission'?r.city:a.city,menu:()=>manage(r,a,pro)}
  const el=frame('Litiges')
  action(el,'‹ Retour à la mission',back,'back')
  const {phase,cases}=await request({action:'list',...session.pair},session)
  if(!body.contains(el))return
  add(el,'p',session.sector+' · '+session.city,'context')
  const current=cases.find(d=>!d.resolved)
  if(current)return read(current.id,session)
  if(!cases.length)add(el,'p','Aucun dossier pour cette prestation.','hint')
  if(['assigned','delivered'].includes(phase))action(el,'Signaler une difficulté',()=>submit(session))
  showList(el,cases,session)
 }
 async function admin(){
  const el=frame('Médiation')
  action(el,'‹ Retour',back,'back')
  const cases=await request({action:'queue'})
  if(!body.contains(el))return
  add(el,'p',cases.length>0?'Dossiers ouverts · '+cases.length:'Aucun dossier en attente.','context')
  showList(el,cases)
 }
 return {manage,admin,isOpen}
}
