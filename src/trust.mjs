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
  $('#pilot').textContent='Démonstration · Les essais restent en mémoire sur cette page et disparaissent au rechargement. Aucun envoi.'
  $('.brand').href='#trust'
  $('a[href="/"]').href='https://www.sokile.com/'
 }
 function cards(expanded){
  const grid=$('#sectors')
  grid.replaceChildren()
  sectors.slice(0,expanded?17:4).forEach(([name,desc],i)=>{
    const b=document.createElement('button')
    b.className='tile'
    b.innerHTML=`<span class="tag">${String(i+1).padStart(2,'0')} &nbsp; ↗</span><strong>${name}</strong><small>${desc}</small>`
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
  <label>${pro?'Tarif souhaité':'Budget indicatif'} par intervention (facultatif)<input name="price" maxlength="55" placeholder="Montant et devise, ex. 25 000 FCFA"></label>
  <small>Ne saisissez ni coordonnées, ni adresse exacte, ni document personnel. ${api?'Votre demande sera liée à votre compte Sokilé pour examen.':'Utilisez des données fictives.'}</small>
  <div class="actions"><button class="btn">${api?'Déposer ma demande':'Simuler le dépôt'}</button></div></form>`
  const f=$('form')
  if(index!=null) f.elements.sector.selectedIndex=index+1
  f.onsubmit=async e=>{
   e.preventDefault()
   const run=epoch
   const data=Object.fromEntries([...new FormData(f)].map(([k,v])=>[k,v.trim()]))
   data.kind=pro?'service':'mission'
   if(!data.city||data.details.length<20){status.textContent='Précisez la ville et ajoutez au moins 20 caractères de description.';return}
   const submit=f.querySelector('button')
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
   finally{submit.disabled=false}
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
