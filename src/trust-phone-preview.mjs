// Memory-only test harness. No Notification, service worker, fetch, storage,
// browser permission or real endpoint is touched by this component.
const devices=new Set(['android','ios','unsupported'])
const choices=new Set(['default','granted','denied'])
const generic=Object.freeze({
 title:'Sokilé Trust',
 body:'Une nouvelle demande correspond à votre activité. Consultez vos notifications.'
})
export function phonePreview(){
 let device='android',installed=false,permission='default',subscribed=false,notification=null
 const state=()=>({device,installed,permission,subscribed,notification,
  support:device==='unsupported'?'unsupported':device==='ios'&&!installed?'ios-install':permission==='denied'?'denied':'supported'})
 function clear(){subscribed=false;notification=null}
 return {
  state,
  device(next){if(!devices.has(next))throw Error('Appareil inconnu.');device=next;installed=false;permission='default';clear()},
  install(){if(device!=='ios')throw Error('Action non disponible.');installed=true},
  permission(next){
   if(!choices.has(next)||['unsupported','ios-install'].includes(state().support))throw Error('Permission indisponible.')
   permission=next;if(next!=='granted')clear()
  },
  enable(){if(state().support!=='supported'||permission!=='granted')throw Error('Autorisation nécessaire.');subscribed=true},
  disable:clear,
  // Accept only a fresh compatible opportunity. Never copy a single field
  // from that event into the lock-screen preview.
  receive({category,read=false,compatible=false}={}){
   if(!subscribed||state().support!=='supported'||permission!=='granted'||category!=='opportunity'||read||!compatible)return false
   notification=generic
   return true
  },
  dismiss(){notification=null}
 }
}

// Render only inside the private pilot's memory demo. This does not activate
// even the existing dedicated-space transport (which has separate mocks).
export function phonePreviewPanel({body,open,add,action,back,model}){
 open('Alertes sur téléphone')
 const box=add(body,'section','','tile phone-preview')
 function button(text,apply,cls='back'){
  action(box,text,()=>{apply();render();const focus=box.querySelector('[role=status]')||box.querySelector('select');if(focus){if(focus.matches('[role=status]'))focus.tabIndex=-1;focus.focus()}},cls)
 }
 function render(){
  const s=model.state()
  box.replaceChildren()
  add(box,'p','Simulation locale uniquement. Aucune permission réelle ni notification envoyée.','hint')
  const label=add(box,'label','Appareil fictif')
  const select=add(label,'select','')
  select.setAttribute('aria-label','Appareil fictif')
  for(const [id,name] of [['android','Android'],['ios','iPhone / iPad'],['unsupported','Navigateur non compatible']]){
   const option=add(select,'option',name);option.value=id;option.selected=s.device===id
  }
  select.onchange=()=>{model.device(select.value);render();box.querySelector('select')?.focus()}
  if(s.support==='unsupported')add(box,'p','Notifications indisponibles. La boîte interne reste accessible.')
  else if(s.support==='ios-install'){
   add(box,'p','Sur un iPhone ou iPad compatible, ouvrir Safari, partager, ajouter à l’écran d’accueil puis ouvrir l’icône.')
   button('Simuler l’installation',()=>model.install(),'btn')
  }else{
   const status=add(box,'p',s.permission==='denied'?'Autorisation refusée. Les demandes restent dans la boîte interne.':s.subscribed?'Alertes simulées actives sur cet appareil.':s.permission==='granted'?'Autorisation simulée accordée.':'Autorisation non demandée.')
   status.setAttribute('role','status')
   if(s.permission==='default'){
    button('Simuler une autorisation',()=>model.permission('granted'),'btn')
    button('Simuler un refus',()=>model.permission('denied'))
   }else if(s.permission==='denied')button('Simuler les réglages : réautoriser',()=>model.permission('default'))
   else if(!s.subscribed)button('Activer les alertes simulées',()=>model.enable(),'btn')
   else{
    button('Désactiver les alertes simulées',()=>model.disable())
    button('Simuler une mission compatible',()=>model.receive({category:'opportunity',compatible:true}),'btn')
    button('Simuler le retrait de la permission',()=>model.permission('denied'))
   }
   if(s.notification){
    const preview=add(box,'div','','alert-row')
    preview.setAttribute('role','status')
    add(preview,'strong',s.notification.title)
    add(preview,'p',s.notification.body)
    action(preview,'Consulter ma boîte interne',()=>{model.dismiss();back()},'back')
   }
  }
  action(box,'Retour aux notifications',back,'back')
 }
 render()
}
