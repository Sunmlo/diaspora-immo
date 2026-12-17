export function checks(ctx){
 const {root,body,open,add,action,status,api,back}=ctx
 const topics={identity:'Identité',training:'Formation',exercise:'Exercice pratique'}
 const stages={pending:'En attente',returned:'À compléter',approved:'Validé en pilote',revoked:'Validation retirée'}
 const mock=new Map()
 const drafts=new Map()
 let sequence=0
 const titleFor=service=>[service.profile?.alias,service.sector,service.city].filter(Boolean).join(' · ')
 const active=(container)=>body.contains(container)&&root.querySelector('dialog')?.open
 const points=(evidence,n)=>Number(n)+(evidence.zone==='B'?2:0)+(evidence.evidence==='B'?2:0)
 const eligible=(evidence,n)=>evidence.zone==='B'&&evidence.evidence==='B'&&points(evidence,n)>=8

 async function run(operation,service,area,payload){
  const svc=service?.id
  if(api)return api({operation,svc,area,payload},'checks')
  const rows=Array.from(mock.values())
  if(operation==='mine')return rows.filter(row=>row.svc===svc)
  if(operation==='badge')return rows.filter(row=>row.svc===svc&&row.stage==='approved').map(row=>row.area)
  if(operation==='queue')return rows.filter(row=>['pending','approved'].includes(row.stage))
  const key=JSON.stringify([svc,area])
  if(operation==='submit'){
   mock.set(key,{svc,area,id:++sequence,stage:'pending',data:payload,sector:service.sector,city:service.city,alias:service.profile?.alias})
  }else if(operation==='decide'){
   const row=mock.get(key)
   if(row?.id!==payload.id)throw Error('Le dossier a changé. Rouvrez la liste.')
   row.stage=payload.decision
   row.note=payload.note
   if(area==='exercise'&&row.stage!=='revoked')row.score=points(row.data,payload.points)
  }
 }

 function start(title,go){
  open(title)
  const tag=root.querySelector('.tag')
  if(tag)tag.textContent=api?'Contrôle pilote':'Simulation · Données fictives'
  const box=add(body,'section','')
  action(box,'‹ Retour',go,'back')
  return box
 }
 function field(box,label,name,max,initial='',multi=false){
  const input=add(add(box,'label',label),multi?'textarea':'input','')
  input.name=name
  input.maxLength=max
  input.required=true
  input.value=initial
  if(multi)input.rows=4
  return input
 }
 function select(box,label,items,initial=''){
  const input=add(add(box,'label',label),'select','')
  add(input,'option','Choisir').value=''
  for(const [key,text] of items)add(input,'option',text).value=key
  input.value=initial
  return input
 }
 const scenario=sector=>sector==='Agriculture'?
  'À 9 h, les goutteurs fonctionnent sur la rangée A. Le sol de la rangée B est sec. Vous ne pouvez pas tester la vanne. Signalez au client la zone à vérifier.':
  'Le client attend 12 colis sur chaque quai. À 9 h, vous en voyez 12 sur le quai A et 9 sur le quai B. Le camion n’est pas encore vide. Signalez la zone à vérifier.'
 async function manage(service){
  const box=start('Mes vérifications',back)
  add(box,'b',titleFor(service))
  add(box,'p','Essai privé. Utilisez des exemples fictifs, sans pièce d’identité ni numéro personnel.','hint')
  const rows=await run('mine',service)
  if(!active(box))return
  for(const [area,name] of Object.entries(topics)){
   const row=rows.find(x=>x.area===area)
   const card=add(box,'article','','tile')
   add(card,'b',name)
   add(card,'p',stages[row?.stage]||'À faire')
   if(row?.score!=null)add(card,'p','Note de l’exercice · '+row.score+'/10')
   if(row?.note)add(card,'small',row.note)
   if(!row||['returned','revoked'].includes(row.stage)){
    action(card,row?'Reprendre':area==='identity'?'Demander un contrôle':'Commencer',()=>submit(service,area,row?.data),'back')
   }
  }
  if(!api)action(box,'Tester la revue du dossier',()=>admin(()=>manage(service)),'back')
 }

 function submit(service,area,prev={}){
  const box=start(topics[area],()=>manage(service))
  const saved=drafts.get(service.id)||prev
  let read
  if(area==='identity'){
   add(box,'p','Une demande de contrôle sera associée à votre profil. Aucun document ni donnée biométrique ne sera collecté. La vérification officielle reste à effectuer.')
   read=()=>({request:true})
  }else if(area==='training'){
   add(box,'p','Référence fictive de formation ou de stage. Seule l’équipe de contrôle peut la consulter avec vous.','hint')
   const title=field(box,'Intitulé de la formation ou du stage','title',120,prev.title)
   const inst=field(box,'Établissement ou organisme','institution',100,prev.institution)
   const year=field(box,'Année','year',4,prev.year)
   year.inputMode='numeric'
   read=()=>{
    const value={title:title.value.trim(),institution:inst.value.trim(),year:year.value.trim()}
    if(value.title.length<2||value.institution.length<2||!/^\d{4}$/.test(value.year)||+value.year<1900||+value.year>new Date().getFullYear())
     throw Error('Précisez la formation, l’organisme et une année valide.')
    return value
   }
  }else{
   const agri=service.sector==='Agriculture'
   add(box,'p',scenario(service.sector),'quote')
   const file=select(box,'Quelle observation joindre ?',[['A',agri?'A · Goutteurs en marche':'A · 12 colis'],['B',agri?'B · Sol sec':'B · 9 colis']],saved.evidence)
   const zone=select(box,'Zone à signaler',[['B',agri?'Rangée B':'Quai B'],['A',agri?'Rangée A':'Quai A']],saved.zone)
   const response=field(box,'En trois phrases, indiquez le constat, le doute et la suite proposée.','response',900,saved.response,true)
   add(box,'small','60 à 900 caractères. Brouillon conservé tant que cette page reste ouverte.')
   const values=()=>({evidence:file.value,zone:zone.value,response:response.value.trim()})
   box.oninput=()=>drafts.set(service.id,values())
   read=()=>{
    const result=values()
    if(!result.evidence||!result.zone||result.response.length<60)throw Error('Choisissez les deux éléments et rédigez au moins 60 caractères.')
    return result
   }
  }
  action(box,api?'Transmettre au contrôle':'Simuler le dépôt',async()=>{
   await run('submit',service,area,read())
   if(area==='exercise')drafts.delete(service.id)
   if(active(box))await manage(service)
  })
 }

 async function admin(go=back){
  const box=start('Contrôles prestataires',go)
  const rows=await run('queue')
  if(!active(box))return
  if(!rows.length)add(box,'p','Aucun dossier à traiter.','context')
  for(const row of rows){
   const el=add(box,'article','','tile')
   add(el,'b',[row.alias,row.sector,row.city].filter(Boolean).join(' · '))
   add(el,'p',topics[row.area]+' · '+stages[row.stage])
   action(el,'Examiner',()=>inspect(row,()=>admin(go)),'back')
  }
 }
 function inspect(row,list){
  const box=start(topics[row.area],list)
  const revoke=row.stage==='approved', data=row.data
  add(box,'p',[row.alias,row.sector,row.city].filter(Boolean).join(' · '),'context')
  let check,mark
  if(row.area==='exercise'){
   add(box,'p',scenario(row.sector),'quote')
   add(box,'p','Observation '+data.evidence+' · zone '+data.zone)
   add(box,'p',data.response,'tile')
   if(!revoke){
    add(box,'small','Constat et limites sur 3, vérification proposée sur 2, clarté sur 1. Les deux choix justes ajoutent 4 points. Validation à 8/10 avec les deux choix justes.')
    mark=select(box,'Note du rapport',Array.from({length:7},(_,i)=>[String(i),i+' / 6']))
    const score=add(box,'b','')
    mark.onchange=()=>{score.textContent=mark.value?points(data,mark.value)+' / 10':''}
   }
  }else{
   if(row.area==='training')add(box,'p',[data.title,data.institution,data.year].join(' · '),'tile')
   if(!revoke){
    add(box,'p','Aucune pièce jointe. Contrôle simulé uniquement. Ne saisissez aucune information personnelle.','hint')
    check=select(box,'Contrôle indépendant effectué en simulation ?',[['no','Non'],['yes','Oui']])
   }
  }
  const note=field(box,'Retour au prestataire','note',360,'',true)
  const decide=async decision=>{
   const value={id:row.id,decision,note:note.value.trim(),attested:check?.value==='yes',points:mark?.value}
   if(value.note.length<4)throw Error('Expliquez la décision en quelques mots.')
   if(mark&&!mark.value)throw Error('Renseignez la note du rapport.')
   if(decision==='approved'&&((mark&&!eligible(data,value.points))||(check&&!value.attested)))
    throw Error('Contrôle incomplet. Demandez une correction.')
   await run('decide',{id:row.svc},row.area,value)
   if(active(box))await list()
  }
  if(revoke)action(box,'Retirer la validation',()=>decide('revoked'))
  else{
   action(box,'Valider en pilote',()=>decide('approved'))
   action(box,'À compléter',()=>decide('returned'),'back')
  }
 }

 async function badge(el,serviceId){
  try{
   const approved=await run('badge',{id:serviceId})
   if(!approved.length||!el.isConnected)return
   const tag=add(el,'p','Pilote · '+approved.map(key=>topics[key]).join(' · ')+' · contrôle simulé','hint')
   el.querySelector('h3')?.after(tag)
  }catch{ /* Absence of a status never implies verification. */ }
 }
 return {manage,admin,badge}
}
