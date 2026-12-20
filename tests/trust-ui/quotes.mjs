export async function testQuotes(){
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
 const val=name=>find('[name="'+name+'"]').value
 const close=async()=>{find('#close').click();await pause()}
 find('#mine').click();await pause()
 await click('Tester une candidature')
 await click('Voir avant de postuler')
 await click('Envoyer ma candidature')
 await click('Devis de la mission')
 await click('Modifier mon devis')
 edit('quote_unit','CAD')
 check(!val('quote_amount'),'Devise changée : montant vidé')
 edit('quote_amount','53.26')
 edit('quote_scope','Vérification de la pompe et compte rendu avec relevés.')
 await close()
 find('#mine').click();await pause()
 await click('Tester une candidature')
 await click('Devis de la mission')
 await click('Modifier mon devis')
 check(val('quote_amount')==='53.26'&&val('quote_unit')==='CAD','Brouillon repris')
 await click('Transmettre le devis')
 check(find('#body').innerText.includes('Version 2'),'Nouvelle version proposée')
 await close()
 find('#mine').click();await pause()
 await click('Comparer deux candidatures')
 const card=find('.candidate')
 await click('Présélectionner',card)
 await click('Confier la mission',find('.candidate'))
 check(find('#body').innerText.includes('Version 2')&&find('#body').innerText.includes('CAD'),'Client voit le devis transmis')
 await click('Accepter le devis et confier la mission')
 await click('Confirmer sans payer')
 check(find('.candidate').innerText.includes('En cours'),'Mission attribuée')
 await click('Devis de la mission',find('.candidate'))
 check(find('#body').innerText.includes('Devis accepté')&&!find('[name=quote_amount]'),'Devis verrouillé')
 await click('‹ Retour')
 await click('Messages et suivi',find('.candidate'))
 await click('Règlement')
 check(find('#body').innerText.includes('53,26')&&find('#body').innerText.includes('CAD'),'Règlement utilise le devis accepté')
 await click('Simuler le règlement')
 await click('Confirmer sans payer')
 check(find('#body').innerText.includes('Règlement simulé'),'Aucun paiement réel')
 return 'Devis, acceptation et règlement simulé OK '+innerWidth
}
