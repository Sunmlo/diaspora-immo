// Exercise the dedicated provider/client forms without accounts or remote RPCs.
import React from 'react'
import {createRoot} from 'react-dom/client'
import {TrustProvider} from '../../src/TrustProvider.jsx'
import {TrustClient} from '../../src/TrustClient.jsx'

export async function testOnboarding(){
 const host=document.createElement('div')
 document.body.append(host)
 const original=document.querySelector('#root')
 original.hidden=true
 const root=createRoot(host)
 const find=s=>host.querySelector(s)
 const pause=()=>new Promise(resolve=>setTimeout(resolve,70))
 function check(ok,label){if(!ok)throw Error(label)}
 async function click(text){
  const button=[...host.querySelectorAll('button')].find(b=>b.textContent.trim().replace(/^＋\s*/,'')===text)
  check(button&&!button.disabled,'Bouton indisponible '+text)
  button.click();await pause()
  check(document.documentElement.scrollWidth<=innerWidth,'Débordement après '+text)
 }
 const edit=async(name,value)=>{
  const field=find('[name="'+name+'"]')
  check(field,'Champ absent '+name)
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,value)
  field.dispatchEvent(new Event('input',{bubbles:true}))
  field.dispatchEvent(new Event('change',{bubbles:true}))
  await pause()
 }
 const val=name=>find('[name="'+name+'"]').value
 async function mount(node){root.render(node);await pause();await pause()}
 try{
  for(const company of [false,true]){
   let saved
   await mount(<TrustProvider key={String(company)} user={{id:'fixture'}} privacyUrl="/confidentialites.html"
     loadProfile={async()=>null} saveProfile={async data=>{saved=data;return data}}/>)
   check(find('input[type=file]'),'Photo ou logo proposé')
   check(host.innerText.includes('Facultatif'),'Photo ou logo facultatif')
   if(company){
    find('[value=company]').click();await pause()
    await edit('contact_name','Awa Exemple')
    await edit('contact_role','Gérante')
   }
   await edit('alias',company?'Ferme Exemple':'Awa Exemple')
   await edit('country',company?'Cameroun':'Sénégal')
   await edit('city',company?'Douala':'Mbour')
   await edit('sector','Agriculture')
   if(company){
    await click('Continuer')
    check(find('#stp-authorization').getAttribute('aria-invalid')==='true','Mandat entreprise obligatoire')
    find('#stp-authorization').click();await pause()
   }
   await click('Continuer')
   check(find('.stp-track').getAttribute('aria-valuenow')==='2','Progression accessible')
   await edit('training','Irrigation')
   await edit('languages','Français')
   await edit('tools','GPS et photos')
   await edit('details','Suivi agricole et contrôle du débit des pompes.')
   await click('Continuer')
   await edit('mobility','20 km')
   await edit('frequency','Récurrente')
   check(val('unit')===(company?'XAF':'XOF'),'CFA du pays')
   check([...find('[name=unit]').options].map(o=>o.value).includes('GBP'),'Devise client disponible')
   await edit('price','26000')
   await edit('unit','CAD')
   check(val('price')==='','Pas de réinterprétation du montant prestataire')
   await edit('price','53.25')
   await click('Retour')
   check(val('details').includes('débit'),'Reprise de la description')
   await click('Continuer')
   check(val('price')==='53.25'&&val('unit')==='CAD','Tarif préservé')
   await click('Continuer')
   await click('Enregistrer mon profil')
   check(saved?.provider_type===(company?'company':'individual')&&saved.photo_jpeg===null&&saved.price==='53.25 CAD','Profil fictif enregistré sans photo')
   check(host.innerText.includes('Votre profil privé a été enregistré.'),'Confirmation privée')
  }
  let requests=[{id:'fixture',sector:'Agriculture',country:'Sénégal',city:'Dakar',frequency:'Ponctuelle',
    details:'Contrôle de la parcelle fictive.',created_at:'2026-12-19',accepting:true}]
  let opened
  const client=async(op,params)=>{
   if(op==='close')requests=requests.map(r=>({...r,accepting:false}))
   if(op==='open'){opened=params;requests=[{id:'fixture2',accepting:true,...params},...requests]}
   return requests
  }
  await mount(<div className="stp-page"><TrustClient client={client} back={()=>{}} countries={['Sénégal','Cameroun']} sectors={['Agriculture']}/></div>)
  await click('Nouvelle demande')
  await edit('sector','Agriculture')
  await edit('country','Sénégal')
  await edit('city','Mbour')
  await edit('frequency','Récurrente')
  await edit('details','Visites de suivi de la parcelle agricole fictive.')
  await edit('price','25000')
  await edit('unit','GBP')
  check(!val('price'),'Pas de réinterprétation du montant client')
  await edit('price','50.25')
  await click('Garder en brouillon')
  await click('Clôturer la demande')
  await click('Confirmer la clôture')
  await click('Reprendre ma demande')
  check(val('city')==='Mbour'&&val('price')==='50.25'&&val('unit')==='GBP','Brouillon indépendant de la clôture')
  await click('Relire ma demande')
  await click('Ouvrir aux candidatures')
  check(opened?.price==='50.25 GBP'&&opened.frequency==='Récurrente','Dépôt client simulé exact')
  await click('Nouvelle demande')
  check(!val('city'),'Brouillon client effacé après dépôt')
  await edit('city','Douala')
  await click('Garder en brouillon')
  await click('Effacer le brouillon')
  await click('Nouvelle demande')
  check(!val('city'),'Effacement explicite du client')
  return 'Prestataires indépendant/entreprise et client OK '+innerWidth
 }finally{root.unmount();host.remove();original.hidden=false}
}
