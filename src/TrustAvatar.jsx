import React,{useEffect,useRef,useState} from 'react'

const clamp=(x,min,max)=>Math.max(min,Math.min(max,x))
const center={zoom:1,x:0.5,y:0.5}
const warning='Choisissez une image lisible au format JPEG, PNG ou WebP.'

async function openImage(file){
 if(!file.size||file.size>15*1024*1024)throw Error('Choisissez une image de 15 Mo maximum.')
 const b=new Uint8Array(await file.slice(0,16).arrayBuffer())
 const match=(offset,...values)=>values.every((v,i)=>b[i+offset]===v)
 const native=String.fromCharCode(...b.slice(4,12))
 const valid=match(0,255,216,255)||match(0,137,80,78,71,13,10,26,10)||
  (match(0,82,73,70,70)&&match(8,87,69,66,80))||/^ftyp(heic|heix|mif1|hevc|avif)$/.test(native)
 if(!valid)throw Error(warning)
 const objectUrl=URL.createObjectURL(file)
 try{
  const img=new Image()
  img.src=objectUrl
  await img.decode()
  if(!img.naturalWidth||!img.naturalHeight||img.naturalWidth*img.naturalHeight>50000000)
   throw Error('Image trop grande.')
  return img
 }finally{URL.revokeObjectURL(objectUrl)}
}

function paint(canvas,image,position,logo,size){
 canvas.width=canvas.height=size
 const c=canvas.getContext('2d',{alpha:false})
 c.fillStyle='#fff'
 c.fillRect(0,0,size,size)
 c.imageSmoothingQuality='high'
 const w=image.naturalWidth,h=image.naturalHeight
 const ratio=size*position.zoom/(logo?Math.max(w,h):Math.min(w,h))
 const width=w*ratio,height=h*ratio
 const x=width<=size?(size-width)/2:(size-width)*position.x
 const y=height<=size?(size-height)/2:(size-height)*position.y
 c.drawImage(image,x,y,width,height)
 return {width,height}
}

function encode(image,position,logo){
 const surface=document.createElement('canvas')
 for(const size of [512,400,320]){
  paint(surface,image,position,logo,size)
  for(const quality of [.86,.74,.62]){
   const value=surface.toDataURL('image/jpeg',quality)
   if(!value.startsWith('data:image/jpeg;base64,'))throw Error(warning)
   const jpeg=value.slice(value.indexOf(',')+1)
   if(jpeg.length<=196608)return jpeg
  }
 }
 throw Error('Impossible de réduire cette image. Choisissez une autre photo.')
}

export function Avatar({value,logo=false}){
 if(value)return <img className={'stp-avatar-img'+(logo?' stp-logo-shape':'')} src={'data:image/jpeg;base64,'+value}
    alt={logo?'Logo de l’entreprise':'Photo de profil'} width="76" height="76"/>
 return <span aria-hidden="true" className={'stp-avatar-empty'+(logo?' stp-logo-shape':'')}>
   <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
    <path d="M3 6h4l2-3h6l2 3h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="4"/>
   </svg>
 </span>
}

export function PhotoPicker({value,logo,onChange}){
 const input=useRef(null),dialog=useRef(null),preview=useRef(null),sequence=useRef(0),drag=useRef(null)
 const [image,setImage]=useState(null)
 const [crop,setCrop]=useState(center)
 const [error,setError]=useState('')
 const [loading,setLoading]=useState(false)
 const label=logo?'Logo de l’entreprise':'Photo de profil'
 const adjust=(axis,distance)=>{
  const w=image.naturalWidth,h=image.naturalHeight
  const factor=crop.zoom/(logo?Math.max(w,h):Math.min(w,h))
  const extra=(axis==='x'?w:h)*factor-1
  if(extra<=0)return
  setCrop(prev=>({...prev,[axis]:clamp(prev[axis]-distance/extra,0,1)}))
 }
 useEffect(()=>()=>{sequence.current++},[])
 useEffect(()=>{
  if(!image)return
  paint(preview.current,image,crop,logo,400)
 },[image,crop,logo])
 function close(){
  sequence.current++
  drag.current=null
  dialog.current?.close()
  setImage(null)
  setLoading(false)
 }
 async function pick(event){
  const file=event.target.files?.[0]
  event.target.value=''
  if(!file)return
  const id=++sequence.current
  setError('')
  setLoading(true)
  dialog.current.showModal()
  try{
   const next=await openImage(file)
   if(id!==sequence.current)return
   setCrop(center)
   setImage(next)
   setLoading(false)
  }catch{
   if(id!==sequence.current)return
   close()
   setError(file.size>15*1024*1024?'Choisissez une image de 15 Mo maximum.':warning)
  }
 }
 function accept(){
  try{
   const jpeg=encode(image,crop,logo)
   onChange(jpeg)
   close()
  }catch{close();setError(warning)}
 }
 return <div className="stp-picker">
   <Avatar value={value} logo={logo}/>
   <div>
    <strong>{label}</strong> <span className="stp-optional">Facultatif</span>
    <input id="stp-photo-file" ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif" aria-label={label} onChange={pick} hidden/>
    <div className="stp-photo-tools">
     <button type="button" className="stp-photo-link" onClick={()=>input.current.click()}>
      {value?'Remplacer':logo?'Ajouter un logo':'Ajouter une photo'}
     </button>
     {value&&<button type="button" className="stp-erase" onClick={()=>{setError('');onChange(null)}}>{logo?'Retirer le logo':'Retirer la photo'}</button>}
    </div>
    <small>15 Mo max. · Privé</small>
   </div>
   {error&&<p role="alert" className="stp-error">{error}</p>}
   <dialog className="stp-crop" ref={dialog} onCancel={e=>{e.preventDefault();close()}} aria-label={label}>
    {loading&&<p role="status">Préparation de l’image…</p>}
    {image&&<>
      <h2>{logo?'Ajuster le logo':'Recadrer la photo'}</h2>
      <canvas ref={preview} className={logo?'stp-logo-shape':''} tabIndex={0} role="img"
       aria-label="Aperçu. Déplacez l’image avec le doigt ou les flèches du clavier."
       onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX,y:e.clientY}}}
       onLostPointerCapture={()=>{drag.current=null}}
       onPointerMove={e=>{
        if(!drag.current||!e.currentTarget.hasPointerCapture(e.pointerId))return
        adjust('x',(e.clientX-drag.current.x)/e.currentTarget.clientWidth)
        adjust('y',(e.clientY-drag.current.y)/e.currentTarget.clientHeight)
        drag.current={x:e.clientX,y:e.clientY}
       }}
       onKeyDown={e=>{
        if(!['ArrowLeft','ArrowUp','ArrowDown','ArrowRight'].includes(e.key))return
        e.preventDefault()
        adjust(['ArrowLeft','ArrowRight'].includes(e.key)?'x':'y',['ArrowLeft','ArrowUp'].includes(e.key)?-.04:.04)
       }}/>
      <small>Faites glisser l’image pour la centrer.</small>
      <label>Zoom
       <input type="range" min="1" max="3" step="0.05" value={crop.zoom} onChange={e=>setCrop({...crop,zoom:Number(e.target.value)})}/>
      </label>
    </>}
    <div className="stp-actions">
     <button type="button" className="stp-secondary" onClick={close}>Annuler</button>
     {image&&<button type="button" className="stp-primary" onClick={accept}>{logo?'Utiliser ce logo':'Utiliser cette photo'}</button>}
    </div>
   </dialog>
 </div>
}
