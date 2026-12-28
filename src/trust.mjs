import {recurring,visits} from './trust-visits.mjs'
import {calendar} from './trust-calendar.mjs'
import {payments} from './trust-payments.mjs'
import {financePanel} from './trust-finance.mjs'
import {quotes} from './trust-quotes.mjs'
import {checks} from './trust-checks.mjs'
import {disputes} from './trust-disputes.mjs'
import {inbox} from './trust-inbox.mjs'
import {pilotMatches,skillWords} from './trust-matching.mjs'
const sectors = [
 ['Agriculture','Suivre une récolte et documenter l’état des cultures.'],
 ['Commerce et boutiques','Compter les produits reçus et comparer le bon de livraison.'],
 ['Construction et travaux','Photographier les étapes d’un chantier.'],
 ['Immobilier','Visiter un logement avant de vous déplacer.'],
 ['Élevage','Relever les effectifs et les réserves de nourriture.'],
 ['Restauration','Évaluer le service pendant un déjeuner.'],
 ['Hôtellerie et tourisme','Vérifier la préparation des chambres.'],
 ['Transport et location','Documenter l’état d’un véhicule à sa restitution.'],
 ['Import-export et logistique','Vérifier les colis à leur arrivée au dépôt.'],
 ['Industrie et production','Suivre la fabrication d’une commande.'],
 ['Entreprises et bureaux','Confirmer la livraison du matériel de bureau.'],
 ['Démarches administratives','Déposer un dossier avec une autorisation adaptée.'],
 ['Vérification et investissement','Confirmer la présence d’un fournisseur à son adresse.'],
 ['Achats et approvisionnement','Recueillir trois devis comparables.'],
 ['Études de marché','Relever les prix dans plusieurs points de vente.'],
 ['Représentation locale','Rencontrer des partenaires sur un salon.'],
 ['Autres missions','Expliquer un besoin particulier.']
]
import {estimate,isCfa,localUnit,labels} from './trust-money.mjs'
import {currencyDisplay} from './trust-display.mjs'
export {estimate}
export function mount(root, countries, api) {
 const $=q=>root.querySelector(q), dialog=$('dialog'), body=$('#body'), status=$('.status')
 const options=list=>list.map(x=>`<option>${x}</option>`).join('')
 const sample=[]
 const depositDrafts=new Map(), depositPending=new Set()
 const exchangeDrafts=new Map(), exchangePending=new Set()
 const money=currencyDisplay(root,add)
 let epoch=0
 function open(title){
   epoch++
   $('.tag').textContent='Sokilé Trust'
   $('#title').textContent=title
   body.replaceChildren()
   status.textContent=''
   if(!dialog.open)dialog.showModal()
   dialog.scrollTop=0
 }
 $('#close').onclick=()=>dialog.close()
 dialog.onclose=()=>epoch++
 if(!api){
  $('#pilot').textContent='Démo privée · Aucun envoi ni paiement.'
  $('.brand').href='#trust'
  $('a[href="/"]').href='https://www.sokile.com/'
 }
 const names=['Agriculture','Commerce','Chantier','Immobilier','Élevage','Restauration','Hôtellerie','Transport','Livraison','Industrie','Bureaux','Démarches','Vérification','Achats','Études','Salons','Autre']
 const tasks=['Suivre une récolte','Contrôler un stock','Suivre un chantier','Visiter un logement','Compter le bétail','Tester un restaurant','Inspecter un hôtel','Vérifier un véhicule','Réceptionner un colis','Contrôler une production','Équiper un bureau','Déposer un dossier','Vérifier un fournisseur','Comparer des devis','Étudier un marché','Me représenter à un salon','Décrire une autre mission']
 const aliases=['ferme champ plantation irrigation culture parcelle agricole','boutique inventaire magasin marchandises','travaux maison construction maconnerie','appartement maison location terrain visite','poules volaille bovins cheptel','cuisine client mystere','tourisme chambre','auto voiture moto','livraison logistique depot conteneur','usine atelier','entreprise','administratif papiers','societe entreprise adresse','prix achat','sondage enquete','rendez vous reunion','']
 const paths=[
 'M12 21V10Q3 10 3 3q9 0 9 7m0 6q0-10 10-10 0 10-10 10M5 21h14',
 'M4 11v10h16V11M2 9l2-6h16l2 6q-2 5-7 1-3 4-6 0-5 4-7-1M9 21v-6h6v6',
 'M3 16a9 9 0 0 1 6-10m6 0a9 9 0 0 1 6 10M9 12V4h6v8M2 16h20v4H2Z',
 'M2 11l10-9 10 9M5 9v12h14V9M10 21v-7h4v7',
 'M6 8Q1 8 2 3l6 3h8l6-3q1 5-4 5l-2 11q-4 5-8 0ZM9 11v1m6-1v1M8 16h8',
 'M4 3v6q3 4 6 0V3M7 3v18m12 0V3q-5 2-5 11h5',
 'M3 20V5m0 12h18v3m0-3v-6h-9v6M6 10h3v3H6Z',
 'M2 17v-6l3-7h14l3 7v6H2Zm2 0v3m16-3v3M3 10h18M6 14h1m10 0h1',
 'M2 7l10-5 10 5v10l-10 5-10-5ZM2 7l10 5 10-5m-10 5v10M7 5l10 5',
 'M2 21V4h4l1 9 7-5v5l8-5v13ZM6 17h1m4 0h1m4 0h1',
 'M2 7h20v14H2ZM8 7V3h8v4M2 13h20m-10-1v3',
 'M5 2h10l4 4v16H5ZM9 10h6m-6 4h6m-6 4h3',
 'M12 2l9 4v5q0 7-9 11-9-4-9-11V6ZM8 12l3 3 5-6',
 'M4 8h16l1 13H3ZM8 10V6a4 4 0 0 1 8 0v4',
 'M3 3v18h18M7 17v-5m6 5V7m6 10V4',
 'M2 4h20v13H10l-6 4v-4H2ZM6 9h12m-12 4h7',
 'M12 4v16M4 12h16','M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h6v6h-6Z']
 const icon=i=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[i]+'"/></svg>'
 const top=[0,2,1,3,8,7,11]
 function cards(expanded){
  const grid=$('#sectors')
  grid.replaceChildren()
  const order=expanded?[...top,...names.map((_,i)=>i).filter(i=>!top.includes(i))]:top
  for(const i of [...order,17]){
   const b=document.createElement('button')
   b.className='choice'
   b.innerHTML='<span class="badge">'+icon(i)+'</span>'+(i===17?(expanded?'Réduire':'Tout voir'):names[i])
   if(i===17){
    b.id='all'
    b.setAttribute('aria-expanded',String(expanded))
    b.onclick=()=>{cards(!expanded);if(expanded)grid.scrollIntoView({block:'center'})}
   }else b.onclick=()=>form(false,i)
   grid.append(b)
  }
 }
 cards(false)
 const query=$('#query')
 function results(){
  const norm=t=>t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  const terms=norm(query.value).split(/[^a-z0-9]+/).filter(t=>t.length>2&&!['les','des','une','pour','mon','mes','sur','avec','faire'].includes(t))
  const list=terms.length?tasks.map((_,i)=>i).filter(i=>{
   const words=norm([...sectors[i],tasks[i],aliases[i],names[i]].join(' '))
   return terms.every(t=>words.includes(t.replace(/s$/,'')))
  }):[2,0,1,3,8,12]
  $('#matches').textContent=terms.length?(list.length?'Services trouvés':'Autre service'):'Accès rapide'
  const quick=$('#quick')
  quick.replaceChildren()
  for(const i of list.length?list:[16]){
   const b=document.createElement('button')
   b.innerHTML=icon(i)+tasks[i]+'<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>'
   b.onclick=()=>form(false,i,i===16?query.value:sectors[i][1])
   quick.append(b)
  }
  return list
 }
 query.oninput=results
 results()
 $('.search').onsubmit=e=>{
  e.preventDefault()
  const list=results()
  if(!query.value.trim())return form(false)
  if(list.length<=1)return form(false,list[0]??16,list.length&&query.value.length<20?sectors[list[0]][1]:query.value)
  query.blur()
  $('#matches').scrollIntoView({block:'center'})
 }
 function form(pro,index,prefill='',choice){
  const key=pro?'service':'mission'
  const saved=depositDrafts.get(key)
  if(depositPending.has(key)){
   open('Enregistrement en cours')
   add(body,'p','Patientez, puis vérifiez vos dépôts dans Mon espace avant de recommencer.','hint')
   action(body,'Voir mon espace',mine)
   return
  }
  if(saved&&!choice){
   open('Reprendre votre brouillon ?')
   add(body,'p',[saved.fields.sector,saved.fields.city,saved.fields.country].filter(Boolean).join(' · ')||'Saisie commencée','tile')
   add(body,'p','Brouillon privé, gardé uniquement en mémoire sur cette page.','hint')
   action(body,'Reprendre ma saisie',()=>form(pro,index,prefill,'resume'))
   action(body,'Abandonner et recommencer',()=>{depositDrafts.delete(key);form(pro,index,prefill,'new')},'back')
   return
  }
  open(pro?'Proposer mes services':'Confier une mission')
  body.innerHTML=`<form novalidate>
  <div class="steps"><div></div></div><div class="part">
  <label>Secteur<select name="sector" required><option value="">Choisir un secteur</option>${options(sectors.map(s=>s[0]))}</select></label>
  <div class="pair"><label>Pays d’intervention<select required name="country"><option value="">Choisir</option>${options(countries)}</select></label>
  <label>Ville ou commune<input name="city" required maxlength="80" pattern=".*[^ ].*" placeholder="Ex. Mbour"></label></div>
  </div><div class="part"><label>${pro?'Disponibilité':'Fréquence'}<select name="frequency">${options(['Ponctuelle','Récurrente','Longue durée'])}</select></label>
  ${pro?`<label>Prénom ou nom professionnel<input name="alias" maxlength="45" required placeholder="Ex. Awa D."></label>
  <label>Formation ou spécialité<input required name="training" maxlength="100" placeholder="Ex. Technicienne agricole"></label>
  <label>Langues de travail<input required name="languages" maxlength="80" placeholder="Français, wolof…"></label>
  <label>Mobilité et frais de déplacement<input required name="mobility" maxlength="120" placeholder="Ex. 20 km, transport inclus"></label>
  <label>Outils maîtrisés<input required name="tools" maxlength="120" placeholder="Photos, GPS, tableur…"></label>`:`<label>Compétence recherchée (facultatif)<input name="required_skill" maxlength="64" placeholder="Ex. irrigation"><small>Un mot ou une expression exacte dans la formation, les services ou les outils du prestataire.</small></label>`}
  <label>${pro?'Compétences, expérience et disponibilités':'Instructions, dates et compte rendu attendu'}<textarea rows="4" name="details" minlength="20" maxlength="1600" required placeholder="${pro?'Ex. Technicienne agricole, disponible le samedi…':'Ex. Deux visites par mois et un relevé des quantités…'}"></textarea></label>
  </div><div class="part"><div class="pair fx-entry"><label>Prix par intervention<input name="price" inputmode="decimal" maxlength="16" required placeholder="Ex. 100"></label>
  <label>Devise du prix<select name="unit"></select></label></div>
  <div class="quote" aria-live="polite"></div>
  <small>Ne saisissez ni coordonnées, ni adresse exacte, ni document personnel. ${api?'Votre demande sera liée à votre compte Sokilé pour examen.':'Utilisez des données fictives.'}</small>
  </div><div class="actions"><button type="button" id="prev">Retour</button><button class="btn">Continuer</button></div></form>
  <div class="review" hidden><p class="summary"></p><div class="quote"></div><small>Ce récapitulatif ne vaut ni commande ni engagement de paiement.</small>
  <div class="actions"><button class="btn" id="confirm">${api?'Déposer ma demande':'Simuler le dépôt'}</button><button id="edit">Modifier</button></div></div>`
  const f=$('#body form')
  f.elements.details.value=prefill
  if(index!=null) f.elements.sector.selectedIndex=index+1
  const review=$('.review'), quote=f.querySelector('.quote')
  let lastCountry,lastUnit
  function refresh(){
   const country=f.elements.country.value
   const local=localUnit(country)
   const select=f.elements.unit
   if(country!==lastCountry){
    const previous=select.value
    const suggest=pro||isCfa(money.preferred())?local:money.preferred()
    const next=lastCountry&&previous?(isCfa(previous)?local:previous):suggest
    select.replaceChildren()
    for(const code of [local,'EUR','CAD','GBP','USD','CHF'].filter(Boolean)){
     const option=add(select,'option',isCfa(code)?code+' · FCFA':code+' · '+labels[code])
     option.value=code
    }
    select.value=next||'EUR'
    lastCountry=country
   }
   const unit=select.value
   if(lastUnit!==undefined&&lastUnit!==unit)f.elements.price.value=''
   lastUnit=unit
   f.elements.price.placeholder=isCfa(unit)?'Ex. 25 000':'Ex. 100'
   f.elements.price.inputMode=isCfa(unit)?'numeric':'decimal'
   const amount=estimate(f.elements.price.value,unit)
   if(!amount){
    quote.textContent=isCfa(unit)?'Francs CFA entiers, à partir de 5 '+unit+'.':'À partir de 0,05 '+unit+', deux décimales au maximum.'
    return null
   }
   money.quote(quote,unit,country,amount,pro)
   add(quote,'small','Simulation sans paiement · Hors frais, change et fiscalité.')
   return (amount.total/amount.scale)+' '+unit
  }
  if(choice==='resume'&&saved){
   for(const [name,value] of Object.entries(saved.fields))
    if(name!=='unit'&&name!=='price'&&f.elements[name])f.elements[name].value=value
   refresh()
   if([...f.elements.unit.options].some(o=>o.value===saved.fields.unit)){
    f.elements.unit.value=saved.fields.unit
    lastUnit=saved.fields.unit
    f.elements.price.value=saved.fields.price
   }
  }
  refresh()
  const heading=$('#title').textContent
  let step=0
  const parts=[...f.querySelectorAll('.part')]
  const title=$('#title')
  title.tabIndex=-1
  add(f,'small','Votre brouillon reste disponible sur cette page, jusqu’au rechargement.','draft-note')
  function remember(){
   depositDrafts.set(key,{fields:Object.fromEntries(new FormData(f)),step})
  }
  function changed(){refresh();remember()}
  f.oninput=changed
  f.onchange=changed
  function show(n){
   step=n
   review.hidden=true
   f.hidden=false
   parts.forEach((part,i)=>part.hidden=i!==n)
   $('#prev').hidden=n===0
   $('.tag').textContent='Étape '+(n+1)+' sur 3'
   $('.steps div').style.width=((n+1)*100/3)+'%'
   $('.steps').setAttribute('role','progressbar')
   $('.steps').setAttribute('aria-label','Progression de la saisie')
   $('.steps').setAttribute('aria-valuemin','0')
   $('.steps').setAttribute('aria-valuemax','3')
   $('.steps').setAttribute('aria-valuenow',String(n+1))
   $('#title').textContent=[pro?'Votre activité':'Service et lieu',pro?'Votre expérience':'Votre mission',pro?'Votre tarif':'Votre budget'][n]
   f.querySelector('.btn').textContent=n===2?'Vérifier ma demande':'Continuer'
   status.textContent=''
   dialog.scrollTop=0
   title.focus({preventScroll:true})
  }
  show(choice==='resume'&&saved?saved.step:0)
  $('#prev').onclick=()=>{show(step-1);remember()}
  $('#edit').onclick=()=>{show(2);remember()}
  let pending
  f.onsubmit=e=>{
   e.preventDefault()
   for(const field of parts[step].querySelectorAll('input,select,textarea'))if(!field.reportValidity())return
   if(!f.elements.city.value.trim()){status.textContent='Indiquez une ville.';return}
   if(step===0){show(1);remember();return}
   if(f.elements.details.value.trim().length<20){status.textContent='Précisez votre demande en 20 caractères minimum.';return}
   if(step===1&&pro&&[...parts[1].querySelectorAll('input')].some(x=>!x.value.trim())){status.textContent='Complétez votre profil.';return}
   if(step===1&&!pro){
    const needed=f.elements.required_skill.value.trim()
    if(needed&&(needed.length<2||!skillWords(needed))){status.textContent='Indiquez une compétence de 2 à 64 caractères ou laissez vide.';f.elements.required_skill.focus();return}
   }
   if(step===1){show(2);remember();return}
   $('.tag').textContent='Sokilé Trust'
   const data=Object.fromEntries([...new FormData(f)].map(([k,v])=>[k,v.trim()]))
   data.kind=pro?'service':'mission'
   if(!pro)data.required_skill=data.required_skill||null
   if(!data.city||data.details.length<20){status.textContent='Précisez la ville et ajoutez au moins 20 caractères de description.';return}
   data.price=refresh()
   delete data.unit
   if(!data.price){status.textContent='Montant invalide. '+quote.textContent;f.elements.price.focus();return}
   if(pro){
    data.profile={}
    for(const key of ['alias','training','languages','mobility','tools']){
     data.profile[key]=data[key]
     delete data[key]
    }
   }
   pending=data
   remember()
   status.textContent=''
   $('.summary').textContent=[heading,data.sector,data.city+' · '+data.country,data.frequency,...(data.required_skill?['Compétence : '+data.required_skill]:[]),...profileLines(data.profile),data.details].join('\n')
   review.querySelector('.quote').innerHTML=quote.innerHTML
   $('#title').textContent='Votre récapitulatif'
   f.hidden=true
   review.hidden=false
   dialog.scrollTop=0
   $('#confirm').focus()
  }
  $('#confirm').onclick=async()=>{
   if(!pending||depositPending.has(key))return
   const run=epoch, data=pending, submit=$('#confirm')
   depositPending.add(key)
   $('#edit').disabled=true
   submit.disabled=true
   status.textContent='Enregistrement…'
   try{
    if(api) await api(data)
    else {
     const deposited={...data,id:'draft'+sample.length,accepting:false}
     sample.unshift(deposited)
     if(pro)for(const m of demoJobs())notifyDemoMission(m,deposited)
    }
    depositDrafts.delete(key)
    if(run!==epoch)return
    open(api?'Demande enregistrée':'Simulation réussie')
    body.innerHTML='<p>'+(api?'Retrouvez votre dépôt privé dans Mon espace.':'Aucune donnée envoyée. Retrouvez cet essai dans Mon espace.')+'</p><div class="actions"><button class="btn">Voir mon espace</button></div>'
    body.querySelector('button').onclick=mine
   }catch(error){if(run===epoch)status.textContent=error.message}
   finally{depositPending.delete(key);submit.disabled=false;review.querySelector('#edit').disabled=false}
  }
 }
 function add(parent,tag,text,cls=''){
  const el=document.createElement(tag)
  el.textContent=text
  el.className=cls
  parent.append(el)
  return el
 }
 function action(parent,text,fn,cls='btn'){
  const b=add(parent,'button',text,cls)
  b.type='button'
  b.onclick=async()=>{
   b.disabled=true
   try{await fn()}catch(err){status.textContent=err.message}finally{b.disabled=false}
  }
 }
 const profileLines=p=>p?[[p.alias,p.training].filter(Boolean).join(' · '),[p.languages,p.mobility].filter(Boolean).join(' · '),p.tools].filter(Boolean):[]
 const examples=[
  ['Awa D.','Technicienne agricole','Français, wolof','25 km · transport inclus','Tableur, rapport photo','Disponible le samedi. Je contrôle les lignes de goutte-à-goutte et relève les anomalies.','25 000 XOF'],
  ['Moussa S.','Ingénieur agronome','Français, anglais','40 km · frais à convenir','GPS, photos, visioconférence','Suivi de cultures maraîchères. Disponible sous 48 h avec compte rendu écrit.','30 000 XOF']
 ].map(([alias,training,languages,mobility,tools,details,price],i)=>({id:i,profile:{alias,training,languages,mobility,tools},details,price,city:i?'Saly':'Mbour',frequency:'Récurrente'}))
 const demoMission={id:'farm',kind:'mission',sector:'Agriculture',country:'Sénégal',city:'Mbour',price:'30 000 XOF',frequency:'Récurrente',details:'Contrôler l’irrigation et transmettre six photos chaque samedi.',accepting:true}
 const demoService={kind:'service',id:0,sector:'Agriculture',country:'Sénégal',city:'Mbour',price:examples[0].price,details:'Irrigation et contrôle des pompes agricoles.',profile:{...examples[0].profile,alias:'Mon profil test'}}
 const synthetic=new Map()
 const demoNoticeKeys=new Set()
 const demoJobs=()=>[demoMission,...sample.filter(r=>r.kind==='mission')]
 const demoOffers=()=>[demoService,...sample.filter(r=>r.kind==='service')]
 const demoJob=id=>demoJobs().find(m=>m.id===id)
 function demoEligible(m,s){
  return m.accepting&&pilotMatches(m,s)&&!synthetic.get(s.id)?.some(x=>x.id===m.id&&x.applied)
 }
 function notifyDemoMission(m,s){
  const key=JSON.stringify([m.id,s.id])
  if(!demoEligible(m,s)||demoNoticeKeys.has(key))return
  demoNoticeKeys.add(key)
  notices.simulate('opportunity',()=>panel(s,m.id),m.sector,m.city,()=>demoEligible(m,s),m.country)
 }
 async function match(r,op,other,feedback){
  if(api)return api({action:op,item:r.id,other,feedback},true)
  if(!synthetic.has(r.id))synthetic.set(r.id,r===demoMission?examples:r===demoService?[{...demoMission}]:[])
  const list=synthetic.get(r.id)
  if(op==='list'){
   if(r.kind==='service'){
    for(const m of demoJobs()){
     let entry=list.find(x=>x.id===m.id)
     if(!entry&&demoEligible(m,r)){entry={...m};list.push(entry)}
     if(entry){
      entry.accepting=m.accepting
      const assigned=synthetic.get(m.id)?.find(v=>v.id===r.id)
      if(entry.applied&&assigned){entry.phase=assigned.phase;entry.shortlisted=assigned.shortlisted}
     }
    }
    return list.filter(x=>x.applied||demoJob(x.id)&&demoEligible(demoJob(x.id),r))
   }
   return list
  }
  if(op==='open'||op==='close'){
   r.accepting=op==='open'
   if(r.accepting)for(const svc of demoOffers())notifyDemoMission(r,svc)
   notices.refreshDemo()
   return
  }
  const choice=list.find(x=>x.id===other)
  if(op==='thread')return {phase:choice.phase||'pending',events:choice.events||[]}
  if(op==='evidence')return choice.events.find(e=>e.id===feedback.id).photos
  if(['message','report','revision','accepted'].includes(op)){
   choice.events??=[]
   choice.events.push({...feedback,id:String(choice.events.length+1),time:new Date(),type:op,
    count:feedback.photos?.length,body:op==='accepted'?'Prestation validée':feedback.body})
   choice.phase=({report:'delivered',revision:'assigned',accepted:'done'})[op]||choice.phase
   return
  }
  if(op==='photos')return choice.photos
  if(op==='rate'){
   Object.assign(choice,feedback,{photoCount:feedback.photos.length,rating:{count:1,avg:feedback.stars}})
   return
  }
  if(['assign','deliver','finish'].includes(op)){choice.phase={assign:'assigned',deliver:'delivered',finish:'done'}[op];return}
  if(['apply','withdraw'].includes(op)){
   const job=demoJob(other)
   if(op==='apply'&&(!job||!demoEligible(job,r)))throw Error('Mission indisponible.')
   choice.applied=op==='apply'
   if(job&&job!==demoMission){
    if(!synthetic.has(job.id))synthetic.set(job.id,[])
    const candidates=synthetic.get(job.id)
    if(choice.applied)candidates.push({...r,phase:'pending',applied:true})
    else{const i=candidates.findIndex(a=>a.id===r.id);if(i>=0)candidates.splice(i,1)}
    if(choice.applied)notices.simulate('application',()=>panel(job),job.sector,job.city,null,job.country)
   }
   notices.refreshDemo()
  }else choice.shortlisted=op==='star'
 }
 async function compress(file){
  if(file.size>20000000)throw Error('Photo trop lourde (20 Mo maximum).')
  const img=await createImageBitmap(file)
  try{
   const c=document.createElement('canvas')
   for(const max of [1200,900,640,420]){
    const scale=Math.min(1,max/Math.max(img.width,img.height))
    c.width=Math.max(1,Math.round(img.width*scale))
    c.height=Math.max(1,Math.round(img.height*scale))
    c.getContext('2d').drawImage(img,0,0,c.width,c.height)
    const b64=c.toDataURL('image/jpeg',.78).split(',')[1]
    if(b64.length<=320000)return b64
   }
   throw Error('Image trop complexe.')
  }finally{img.close()}
 }
 function photo(parent,b64){
  const img=add(parent,'img','')
  img.src='data:image/jpeg;base64,'+b64
  img.alt='Photo de la réalisation'
  return img
 }
 function review(r,a,back){
  open('Noter la prestation')
  const run=epoch
  $('.tag').textContent=api?'Mission terminée':'Simulation · Mission terminée'
  add(body,'b',a.profile.alias+' · '+r.sector)
  add(body,'p',r.city+' · '+r.country)
  const stars=add(body,'div','','stars')
  const label=add(body,'p','Votre note sur 5')
  label.setAttribute('aria-live','polite')
  let score=0
  const photos=[]
  for(let n=1;n<=5;n++){
   action(stars,'★',()=>{
    score=n
    label.textContent=['','Très décevant','Décevant','Correct','Très bien','Excellent'][n]+' · '+n+'/5'
    Array.from(stars.children).forEach((el,i)=>{
     el.classList.toggle('filled',i<n)
     el.setAttribute('aria-pressed',String(i===n-1))
    })
    send.disabled=busy
   },'star')
   stars.lastChild.setAttribute('aria-label',n+' sur 5')
  }
  const note=add(add(body,'label','Commentaire (facultatif)'),'textarea','')
  note.maxLength=800
  note.placeholder='Qu’avez-vous pensé du travail réalisé ?'
  note.rows=2
  add(body,'b','Photos de la réalisation')
  add(body,'p','Facultatif · 3 photos maximum','hint')
  const strip=add(body,'div','','strip')
  const upload=add(body,'input','')
  upload.type='file';upload.multiple=true;upload.accept='image/*';upload.hidden=true
  action(body,'+ Ajouter des photos',()=>upload.click(),'back')
  const picker=body.lastChild
  function render(){
   strip.replaceChildren()
   photos.forEach((v,i)=>{
    const box=add(strip,'div','')
    photo(box,v)
    action(box,'Retirer',()=>{photos.splice(i,1);render();status.textContent=''},'back')
   })
   picker.hidden=photos.length===3
  }
  let busy=false
  upload.onchange=async()=>{
   const files=Array.from(upload.files)
   upload.value=''
   if(files.length+photos.length>3){status.textContent='Limite de 3 photos.';return}
   busy=true;picker.disabled=send.disabled=true
   status.textContent='Préparation des photos…'
   try{
    for(const file of files)photos.push(await compress(file))
    if(epoch===run)status.textContent=''
   }catch{if(epoch===run)status.textContent='Photo illisible. Essayez un JPEG ou PNG de moins de 20 Mo.'}
   finally{busy=false;picker.disabled=false;send.disabled=!score;render()}
  }
  add(body,'small','Seule la moyenne et le nombre d’avis figurent sur la candidature. Commentaire privé. Après votre avis, vous pourrez autoriser chaque photo séparément dans le portfolio. Évitez les visages et les documents privés.')
  const controls=add(body,'div','','actions')
  action(controls,'Retour',back,'back')
  action(controls,api?'Envoyer mon avis':'Simuler l’envoi',async()=>{
   if(!score||busy)return
   picker.disabled=true
   try{
    await match(r,'rate',a.id,{stars:score,note:note.value.trim(),photos:[...photos]})
    if(epoch===run)await back()
   }finally{picker.disabled=false}
  })
  const send=controls.lastChild
  send.disabled=true
 }
 const demoVisibility=new Map()
 async function sharing(job,svc,slot,visible){
  if(api)return api({job,svc,slot,visible},'access')
  const key=JSON.stringify([job,svc])
  const selected=demoVisibility.get(key)||new Set()
  if(slot!==undefined){
   if(visible)selected.add(slot)
   else selected.delete(slot)
   demoVisibility.set(key,selected)
  }
  return [...selected]
 }
 async function gallery(svc,back,offset=0){
  open('Portfolio')
  const run=epoch
  $('.tag').textContent=api?'Réalisations publiques':'Simulation · Portfolio'
  if(back)action(body,'Retour',back,'back')
  status.textContent='Chargement…'
  try{
   const pics=api?await api({svc,skip_count:offset},'gallery'):
    [...synthetic].flatMap(([job,rows])=>[...(demoVisibility.get(JSON.stringify([job,svc]))||[])].map(i=>rows.find(x=>x.id===svc)?.photos?.[i]).filter(Boolean)).slice(offset,offset+6)
   if(run!==epoch)return
   status.textContent=''
   if(api&&pics.length)action(body,'Copier le lien public',async()=>{
    const link=new URL('/trust',location.origin)
    link.searchParams.set('portfolio',svc)
    try{await navigator.clipboard.writeText(link.href);status.textContent='Lien copié.'}
    catch{status.textContent=link.href}
   },'back')
   if(!pics.length)add(body,'p',offset?'Fin des réalisations.':'Aucune photo publique pour le moment.','tile')
   for(const v of pics)photo(body,v).className='fullphoto'
   if(offset)action(body,'Précédentes',()=>gallery(svc,back,offset-6),'back')
   if(pics.length===6)action(body,'Suivantes',()=>gallery(svc,back,offset+6),'back')
  }catch{if(run===epoch)status.textContent='Portfolio indisponible.'}
 }
 async function managePhotos(r,a,pro){
  const job=pro?a.id:r.id,svc=pro?r.id:a.id
  const back=()=>managePhotos(r,a,pro)
  const run=epoch
  const [pics,slots]=await Promise.all([match(r,'photos',a.id),sharing(job,svc)])
  if(run!==epoch)return
  open('Photos de la réalisation')
  $('.tag').textContent=api?'Visibilité des photos':'Simulation · Aucun envoi'
  action(body,'Retour',()=>panel(r),'back')
  for(const [i,v] of pics.entries()){
   const box=add(body,'article','','tile')
   photo(box,v).className='fullphoto'
   const shared=slots.includes(i)
   add(box,'b',shared?'Publique dans le portfolio':'Privée · Client et prestataire')
   if(pro)continue
   const save=async()=>{
    const active=epoch
    await sharing(job,svc,i,!shared)
    if(active===epoch)await back()
   }
   if(shared)action(box,'Retirer du portfolio',save,'back')
   else action(box,'Autoriser la publication',()=>{
    open('Rendre cette photo publique ?')
    $('.tag').textContent=api?'Portfolio du prestataire':'Simulation · Aucun envoi'
    photo(body,v).className='fullphoto'
    add(body,'p','Toute personne ayant accès au portfolio pourra voir et copier cette photo. Votre commentaire reste privé.')
    add(body,'p','Vérifiez vos droits et l’absence de visages, adresses ou documents privés. Vous pourrez retirer la photo, sans effacer les copies déjà faites.','hint')
    action(body,api?'Je confirme la publication':'Simuler la publication',save)
    action(body,'Garder privée',back,'back')
   })
  }
  action(body,'Voir le portfolio',()=>gallery(svc,back),'back')
 }
 const pilot={...demoMission,id:'followup',accepting:false}
 const pilotCandidate={...examples[0],phase:'assigned',applied:true,events:[
  {type:'message',client:true,body:'Pouvez-vous vérifier les deux rangées ce matin ?',time:new Date(Date.now()-5400000)},
  {type:'message',client:false,body:'Oui, je suis sur la parcelle. Je vous envoie le relevé après la visite.',time:new Date(Date.now()-3600000)}
 ]}
 synthetic.set(pilot.id,[pilotCandidate])
 async function thread(r,a,pro,mode='message'){
  const demo=!api&&r.kind==="mission"
  const send=(op,data)=>match(r,op,a.id,{...data,...(!api?{client:!pro}:{})})
  const refresh=()=>thread(r,a,pro)
  const run=epoch
  const {phase,events}=await send('thread')
  const mission=pro&&!demo?a:r
  const ongoing=recurring(mission.frequency)
  const visitKey={job:mission.id,svc:mission===r?a.id:r.id,pro,city:mission.city,sector:r.sector,country:r.country}
  const assigned=['assigned','delivered','done'].includes(phase)
  const support=disputes({...ctx,back:refresh})
  const blocked=phase==='delivered'&&!pro&&mode==='message'&&await support.isOpen(r,a)
  a.phase=phase
  if(run!==epoch)return
  const last=events.filter(e=>e.type==='report').at(-1)
  if((mode==='report'&&phase!=='assigned')||(mode==='revision'&&phase!=='delivered'))mode='message'
  open(mode==='report'?'Compte rendu':mode==='revision'?'Demander une précision':'Suivi de mission')
  const view=epoch
  $('.tag').textContent=demo?'Démo · '+(pro?'Prestataire':'Client'):'Échange privé'
  const controls=add(body,'div','','row')
  action(controls,'‹ Retour',mode==='message'?(r===pilot?mine:()=>panel(r)):refresh,'back')
  if(demo)action(controls,pro?'Vue client':'Vue prestataire',()=>thread(r,a,!pro),'back')
  else if(mode==='message')action(controls,'Actualiser',refresh,'back')
  add(body,'b',r.sector+' · '+(pro&&!demo?a.city:r.city))
  add(body,'p',(!pro?(a.profile?.alias||'Prestataire')+' · ':'')+({pending:'Candidature',assigned:'En cours',delivered:'À valider',done:'Terminée'}[phase]||'Candidature'),'hint')
  if(mode==='message')action(body,'Devis de la mission',()=>quoteUI.manage(r,a,pro,refresh),'back')
  if(assigned&&mode==='message'){
   const tools=add(body,'div','','hub-tools thread-tools')
   const agenda=calendar({...ctx,back:refresh})
   if(phase!=='done'){
    if(pro)action(tools,'Disponibilités',()=>agenda.manage(demo?{...a,country:r.country,sector:r.sector}:r),'hub-item')
    else action(tools,'Agenda',()=>agenda.book(r,a),'hub-item')
   }
   if(ongoing){
    action(tools,'Mes visites',()=>logbook.show(visitKey,refresh),'hub-item')
    tools.classList.add('with-visits')
   }
   action(tools,'Règlement',()=>funds.manage(r,a,pro),'hub-item')
   action(tools,'Litiges',()=>support.manage(r,a,pro),'hub-item')
  }
  const stream=add(body,'section','','stream')
  stream.setAttribute('aria-label','Historique de la mission')
  if(!events.length)add(stream,'p','Aucun message pour le moment.','hint')
  for(const event of events){
   const bubble=add(stream,'article','',event.type==='message'?(event.client!==pro?'sent':'received'):'document')
   add(bubble,'small',(event.client!==pro?'Vous':event.client?'Client':'Prestataire')+' · '+new Date(event.time).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}))
   if(event.type==='report')add(bubble,'b','Compte rendu')
   if(event.type==='revision')add(bubble,'b','Précision demandée')
   add(bubble,'p',event.body)
   if(event.count)action(bubble,'Photos privées ('+event.count+')',async()=>{
    const imgs=await send('evidence',{id:event.id})
    if(epoch!==view)return
    for(const pic of imgs)photo(bubble,pic).className='fullphoto'
    bubble.querySelector('button').remove()
   },'back')
  }
  stream.scrollTop=stream.scrollHeight
  if(phase==='done'){
   if(!pro&&!a.stars)action(body,'Noter la prestation',()=>review(r,a,api?()=>panel(r):refresh))
   if(a.stars)add(body,'p','Note de la mission · '+a.stars+'/5','context')
   return
  }
  if(mode==='message'&&phase==='assigned'&&pro)action(body,ongoing?'Rédiger le bilan final':'Rédiger le compte rendu',()=>thread(r,a,pro,'report'))
  if(mode==='message'&&phase==='delivered'&&!pro&&last){
   const buttons=add(body,'div','','decide')
   if(blocked)add(buttons,'p','Validation en attente de médiation.','hold')
   else action(buttons,'Valider la prestation',()=>{
    open('Valider la prestation ?')
    add(body,'p',last.body,'tile')
    add(body,'p','La mission sera terminée et vous pourrez noter le prestataire. Aucun paiement dans le pilote.','hint')
    action(body,'Confirmer la validation',async()=>{await send('accepted',{id:last.id});await refresh()})
    action(body,'Retour',refresh,'back')
   })
   action(buttons,'Demander une précision',()=>thread(r,a,pro,'revision'),'back')
  }
  // A revision belongs to the exact report being discussed. Never reuse it for a later report.
  const key=JSON.stringify([r.id,a.id,pro,mode,mode==='revision'?last?.id:null])
  const saved=exchangeDrafts.get(key)||{text:'',photos:[]}
  const remember=()=>{if(saved.text||saved.photos.length)exchangeDrafts.set(key,saved);else exchangeDrafts.delete(key)}
  if(exchangePending.has(key)){
   add(body,'p','Envoi en cours. Actualisez le suivi avant de recommencer.','hint')
   action(body,'Actualiser le suivi',refresh,'back')
   return
  }
  const input=add(add(body,'label',{message:'Message privé',report:'Observations et prochaines étapes',revision:'Point à vérifier'}[mode]),'textarea','')
  input.rows=mode==='message'?2:4
  input.maxLength=2000
  input.value=saved.text
  input.oninput=()=>{saved.text=input.value;remember()}
  input.placeholder=mode==='report'?'Ce que vous avez constaté, les points à confirmer et la suite proposée…':'Écrire ici…'
  const photos=saved.photos
  let loading=false
  if(mode==='report'){
   if(ongoing){
    add(body,'p','Le bilan final arrête la saisie des visites et passe la mission en validation. Documentez les rendez-vous passés ou annulez les futurs rendez-vous avant de transmettre.','hint')
    action(body,'Voir les visites',()=>logbook.show(visitKey,()=>thread(r,a,pro,'report')),'back')
   }
   add(body,'small','20 caractères minimum. Photos privées, hors portfolio.')
   const strip=add(body,'div','','strip')
   const upload=add(body,'input','')
   upload.type='file';upload.multiple=true;upload.accept='image/*';upload.hidden=true
   action(body,'+ Ajouter des photos (3 max.)',()=>upload.click(),'back')
   const picker=body.lastChild
   function render(){
    strip.replaceChildren()
    photos.forEach((v,i)=>{
     const box=add(strip,'div','')
     photo(box,v)
     action(box,'Retirer',()=>{if(!exchangePending.has(key)&&!loading){photos.splice(i,1);remember();render()}},'back')
    })
    picker.hidden=photos.length===3
   }
   render()
   upload.onchange=async()=>{
    const files=[...upload.files];upload.value=''
    if(loading||exchangePending.has(key))return
    if(files.length+photos.length>3){status.textContent='3 photos maximum.';return}
    picker.disabled=loading=true
    status.textContent='Préparation des photos…'
    try{
     const result=await Promise.all(files.map(compress))
     if(epoch!==view||!dialog.open)return
     photos.push(...result);remember()
     status.textContent=''
    }catch{if(epoch===view)status.textContent='Photo illisible ou supérieure à 20 Mo.'}
    finally{loading=picker.disabled=false;if(epoch===view&&dialog.open)render()}
   }
  }
  add(body,'p','Saisie gardée sur cette page jusqu’au rechargement.','draft-note')
  action(body,'Effacer ma saisie',()=>{
   if(loading||exchangePending.has(key))return
   input.value=saved.text=''
   saved.photos.splice(0)
   remember()
   return thread(r,a,pro,mode)
  },'back')
  action(body,{message:'Envoyer',report:'Transmettre le compte rendu',revision:'Envoyer ma demande'}[mode],async()=>{
   if(loading||exchangePending.has(key))return
   const text=input.value.trim()
   if(!text||mode==='report'&&text.length<20){status.textContent=mode==='report'?'20 caractères minimum.':'Écrivez votre message.';input.focus();return}
   saved.text=input.value
   remember()
   exchangePending.add(key)
   input.disabled=true
   try{
    if(mode==='report'&&ongoing){
     const count=await logbook.pending({job:visitKey.job,svc:visitKey.svc})
     if(epoch!==view||!dialog.open)return
     if(count){status.textContent=count+' rendez-vous à traiter avant le bilan final. Consultez Mes visites ou l’agenda.';return}
    }
    await send(mode,{body:text,id:last?.id,photos:[...photos]})
    exchangeDrafts.delete(key)
    if(!api)notices.simulate(mode,()=>thread(r,a,demo?!pro:pro),r.sector,r.city)
   }finally{exchangePending.delete(key);input.disabled=false}
   if(epoch===view&&dialog.open)await refresh()
  })
 }
 function progress(el,r,a,pro){
  const back=()=>panel(r)
  if(!pro){
   void checksUI.badge(el,a.id)
   action(el,'Portfolio',()=>gallery(a.id,back),'back')
   const count=a.rating?.count||0
   add(el,'b',count?'★ '+a.rating.avg.toLocaleString('fr-FR')+'/5 · '+count+' avis':'Aucun avis','rating')
  }
  if(!pro||a.applied)action(el,a.phase==='assigned'&&pro?'Envoyer un compte rendu':a.phase==='delivered'&&!pro?'Examiner le compte rendu':'Messages et suivi',()=>thread(r,a,pro),'back')
  if(!pro||a.applied)action(el,'Devis de la mission',()=>quoteUI.manage(r,a,pro,back),'back')
  if(a.stars){
   add(el,'p','Note de la mission · '+a.stars+'/5','context')
   if(a.note)add(el,'p',a.note)
   if(a.photoCount)action(el,'Voir les photos ('+a.photoCount+')',()=>managePhotos(r,a,pro),'back')
   return true
  }
  if(a.phase==='done'){
   if(!pro)action(el,'Noter la prestation',()=>review(r,a,back))
   return true
  }
  if(a.phase==='delivered'||a.phase==='assigned')return true
  if(!pro&&a.shortlisted)action(el,'Confier la mission',()=>quoteUI.manage(r,a,false,back))
  return false
 }
 async function panel(r,highlighted=null){
  const pro=r.kind==='service'
  open(pro?'Missions compatibles':'Candidatures')
  const run=epoch
  $('.tag').textContent=api?'Sokilé Trust':'Exemple fictif'
  action(body,'‹ Mon espace',mine,'back')
  add(body,'p',r.sector+' · '+r.city+', '+r.country,'context')
  if(!pro){
   add(body,'small',r.accepting?'Ouverte aux candidatures':'Candidatures fermées')
   action(body,r.accepting?'Fermer les candidatures':'Ouvrir les candidatures',()=>{
    if(!r.accepting){
     open('Partager cette mission ?')
     add(body,'p','Les prestataires correspondant au pays, à la ville, au secteur et à la compétence demandée verront le budget, la fréquence et vos instructions. Retirez toute coordonnée privée avant le dépôt.')
     add(body,'p',[r.city,r.frequency,r.required_skill,r.details].filter(Boolean).join(' · '),'tile')
     money.price(body,r.price,r.country)
     action(body,'Confirmer l’ouverture',async()=>{await match(r,'open');r.accepting=true;await panel(r)})
     action(body,'Annuler',()=>panel(r),'back')
    }else return match(r,'close').then(()=>{r.accepting=false;return panel(r)})
   },'back')
  }
  money.selector(body)
  const rows=await match(r,'list')
  if(run!==epoch)return
  if(!rows.length)add(body,'p',pro?'Aucune mission correspondant à votre ville, secteur et compétences pour le moment.':'Aucune candidature reçue.','tile')
  const ordered=highlighted===null?rows:[...rows].sort((a,b)=>Number(b.id===highlighted)-Number(a.id===highlighted))
  if(highlighted!==null&&ordered[0]?.id!==highlighted)add(body,'p','La mission signalée n’est plus disponible.','hint')
  for(const a of ordered){
   const el=add(body,'article','','tile candidate')
   add(el,'small',{assigned:'En cours',delivered:'À valider',done:'Terminée'}[a.phase]||(a.shortlisted?'Présélectionné':pro?(a.applied?'Candidature envoyée':'Mission ouverte'):'Profil déclaratif'))
   add(el,'h3',pro?a.city:a.profile?.alias||'Prestataire')
   if(pro&&a.id===highlighted)add(el,'b','Mission de l’alerte')
   if(pro&&a.required_skill)add(el,'p','Compétence recherchée : '+a.required_skill)
   money.price(el,a.price,r.country)
   if(!pro)add(el,'p',a.city+' · '+a.frequency)
   else add(el,'p',a.frequency+(a.accepting?'':' · Candidatures fermées'))
   for(const line of profileLines(a.profile).slice(1))add(el,'p',line)
   if(a.profile?.training)add(el,'p',a.profile.training)
   add(el,'p',a.details)
   if(progress(el,r,a,pro))continue
   const op=pro?(a.applied?'withdraw':'apply'):(a.shortlisted?'unstar':'star')
   action(el,{star:'Présélectionner',unstar:'Retirer de la sélection',apply:'Voir avant de postuler',withdraw:'Retirer ma candidature'}[op],async()=>{
    if(op==='apply'){
     open('Envoyer ma candidature ?')
     add(body,'p','Le client recevra votre profil, votre expérience et votre tarif. Aucune réservation à ce stade.')
     add(body,'p',[...profileLines(r.profile),r.details].filter(Boolean).join(' · '),'tile')
     money.price(body,r.price,r.country)
     action(body,'Envoyer ma candidature',async()=>{await match(r,op,a.id);await panel(r)})
     action(body,'Retour',()=>panel(r),'back')
    }else{await match(r,op,a.id);await panel(r)}
   })
  }
 }
 const ctx={root,body,open,add,action,status,api,back:mine,estimate,money,
  appointment(job,svc,client,text){
   if(api)return
   const mission=job===pilot.id?pilot:demoJob(job)
   if(!mission)return
   const candidate=synthetic.get(job)?.find(row=>row.id===svc)
   if(!candidate)return
   match(mission,'message',svc,{body:text,client})
   notices.simulate('message',()=>thread(mission,candidate,client),mission.sector,mission.city)
  }
 }
 const logbook=visits({...ctx,compress,photo,simulateMessage:ctx.appointment,
  missionFor({job,svc}){
   const mission=job===pilot.id?pilot:demoJob(job)
   if(!mission)return
   const candidate=synthetic.get(job)?.find(row=>row.id===svc)
   return {...mission,phase:candidate?.phase}
  }
 })
 const checksUI=checks(ctx)
 const mediator=disputes(ctx)
 const quoteUI=quotes({...ctx,match,demoChanged(r,a,pro,op){
  if(op==='offer'&&r===demoService){
   notices.simulate('message',()=>quoteUI.manage(demoMission,examples[0],false,()=>panel(demoMission)),r.sector,r.city)
  }
 }})
 const funds=payments({...ctx,back:(r,a,pro)=>thread(r,a,pro),isOpen:mediator.isOpen,acceptedQuote:quoteUI.accepted})
 const planner=calendar(ctx)
 const finance=financePanel(ctx)
 const exampleProfile={...demoService,...pilotCandidate,kind:'service',country:'Sénégal',sector:'Agriculture'}
 const notices=inbox({...ctx,visit:async event=>{
  const run=epoch
  const rows=await api()
  const r=rows.find(x=>x.id===event.item)
  if(run!==epoch)return
  if(!r)throw Error('Cette demande n’est plus disponible.')
  if(event.category==='check')return checksUI.manage(r)
  if(event.category==='opportunity')return panel(r,event.other)
  if(['application','shortlist','assigned','review'].includes(event.category))return panel(r)
  const list=await match(r,'list')
  const a=list.find(x=>x.id===event.other)
  if(run!==epoch)return
  if(!a||r.kind==='service'&&!a.applied)return panel(r)
  const pro=r.kind==='service'
  if(event.category==='dispute')return disputes({...ctx,back:()=>thread(r,a,pro)}).manage(r,a,pro)
  return thread(r,a,pro)
 }})
 if(!api){
  notices.simulate('application',()=>panel(demoMission))
  notices.simulate('message',()=>thread(pilot,pilotCandidate,false))
  notifyDemoMission(demoMission,demoService)
 }
 function dashboard(staff,total){
  money.selector(body,'Devise d’affichage')
  logbook.reminders(add(body,'div',''),mine)
  if(!api){
   $('.tag').textContent='Démo privée · Sans paiement'
   const tile=add(body,'div','','current-mission')
   add(tile,'small','AGRICULTURE   /   SÉNÉGAL')
   add(tile,'h3','Suivi d’irrigation à Mbour')
   add(tile,'p','Awa D. · '+({assigned:'En cours',delivered:'À valider',done:'Terminée'}[pilotCandidate.phase]))
   money.price(tile,pilotCandidate.price,pilot.country)
   action(tile,'Suivre une mission',()=>thread(pilot,pilotCandidate,true))
   action(tile,'Mes visites',()=>logbook.show({...pilot,job:pilot.id,svc:pilotCandidate.id,pro:true},mine),'back')
   const tools=add(body,'div','','hub-tools')
   action(tools,'Agenda',()=>calendar({...ctx,back:mine}).book(pilot,pilotCandidate),'hub-item')
   action(tools,'Règlement',()=>funds.manage(pilot,pilotCandidate,false),'hub-item')
   action(tools,'Litiges',()=>mediator.manage(pilot,pilotCandidate,false),'hub-item')
  }
  const link=(title,fn)=>{
   const b=add(body,'div','','hub-link')
   action(b,title,fn,'hub-button')
   add(b,'b','›').setAttribute('aria-hidden','true')
  }
  if(depositDrafts.has('mission'))link('Reprendre une demande',()=>form(false))
  if(depositDrafts.has('service'))link('Reprendre une offre de service',()=>form(true))
  link(api?'Rapprochement financier · Accès réservé':'Simuler le rapprochement financier',finance.show)
  link('Notifications'+(total?' · '+total+' non lue'+(total>1?'s':''):''),()=>notices.show())
  if(!api){
   add(body,'h3','Côté client','hub-group')
   link('Comparer deux candidatures',()=>panel(demoMission))
   link('Tester la notation',()=>$('#testReview').click())
   add(body,'h3','Côté prestataire','hub-group')
   link('Mes disponibilités',()=>planner.manage(exampleProfile))
   link('Mes vérifications',()=>checksUI.manage(exampleProfile))
   link('Tester une candidature',()=>panel(demoService))
  }
  if(staff){
   const admin=add(body,'details','','staff-tools')
   add(admin,'summary',api?'Administration':'Simuler la gestion des dossiers')
   action(admin,'Contrôles des profils',()=>checksUI.admin(),'back')
   action(admin,'Médiation',()=>mediator.admin(),'back')
  }
 }
 async function mine(){
  open('Mon espace')
  const run=epoch
  status.textContent='Chargement…'
  try{
   const [rows,info]=await Promise.all([api?api():sample,notices.request('count')])
   if(run!==epoch)return
   status.textContent=''
   dashboard(info.staff,info.total)
   if(rows.length)add(body,'h3','Mes dépôts','hub-group')
   else if(api)add(body,'p','Aucun dépôt personnel.','context')
   for(const r of rows){
    const card=document.createElement('article')
    card.className='tile'
    for(const text of [r.kind==='service'?'Prestation':'Mission',r.sector+' · '+r.city+', '+r.country,r.frequency,...(r.required_skill?['Compétence : '+r.required_skill]:[]),...profileLines(r.profile),r.details,api?(r.accepting?'Ouverte':'Privé'):'Simulation']){
     const p=document.createElement('p');p.textContent=text;p.style.overflowWrap='anywhere';card.append(p)
    }
    if(r.price)money.price(card,r.price,r.country)
    if(r.kind==='service'){
     action(card,'Mes disponibilités',()=>planner.manage(r),'back')
     action(card,'Mes vérifications',()=>checksUI.manage(r),'back')
     action(card,'Mon portfolio',()=>gallery(r.id,mine),'back')
    }
    if(r.kind==='mission'||r.profile)action(card,r.kind==='mission'?'Gérer les candidatures':'Voir les missions compatibles',()=>panel(r))
    body.append(card)
   }
  }catch(error){if(run===epoch)status.textContent=error.message}
 }
 $('#need').onclick=()=>form(false,16,query.value)
 $('#work').onclick=()=>form(true)
 $('#mine').onclick=mine
 const requested=new URLSearchParams(location.search).get('portfolio')
 if(api&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requested||''))gallery(requested)

 if(!api){
  $('#tryThread').hidden=false
  $('#tryThread').onclick=()=>thread(pilot,pilotCandidate,true)
  const finished={...demoMission,id:'completed',accepting:false}
  synthetic.set('completed',[{...examples[0],phase:'done',shortlisted:true}])
  const test=()=>panel(finished)
  $('#testReview').hidden=false
  $('#testReview').onclick=test
  const demo=$('#demo')
  demo.hidden=false
  demo.onclick=()=>panel(demoMission)
 }
 return {sync:notices.sync,stop:()=>{epoch++;notices.stop();money.stop();dialog.close()}}
}
