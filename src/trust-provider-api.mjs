const fields=['alias','sector','country','city','training','languages','mobility','tools','details','frequency','price']
function preference(value){
 if(value!==null&&!['mobile_money','bank_transfer','cash_pickup'].includes(value))
  throw Error('Vérifiez les champs du mode de versement.')
 return value
}
function photo(value){
 if(value===null)return null
 if(typeof value!=='string'||value.length>196608||!value.startsWith('/9j/')||value.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))
  throw Error('Vérifiez les champs et choisissez une autre image.')
 return value
}
function details(data,id){
 const payload={owner_id:id}
 for(const name of fields){
  if(typeof data?.[name]!=='string'||!data[name].trim())throw Error('Complétez tous les champs du profil.')
  payload[name]=data[name].trim()
 }
 if(data.provider_type!==undefined){
  if(!['individual','company'].includes(data.provider_type))throw Error('Type de profil inconnu.')
  const company=data.provider_type==='company'
  if(company&&(data.authorized_representative!==true||typeof data.contact_name!=='string'||typeof data.contact_role!=='string'||
   data.contact_name.trim().length<2||data.contact_role.trim().length<2))
   throw Error('Vérifiez les champs du représentant de l’entreprise.')
  Object.assign(payload,{provider_type:data.provider_type,authorized_representative:company,
   contact_name:company?data.contact_name.trim():null,contact_role:company?data.contact_role.trim():null})
 }
 if(Object.hasOwn(data,'photo_jpeg'))payload.photo_jpeg=photo(data.photo_jpeg)
 if(Object.hasOwn(data,'payout_preference'))payload.payout_preference=preference(data.payout_preference)
 return payload
}
export function providerApi({url,key,session,signal}){
 async function request(method,data){
  const current=session()
  if(!current?.token||!current.id||signal.aborted)throw Error('Connectez-vous pour accéder au profil.')
  const base=url+'/rest/v1/trust_provider_profiles'
  const save=method==='POST'
  const query=save?'on_conflict=owner_id':'owner_id=eq.'+encodeURIComponent(current.id)+'&select=*'
  const headers={apikey:key,Authorization:'Bearer '+current.token}
  let body
  if(method!=='GET')headers.Prefer=(save?'resolution=merge-duplicates,':'')+'return=representation'
  if(save||method==='PATCH'){
   headers['Content-Type']='application/json'
   body=JSON.stringify(save?details(data,current.id):data)
  }
  let res,rows
  try{
   res=await fetch(base+'?'+query,{method,signal,headers,cache:'no-store',body})
   if(res.ok)rows=await res.json()
  }catch{throw Error('Connexion interrompue. Vérifiez le profil avant de recommencer.')}
  if(signal.aborted||session()?.id!==current.id)throw Error('Le compte a changé. Rouvrez votre profil.')
  if(res.status===401||res.status===403)throw Error('Session expirée. Reconnectez-vous pour accéder à votre profil.')
  if(!res.ok)throw Error(res.status===400?'Vérifiez les champs du profil et le format de la photo.':'Profil indisponible. Réessayez dans quelques instants.')
  if(!Array.isArray(rows)||rows.length>1||rows.some(row=>row.owner_id!==current.id)||method!=='GET'&&rows.length!==1)
   throw Error('Opération non confirmée. Rechargez votre profil.')
  return rows[0]??null
 }
 async function rpc(name,params){
  const paths={phone:'trust_phone',opportunities:'trust_opportunities_for_me',client:'trust_client_requests'}
  const current=session()
  if(!Object.hasOwn(paths,name)||!current?.token||!current.id||signal.aborted)throw Error('Connexion requise.')
  const ctrl=new AbortController(),abort=()=>ctrl.abort()
  const timer=setTimeout(abort,12000)
  signal.addEventListener('abort',abort,{once:true})
  try{
   const res=await fetch(url+'/rest/v1/rpc/'+paths[name],{
    method:'POST',body:JSON.stringify(params),headers:{apikey:key,Authorization:'Bearer '+current.token,'Content-Type':'application/json'},
    signal:ctrl.signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'
   })
   if(!res.ok){
    if(res.status===409)throw Error('duplicate')
    if(res.status===400&&name==='client'&&(await res.json()).message==='quota')throw Error('quota')
    throw Error('unavailable')
   }
   const data=await res.json()
   if(signal.aborted||session()?.id!==current.id||(name==='phone'?typeof data!=='boolean':!Array.isArray(data)))throw Error('unavailable')
   return data
  }finally{clearTimeout(timer);signal.removeEventListener('abort',abort)}
 }
 return {
  rpc,loadProfile:()=>request('GET'),saveProfile:data=>request('POST',data),
  savePhoto:async value=>request('PATCH',{photo_jpeg:photo(value)}),
  savePreference:async value=>request('PATCH',{payout_preference:preference(value)}),
  deleteProfile:()=>request('DELETE')
 }
}
