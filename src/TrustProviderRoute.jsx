import React,{useEffect,useRef} from 'react'
import {TrustProvider} from './TrustProvider.jsx'
import {providerApi} from './trust-provider-api.mjs'

export function TrustProviderRoute({user,openAuth,logout,url,publicKey}){
 const session=useRef(user)
 session.current=user
 const connection=useRef(null)
 useEffect(()=>{
  document.title='Mon profil prestataire · Sokilé Trust'
  const controller=new AbortController()
  connection.current=providerApi({url,key:publicKey,session:()=>session.current,signal:controller.signal})
  return ()=>{controller.abort();connection.current=null}
 },[user?.id,url,publicKey])
 return <TrustProvider key={user?.id||'guest'} user={user} openAuth={openAuth}
   logout={logout} privacyUrl="/confidentialites.html"
   loadProfile={()=>connection.current.loadProfile()} saveProfile={data=>connection.current.saveProfile(data)}
   deleteProfile={()=>connection.current.deleteProfile()}/>
}
