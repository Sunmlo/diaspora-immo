const fields=['alias','sector','country','city','training','languages','mobility','tools','details','frequency','price']
export function providerApi({url,key,session,signal}){
 async function request(method,data){
  const current=session()
  if(!current?.token||!current.id||signal.aborted)throw Error('Connectez-vous pour accéder au profil.')
  const base=url+'/rest/v1/trust_provider_profiles'
  const save=method==='POST'
  const query=save?'on_conflict=owner_id':'owner_id=eq.'+encodeURIComponent(current.id)+'&select=*'
  const headers={apikey:key,Authorization:'Bearer '+current.token}
  let body
  if(save){
   headers.Prefer='resolution=merge-duplicates,return=representation'
   headers['Content-Type']='application/json'
   const payload={owner_id:current.id}
   for(const name of fields){
    if(typeof data?.[name]!=='string'||!data[name].trim())throw Error('Complétez tous les champs du profil.')
    payload[name]=data[name].trim()
   }
   body=JSON.stringify(payload)
  }else if(method==='DELETE')headers.Prefer='return=representation'
  let res,rows
  try{
   res=await fetch(base+'?'+query,{method,signal,headers,cache:'no-store',body})
   if(res.ok)rows=await res.json()
  }catch{throw Error('Connexion interrompue. Vérifiez le profil avant de recommencer.')}
  if(signal.aborted||session()?.id!==current.id)throw Error('Le compte a changé. Rouvrez votre profil.')
  if(res.status===401||res.status===403)throw Error('Session expirée. Reconnectez-vous pour accéder à votre profil.')
  if(!res.ok)throw Error(res.status===400?'Vérifiez les champs et le tarif du profil.':'Profil indisponible. Réessayez dans quelques instants.')
  if(!Array.isArray(rows)||rows.length>1||rows.some(row=>row.owner_id!==current.id)||method!=='GET'&&rows.length!==1)
   throw Error('Opération non confirmée. Rechargez votre profil.')
  return rows[0]??null
 }
 return {loadProfile:()=>request('GET'),saveProfile:data=>request('POST',data),deleteProfile:()=>request('DELETE')}
}
