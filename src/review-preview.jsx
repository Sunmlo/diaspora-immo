import {useState} from 'react';
import './review-preview.css';

export function ListingPreview({item,agency}){
 const [selected,setSelected]=useState(0);
 const images=item.images||[];
 return <section className="review-listing-preview" aria-label={'Rendu de '+item.reference}>
  {images.length>0&&<div className="review-gallery">
   <img className="review-cover" src={images[selected]||images[0]} alt={item.title+' — photo '+(selected+1)} referrerPolicy="no-referrer" loading="lazy"/>
   <div className="review-thumbnails" aria-label="Photos du bien">{images.map((src,i)=><button key={src} type="button" aria-label={'Voir la photo '+(i+1)} aria-pressed={selected===i} onClick={()=>setSelected(i)}><img src={src} alt="" loading="lazy" referrerPolicy="no-referrer"/></button>)}</div>
  </div>}
  <div className="review-property-body">
   <div className="review-property-type">{item.transaction} · {item.location}</div>
   <h3>{item.title}</h3>
   <p className="review-property-price">{item.price}</p>
   <p className="review-property-specs">{item.surface}</p>
   <p className="review-property-description">{item.description}</p>
   <div className="review-agency"><strong>{agency.business_name}</strong><span>{agency.phone}</span><span>Contact direct avec l’agence</span></div>
  </div>
 </section>;
}
