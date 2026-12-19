import React, {useEffect, useRef, useState} from 'react'

export function TrustPilot({user,onLogin,LoginModal,countries,url,publicKey,connected=false}){
  const host=useRef(null), session=useRef(user)
  const [login,setLogin]=useState(false)
  const [failed,setFailed]=useState(false)
  const [revision,setRevision]=useState(0)
  const sync=useRef(null), resume=useRef(null)
  useEffect(()=>{
    const previous=session.current?.id
    session.current=user
    if(previous&&previous!==user?.id){
      host.current?.replaceChildren()
      setRevision(n=>n+1)
    }else if(user?.id){
      if(!previous)sync.current?.()
      if(resume.current){
        host.current?.querySelector(resume.current)?.click()
        resume.current=null
      }
    }
  },[user])
  useEffect(()=>{
    document.title="Sokilé Trust — Vos projets en Afrique"
    const controller=new AbortController()
    let cleanup
    Promise.all([import('./trust.mjs'),import('./trust.html?raw'),import('./trust-api.mjs')]).then(([{mount},markup,{trustApi}])=>{
      if(controller.signal.aborted)return
      const root=host.current
      root.innerHTML=markup.default
      const demo=!connected||new URLSearchParams(location.search).get('demo')==='1'
      const api=demo?null:trustApi({
        url,key:publicKey,session:()=>session.current,signal:controller.signal,
        signin(){
          root.querySelector('dialog')?.close()
          setLogin(true)
          throw new Error("Connectez-vous puis réessayez.")
        }
      })
      const view=mount(root,countries.map(c=>c.name),api)
      cleanup=view.stop
      sync.current=view.sync
    }).catch(()=>{if(!controller.signal.aborted)setFailed(true)})
    return ()=>{controller.abort();cleanup?.();sync.current=null}
  },[revision,connected,url,publicKey,countries])
  function restore(signedIn=false){
    setLogin(false)
    const dlg=host.current?.querySelector('dialog')
    if(!dlg)return
    if(!dlg.querySelector('form')){
      if(signedIn)resume.current=dlg.querySelector('.inbox')?'#alerts':'#mine'
      return
    }
    dlg.showModal()
    const status=dlg.querySelector('.status')
    if(status)status.textContent='Vérifiez votre saisie avant de confirmer.'
  }
  return <><style>{'body{margin:0}'}</style><div ref={host}/>{failed&&<a href="/">Chargement impossible. Retour à Sokilé</a>}
    {login&&<LoginModal onLogin={u=>{onLogin(u);restore(true)}} onClose={()=>restore()}/>}</>
}
