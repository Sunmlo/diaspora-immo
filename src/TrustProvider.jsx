import React, { useEffect, useRef, useState } from 'react'
import { localUnit, estimate, formatMoney } from './trust-money.mjs'
import './trust-provider.css'

const countries = ['Bénin', 'Burkina Faso', "Côte d'Ivoire", 'Mali', 'Niger', 'Sénégal', 'Togo', 'Cameroun', 'Centrafrique', 'Congo', 'Gabon', 'Tchad']
const sectors = ['Agriculture', 'Commerce et boutiques', 'Construction et travaux', 'Immobilier', 'Élevage', 'Restauration', 'Hôtellerie et tourisme', 'Transport et location', 'Import-export et logistique', 'Industrie et production', 'Entreprises et bureaux', 'Démarches administratives', 'Vérification et investissement', 'Achats et approvisionnement', 'Études de marché', 'Représentation locale', 'Autres missions']
const frequencies = ['Ponctuelle', 'Récurrente', 'Longue durée']
const foreign = ['EUR', 'CAD', 'USD', 'GBP', 'CHF']
const unitsFor = country => [localUnit(country), ...foreign].filter(Boolean)
const unitName = unit => ['XOF','XAF'].includes(unit) ? 'FCFA · '+unit : unit
const fields = {
  alias: ['Nom professionnel', 2, 45, 'Ex. Awa D.'],
  country: ['Pays d’intervention', countries],
  city: ['Ville ou commune', 1, 80, 'Ex. Mbour'],
  sector: ['Secteur d’activité', sectors],
  training: ['Formation ou spécialité', 2, 120, 'Ex. Technicienne agricole'],
  languages: ['Langues de travail', 2, 80, 'Ex. Français et wolof'],
  tools: ['Outils maîtrisés', 2, 120, 'Ex. GPS, tableur, photos sur téléphone'],
  details: ['Expérience et services proposés', 20, 1600, 'Décrivez une intervention, un stage ou un projet et ce que vous pouvez faire sur place.'],
  mobility: ['Zone et frais de déplacement', 2, 120, 'Ex. 20 km autour de Mbour, trajet inclus'],
  frequency: ['Disponibilité', frequencies],
  price: ['Tarif indicatif par intervention'],
  unit: ['Devise']
}
const steps = [
  ['Votre activité', ['alias','country','city','sector']],
  ['Vos compétences', ['training','languages','tools','details']],
  ['Vos conditions', ['mobility','frequency','price','unit']],
  ['Vérifiez votre profil', []]
]
const outputKeys = Object.keys(fields).filter(k=>k!=='unit')
function initial(profile) {
  const values = Object.fromEntries(outputKeys.map(k=>[k,String(profile?.[k]??'')]))
  const [amount,unit] = values.price.split(' ')
  return {...values, price:amount, unit:unit || localUnit(values.country) || ''}
}
function pricing(form) {
  if(!unitsFor(form.country).includes(form.unit))return null
  return estimate(form.price,form.unit)
}
function payload(form) {
  const data = Object.fromEntries(outputKeys.map(k=>[k,form[k].trim()]))
  const amount=pricing(form)
  if(!amount)return null
  data.price=String(amount.total/amount.scale)+' '+form.unit
  return data
}
function validate(form,keys) {
  const errors={}
  for(const key of keys){
    const value=form[key].trim()
    const [,options,max] = fields[key]
    if(!value) errors[key]='Champ obligatoire.'
    else if(key==='price'){
      if(!pricing(form)) errors[key]=form.unit==='XOF'||form.unit==='XAF'
        ? 'Minimum 5 FCFA, sans décimales.'
        : 'Minimum 0,05, avec deux décimales au maximum.'
    } else if(key==='unit'){
      if(!unitsFor(form.country).includes(value))errors[key]='Sélectionnez une devise disponible.'
    } else if(Array.isArray(options)){
      if(!options.includes(value))errors[key]='Choisissez une option.'
    } else if([...value].length<options||[...value].length>max){
      errors[key]='De '+options+' à '+max+' caractères.'
    }
  }
  return errors
}

function failure(error,fallback){
  const message=error?.message
  return /^(Connectez-vous |Profil indisponible\.|Session expirée\.|Vérifiez les champs |Le compte a changé\.|Opération non confirmée\.|Connexion interrompue\.)/.test(message) ? message : fallback
}

function Lock(){
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <rect x="4" y="10" width="16" height="11" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3M12 14v3"/>
  </svg>
}

function Summary({form}){
  const money=pricing(form)
  return <>
    <div className="stp-highlight">
      <strong>{form.alias}</strong>
      <span>{form.sector} · {form.city}, {form.country}</span>
    </div>
    <dl>{['training','languages','tools','details','mobility','frequency','price'].map(key=>
      <div key={key}><dt>{fields[key][0]}</dt>
        <dd>{key==='price'&&money ? formatMoney(money.total,form.unit) : form[key]}</dd>
      </div>
    )}</dl>
  </>
}

