export async function testOpportunities(){
 const root=document.querySelector('#trust')
 const find=s=>root.querySelector(s)
 const pause=()=>new Promise(resolve=>setTimeout(resolve,65))
 function check(ok,label){if(!ok)throw Error(label)}
 async function click(text,container=root){
  const button=[...container.querySelectorAll('button')].find(b=>b.textContent===text&&!b.closest('[hidden]'))
  check(button&&!button.disabled,'Bouton indisponible '+text)
  button.click();await pause()
  check(find('dialog').scrollWidth<=find('dialog').clientWidth,'Débordement après '+text)
 }
 const edit=(name,value)=>{
  const field=find('[name="'+name+'"]')
  check(field,'Champ absent '+name)
  field.value=value
  field.dispatchEvent(new Event('input',{bubbles:true}))
  field.dispatchEvent(new Event('change',{bubbles:true}))
 }
 const close=async()=>{if(find('dialog').open){find('#close').click();await pause()}}
 const enter=async selector=>{await close();find(selector).click();await pause()}
 const opportunities=()=>[...find('.inbox').querySelectorAll('button')].filter(b=>b.textContent==='Nouvelle mission compatible').length
 const need='irrigation'
 const note='Contrôle fictif du bassin et relevé du niveau de la pompe.'
 const requestCard=()=>[...root.querySelectorAll('dialog article.tile')].find(x=>x.innerText.includes(note))
 await enter('#alerts')
 check(opportunities()===1,'Alerte initiale fictive')
 await enter('#need')
 edit('sector','Agriculture');edit('country','Sénégal');edit('city','Mbour')
 await click('Continuer')
 edit('required_skill','!!!');edit('details',note)
 await click('Continuer')
 check(document.activeElement===find('[name=required_skill]'),'Compétence non valide')
 edit('required_skill',need)
 await click('Continuer')
 edit('price','25000')
 await click('Vérifier ma demande')
 check(find('.summary').innerText.includes(need),'Compétence dans le récapitulatif')
 await click('Simuler le dépôt')
 await click('Voir mon espace')
 await click('Gérer les candidatures',requestCard())
 await click('Ouvrir les candidatures')
 await click('Confirmer l’ouverture')
 await enter('#alerts')
 check(opportunities()===2,'Nouvelle alerte après ouverture')
 await enter('#mine')
 await click('Gérer les candidatures',requestCard())
 await click('Fermer les candidatures')
 await enter('#alerts')
 check(opportunities()===1,'Alerte retirée après clôture')
 await enter('#mine')
 await click('Gérer les candidatures',requestCard())
 await click('Ouvrir les candidatures')
 await click('Confirmer l’ouverture')
 await enter('#alerts')
 check(opportunities()===2,'Pas de doublon après réouverture')
 await click('Nouvelle mission compatible')
 check(find('.candidate').innerText.includes('Mission de l’alerte'),'Alerte ouvre la demande précise')
 check(find('.candidate').innerText.includes(need)&&find('.candidate').innerText.includes(note),'Compétence et détail affichés')
 await click('Voir avant de postuler',find('.candidate'))
 await click('Envoyer ma candidature')
 check(find('#body').innerText.includes('Candidature envoyée'),'Candidature fictive')
 await enter('#alerts')
 check(opportunities()===1,'Alerte retirée après candidature')
 await enter('#mine')
 await click('Gérer les candidatures',requestCard())
 check(find('#body').innerText.includes('Mon profil test'),'Candidature côté client')
 // Skill mismatch does not produce an opportunity.
 await enter('#need')
 edit('sector','Agriculture');edit('country','Sénégal');edit('city','Mbour')
 await click('Continuer');edit('required_skill','menuiserie');edit('details','Recherche fictive de travaux de menuiserie.')
 await click('Continuer');edit('price','25000');await click('Vérifier ma demande');await click('Simuler le dépôt');await click('Voir mon espace')
 const mismatch=[...root.querySelectorAll('dialog article.tile')].find(x=>x.innerText.includes('Recherche fictive'))
 await click('Gérer les candidatures',mismatch);await click('Ouvrir les candidatures');await click('Confirmer l’ouverture')
 await enter('#alerts');check(opportunities()===1,'Aucune alerte pour compétence incompatible')
 return 'Alertes compatibles, clôture, candidature et absence de doublons OK '+innerWidth
}
