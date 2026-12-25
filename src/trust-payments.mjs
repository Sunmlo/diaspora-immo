// Demonstration only. No provider SDK, financial account or payment credentials.
import {paymentSimulation} from './trust-psp-simulation.mjs'
import {formatMoney,isCfa} from './trust-money.mjs'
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
  async function get(op,quote,method='card',outcome='captured',refundAmount=null){
   if(api)return api({op,job:job.id,svc:service.id,expected_minor:quote?.total,expected_unit:quote?.unit},'payments')
   const phase=a.phase
   if(!['assigned','delivered','done'].includes(phase))throw Error('La mission doit d’abord être attribuée.')
   const paused=isOpen?await isOpen(r,a,pro):false
   const price=acceptedQuote(r,a)
   const unit=price?.unit
   if(!price)throw Error('Tarif indisponible.')
   if(op==='simulate'||op==='retry'){
    if(pro||paused||quote?.total!==price.total||quote?.unit!==unit)throw Error('Actualisez le tarif de la mission.')
    if(op==='retry')demoReceipts.retry(key,{reference:quote.reference,method})
    else demoReceipts.start(key,{total:price.total,unit,method})
    demoReceipts.collect(key,outcome)
   }
   let receipt=demoReceipts.view(key)
   if(op==='refund'){
    // A customer can demonstrate a refund only before simulated distribution.
    // Once funds are split a finance/reversal workflow is required instead.
    if(pro||paused||phase==='done'||!receipt||receipt.state!=='captured'||
      receipt.reference!==quote?.reference||receipt.refunded!==quote?.refunded)throw Error('Remboursement indisponible.')
    receipt=demoReceipts.refund(key,{id:receipt.reference+':refund:'+receipt.refunded,amount:refundAmount,unit})
   }
   if(receipt){
    receipt=demoReceipts.hold(key,paused)
    if(phase==='done'&&!paused&&receipt.state==='captured'&&receipt.retained>0)receipt=demoReceipts.release(key,{validated:true})
   }
   return {...price,...receipt,unit,phase,simulation:true,paused,
    paymentState:receipt?.state,state:receipt?(receipt.payout==='split'?'split':'recorded'):'quote',
    canSimulate:!paused&&!pro&&!receipt,canRetry:!paused&&!pro&&receipt?.state==='failed',
    canRefund:!paused&&!pro&&phase!=='done'&&receipt?.state==='captured'&&receipt.retained>0}
  }
  function draw(data,confirm=false){
   if(!active())return
   if(!data?.simulation)throw Error('Simulation indisponible.')
   status.textContent=''
   const received=data.state!=='quote', split=data.state==='split'
   const failed=!api&&data.paymentState==='failed',fullyRefunded=!api&&data.paymentState==='captured'&&data.retained===0
   pane.replaceChildren()
   root.querySelector('#title').textContent=confirm?'Confirmer la simulation ?':failed?'Échec de simulation':received?'Reçu de simulation':'Tarif de la prestation'
   action(pane,confirm?'‹ Modifier mon choix':'‹ Retour',()=>confirm?draw(data):back(r,a,pro),'back')
   add(pane,'b',r.sector+' · '+job.city)
   add(pane,'p',(service.profile?.alias||'Prestataire')+' · Une intervention','hint')
   money.selector(pane)
   const quote=add(pane,'div','','quote')
   money.quote(quote,data.unit,r.country,data,pro)
   if(received){
    const receipt=add(pane,'div','','tile')
    add(receipt,'b',failed?'Paiement fictif refusé · aucun montant encaissé':fullyRefunded?'Remboursement fictif intégral':split?'Répartition simulée après validation':'Règlement simulé')
    add(receipt,'p',new Date(data.time).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'}))
    add(receipt,'small','Réf. '+data.reference)
    if(!api&&data.method){
     add(receipt,'p',methodLabels[data.method])
     add(receipt,'p','Montant fictif conservé : '+formatMoney(data.retained,data.unit))
     if(data.refunded)add(receipt,'p','Remboursé : '+formatMoney(data.refunded,data.unit))
     add(receipt,'p','Commission brute : '+formatMoney(data.commissionGross,data.unit))
     add(receipt,'p','Part prestataire : '+formatMoney(data.providerShare,data.unit))
     add(receipt,'small','Frais PSP, TVA éventuelle et commission nette : non déterminés.')
    }
   }
   if(data.paused)add(pane,'p','Simulation suspendue pendant le litige.','context')
   else if(received&&!split&&!failed&&!fullyRefunded)add(pane,'p','Répartition après validation de la prestation par le client.','context')
   else if(!received&&pro)add(pane,'p','Le client peut simuler le règlement.','context')
   add(pane,'small','Essai uniquement. Aucun débit ni virement. Hors frais, change et fiscalité.')
   if((data.canSimulate&&!received||!api&&data.canRetry)&&!pro&&!data.paused){
    let selector=null,outcomeSelector=null
    if(confirm&&!api){
     const label=add(pane,'label','Mode de règlement fictif')
     selector=add(label,'select','')
     selector.name='demo-payment-method'
     for(const method of ['XAF','XOF'].includes(data.unit)?Object.keys(methodLabels):['card']){
      add(selector,'option',methodLabels[method]).value=method
     }
     selector.value=data.method||'card'
     const outcomeLabel=add(pane,'label','Résultat à tester')
     outcomeSelector=add(outcomeLabel,'select','')
     outcomeSelector.name='demo-payment-outcome'
     add(outcomeSelector,'option','Accepté').value='captured'
     add(outcomeSelector,'option','Refusé').value='failed'
     outcomeSelector.value='captured'
     add(pane,'small','Les moyens affichés sont des exemples techniques, pas une confirmation de disponibilité dans ce pays.')
    }
    action(pane,confirm?'Confirmer sans payer':failed?'Réessayer la simulation':'Simuler le règlement',async()=>{
     if(!confirm)return draw(data,true)
     try{draw(await get(failed?'retry':'simulate',data,selector?.value||'card',outcomeSelector?.value||'captured'))}
     catch{if(active())status.textContent='Simulation non confirmée. Rouvrez ce suivi pour vérifier le statut.'}
    })
   }
   if(!api&&data.canRefund&&!confirm){
    const label=add(pane,'label','Montant à rembourser ('+data.unit+')')
    const input=add(label,'input','')
    input.name='demo-refund-amount';input.type='text';input.inputMode=isCfa(data.unit)?'numeric':'decimal'
    const step=isCfa(data.unit)?1:100
    input.value=String(data.retained/step)
    action(pane,'Simuler le remboursement',async()=>{
     const raw=input.value.trim().replace(',','.')
     const valid=isCfa(data.unit)?/^\d+$/.test(raw):/^\d+(?:\.\d{1,2})?$/.test(raw)
     const [whole,fraction='']=raw.split('.')
     const amount=Number(whole)*step+(step===100?Number(fraction.padEnd(2,'0')):0)
     if(!valid||!Number.isSafeInteger(amount)||amount<=0||amount>data.retained){
      if(active())status.textContent='Indiquez un montant positif au maximum égal au solde.'
      return
     }
     try{draw(await get('refund',data,'card','captured',amount))}
     catch{if(active())status.textContent='Remboursement non confirmé. Rouvrez ce suivi pour vérifier le statut.'}
    },'back')
    add(pane,'small','Remboursement de démonstration avant répartition uniquement.')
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
