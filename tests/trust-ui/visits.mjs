// Run after mounting TrustPilot in its default in-memory demo.
export async function testVisits(){
 const root=document.querySelector('#trust')
 const find=s=>root.querySelector(s)
 const pause=()=>new Promise(resolve=>setTimeout(resolve,35))
 function check(ok,label){if(!ok)throw Error(label)}
 async function click(text){
  const button=[...root.querySelectorAll('dialog button')].find(b=>b.textContent===text)
  check(button&&!button.disabled,'Bouton indisponible '+text)
  button.click()
  await pause()
  const modal=find('dialog')
  check(modal.scrollWidth<=modal.clientWidth,'Débordement après '+text)
 }
 const edit=(node,value)=>{node.value=value;node.dispatchEvent(new Event('input',{bubbles:true}))}
 find('#mine').click()
 await pause()
 await click('Mes visites')
 await click('Ajouter une visite')
 await click('Transmettre la visite')
 check(document.activeElement===find('textarea'),'Focus sur le champ incomplet')
 const notes=['La première rangée est irriguée. Deux raccords à remplacer.','Les deux raccords ont été remplacés. Aucune fuite constatée.']
 for(let i=0;i<2;i++){
  if(i)await click('Ajouter une visite')
  const date=new Date(Date.now()-(2-i)*7*86400000).toISOString().slice(0,10)+'T09:30'
  edit(find('.visits input'),date)
  edit(find('textarea'),notes[i])
  if(i===1){
   const canvas=document.createElement('canvas')
   canvas.width=canvas.height=12
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'))
   const files=new DataTransfer()
   files.items.add(new File([blob],'test.jpg',{type:'image/jpeg'}))
   const upload=find('.visits input[type=file]')
   upload.files=files.files
   upload.dispatchEvent(new Event('change'))
   for(let j=0;j<30&&!find('.strip img');j++)await pause()
   check(find('.strip img'),'Photo facultative')
  }
  await click('‹ Mes visites')
  await click('Reprendre ma visite')
  check(find('textarea').value===notes[i]&&find('.visits input').value===date,'Reprise du brouillon')
  await click('Transmettre la visite')
  check(find('.visit-success'),'Transmission de visite')
 }
 await click('‹ Retour')
 await click('Suivre une mission')
 await click('Vue client')
 await click('Mes visites')
 check(!find('.visits .btn'),'Lecture seule côté client')
 const entries=root.querySelectorAll('.visit-note p')
 check(entries.length===2&&entries[0].textContent===notes[1]&&entries[1].textContent===notes[0],'Historique client')
 check(!find('dialog').innerText.includes('Noter la prestation'),'La mission demeure ouverte')
 check(!find('.visit-note img'),'Photo non chargée par défaut')
 await click('Photos privées (1)')
 check(find('.visit-note img'),'Photo privée sur demande')
 // The first demo slot starts tomorrow at 09:00 UTC. Move only the demo clock.
 const clock=Date.now
 const start=new Date(clock()+86400000).setUTCHours(9,0,0,0)
 try{
  find('#close').click()
  await pause()
  find('#mine').click()
  await pause()
  await click('Agenda')
  await click('Choisir cet horaire')
  await click('Confirmer le rendez-vous')
  Date.now=()=>start-3600000
  await click('‹ Retour')
  check(find('.visit-reminder b')?.textContent==='Dans les 24 heures','Rappel avant visite')
  Date.now=()=>start+3600000
  await click('Voir les visites')
  await click('Documenter cette visite')
  edit(find('textarea'),'La pompe fonctionne après le remplacement du filtre.')
  await click('Transmettre la visite')
  check(root.querySelectorAll('.visit-note').length===3,'Rendez-vous documenté')
  await click('‹ Retour')
  check(!find('.visit-reminder'),'Rappel retiré')
 }finally{Date.now=clock}
 return 'Visites OK '+innerWidth
}
