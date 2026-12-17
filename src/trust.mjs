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
// Indicative only. No charges or transfers are initiated by the pilot.
export function estimate(raw,unit){
 const input=raw.trim().replace(',','.')
 const scale=unit==='EUR'?100:1
 if(!['EUR','XOF','XAF'].includes(unit)||!(/^[0-9]{1,9}([.][0-9]{1,2})?$/.test(input))||(scale===1&&input.includes('.')))return null
 const total=Math.round(Number(input)*scale)
 if(total<5)return null
 const fee=Math.round(total/5)
 return {total,fee,net:total-fee,scale}
}
export function mount(root, countries, api) {
 const $=q=>root.querySelector(q), dialog=$('dialog'), body=$('#body'), status=$('.status')
 const options=list=>list.map(x=>`<option>${x}</option>`).join('')
 const sample=[]
 let epoch=0
 function open(title){
   epoch++
   $('#title').textContent=title
   body.replaceChildren()
   status.textContent=''
   dialog.showModal()
   dialog.scrollTop=0
 }
 $('#close').onclick=()=>dialog.close()
 dialog.onclose=()=>epoch++
 if(!api){
  $('#pilot').textContent='Démo privée · Aucun envoi ni paiement.'
  $('.brand').href='#trust'
  $('a[href="/"]').href='https://www.sokile.com/'
 }
 function cards(expanded){
  const grid=$('#sectors')
  grid.replaceChildren()
  sectors.slice(0,expanded?17:4).forEach(([name,desc],i)=>{
    const b=document.createElement('button')
    b.className='tile'
    b.innerHTML=`<span class="tag">${String(i+1).padStart(2,'0')} &nbsp;</span><strong>${name}</strong><small>${desc}</small>`
    b.onclick=()=>form(false,i)
    grid.append(b)
  })
  $('#all').textContent=expanded?'Réduire ↑':'Voir les 17 catégories ↓'
  $('#all').setAttribute('aria-expanded',String(expanded))
  $('#all').onclick=()=>cards(!expanded)
 }
 cards(false)
 function form(pro,index){
  open(pro?'Proposer mes services':'Confier une mission')
  body.innerHTML=`<form>
  <label>Secteur<select name="sector" required><option value="">Choisir un secteur</option>${options(sectors.map(s=>s[0]))}</select></label>
  <div class="pair"><label>Pays d’intervention<select required name="country"><option value="">Choisir</option>${options(countries)}</select></label>
  <label>Ville ou commune<input name="city" required maxlength="80" pattern=".*[^ ].*" placeholder="Ex. Mbour"></label></div>
  <label>${pro?'Disponibilité':'Fréquence'}<select name="frequency">${options(['Ponctuelle','Récurrente','Longue durée'])}</select></label>
  <label>${pro?'Compétences, expérience et disponibilités':'Instructions, dates et compte rendu attendu'}<textarea rows="4" name="details" minlength="20" maxlength="1600" required placeholder="${pro?'Ex. Technicienne agricole, disponible le samedi…':'Ex. Deux visites par mois et un relevé des quantités…'}"></textarea></label>
  <div class="pair"><label>Prix client par intervention<input name="price" inputmode="decimal" maxlength="12" required placeholder="Ex. 100"></label>
  <label>Devise<select name="unit"><option>EUR</option><option id="local" disabled>FCFA</option></select></label></div>
  <div class="quote" aria-live="polite"></div>
  <small>Ne saisissez ni coordonnées, ni adresse exacte, ni document personnel. ${api?'Votre demande sera liée à votre compte Sokilé pour examen.':'Utilisez des données fictives.'}</small>
  <div class="actions"><button class="btn">Vérifier le montant →</button></div></form>
  <div class="review" hidden><p class="summary"></p><div class="quote"></div><small>Ce récapitulatif ne vaut ni commande ni engagement de paiement.</small>
  <div class="actions"><button class="btn" id="confirm">${api?'Déposer ma demande':'Simuler le dépôt'}</button><button id="edit">Modifier</button></div></div>`
  const f=$('form')
  if(index!=null) f.elements.sector.selectedIndex=index+1
  const review=$('.review'), quote=f.querySelector('.quote')
  function refresh(){
   const country=f.elements.country.value
   const local=$('#local')
   local.disabled=!country
   local.textContent=!country?'FCFA':['Cameroun','Gabon','Tchad','Centrafrique','Congo'].includes(country)?'XAF':'XOF'
   const unit=f.elements.unit.value
   const amount=estimate(f.elements.price.value,unit)
   if(!amount){
    quote.textContent='Simulation de commission à 20 %. '+(unit==='EUR'?'Saisissez un prix positif en euros (2 décimales maximum).':'Saisissez un prix en francs CFA entiers.')
    return null
   }
   const fmt=v=>(v/amount.scale).toLocaleString('fr-FR',{minimumFractionDigits:unit==='EUR'?2:0})+' '+(unit==='EUR'?'€':unit)
   quote.innerHTML=[['Prix client',amount.total],['Commission simulée · 20 %',amount.fee],['Part du prestataire',amount.net]].map(([label,v])=>`<div class="row"><span>${label}</span><b>${fmt(v)}</b></div>`).join('')+'<small>Par intervention, avant frais de paiement, change et fiscalité. Tarif expérimental.</small>'
   return (amount.total/amount.scale)+' '+unit
  }
  f.oninput=refresh
  f.onchange=refresh
  refresh()
  const heading=$('#title').textContent
  $('#edit').onclick=()=>{review.hidden=true;f.hidden=false;$('#title').textContent=heading;status.textContent='';dialog.scrollTop=0}
  let pending
  f.onsubmit=e=>{
   e.preventDefault()
   const run=epoch
   const data=Object.fromEntries([...new FormData(f)].map(([k,v])=>[k,v.trim()]))
   data.kind=pro?'service':'mission'
   if(!data.city||data.details.length<20){status.textContent='Précisez la ville et ajoutez au moins 20 caractères de description.';return}
   data.price=refresh()
   delete data.unit
   if(!data.price){status.textContent='Montant invalide. Minimum 0,05 EUR ou 5 FCFA.';return}
   pending=data
   status.textContent=''
   $('.summary').textContent=[heading,data.sector,data.city+' · '+data.country,data.frequency,data.details].join('\n')
   review.querySelector('.quote').innerHTML=quote.innerHTML
   $('#title').textContent='Votre récapitulatif'
   f.hidden=true
   review.hidden=false
   dialog.scrollTop=0
   $('#confirm').focus()
  }
  $('#confirm').onclick=async()=>{
   const run=epoch, data=pending, submit=$('#confirm')
   $('#edit').disabled=true
   submit.disabled=true
   status.textContent='Enregistrement…'
   try{
    if(api) await api(data)
    else sample.unshift(data)
    if(run!==epoch)return
    open(api?'Demande enregistrée':'Simulation réussie')
    body.innerHTML='<p>'+(api?'En attente d’examen. Aucune mise en relation à ce stade.':'Aucune donnée envoyée. Retrouvez cet essai dans Mon espace.')+'</p><div class="actions"><button class="btn">Voir mon espace</button></div>'
    body.querySelector('button').onclick=mine
   }catch(error){if(run===epoch)status.textContent=error.message}
   finally{submit.disabled=false;review.querySelector('#edit').disabled=false}
  }
 }
 async function mine(){
  open('Mon espace')
  const run=epoch
  status.textContent='Chargement…'
  try{
   const rows=api?await api():sample
   if(run!==epoch)return
   status.textContent=rows.length?'':'Aucune demande pour le moment.'
   for(const r of rows){
    const card=document.createElement('article')
    card.className='tile'
    for(const text of [r.kind==='service'?'Prestation':'Mission',r.sector+' · '+r.city+', '+r.country,r.frequency+(r.price?' · '+r.price:''),r.details,api?'En attente d’examen':'Simulation']){
     const p=document.createElement('p');p.textContent=text;p.style.overflowWrap='anywhere';card.append(p)
    }
    body.append(card)
   }
  }catch(error){if(run===epoch)status.textContent=error.message}
 }
 $('#need').onclick=()=>form(false)
 $('#work').onclick=()=>form(true)
 $('#mine').onclick=mine
}
