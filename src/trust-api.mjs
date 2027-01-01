const functions={
 gallery:'trust_gallery',access:'trust_photo_access',true:'trust_matches',visits:'trust_visits',calendar:'trust_calendar',
 quotes:'trust_quotes',checks:'trust_checks',disputes:'trust_disputes',payments:'trust_payments',finance:'trust_finance_report',movements:'trust_simulated_psp_report',alerts:'trust_alerts',counter:'trust_alerts'
}
export function trustApi({url,key,session,signin,signal}){
 return async function api(data,rpc=false){
  const current=session()
  const accountId=current?.id
  const token=rpc==='gallery'?key:current?.token
  const financialReport=rpc==='finance'||rpc==='movements'
  // Background refresh must neither interrupt visitors nor trigger the login dialog.
  if(rpc==='counter'&&!token)return {total:0,staff:false}
  const requireLogin=()=>{
   signin()
   throw Error('Connexion requise.')
  }
  if(!token)requireLogin()
  if(rpc&&!Object.hasOwn(functions,rpc))throw Error('Action indisponible.')
  const endpoint=rpc?'rpc/'+functions[rpc]:'trust_requests'+(data?'':'?select=id,kind,sector,country,city,frequency,details,price,profile,accepting,required_skill&order=created_at.desc')
  let res
  try{
   res=await fetch(url+'/rest/v1/'+endpoint,{
    signal,cache:'no-store',method:data?'POST':'GET',
    headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:data?JSON.stringify(data):undefined
   })
  }catch{throw Error('Connexion interrompue. Vérifiez le dossier avant de réessayer.')}
  function checkSession(){
   const latest=session()
   // A finance response must belong to the exact authenticated session that
   // requested it, including when a token is replaced for the same account.
   if(signal.aborted||accountId!==latest?.id||(financialReport&&token!==latest?.token))
    throw Error('Session modifiée. Rouvrez votre espace.')
  }
  checkSession()
  if(res.status===401&&rpc!=='gallery'&&rpc!=='counter')requireLogin()
  if(!res.ok){
   if(res.status===409)throw Error('Cette opération existe déjà. Actualisez le dossier.')
   if(res.status===403)throw Error('Vous ne pouvez pas accéder à ce dossier.')
   throw Error('Opération indisponible. Actualisez votre espace et vérifiez le dossier.')
  }
  if(data&&!rpc)return null
  const result=await res.json()
  checkSession()
  return result
 }
}
