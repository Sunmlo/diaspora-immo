import {load} from 'cheerio';
import {createHash} from 'node:crypto';
import {parseCSV} from '../src/bulk-import.mjs';
import {extractPage} from './listing-extract.mjs';
import {publicUrl} from './safe-fetch.mjs';
import {CatalogError,fetchCatalogResource} from './catalog-fetch.mjs';
import {readAiciCatalog,isAiciSource} from './catalog-aici.mjs';

export const CATALOG_COUNTRIES=['Bénin','Burkina Faso',"Côte d'Ivoire",'Mali','Niger','Sénégal','Togo','Cameroun','Centrafrique','Congo','Gabon','Tchad'];
export const CATALOG_FORMATS=['website','json','csv','xml'];
const COUNTRY_NAMES={BJ:'Bénin',BF:'Burkina Faso',CI:"Côte d'Ivoire",ML:'Mali',NE:'Niger',SN:'Sénégal',TG:'Togo',CM:'Cameroun',CF:'Centrafrique',CG:'Congo',GA:'Gabon',TD:'Tchad'};
const text=v=>typeof v==='string'?v.replace(/\s+/g,' ').trim():v==null?'':String(v);
const plain=v=>load(`<div>${text(v)}</div>`).text().replace(/\s+/g,' ').trim();
const numeric=v=>{if(v===null||v===undefined||v==='')return null;const n=Number(String(v).replace(/[\s\u00a0\u202f]/g,'').replace(',','.'));return Number.isFinite(n)&&n>=0?n:null;};
const absolute=(v,base)=>{try{return publicUrl(new URL(v,base).href).href;}catch{return null;}};
function listingUrl(value,base){const url=absolute(value,base);if(!url)return null;return [...new URL(url).searchParams.keys()].some(key=>/token|secret|api.?key|password|signature|authorization/i.test(key))?null:url;}
export function canonicalFingerprint(item){const {warnings,blocking_errors,valid,...data}=item;return createHash('sha256').update(JSON.stringify(data)).digest('hex');}
export function normalizeCatalogItem(raw,connection){
  const row=raw&&typeof raw==='object'?raw:{};
  const rawSource=row.source_url||row.url||row.lien;
  const sourceUrl=rawSource?listingUrl(rawSource,connection.source_url):null;
  const id=text(row.external_id??row.reference??row.id??'').slice(0,200);
  const warnings=[...(Array.isArray(row.warnings)?row.warnings:[])].map(text).slice(0,20);
  const errors=[...(Array.isArray(row.blocking_errors)?row.blocking_errors:[])].map(text).slice(0,20);
  const currency=text(row.currency||row.devise||'').toUpperCase();
  const transaction=text(row.transaction).toLowerCase();
  const nature=text(row.nature||row.property_type).toLowerCase();
  let status=text(row.status??row.disponibilite).toLowerCase();
  if(['sold','rented','withdrawn','inactive','vendu','vendue','loue','loué','louée','retire','retiré','indisponible','unavailable'].includes(status))status='unavailable';
  else if(['available','active','disponible','actif'].includes(status))status='available';
  else {status='unknown';warnings.push('Disponibilité à confirmer auprès de l’agence.');}
  const price=numeric(row.price??row.prix_fcfa??row.prix);
  const rawCountry=text(row.country||row.pays||connection.country);
  const country=(COUNTRY_NAMES[rawCountry.toUpperCase()]||rawCountry).replace('Côte d’Ivoire',"Côte d'Ivoire");
  const period=text(row.price_period||row.rent_period||row.periode||'').toLowerCase();
  const item={external_id:id,source_url:sourceUrl,title:plain(row.title||row.titre).slice(0,200),description:plain(row.description).slice(0,10000),transaction,nature,country,city:text(row.city||row.ville||connection.city).slice(0,160),neighborhood:text(row.neighborhood||row.quartier).slice(0,160),price,price_period:period||null,surface:numeric(row.surface??row.surface_m2),rooms:numeric(row.rooms??row.pieces),bathrooms:numeric(row.bathrooms??row.sdb),photos:[],status,warnings,blocking_errors:errors};
  const images=Array.isArray(row.photos)?row.photos:Array.isArray(row.images)?row.images:text(row.photos||row.images).split('|');
  for(const image of images){const url=absolute(typeof image==='object'?image?.url:image,connection.source_url);if(url&&!item.photos.includes(url))item.photos.push(url);}
  if(item.photos.length>20){item.photos=item.photos.slice(0,20);warnings.push('Les 20 premières photos sont reprises.');}
  if(!id||/[\u0000-\u001f]/.test(id)||text(row.external_id??row.reference??row.id??'').length>200)errors.push('Référence source stable manquante ou invalide.');
  if(/^EXEMPLE-/i.test(id))errors.push('Remplacez les références et données d’exemple par vos biens réels.');
  if(status!=='unavailable'){
    if(item.title.length<5)errors.push('Titre manquant.');
    if(item.description.length<30)errors.push('Description trop courte.');
    if(!['vente','location'].includes(transaction))errors.push('Transaction à préciser : vente ou location.');
    if(!['maison','appartement','terrain','agricole','commercial'].includes(nature))errors.push('Nature du bien à préciser.');
    if(!CATALOG_COUNTRIES.includes(country))errors.push('Pays non pris en charge.');
    if(!item.city)errors.push('Ville manquante.');
    if(!(price>0)||!Number.isSafeInteger(price)||price>1000000000000)errors.push('Prix FCFA positif et entier requis.');
    if(currency&&!['XOF','XAF','FCFA','CFA'].includes(currency))errors.push('La devise doit être XOF ou XAF ; aucune conversion automatique.');
    if(transaction==='location'&&!['mois','nuit','jour','semaine'].includes(period))errors.push('Période du loyer à préciser : mois, nuit, jour ou semaine.');
    for(const key of ['surface','rooms','bathrooms'])if(item[key]!==null&&(!Number.isSafeInteger(item[key])||item[key]>100000000))errors.push(`Valeur ${key} invalide.`);
  }
  item.warnings=[...new Set(warnings)];item.blocking_errors=[...new Set(errors)];item.valid=!item.blocking_errors.length;
  return item;
}
export function parseStructuredCatalog(body,format,connection){
  const source=String(body).replace(/^\uFEFF/,'');let rows,complete=false;
  if(format==='json'){
    let data;try{data=JSON.parse(source);}catch{throw new CatalogError('invalid_json','Le flux JSON est invalide.');}
    rows=Array.isArray(data)?data:data?.items||data?.annonces||data?.properties;
    complete=!Array.isArray(data)&&data?.complete===true&&!(data?.next||data?.next_page);
  }else if(format==='csv'){
    const matrix=parseCSV(source),headers=matrix.shift()?.map(x=>x.trim());
    if(!headers?.length||new Set(headers).size!==headers.length)throw new CatalogError('invalid_csv','Les colonnes du fichier CSV sont invalides.');
    rows=matrix.filter(row=>row.some(Boolean)).map(row=>{if(row.length>headers.length)throw new CatalogError('invalid_csv','Une ligne CSV contient trop de colonnes.');return Object.fromEntries(headers.map((h,i)=>[h,row[i]||'']));});
    // CSV files have no manifest proving completeness. Explicit unavailable
    // rows are supported; omission never deletes a property.
  }else if(format==='xml'){
    if(/<!DOCTYPE|<!ENTITY/i.test(source))throw new CatalogError('unsafe_xml','Les déclarations d’entités XML ne sont pas acceptées.');
    const $=load(source,{xml:true}),nodes=$('catalog > property,catalog > item,annonces > annonce,properties > property');
    if(!nodes.length)throw new CatalogError('invalid_xml','Le flux XML doit contenir catalog/property ou annonces/annonce.');
    rows=nodes.toArray().map(node=>{const row={};$(node).children().each((_,child)=>{const name=child.tagName;if(name==='photos')row.photos=$(child).children('photo,url').toArray().map(p=>$(p).text());else row[name]=$(child).text();});return row;});
    complete=$('catalog').attr('complete')==='true'&&!$('catalog').attr('next');
  }
  if(!Array.isArray(rows))throw new CatalogError('invalid_catalog','Le flux doit contenir une liste d’annonces.');
  if(rows.length>500)throw new CatalogError('catalog_limit','Ce premier raccordement accepte 500 annonces par flux.');
  return {items:rows,complete,warnings:rows.length?[]:['Le flux est vide : aucun retrait ne sera effectué.']};
}
function readWebsitePage(resource){
  const html=resource.body.toString('utf8'),page=extractPage(html,resource.url),$=load(html),prices=new Set();
  // This generic adapter cannot choose between offers on the same page.
  // Include structured prices before removing scripts, then visible prices.
  $('script[type="application/ld+json"]').each((_,element)=>{
    let value;try{value=JSON.parse($(element).text());}catch{return;}
    const stack=[value];let visited=0;
    while(stack.length&&visited++<1000){const node=stack.pop();if(!node||typeof node!=='object')continue;
      if(['XOF','XAF','FCFA','CFA'].includes(String(node.priceCurrency||'').toUpperCase()))for(const key of ['price','lowPrice','highPrice']){const amount=numeric(node[key]);if(amount>0)prices.add(amount);}
      stack.push(...Object.values(node).filter(v=>v&&typeof v==='object'));
    }
  });
  $('script,style,nav,footer,header').remove();const txt=$('body').text();
  for(const match of txt.matchAll(/(\d[\d\s.,]*?)\s*(?:FCFA|F\s*CFA|XOF|XAF)\b/gi)){const amount=Number(match[1].replace(/[\s.,]/g,''));if(amount>0)prices.add(amount);}
  const selected=numeric(page.data.prix_fcfa);if(selected>0)prices.add(selected);
  const periods=[['mois',/\/\s*mois\b|\bpar mois\b|\bloyer mensuel\b/i],['nuit',/\/\s*nuit\b|\bpar nuit\b/i],['jour',/\/\s*jour\b|\bpar jour\b/i],['semaine',/\/\s*semaine\b|\bpar semaine\b/i]].filter(([,pattern])=>pattern.test(txt)).map(([period])=>period);
  page.price_period=periods.length===1?periods[0]:null;
  page.blocking_errors=[];
  if(prices.size>1)page.blocking_errors.push('Plusieurs montants figurent sur cette page : un prix unique par bien doit être confirmé dans le flux.');
  if(periods.length>1)page.blocking_errors.push('Plusieurs périodes de location figurent sur cette page : le loyer et sa période doivent être confirmés.');
  return page;
}
export async function readCatalog(connection,{fetchSource=fetchCatalogResource,limit=60}={}){
  let result;
  if(connection.format==='website'&&isAiciSource(connection.source_url))result=await readAiciCatalog(connection,{fetchSource,limit});
  else {
    const resource=await fetchSource(connection.source_url);
    if(connection.format!=='website')result=parseStructuredCatalog(resource.body.toString('utf8'),connection.format,connection);
    else {
      const readPage=readWebsitePage;
      const first=readPage(resource),pages=[];const warnings=[];
      if(first.isDetail)pages.push(first);
      else for(const link of first.links.slice(0,Math.min(limit,20))){try{const next=await fetchSource(link.url);const page=readPage(next);if(page.isDetail)pages.push(page);else warnings.push('Une page n’a pas pu être identifiée comme un bien.');}catch{warnings.push('Une fiche est indisponible ; les annonces existantes sont conservées.');}}
      result={items:pages.map(page=>({...page.data,external_id:page.data.reference,source_url:page.sourceUrl,photos:page.remotePhotos,status:null,price_period:page.price_period,blocking_errors:page.blocking_errors})),complete:false,warnings:[...warnings,'Lecture de pages publiques : la disparition d’un lien ne retire jamais un bien automatiquement.']};
      if(!pages.length)throw new CatalogError('no_listings','Aucune fiche exploitable sur ce lien. Fournissez un flux ou une page d’annonce.');
    }
  }
  const items=result.items.map(row=>normalizeCatalogItem(row,connection));const counts=new Map();
  for(const row of items)counts.set(row.external_id,(counts.get(row.external_id)||0)+1);
  for(const row of items)if(counts.get(row.external_id)>1){row.blocking_errors.push('Référence répétée dans le catalogue.');row.valid=false;}
  const complete=connection.format!=='website'&&result.complete===true&&items.length>0&&items.every(row=>row.valid);
  return {items,total:items.length,valid_count:items.filter(i=>i.valid&&i.status!=='unavailable').length,complete,warnings:[...new Set(result.warnings||[])],source_kind:connection.format};
}
