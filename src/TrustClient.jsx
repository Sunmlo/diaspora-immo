import React,{useEffect,useRef,useState} from 'react'
import {estimate,formatMoney,isCfa,localUnit,parsePrice} from './trust-money.mjs'
import './trust-provider.css'
import './trust-client.css'

const frequencies=['Ponctuelle','Récurrente','Longue durée']
const foreign=['EUR','CAD','USD','GBP','CHF']
const currencies=country=>[localUnit(country),...foreign].filter(Boolean)
const blank={sector:'',country:'',city:'',frequency:'',required_skill:'',details:'',price:'',unit:''}
const label={
  sector:'Secteur d’activité',country:'Pays d’intervention',city:'Ville ou commune',
  frequency:'Fréquence',required_skill:'Spécialité recherchée',details:'Votre demande',
  price:'Budget par intervention',unit:'Devise'
}
const placeholder={
  city:'Ex. Mbour',required_skill:'Ex. Irrigation',price:'Montant',
  details:'Ex. Vérifier l’irrigation d’une parcelle chaque semaine et envoyer un compte rendu avec photos.'
}
const limits={city:80,required_skill:64,details:1600,price:18}
const contacts=/[^\s@]+@[^\s@]+|@[\p{L}\p{N}_.-]+|(?:https?:\/\/|www\.|wa\.me\/|t\.me\/)\S+|(?:[+＋]?[\p{Nd}][\p{Zs}().\-\/]*?){7,}\p{Nd}/giu
const safe=text=>typeof text==='string'?text.replace(contacts,'[coordonnées masquées]'):''
const money=price=>{
  const amount=parsePrice(price)
  return amount?formatMoney(amount.total,amount.unit):'À convenir'
}
function prepare(form,countries,sectors){
  const values=Object.fromEntries(Object.entries(form).map(([key,v])=>[key,v.trim()]))
  const {sector,country,city,frequency,required_skill,details,price,unit}=values
  const errors={}
  if(!sectors.includes(sector))errors.sector='Choisissez un secteur.'
  if(!countries.includes(country))errors.country='Choisissez un pays.'
  if(!city||[...city].length>80)errors.city='Indiquez une ville ou une commune de 80 caractères maximum.'
  if(!frequencies.includes(frequency))errors.frequency='Choisissez une fréquence.'
  if(required_skill&&([...required_skill].length<2||[...required_skill].length>64))
    errors.required_skill='Indiquez 2 à 64 caractères ou laissez ce champ vide.'
  if([...details].length<20||[...details].length>1600)errors.details='Décrivez la mission en 20 à 1 600 caractères.'
  for(const key of ['city','required_skill','details']){
    if(values[key]!==safe(values[key]))errors[key]='Retirez les coordonnées et les liens.'
  }
  const amount=price?estimate(price,unit):null
  if(price&&!currencies(country).includes(unit))errors.unit='Choisissez une devise disponible.'
  else if(price&&!amount)errors.price=isCfa(unit)?'Minimum 5 FCFA, sans décimales.':'Minimum 0,05, avec deux décimales au maximum.'
  return {errors,data:{sector,country,city,frequency,required_skill:required_skill||null,details,
    price:amount?String(amount.total/amount.scale)+' '+unit:null}}
}

function RequestInfo({item}){
  return <>
    <h2>{item.sector}</h2>
    <p className="stc-place">{safe(item.city)}, {item.country}</p>
    <div className="stc-terms">
      <span>{item.frequency}</span>
      <span>{item.price?money(item.price)+' par intervention':'Budget à convenir'}</span>
      {item.required_skill&&<span>Spécialité · {safe(item.required_skill)}</span>}
    </div>
    <p className="stc-copy">{safe(item.details)}</p>
  </>
}

function Candidate({row}){
  return <details className="stc-person">
    <summary>
      <b>{safe(row.alias)}</b> · {row.provider_type==='company'?'Entreprise':'Indépendant'}
      <small>{safe(row.training)} · {money(row.price)}</small>
    </summary>
    <dl>{[
      ['Ville',row.city],['Services proposés',row.details],['Langues',row.languages],
      ['Équipement',row.tools],['Déplacements',row.mobility],['Disponibilité',row.frequency]
    ].map(([name,value])=>value&&<div key={name}><dt>{name}</dt><dd>{safe(value)}</dd></div>)}</dl>
  </details>
}

