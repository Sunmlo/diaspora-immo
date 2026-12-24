// Demonstration only. No provider SDK, financial account or payment credentials.
import {paymentSimulation} from './trust-psp-simulation.mjs'
const methodLabels={card:'Carte (simulation)',orange_money:'Orange Money (simulation)',wave:'Wave (simulation)',mtn:'MTN Mobile Money (simulation)',moov:'Moov Money (simulation)'}
export function payments(ctx){
 const {root,body,open,add,action,status,api,back,money,isOpen,acceptedQuote}=ctx
 const demoReceipts=paymentSimulation()
 async function manage(r,a,pro){
  const job=r.kind==='mission'?r:a
  const service=r.kind==='mission'?a:r
  const key=JSON.stringify([job.id,service.id])
  open('Tarif et règlement')
  const pane=add(body,'section','','payment-demo')
  const active=()=>body.contains(pane)&&root.querySelector('dialog').open
  root.querySelector('.tag').textContent='Simulation · Aucun débit'
  async function get(op,quote,method='card'){
   if(api)return api({op,job:job.id,svc:service.id,expected_minor:quote?.total,expected_unit:quote?.unit},'payments')
   const phase=a.phase
   if(!['assigned','delivered','done'].includes(phase))throw Error('La mission doit d’abord être attribuée.')
   const paused=isOpen?await isOpen(r,a,pro):false
   const price=acceptedQuote(r,a)
   const unit=price?.unit
   if(!price)throw Error('Tarif indisponible.')
   if(op==='simulate'){
    if(pro||paused||quote?.total!==price.total||quote?.unit!==unit)throw Error('Actualisez le tarif de la mission.')
    demoReceipts.start(key,{total:price.total,unit,method})
    demoReceipts.collect(key)
   }
   let receipt=demoReceipts.view(key)
   if(receipt){
    receipt=demoReceipts.hold(key,paused)
    if(phase==='done'&&!paused)receipt=demoReceipts.release(key,{validated:true})
   }
   return {...price,...receipt,unit,phase,simulation:true,paused,
    state:receipt?(receipt.payout==='split'?'split':'recorded'):'quote',canSimulate:!paused&&!pro&&!receipt}
  }
  function draw(data,confirm=false){
   if(!active())return
   if(!data?.simulation)throw Error('Simulation indisponible.')
   status.textContent=''
   const received=data.state!=='quote', split=data.state==='split'
   pane.replaceChildren()
   root.querySelector('#title').textContent=received?'Reçu de simulation':confirm?'Confirmer la simulation ?':'Tarif de la prestation'
   action(pane,confirm?'‹ Modifier mon choix':'‹ Retour',()=>confirm?draw(data):back(r,a,pro),'back')
   add(pane,'b',r.sector+' · '+job.city)
   add(pane,'p',(service.profile?.alias||'Prestataire')+' · Une intervention','hint')
   money.selector(pane)
   const quote=add(pane,'div','','quote')
   money.quote(quote,data.unit,r.country,data,pro)
   if(received){
    const receipt=add(pane,'div','','tile')
    add(receipt,'b',split?'Répartition simulée après validation':'Règlement simulé')
    add(receipt,'p',new Date(data.time).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'}))
    add(receipt,'small','Réf. '+data.reference)
    if(!api&&data.method)add(receipt,'p',methodLabels[data.method])
   }
   if(data.paused)add(pane,'p','Simulation suspendue pendant le litige.','context')
   else if(received&&!split)add(pane,'p','Répartition après validation de la prestation par le client.','context')
   else if(!received&&pro)add(pane,'p','Le client peut simuler le règlement.','context')
   add(pane,'small','Essai uniquement. Aucun débit ni virement. Hors frais, change et fiscalité.')
   if(data.canSimulate&&!pro&&!data.paused&&!received){
    let selector=null
    if(confirm&&!api){
     const label=add(pane,'label','Mode de règlement fictif')
     selector=add(label,'select','')
     selector.name='demo-payment-method'
     for(const method of ['XAF','XOF'].includes(data.unit)?Object.keys(methodLabels):['card']){
      add(selector,'option',methodLabels[method]).value=method
     }
     selector.value='card'
     add(pane,'small','Les moyens affichés sont des exemples techniques, pas une confirmation de disponibilité dans ce pays.')
    }
    action(pane,confirm?'Confirmer sans payer':'Simuler le règlement',async()=>{
     if(!confirm)return draw(data,true)
     try{draw(await get('simulate',data,selector?.value||'card'))}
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
