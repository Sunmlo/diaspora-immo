import React, { useEffect, useRef, useState } from 'react'
import { localUnit, estimate, formatMoney } from './trust-money.mjs'
import {Avatar,PhotoPicker} from './TrustAvatar.jsx'
import './trust-provider.css'
import {TrustOpportunities} from './TrustOpportunities.jsx'
import {TrustClient} from './TrustClient.jsx'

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
const companyFields={
  alias:['Nom de l’entreprise',2,45,'Ex. Saly Agriculture'],
  contact_name:['Nom et prénom du représentant',2,100,'Ex. Awa Ndiaye'],
  contact_role:['Fonction dans l’entreprise',2,80,'Ex. Gérante'],
  training:['Spécialité de l’entreprise',2,120,'Ex. Suivi de chantier'],
  tools:['Outils et équipements',2,120,'Ex. GPS, tableur, caméra']
}
const fieldInfo=(key,company)=>company&&companyFields[key]||fields[key]
const steps = [
  ['Votre activité', ['alias','country','city','sector']],
  ['Vos compétences', ['training','languages','tools','details']],
  ['Vos conditions', ['mobility','frequency','unit','price']],
  ['Vérifiez votre profil', []]
]
const outputKeys = Object.keys(fields).filter(k=>k!=='unit')
function initial(profile) {
  const values = Object.fromEntries(outputKeys.map(k=>[k,String(profile?.[k]??'')]))
  const [amount,unit] = values.price.split(' ')
  return {...values, price:amount, unit:unit || localUnit(values.country) || '',
    provider_type:profile?.provider_type==='company'?'company':'individual',
    contact_name:profile?.contact_name||'',contact_role:profile?.contact_role||'',
    authorized_representative:profile?.authorized_representative===true,photo_jpeg:profile?.photo_jpeg||null}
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
  const company=form.provider_type==='company'
  return {...data,provider_type:form.provider_type,contact_name:company?form.contact_name.trim():null,
    contact_role:company?form.contact_role.trim():null,authorized_representative:company&&form.authorized_representative,
    photo_jpeg:form.photo_jpeg}
}
function validate(form,keys) {
  const errors={}
  for(const key of keys){
    const value=form[key].trim()
    const [,options,max] = fieldInfo(key,form.provider_type==='company')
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

function Summary({form,editPhoto}){
  const company=form.provider_type==='company'
  const money=pricing(form)
  return <>
    <div className="stp-highlight">
      <Avatar value={form.photo_jpeg} logo={company}/>
      <div>
        <small>{company?'Entreprise':'Indépendant'}</small>
        <strong>{form.alias}</strong>
        <span>{form.sector} · {form.city}, {form.country}</span>
        {editPhoto&&<button type="button" className="stp-photo-link" onClick={editPhoto}>
          {company?(form.photo_jpeg?'Modifier le logo':'Ajouter un logo'):(form.photo_jpeg?'Modifier la photo':'Ajouter une photo')}
        </button>}
      </div>
    </div>
    <dl>{[...(company?['contact_name','contact_role']:[]),'training','languages','tools','details','mobility','frequency','price'].map(key=>
      <div key={key}><dt>{fieldInfo(key,company)[0]}</dt>
        <dd>{key==='price'&&money ? formatMoney(money.total,form.unit) : form[key]}</dd>
      </div>
    )}</dl>
  </>
}

function ProfilePrivacy({privacyUrl}){
  return <details className="stp-privacy">
    <summary>Qui peut voir mon profil ?</summary>
    <p>Les champs demandés servent à créer votre fiche de prestataire sur votre compte Sokilé. Elle ne paraît pas dans l’annuaire. Seule votre candidature volontaire transmet vos informations professionnelles au client concerné.</p>
    <p>La photo ou le logo est facultatif. Seule la version recadrée et compressée est enregistrée avec le profil. Pour une entreprise, le nom et la fonction de la personne qui la représente restent privés.</p>
    <p>Vous pouvez modifier ou supprimer cette fiche à tout moment. Elle est liée à votre compte et sera aussi supprimée si ce compte est supprimé.</p>
    <p>Si vous activez les notifications, Sokilé enregistre l’abonnement de cet appareil pour les demandes correspondant à votre activité et à votre ville. Vous pouvez les désactiver dans votre profil.</p>
    <p>Pour vos droits et les conditions de traitement, consultez la <a href={privacyUrl} target="_blank" rel="noopener noreferrer">politique de confidentialité</a> ou écrivez à <a href="mailto:contact@sokile.com">contact@sokile.com</a>.</p>
  </details>
}

function Editor({rpc,loadProfile,saveProfile,savePhoto,deleteProfile,privacyUrl}) {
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
      if(name==='unit'&&value!==current.unit)next.price=''
      return next
    })
    setErrors(current=>({...current,[name]:null,...(name==='unit'?{price:null}:{})}))
    setError('')
  }

  const company=form.provider_type==='company'
  const firstKeys=company?['alias','contact_name','contact_role','country','city','sector']:steps[0][1]
  function switchType(next){
    if(form.provider_type===next)return
    setForm(current=>({...current,provider_type:next,alias:'',contact_name:'',contact_role:'',
      authorized_representative:false,photo_jpeg:null}))
    setErrors({});setError('')
  }
  async function persistImage(){
    if(working||form.photo_jpeg===(profile.photo_jpeg??null))return
    setWorking(true);setError('')
    try{
      const row=await savePhoto(form.photo_jpeg)
      if(!row||row.photo_jpeg!==form.photo_jpeg)throw Error()
      setProfile(row);setForm(initial(row));goto('view')
      setNotice(row.photo_jpeg?'Image enregistrée.':'Image retirée.')
    }catch(err){
      setError(failure(err,'Modification impossible. Réessayez.'))
    }finally{setWorking(false)}
  }
  async function submit(event){
    event.preventDefault()
    if(working||event.currentTarget.querySelector('dialog[open]'))return
    const keys=step===3?[...firstKeys,...steps[1][1],...steps[2][1]]:step===0?firstKeys:steps[step][1]
    const issues=validate(form,keys)
    if((step===0||step===3)&&company&&!form.authorized_representative)
      issues.authorization='Confirmez que vous pouvez représenter cette entreprise.'
    const first=Object.keys(issues)[0]
    if(first){
      setErrors(issues)
      setStep(Math.max(0,steps.findIndex(([,keys])=>keys.includes(first))))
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
    const [label,config,max,placeholder]=fieldInfo(key,company)
    const choices=key==='unit'?unitsFor(form.country):Array.isArray(config)?config:null
    const props={
      id:'stp-'+key,name:key,value:form[key],required:true,
      'aria-invalid':Boolean(errors[key]),
      'aria-describedby':errors[key]?'stp-err-'+key:key==='details'?'stp-count':key==='unit'?'stp-unit-hint':undefined,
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
      {key==='unit'&&<small id="stp-unit-hint">Changer la devise réinitialise le montant.</small>}
      {errors[key]&&<small className="stp-error" role="alert" id={'stp-err-'+key}>{errors[key]}</small>}
    </div>
  }
  const heading={photo:company?'Logo de l’entreprise':'Photo de profil',loading:'Chargement du profil…',failed:'Profil indisponible',view:'Mon profil',deleted:'Profil supprimé',delete:'Supprimer mon profil ?',edit:steps[step][0]}
  return <section className="stp-card stp-editor" aria-busy={working} aria-labelledby="stp-title">
    <div className="stp-meta">
      <span className="stp-private"><Lock/> Profil privé</span>
      {mode==='edit'&&<small>Étape {step+1} sur 4</small>}
    </div>
    {mode==='edit'&&<div className="stp-track" role="progressbar" aria-label="Progression du profil" aria-valuemin={1} aria-valuemax={4} aria-valuenow={step+1}>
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
      {rpc&&<TrustOpportunities rpc={rpc} profile={profile}/>}
      <Summary form={form} editPhoto={()=>{setForm(initial(profile));goto('photo')}}/>
      <div className="stp-actions">
        <button className="stp-primary" type="button" onClick={restart}>Modifier mon profil</button>
        <button className="stp-erase" type="button" onClick={()=>goto('delete')}>Supprimer mon profil</button>
      </div>
    </>}
    {mode==='photo'&&<fieldset disabled={working}>
      <PhotoPicker value={form.photo_jpeg} logo={company} onChange={value=>change('photo_jpeg',value)}/>
      <div className="stp-actions">
        <button type="button" className="stp-secondary" onClick={()=>{setForm(initial(profile));goto('view')}}>Annuler</button>
        <button type="button" className="stp-primary" disabled={form.photo_jpeg===(profile.photo_jpeg??null)} onClick={persistImage}>
          {working?'Enregistrement…':'Enregistrer la modification'}
        </button>
      </div>
    </fieldset>}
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
        {step===0&&<>
          <fieldset className="stp-kind">
            <legend>Vous proposez vos services en tant que</legend>
            <div>
              {['individual','company'].map(code=><label key={code} className={form.provider_type===code?'chosen':''}>
                <input type="radio" name="provider_type" value={code} checked={form.provider_type===code} onChange={()=>switchType(code)}/>
                {code==='company'?'Entreprise':'Indépendant'}
              </label>)}
            </div>
          </fieldset>
          {profile&&form.provider_type!==(profile.provider_type||'individual')&&
           <p className="stp-help">En enregistrant ce changement, vous remplacerez votre ancien profil et son image.</p>}
          <PhotoPicker key={form.provider_type} value={form.photo_jpeg} logo={company} onChange={value=>change('photo_jpeg',value)}/>
        </>}
        {step===1&&<p className="stp-help">Gardez vos coordonnées et documents personnels confidentiels.</p>}
        {step===0&&<ProfilePrivacy privacyUrl={privacyUrl}/>}
        <div className="stp-grid">{(step===0?firstKeys:steps[step][1]).map(field)}</div>
        {step===0&&company&&<>
          <label className="stp-mandate">
            <input id="stp-authorization" type="checkbox" required checked={form.authorized_representative}
              aria-invalid={Boolean(errors.authorization)} aria-describedby={errors.authorization?'stp-mandate-error':undefined}
              onChange={e=>{change('authorized_representative',e.target.checked);setErrors(prev=>({...prev,authorization:null}))}}/>
            <span>Je confirme avoir l’autorisation de représenter cette entreprise.</span>
          </label>
          {errors.authorization&&<p role="alert" className="stp-error" id="stp-mandate-error">{errors.authorization}</p>}
        </>}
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

export function TrustProvider({rpc,clientOpen=false,user,openAuth,loadProfile,saveProfile,savePhoto,deleteProfile,logout,privacyUrl}){
  const clientMode=clientOpen&&new URLSearchParams(location.search).get('demande')==='1'
  const client=(op,payload={})=>rpc('client',{op,payload})
  return <div className="stp-page">
    <header className="stp-bar">
      <div className="stp-logo">Sokilé <span>Trust</span></div>
      {user?<button className="stp-secondary" type="button" onClick={logout}>Se déconnecter</button>:
        <a href="/">Immobilier</a>}
    </header>
    {clientOpen&&<nav aria-label="Espaces Sokilé Trust" className="sto-client-nav">
      <a aria-current={!clientMode?'page':undefined} href="/trust/prestataire">Prestataire</a>
      <a aria-current={clientMode?'page':undefined} href="/trust/prestataire?demande=1">Demander un service</a>
    </nav>}
    <main className="stp-stage">
      {user&&clientMode?<TrustClient key={user.id||user.email} client={client} back={()=>location.assign('/trust/prestataire')} {...{countries,sectors}}/>:
       user?<Editor key={user.id||user.email} {...{rpc,loadProfile,saveProfile,savePhoto,deleteProfile,privacyUrl}}/>:
      <section className="stp-card stp-intro">
        <div className="stp-image" aria-hidden="true"/>
        <div className="stp-welcome">
          <span className="stp-private"><Lock/> {clientMode?'Espace client':'Profil privé'}</span>
          <h1>{clientMode?'Demandez un service':'Proposez vos services'}</h1>
          <p>{clientMode?'Présentez votre besoin et recevez les candidatures de prestataires dans la ville de votre choix.':'Indépendant ou entreprise, créez un profil privé pour présenter vos services, vos tarifs et votre zone d’intervention.'}</p>
          <div className="stp-options">
            <button type="button" className="stp-primary" onClick={()=>openAuth('signup')}>Créer un compte gratuit</button>
            <button type="button" className="stp-secondary" onClick={()=>openAuth('login')}>Se connecter</button>
          </div>
          <small>{clientMode?'Aucun paiement ni réservation à cette étape.':'Inscription gratuite, sans garantie de mission.'}</small>
        </div>
      </section>}
    </main>
    <footer className="stp-footer">
      <a href={privacyUrl}>Confidentialité</a><a href="/">Sokilé Immobilier</a>
    </footer>
  </div>
}
