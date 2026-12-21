import React,{useCallback,useEffect,useRef,useState} from 'react'
import {TrustProvider} from './TrustProvider.jsx'
import {providerApi} from './trust-provider-api.mjs'

import {disablePhone} from './trust-phone.mjs'

// Trust uses the database clock. A device in another time zone cannot open the form early.
function useRegistration(url,publicKey){
 const [state,setState]=useState('loading')
 const [retry,setRetry]=useState(0)
 useEffect(()=>{
  const controller=new AbortController()
  let timer,checking=false,open=false
  async function check(){
   if(open||controller.signal.aborted||checking)return
   checking=true
   clearTimeout(timer)
   const task=new AbortController()
   const stop=()=>task.abort()
   controller.signal.addEventListener('abort',stop,{once:true})
   const limit=setTimeout(stop,10000)
   try{
    const res=await fetch(url+'/rest/v1/rpc/trust_registration_delay',{
     method:'POST',headers:{apikey:publicKey,Authorization:'Bearer '+publicKey,'Content-Type':'application/json'},
     body:'{}',signal:task.signal,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'
    })
    if(!res.ok)throw Error()
    const delay=await res.json()
    if(controller.signal.aborted)return
    if(!Number.isSafeInteger(delay)||delay<0)throw Error()
    open=delay===0
    setState(open?'open':'waiting')
    if(!open)timer=setTimeout(check,Math.min(delay,3600)*1000+250)
   }catch{
    if(!controller.signal.aborted){
     setState('failed')
     timer=setTimeout(check,60000)
    }
   }finally{
    clearTimeout(limit)
    controller.signal.removeEventListener('abort',stop)
    checking=false
   }
  }
  const visible=()=>{if(!document.hidden)check()}
  document.addEventListener('visibilitychange',visible)
  window.addEventListener('online',check)
  check()
  return ()=>{
   controller.abort()
   clearTimeout(timer)
   document.removeEventListener('visibilitychange',visible)
   window.removeEventListener('online',check)
  }
 },[url,publicKey,retry])
 return [state,()=>{setState('loading');setRetry(n=>n+1)}]
}

export function TrustProviderRoute({user,openAuth,logout,url,publicKey}){
 const [state,retry]=useRegistration(url,publicKey)
 const session=useRef(user)
 session.current=user
 const connection=useRef(null)
 const [clientOpen,setClientOpen]=useState(null)
 const wantsClient=new URLSearchParams(location.search).get('demande')==='1'
 const rpc=useCallback((name,body)=>connection.current.rpc(name,body),[])
 const exit=async()=>{
  try{
   await Promise.race([disablePhone(addr=>rpc('phone',{op:'disable',addr})),new Promise(r=>setTimeout(r,3500))])
  }catch{/* Sign-out must remain available offline. */}
  finally{logout()}
 }
 useEffect(()=>{
  const controller=new AbortController()
  const timeout=setTimeout(()=>{controller.abort();setClientOpen(false)},9000)
  fetch(url+'/rest/v1/rpc/trust_client_available',{method:'POST',headers:{apikey:publicKey,Authorization:'Bearer '+publicKey,'Content-Type':'application/json'},
   body:'{}',signal:controller.signal,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'})
   .then(r=>r.ok?r.json():false).then(enabled=>{if(!controller.signal.aborted)setClientOpen(enabled===true)})
   .catch(()=>{if(!controller.signal.aborted)setClientOpen(false)}).finally(()=>clearTimeout(timeout))
  return ()=>{clearTimeout(timeout);controller.abort()}
 },[url,publicKey])
 useEffect(()=>{
  document.title=new URLSearchParams(location.search).get('demande')==='1'?'Mes demandes · Sokilé Trust':'Mon profil prestataire · Sokilé Trust'
  const controller=new AbortController()
  connection.current=providerApi({url,key:publicKey,session:()=>session.current,signal:controller.signal})
  return ()=>{controller.abort();connection.current=null}
 },[user?.id,url,publicKey])
 if(state!=='open')return <div className="stp-page">
   <header className="stp-bar">
    <div className="stp-logo">Sokilé <span>Trust</span></div>
    <a href="/">Immobilier</a>
   </header>
   <main className="stp-stage">
    <section className="stp-card stp-intro">
     <div className="stp-image" aria-hidden="true"/>
     <div className="stp-welcome" aria-live="polite">
      <span className="stp-private">Espace prestataire</span>
      <h1>Proposez vos services</h1>
      {state==='waiting'?<>
       <p><strong>Les inscriptions sont temporairement suspendues.</strong></p>
       <p style={{marginTop:12}}>Conservez ce lien pour reprendre votre inscription.</p>
       <p style={{marginTop:12}}>Vous avez déjà un compte Sokilé ? Vos identifiants habituels restent valables.</p>
      </>:state==='failed'?<>
       <p>La vérification de l’ouverture a échoué. Vérifiez votre connexion.</p>
       <div className="stp-options"><button className="stp-secondary" type="button" onClick={retry}>Réessayer</button></div>
      </>:<p>Vérification de l’ouverture…</p>}
     </div>
    </section>
   </main>
   <footer className="stp-footer"><a href="/confidentialites.html">Confidentialité</a><button type="button" className="sokile-cookie-link" data-sokile-cookies>Gérer les cookies</button><a href="/">Sokilé Immobilier</a></footer>
  </div>
 if(wantsClient&&clientOpen!==true)return <div className="stp-page"><main className="stp-stage">
  <section className="stp-card stp-editor">
   <h1>Demandes de service</h1>
   <p role="status">{clientOpen===null?'Chargement…':'Le dépôt des demandes est indisponible pour le moment.'}</p>
   <a style={{display:'inline-block'}} href="/trust/prestataire">Espace prestataire</a><button type="button" className="sokile-cookie-link" data-sokile-cookies>Gérer les cookies</button>
  </section>
 </main></div>
 return <TrustProvider key={user?.id||'guest'} user={user} openAuth={openAuth}
   rpc={rpc} clientOpen={clientOpen} logout={exit} privacyUrl="/confidentialites.html"
   loadProfile={()=>connection.current.loadProfile()} saveProfile={data=>connection.current.saveProfile(data)}
   savePreference={value=>connection.current.savePreference(value)}
   savePhoto={value=>connection.current.savePhoto(value)} deleteProfile={async()=>{
    const result=await connection.current.deleteProfile()
    disablePhone(async()=>true).catch(()=>{})
    return result
   }}/>
}
