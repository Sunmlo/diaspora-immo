import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {publicAddress,publicUrl,safeFetch} from './safe-fetch.mjs';

const TYPES=new Set(['text/html','application/xhtml+xml','application/json','text/json','application/xml','text/xml','text/csv','application/csv','text/plain','application/octet-stream','application/rss+xml']);
export class CatalogError extends Error {
  constructor(code,message,status=422){super(message);this.code=code;this.status=status;}
}
// Reuse the public-network checks from the single-listing importer, while
// accepting structured catalogues as well as HTML. No source credentials or
// Sokile authorization headers are forwarded to a third party.
export async function fetchCatalogResource(value,{redirects=0,deadline=Date.now()+150000}={}){
  const u=publicUrl(value);
  if(redirects>4)throw new CatalogError('source_redirects','Le site redirige trop souvent.');
  if(Date.now()>deadline)throw new CatalogError('source_timeout','Le catalogue demande trop de temps. Réduisez le lot.');
  const addresses=await lookup(u.hostname,{all:true});
  if(!addresses.length||addresses.some(a=>!publicAddress(a.address)))throw new CatalogError('unsafe_source','Cette adresse ne peut pas être connectée.');
  const address=addresses[0];
  const result=await new Promise((resolve,reject)=>{
    const request=https.get(u,{lookup:(_host,options,cb)=>options.all?cb(null,[address]):cb(null,address.address,address.family),headers:{'User-Agent':'SokileCatalog/1.0 (+https://www.sokile.com)','Accept':'application/json,application/xml,text/csv,text/html;q=0.8','Accept-Encoding':'identity'}},response=>{
      if([301,302,303,307,308].includes(response.statusCode)){response.resume();return resolve({redirect:response.headers.location});}
      if(response.statusCode!==200){response.resume();return reject(new CatalogError(`source_http_${response.statusCode}`,'Le catalogue source est indisponible ou refuse la lecture.'));}
      const type=String(response.headers['content-type']||'').split(';')[0].toLowerCase();
      if(!TYPES.has(type)){response.resume();return reject(new CatalogError('source_type','Ce lien ne fournit pas un catalogue compatible.'));}
      const chunks=[];let size=0;
      response.on('data',chunk=>{size+=chunk.length;if(size>2*1024*1024)request.destroy(new CatalogError('source_too_large','Le catalogue dépasse 2 Mo. Fournissez un flux par lots.'));else chunks.push(chunk);});
      response.on('end',()=>resolve({body:Buffer.concat(chunks),type,url:u.href,headers:response.headers}));response.on('error',reject);
    });
    const timeout=setTimeout(()=>request.destroy(new CatalogError('source_timeout','Le site source met trop de temps à répondre.')),Math.max(1,Math.min(15000,deadline-Date.now())));
    request.on('close',()=>clearTimeout(timeout));request.on('error',reject);
  });
  return result.redirect?fetchCatalogResource(new URL(result.redirect,u).href,{redirects:redirects+1,deadline}):result;
}
export const fetchCatalogPhoto=url=>safeFetch(url,{image:true});