function ProfilePrivacy({privacyUrl}){
  return <details className="stp-privacy">
    <summary>Qui peut voir mon profil ?</summary>
    <p>Les champs demandés servent à créer votre fiche de prestataire sur votre compte Sokilé. Les clients et les autres prestataires ne peuvent pas la consulter. Elle ne paraît pas dans l’annuaire.</p>
    <p>Vous pouvez modifier ou supprimer cette fiche à tout moment. Elle est liée à votre compte et sera aussi supprimée si ce compte est supprimé.</p>
    <p>Pour vos droits et les conditions de traitement, consultez la <a href={privacyUrl} target="_blank" rel="noopener noreferrer">politique de confidentialité</a> ou écrivez à <a href="mailto:contact@sokile.com">contact@sokile.com</a>.</p>
  </details>
}

function Editor({loadProfile,saveProfile,deleteProfile,privacyUrl}) {
  const [profile,setProfile]=useState(null)
  const [form,setForm]=useState(()=>initial(null))
  const [mode,setMode]=useState('loading')
  const [step,setStep]=useState(0)
  const [working,setWorking]=useState(false)
  const [notice,setNotice]=useState('')
  const [error,setError]=useState('')
  const [errors,setErrors]=useState({})
  const [attempt,setAttempt]=useState(0)
  const title=useRef(null)
  const loader=useRef(loadProfile)
  loader.current=loadProfile

  useEffect(()=>{
    let active=true
    Promise.resolve().then(()=>active?loader.current():null).then(row=>{
      if(!active)return
      setProfile(row)
      setForm(initial(row))
      setMode(row?'view':'edit')
    }).catch(err=>{if(active){setMode('failed');setError(failure(err,'Impossible de charger votre profil. Vérifiez votre connexion.'))}})
    return ()=>{active=false}
  },[attempt])

  useEffect(()=>{
    if(mode!=='loading')title.current?.focus({preventScroll:true})
  },[step,mode])

  const goto=(next,n=0)=>{
    setError('');setErrors({});setNotice('');setMode(next);setStep(n)
    window.scrollTo(0,0)
  }
  const restart=()=>{
    setForm(initial(profile))
    goto('edit')
  }
  const change=(name,value)=>{
    setForm(current=>{
      const next={...current,[name]:value}
      if(name==='country'&&!foreign.includes(current.unit)){
        next.unit=localUnit(value)||''
        if(next.unit!==current.unit)next.price=''
      }
      return next
    })
    setErrors(current=>({...current,[name]:null,...(name==='unit'?{price:null}:{})}))
    setError('')
  }

  async function submit(event){
    event.preventDefault()
    if(working)return
    const issues=validate(form,step===3?Object.keys(fields):steps[step][1])
    const first=Object.keys(issues)[0]
    if(first){
      setErrors(issues)
      setStep(steps.findIndex(([,keys])=>keys.includes(first)))
      requestAnimationFrame(()=>document.getElementById('stp-'+first)?.focus())
      return
    }
    if(step<3){goto('edit',step+1);return}
    const data=payload(form)
    if(!data)return
    setWorking(true);setError('')
    try{
      const saved=await saveProfile(data)
      if(!saved)throw new Error()
      setProfile(saved);setForm(initial(saved));goto('view')
      setNotice('Votre profil privé a été enregistré.')
    }catch(err){
      setError(failure(err,'Enregistrement impossible. Vérifiez votre connexion et réessayez.'))
    }finally{setWorking(false)}
  }
  async function remove(){
    if(working)return
    setWorking(true);setError('')
    try{
      await deleteProfile()
      setProfile(null);setForm(initial(null));goto('deleted')
    }catch(err){
      setError(failure(err,'Suppression impossible. Vérifiez votre connexion et réessayez.'))
    }finally{setWorking(false)}
  }
  function field(key){
    const [label,config,max,placeholder]=fields[key]
    const choices=key==='unit'?unitsFor(form.country):Array.isArray(config)?config:null
    const props={
      id:'stp-'+key,name:key,value:form[key],required:true,
      'aria-invalid':Boolean(errors[key]),
      'aria-describedby':errors[key]?'stp-err-'+key:key==='details'?'stp-count':undefined,
      onChange:e=>change(key,e.target.value)
    }
    return <div key={key} className={'stp-control stp-'+key}>
      <label htmlFor={props.id}>{label}</label>
      {choices ? <select {...props}>
        <option value="">Choisir</option>
        {choices.map(option=><option key={option} value={option}>{key==='unit'?unitName(option):option}</option>)}
      </select> : key==='details' ? <>
        <textarea {...props} rows="4" minLength={config} maxLength={max} placeholder={placeholder}/>
        <small id="stp-count">20 caractères minimum · {form.details.length} / {max}</small>
      </> : key==='price' ?
        <input {...props} inputMode={foreign.includes(form.unit)?"decimal":"numeric"} maxLength="18" placeholder="Montant"/> :
        <input {...props} type="text" maxLength={max} minLength={config} placeholder={placeholder}/>}
      {errors[key]&&<small className="stp-error" role="alert" id={'stp-err-'+key}>{errors[key]}</small>}
    </div>
  }
  const heading={loading:'Chargement du profil…',failed:'Profil indisponible',view:'Mon profil',deleted:'Profil supprimé',delete:'Supprimer mon profil ?',edit:steps[step][0]}
  return <section className="stp-card stp-editor" aria-busy={working} aria-labelledby="stp-title">
    <div className="stp-meta">
      <span className="stp-private"><Lock/> Profil privé</span>
      {mode==='edit'&&<small>Étape {step+1} sur 4</small>}
    </div>
    {mode==='edit'&&<div className="stp-track" aria-hidden="true">
      {steps.map(([name],i)=><span className={i<=step?'stp-filled':''} key={name}/>)}
    </div>}
    <h1 id="stp-title" tabIndex="-1" ref={title}>{heading[mode]}</h1>
    {notice&&<p role="status" className="stp-notice">{notice}</p>}
    {mode==='failed'&&<>
      <button type="button" className="stp-primary" onClick={()=>{goto('loading');setAttempt(attempt+1)}}>Réessayer</button>
    </>}
    {mode==='deleted'&&<>
      <p>Votre compte Sokilé reste accessible.</p>
      <button type="button" className="stp-primary" onClick={restart}>Créer un nouveau profil</button>
    </>}
    {mode==='view'&&<>
      <Summary form={form}/>
      <div className="stp-actions">
        <button className="stp-primary" type="button" onClick={restart}>Modifier mon profil</button>
        <button className="stp-erase" type="button" onClick={()=>goto('delete')}>Supprimer mon profil</button>
      </div>
    </>}
    {mode==='delete'&&<>
      <p>Votre profil de prestataire sera supprimé définitivement. Votre compte Sokilé sera conservé.</p>
      <div className="stp-actions">
        <button type="button" className="stp-secondary" disabled={working} onClick={()=>goto('view')}>Annuler</button>
        <button type="button" className="stp-danger" disabled={working} onClick={remove}>
          {working?'Suppression…':'Confirmer la suppression'}
        </button>
      </div>
    </>}
    {mode==='edit'&&<form onSubmit={submit} noValidate>
      <fieldset disabled={working}>
        {step===0&&<p className="stp-help">Choisissez votre activité principale. Votre inscription ne garantit aucune mission.</p>}
        {step===1&&<p className="stp-help">Gardez vos coordonnées et documents personnels confidentiels.</p>}
        {step===0&&<ProfilePrivacy privacyUrl={privacyUrl}/>}
        <div className="stp-grid">{steps[step][1].map(field)}</div>
        {step===2&&<p className="stp-help">Le tarif sert de repère. Le montant et les frais sont à convenir avant chaque intervention.</p>}
        {step===3&&<>
          <Summary form={form}/>
          <ProfilePrivacy privacyUrl={privacyUrl}/>
          <p className="stp-help">Votre profil reste privé. Aucun paiement à cette étape et aucune mission garantie.</p>
        </>}
        <div className="stp-actions">
          {step>0&&<button type="button" className="stp-secondary" onClick={()=>goto('edit',step-1)}>Retour</button>}
          <button type="submit" className="stp-primary">
            {working?'Enregistrement…':step===3?'Enregistrer mon profil':'Continuer'}
          </button>
        </div>
        {profile&&<button type="button" className="stp-cancel" onClick={()=>{setForm(initial(profile));goto('view')}}>Annuler les modifications</button>}
      </fieldset>
    </form>}
    {error&&<p className="stp-error" role="alert">{error}</p>}
  </section>
}

