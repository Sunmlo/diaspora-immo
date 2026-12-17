import React,{useEffect,useState} from 'react'
import {TrustProvider} from './TrustProvider.jsx'

// No Auth or database calls in the onboarding preview.
export function TrustProviderDemo(){
 const [active,setActive]=useState(false)
 const [row,setRow]=useState(null)
 useEffect(()=>{document.title='Sokilé Trust · Aperçu prestataire'},[])
 return <>
  <div role="status" style={{padding:10,background:'#10382e',color:'#fff',textAlign:'center',font:'600 14px/1.4 system-ui'}}>
   Démonstration · Données fictives uniquement<br/>Aucun compte créé. Tout est effacé au rechargement.
  </div>
  <TrustProvider user={active?{id:'demo'}:null} openAuth={()=>setActive(true)} logout={()=>setActive(false)}
    privacyUrl="https://www.sokile.com/confidentialites.html"
    loadProfile={async()=>row} saveProfile={async data=>{setRow(data);return data}}
    savePreference={async value=>{const next={...row,payout_preference:value};setRow(next);return next}}
    savePhoto={async value=>{const next={...row,photo_jpeg:value};setRow(next);return next}}
    deleteProfile={async()=>setRow(null)}/>
 </>
}