function RequestCard({item,working,onClose}){
  const date=new Date(item.created_at)
  const candidates=item.candidates||[]
  return <article className="stc-request">
    <div className="stp-meta">
      <span className={'stp-private'+(item.accepting?'':' stc-closed')}>{item.accepting?'Ouverte':'Clôturée'}</span>
      {Number.isFinite(date.getTime())&&<small><time dateTime={date.toISOString()}>{date.toLocaleDateString('fr-FR',{dateStyle:'medium'})}</time></small>}
    </div>
    <RequestInfo item={item}/>
    <div className="stc-candidates">
      {candidates.length?<h3>{candidates.length} candidature{candidates.length>1?'s':''}</h3>:<small>Aucune candidature{item.accepting?' pour le moment':''}.</small>}
      {candidates.map((row,i)=><Candidate key={i} row={row}/>)}
    </div>
    {item.accepting&&<button type="button" className="stp-erase stc-close" disabled={working} onClick={onClose}>Clôturer la demande</button>}
  </article>
}

export function TrustClient({client,back,countries,sectors}){
  const [mode,setMode]=useState('list')
  const [form,setForm]=useState(blank)
  const [items,setItems]=useState(null)
  const [selected,setSelected]=useState(null)
  const [working,setWorking]=useState(true)
  const [error,setError]=useState('')
  const [errors,setErrors]=useState({})
  const [notice,setNotice]=useState('')
  const title=useRef(null)
  const pending=useRef(false)
  const active=useRef(false)
  const api=useRef(client)
  api.current=client

  function go(next){
    setError('');setErrors({});setNotice('');setMode(next)
  }
  useEffect(()=>{
    title.current?.focus({preventScroll:true})
    window.scrollTo(0,0)
  },[mode])
  async function request(op,params){
    if(pending.current)return
    pending.current=true
    setWorking(true);setError('');setNotice('')
    try{
      const data=await api.current(op,params)
      if(!active.current)return
      if(!Array.isArray(data))throw Error()
      setItems(data)
      if(op!=='list'){
        setSelected(null);if(op==='open')setForm(blank);go('list')
        setNotice(op==='open'?'Demande ouverte aux candidatures.':'Demande clôturée.')
      }
    }catch(reason){
      if(!active.current)return
      if(reason?.message==='duplicate')return setError('Une demande identique est déjà ouverte. Retrouvez-la dans « Mes demandes ».')
      if(reason?.message==='quota')return setError('Vous avez déjà ouvert 10 demandes au cours des dernières 24 heures. Réessayez plus tard.')
      setError(op==='list'?'Impossible de charger vos demandes. Réessayez.':
        'Opération non confirmée. Vérifiez vos demandes avant de recommencer.')
    }finally{
      pending.current=false
      if(active.current)setWorking(false)
    }
  }
  useEffect(()=>{
    active.current=true
    let cancelled=false
    Promise.resolve().then(()=>{if(!cancelled)request('list')})
    return ()=>{active.current=false;cancelled=true}
  },[])
  function change(name,value){
    setForm(prev=>{
      const next={...prev,[name]:value}
      if(name==='country'&&!foreign.includes(prev.unit)){
        next.unit=localUnit(value)||''
        if(next.unit!==prev.unit)next.price=''
      }
      if(name==='unit'&&value!==prev.unit)next.price=''
      return next
    })
    setErrors(prev=>({...prev,[name]:null,...(['country','unit','price'].includes(name)?{price:null,unit:null}:{})}))
  }
  function review(e){
    e.preventDefault()
    const {errors:issues,data}=prepare(form,countries,sectors)
    const first=Object.keys(issues)[0]
    if(first){
      setErrors(issues)
      document.getElementById('stc-'+first)?.focus()
      return
    }
    setSelected(data);go('review')
  }
  function field(key,options,help){
    const id='stc-'+key
    const optional=['price','required_skill'].includes(key)
    const props={id,name:key,value:form[key],required:!optional&&(key!=='unit'||Boolean(form.price.trim())),
      onChange:e=>change(key,e.target.value),'aria-invalid':Boolean(errors[key]),
      'aria-describedby':[help&&id+'-hint',errors[key]&&id+'-error'].filter(Boolean).join(' ')||undefined}
    return <div key={key} className={'stp-control stp-'+key}>
      <label htmlFor={id}>{label[key]}{optional&&<span className="stp-optional"> · Facultatif</span>}</label>
      {options?<select {...props}><option value="">Choisir</option>{options.map(v=>
        <option value={v} key={v}>{isCfa(v)?'FCFA · '+v:v}</option>)}</select>:
        key==='details'?<textarea {...props} rows="4" minLength={20} maxLength={limits.details} placeholder={placeholder.details}/>:
        <input {...props} type="text" maxLength={limits[key]} placeholder={placeholder[key]}
          inputMode={key==='price'?(isCfa(form.unit)?'numeric':'decimal'):undefined}/>}
      {help&&<small id={id+'-hint'}>{help}</small>}
      {errors[key]&&<small id={id+'-error'} role="alert" className="stp-error">{errors[key]}</small>}
    </div>
  }
  const hasDraft=Object.values(form).some(v=>v.trim())
  const heading={list:'Mes demandes',edit:'Nouvelle demande',review:'Relisez votre demande',close:'Clôturer cette demande ?'}
  return <section className="stp-card stp-editor stc-client" aria-labelledby="stc-heading" aria-busy={working}>
    <div className="stp-meta">
      <button type="button" className="stc-return" disabled={working&&mode!=='list'} onClick={mode==='list'?()=>back():()=>go('list')}>
        <span aria-hidden="true">←</span> {mode==='list'?'Retour à l’espace prestataire':'Mes demandes'}
      </button>
      {mode==='list'&&items&&<button type="button" className="stp-secondary stc-refresh" disabled={working} onClick={()=>request('list')}>Actualiser</button>}
    </div>
    <h1 id="stc-heading" tabIndex="-1" ref={title}>{heading[mode]}</h1>
    {notice&&<p role="status" className="stp-notice">{notice}</p>}
    {error&&<p role="alert" className="stp-error">{error}</p>}
    {mode==='list'&&<>
      {working&&<p role="status" className="stp-help">Chargement des demandes…</p>}
      {!items&&error&&<button type="button" className="stp-secondary" onClick={()=>request('list')}>Réessayer</button>}
      {items&&<>
        {items.length===0&&<p>Décrivez votre besoin et trouvez des prestataires sur place.</p>}
        <button type="button" className="stp-primary stc-new" disabled={working} onClick={()=>go('edit')}>
          <span aria-hidden="true">＋</span> {hasDraft?'Reprendre ma demande':'Nouvelle demande'}
        </button>
        {hasDraft&&<p className="stp-help">Brouillon privé, gardé sur cette page jusqu’au rechargement. <button type="button" className="stp-erase stc-close" disabled={working} onClick={()=>setForm(blank)}>Effacer le brouillon</button></p>}
        {items.map(item=><RequestCard key={item.id} item={item} working={working} onClose={()=>{setSelected(item);go('close')}}/>)}
      </>}
    </>}
    {mode==='edit'&&<form noValidate onSubmit={review}>
      <p className="stp-help">Ne donnez ni adresse précise, ni téléphone, ni e-mail.</p>
      <div className="stp-grid">
        {field('sector',sectors)}
        {field('country',countries)}
        {field('city')}
        {field('frequency',frequencies)}
        {field('required_skill',null,'Un mot ou une expression exacte de 2 à 64 caractères, à retrouver dans la spécialité, les outils ou les services du prestataire.')}
        {field('details',null,'20 caractères minimum · '+form.details.trim().length+' / 1 600')}
        {field('unit',currencies(form.country),'Changer la devise réinitialise le montant.')}
        {field('price')}
      </div>
      <div className="stp-actions">
        <button className="stp-secondary" type="button" onClick={()=>go('list')}>Garder en brouillon</button>
        <button className="stp-primary" type="submit">Relire ma demande</button>
      </div>
    </form>}
    {mode==='review'&&<>
      <div className="stc-review"><RequestInfo item={selected}/></div>
      <p>En ouvrant les candidatures, vous prévenez les prestataires du même secteur à {selected.city}, {selected.country}{selected.required_skill?' dont le profil mentionne « '+selected.required_skill+' »':''}.</p>
      <p className="stp-help">Vérifiez que la demande ne contient aucune coordonnée privée. Aucun paiement ni réservation à cette étape.</p>
      <div className="stp-actions">
        <button type="button" className="stp-secondary" disabled={working} onClick={()=>go('edit')}>Modifier</button>
        <button type="button" className="stp-primary" disabled={working} onClick={()=>request('open',selected)}>{working?'Ouverture…':'Ouvrir aux candidatures'}</button>
      </div>
    </>}
    {mode==='close'&&<>
      <div className="stc-review"><RequestInfo item={selected}/></div>
      <p>Les prestataires ne pourront plus proposer leurs services pour cette demande.</p>
      <div className="stp-actions">
        <button type="button" className="stp-secondary" disabled={working} onClick={()=>go('list')}>Annuler</button>
        <button type="button" className="stp-danger" disabled={working} onClick={()=>request('close',{id:selected.id})}>{working?'Clôture…':'Confirmer la clôture'}</button>
      </div>
    </>}
  </section>
}