export function TrustProvider({user,openAuth,loadProfile,saveProfile,deleteProfile,logout,privacyUrl}){
  return <div className="stp-page">
    <header className="stp-bar">
      <div className="stp-logo">Sokilé <span>Trust</span></div>
      {user?<button className="stp-secondary" type="button" onClick={logout}>Se déconnecter</button>:
        <a href="/">Immobilier</a>}
    </header>
    <main className="stp-stage">
      {user?<Editor key={user.id||user.email} {...{loadProfile,saveProfile,deleteProfile,privacyUrl}}/>:
      <section className="stp-card stp-intro">
        <div className="stp-image" aria-hidden="true"/>
        <div className="stp-welcome">
          <span className="stp-private"><Lock/> Profil privé</span>
          <h1>Proposez vos services</h1>
          <p>Présentez votre métier, votre zone d’intervention et vos disponibilités.</p>
          <div className="stp-options">
            <button type="button" className="stp-primary" onClick={()=>openAuth('signup')}>Créer un compte gratuit</button>
            <button type="button" className="stp-secondary" onClick={()=>openAuth('login')}>Se connecter</button>
          </div>
          <small>Prestations indépendantes. L’inscription ne garantit aucune mission.</small>
        </div>
      </section>}
    </main>
    <footer className="stp-footer">
      <a href={privacyUrl}>Confidentialité</a><a href="/">Sokilé Immobilier</a>
    </footer>
  </div>
}
