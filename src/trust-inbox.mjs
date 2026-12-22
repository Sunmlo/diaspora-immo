import {phonePreview,phonePreviewPanel} from './trust-phone-preview.mjs'
// Display only service metadata. Resolve the linked participant again on each open.
const titles={
 opportunity:'Nouvelle mission compatible',application:'Nouvelle candidature',shortlist:'Profil présélectionné',assigned:'Mission confiée',
 message:'Nouveau message',review:'Nouvel avis',report:'Compte rendu à vérifier',
 revision:'Précision demandée',accepted:'Prestation validée',
 dispute:'Médiation mise à jour',check:'Dossier de vérification mis à jour'
}
export function inbox({root,body,open,add,action,status,api,back,visit}){
 const bell=root.querySelector('#alerts')
 const counter=bell.querySelector('span')
 const samples=[]
 const phone=api?null:phonePreview()
 let latest=0, polling=false, stopped=false
 const visible=()=>samples.filter(x=>!x.visible||x.visible())
 function refreshDemo(){if(!api)display(visible().filter(x=>!x.read).length)}
 function simulate(category,route,service='Agriculture',city='Mbour',eligible=null,country=''){
  if(api)return
  samples.unshift({category,route,id:String(++latest),date:Date.now(),read:false,sector:service,city,country,visible:eligible})
  refreshDemo()
  if(category==='opportunity'&&(!eligible||eligible()))phone?.receive({category,compatible:true})
 }
 function display(n){
  counter.hidden=n<1
  counter.textContent=n>99?'99+':String(n)
  bell.setAttribute('aria-label',n?'Notifications, '+n+' non lues':'Notifications')
 }
 async function request(op='list',target=null,before_id=null){
  let response
  if(api)response=await api({op,target,before_id},op==='count'?'counter':'alerts')
  else {
   for(const e of samples){
    if(op==='read'&&e.id===target||op==='read_all'&&Number(e.id)<=Number(target))e.read=true
   }
   response={total:visible().filter(x=>!x.read).length,staff:true,
    events:visible().filter(e=>!before_id||Number(e.id)<Number(before_id)).slice(0,20)}
  }
  if(!stopped)display(response.total)
  return response
 }
 async function show(before=null){
  open('Notifications')
  const box=add(body,'div','','inbox')
  action(box,'‹ Mon espace',back,'back')
  status.textContent='Chargement…'
  try{
   const {events,total}=await request('list',null,before)
   if(!body.contains(box))return
   status.textContent=''
   if(!api){
    add(box,'small','Exemples fictifs · Aucun envoi')
    action(box,'Tester les alertes téléphone',()=>phonePreviewPanel({body,open,add,action,back:()=>show(),model:phone}),'back')
   }
   if(!events.length)add(box,'p',before?'Fin des notifications.':'Aucune notification pour le moment.','tile')
   if(!before&&total&&events.length)action(box,'Tout marquer comme lu',async()=>{
    await request('read_all',events[0].id)
    if(body.contains(box))await show()
   },'back')
   if(before)action(box,'Retour aux plus récentes',()=>show(),'back')
   for(const event of events){
    const row=add(box,'div','','alert-row'+(event.read?'':' unread'))
    const when=new Date(event.date).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
    add(row,'small',[event.sector,event.city,event.country,when].filter(Boolean).join(' · '))
    action(row,titles[event.category]||'Mise à jour',async()=>{
     await request('read',event.id)
     if(!body.contains(box))return
     row.classList.remove('unread')
     if(api)await visit(event)
     else await event.route()
    },'alert-link')
   }
   if(events.length===20)action(box,'Plus anciennes',()=>show(events.at(-1).id),'back')
  }catch(err){if(body.contains(box))status.textContent=err.message}
 }
 async function sync(){
  if(!api||stopped||polling||document.hidden||!root.isConnected)return
  polling=true
  try{await request('count')}catch{/* A failed background poll must never interrupt a form. */}
  finally{polling=false}
 }
 bell.onclick=()=>show()
 const timer=api?setInterval(sync,60000):null
 if(api)document.addEventListener('visibilitychange',sync)
 sync()
 return {show,request,simulate,sync,refreshDemo,stop(){
  stopped=true
  phone?.disable()
  if(timer)clearInterval(timer)
  document.removeEventListener('visibilitychange',sync)
 }}
}
