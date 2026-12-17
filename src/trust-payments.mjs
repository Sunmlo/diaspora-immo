// Demonstration only. No provider SDK, financial account or payment credentials.
export function payments(ctx){
 const {root,body,open,add,action,status,api,back,estimate,isOpen}=ctx
 const demoReceipts=new Map()
 async function manage(r,a,pro){
  const job=r.kind==='mission'?r:a
  const service=r.kind==='mission'?a:r
  const key=JSON.stringify([job.id,service.id])
  open('Tarif et règlement')
  const pane=add(body,'section','','payment-demo')
  const active=()=>body.contains(pane)&&root.querySelector('dialog').open
  root.querySelector('.tag').textContent='Simulation · Aucun débit'
  async function get(op,quote){
   if(api)return api({op,job:job.id,svc:service.id,expected_minor:quote?.total,expected_unit:quote?.unit},'payments')
   const phase=a.phase
   if(!['assigned','delivered','done'].includes(phase))throw Error('La mission doit d’abord être attribuée.')
   const paused=isOpen?await isOpen(r,a,pro):false
   const parts=String(service.price||'').trim().match(/^([0-9][0-9 ,.\u00a0\u202f]*)\s+(EUR|XOF|XAF)$/)
   const unit=parts?.[2]
   const price=parts&&estimate(parts[1].replace(/\s/g,''),unit)
   if(!price)throw Error('Tarif indisponible.')
   if(op==='simulate'&&!demoReceipts.has(key)){
    if(pro||paused||quote.total!==price.total||quote.unit!==unit)throw Error('Actualisez le tarif de la mission.')
    demoReceipts.set(key,{reference:'ESSAI-'+String(demoReceipts.size+1).padStart(4,'0'),time:new Date().toISOString()})
   }
   const receipt=demoReceipts.get(key)
   return {...price,...receipt,unit,phase,simulation:true,paused,
    state:receipt?(phase==='done'?'split':'recorded'):'quote',canSimulate:!paused&&!pro&&!receipt}
  }
  function draw(data,confirm=false){
   if(!active())return
   if(!data?.simulation)throw Error('Simulation indisponible.')
   status.textContent=''
   const received=data.state!=='quote', split=data.state==='split'
   const scale=data.unit==='EUR'?100:1
   const fmt=minor=>(minor/scale).toLocaleString('fr-FR',{minimumFractionDigits:scale===100?2:0})+' '+(scale===100?'€':data.unit)
   pane.replaceChildren()
   root.querySelector('#title').textContent=received?'Reçu de simulation':confirm?'Confirmer la simulation ?':'Tarif de la prestation'
   action(pane,confirm?'‹ Modifier mon choix':'‹ Retour',()=>confirm?draw(data):back(r,a,pro),'back')
   add(pane,'b',r.sector+' · '+job.city)
   add(pane,'p',(service.profile?.alias||'Prestataire')+' · Une intervention','hint')
   const quote=add(pane,'div','','quote')
   for(const [name,value] of [['Prix client',data.total],['Commission · 20 %',data.fee],[pro?'Votre part':'Part du prestataire',data.net]]){
    const row=add(quote,'div','','row')
    row.style.flexWrap='wrap'
    add(row,'span',name)
    add(row,'b',fmt(value))
   }
   if(received){
    const receipt=add(pane,'div','','tile')
    add(receipt,'b',split?'Répartition simulée après validation':'Règlement simulé')
    add(receipt,'p',new Date(data.time).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'}))
    add(receipt,'small','Réf. '+data.reference)
   }
   if(data.paused)add(pane,'p','Simulation suspendue pendant le litige.','context')
   else if(received&&!split)add(pane,'p','Répartition après validation de la prestation par le client.','context')
   else if(!received&&pro)add(pane,'p','Le client peut simuler le règlement.','context')
   add(pane,'small','Essai uniquement. Aucun débit ni virement. Hors frais, change et fiscalité.')
   if(data.canSimulate&&!pro&&!data.paused&&!received){
    action(pane,confirm?'Confirmer sans payer':'Simuler le règlement',async()=>{
     if(!confirm)return draw(data,true)
     try{draw(await get('simulate',data))}
     catch{if(active())status.textContent='Simulation non confirmée. Rouvrez ce suivi pour vérifier le statut.'}
    })
   }
   root.querySelector('dialog').scrollTop=0
  }
  status.textContent='Chargement…'
  try{draw(await get('view'))}
  catch{
   if(active()){
    action(pane,'‹ Retour',()=>back(r,a,pro),'back')
    status.textContent='Tarif indisponible. Vérifiez le montant proposé et l’attribution de la mission.'
   }
  }
 }
 return {manage}
}
