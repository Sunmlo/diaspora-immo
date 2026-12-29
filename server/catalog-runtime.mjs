import {createHash,timingSafeEqual} from 'node:crypto';
import {publicUrl} from './safe-fetch.mjs';
import {CatalogError,fetchCatalogResource,fetchCatalogPhoto} from './catalog-fetch.mjs';
import {CATALOG_COUNTRIES,CATALOG_FORMATS,readCatalog,canonicalFingerprint} from './catalog-source.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const clean=(value,max=160)=>String(value??'').trim().slice(0,max);
const stamp=()=>new Date().toISOString();
const recent=new Map();
const hashing=value=>createHash('sha256').update(value).digest('hex');
export function normalizeConnection(input,user){
  if(!input||typeof input!=='object'||Array.isArray(input))throw new CatalogError('invalid_connection','Renseignez le catalogue à connecter.',400);
  const c={name:clean(input.name),source_url:publicUrl(input.source_url).href,format:clean(input.format),country:clean(input.country).replace('Côte d’Ivoire',"Côte d'Ivoire"),city:clean(input.city),agency_name:clean(input.agency_name),contact_name:clean(input.contact_name),contact_email:clean(input.contact_email||user?.email,254),contact_phone:clean(input.contact_phone,40)};
  if(c.name.length<2||c.agency_name.length<2||c.contact_name.length<2)throw new CatalogError('invalid_contact','Indiquez le nom du catalogue, de l’agence et du contact.',400);
  if(!CATALOG_FORMATS.includes(c.format))throw new CatalogError('invalid_format','Choisissez un site ou un flux JSON, CSV ou XML.',400);
  if(!CATALOG_COUNTRIES.includes(c.country))throw new CatalogError('invalid_country','Choisissez un pays couvert par Sokilé.',400);
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.contact_email)||!/^[+][0-9 ()-]{7,30}$/.test(c.contact_phone))throw new CatalogError('invalid_contact','Renseignez un email et un téléphone avec indicatif international.',400);
  return c;
}
export function safeSummaryError(error){
  const code=typeof error?.code==='string'&&/^[a-z0-9_]{1,60}$/.test(error.code)?error.code:'sync_failed';
  return {code,message:error instanceof CatalogError?error.message:'La mise à jour n’a pas abouti. Les annonces existantes sont conservées.'};
}
function configuration(env){
  const base=(env.SUPABASE_URL||'').replace(/\/$/,'');
  const key=env.SUPABASE_SERVICE_ROLE_KEY||env.SERVICE_ROLE||env.SERVICE_ROLE_KEY;
  if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base)||!key)throw new CatalogError('catalog_unavailable','La connexion des catalogues est momentanément indisponible.',503);
  return {base,key,anon:env.SUPABASE_ANON_KEY||key};
}
export function catalogClient({env=process.env,send=fetch}={}){
  const {base,key,anon}=configuration(env);
  const headers={apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json'};
  const request=async(path,{method='GET',body,token,rawHeaders}={})=>{
    const response=await send(`${base}/${path}`,{method,headers:rawHeaders||{...headers,...(token?{apikey:anon,Authorization:`Bearer ${token}`}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});
    const data=await response.json().catch(()=>null);
    if(!response.ok){const specific=['catalog_busy','catalog_not_active','catalog_run_expired','catalog_config_changed','catalog_source_changed'].find(x=>data?.message?.includes(x));throw new CatalogError(specific||'database_unavailable',specific==='catalog_busy'?'Une mise à jour est déjà en cours.':specific==='catalog_not_active'?'Activez la connexion avant la synchronisation.':'La connexion n’a pas pu être enregistrée ou mise à jour.',specific?409:503);}
    return data;
  };
  return {base,key,anon,headers,send,request,
    list:(table,query)=>request(`rest/v1/${table}?${query}`),
    insert:async(table,value)=>(await request(`rest/v1/${table}`,{method:'POST',body:value,rawHeaders:{...headers,Prefer:'return=representation'}}))?.[0],
    patch:async(table,query,value)=>(await request(`rest/v1/${table}?${query}`,{method:'PATCH',body:value,rawHeaders:{...headers,Prefer:'return=representation'}}))?.[0],
    rpc:(name,args)=>request(`rest/v1/rpc/${name}`,{method:'POST',body:args}),
    user:token=>request('auth/v1/user',{token}),
    isAdmin:token=>request('rest/v1/rpc/sokile_is_admin',{method:'POST',body:{},token})
  };
}
async function authenticate(req,db){
  const header=req.headers?.authorization;
  if(typeof header!=='string'||!header.startsWith('Bearer '))throw new CatalogError('unauthorized','Connectez-vous pour gérer votre catalogue.',401);
  const token=header.slice(7);let user;
  try{user=await db.user(token);}catch{throw new CatalogError('unauthorized','Reconnectez-vous pour gérer votre catalogue.',401);}
  if(!UUID.test(user?.id||'')||!user.email_confirmed_at||user.is_anonymous)throw new CatalogError('unauthorized','Une adresse email confirmée est nécessaire.',401);
  let admin=false;try{admin=await db.isAdmin(token)===true;}catch{}
  return {...user,token,admin};
}
async function ownedConnection(db,id,user){
  if(!UUID.test(id||''))throw new CatalogError('invalid_id','Connexion introuvable.',404);
  const row=(await db.list('catalog_connections',`id=eq.${id}&select=*`))?.[0];
  if(!row||(!user.admin&&row.owner_id!==user.id))throw new CatalogError('not_found','Connexion introuvable.',404);
  return row;
}
async function updateConnection(db,old,value){
  if(!Number.isSafeInteger(Number(old.revision))||Number(old.revision)<1)throw new CatalogError('catalog_config_changed','La connexion a changé. Rechargez-la avant de poursuivre.',409);
  const updated=await db.patch('catalog_connections',`id=eq.${old.id}&revision=eq.${old.revision}`,value);
  if(!updated)throw new CatalogError('catalog_config_changed','La connexion a changé pendant cette opération. Rechargez-la puis relancez le test.',409);
  return updated;
}
function limitRequest(user){
  const now=Date.now(),times=(recent.get(user.id)||[]).filter(time=>time>now-60000);
  if(times.length>=12)throw new CatalogError('rate_limit','Patientez une minute avant une nouvelle lecture.',429);
  recent.set(user.id,[...times,now]);if(recent.size>5000)recent.clear();
}
const materialHash=item=>{const {price,status,...material}=item;return canonicalFingerprint(material);};
async function mirrorPhotos(item,connection,db,{fetchPhoto,deadline,budget}){
  const photos=[];
  for(const url of item.photos){
    if(Date.now()>deadline||budget.remaining<=0)throw new CatalogError('media_deferred','Les photos restantes seront reprises lors de la prochaine synchronisation.');
    budget.remaining--;
    const photo=await fetchPhoto(url);
    const ext=photo.type==='image/png'?'png':photo.type==='image/webp'?'webp':'jpg';
    const path=`annonces/${connection.owner_id}/catalog/${connection.id}/${hashing(item.external_id).slice(0,20)}/${hashing(photo.body)}.${ext}`;
    const response=await db.send(`${db.base}/storage/v1/object/photos-verified/${path}`,{method:'POST',headers:{apikey:db.key,Authorization:`Bearer ${db.key}`,'Content-Type':photo.type,'x-upsert':'true'},body:photo.body,signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw new CatalogError('media_deferred','Certaines photos n’ont pas pu être reçues ; elles seront reprises.');
    photos.push(`${db.base}/storage/v1/object/public/photos-verified/${path}`);
  }
  return photos;
}
export async function synchronizeCatalog(connection,{db,read=readCatalog,fetchSource,fetchPhoto=fetchCatalogPhoto,preview,force=false,deadline=Date.now()+210000}={}){
  const run=await db.rpc('catalog_claim_run',{p_connection_id:connection.id,p_force:force});
  if(!run?.id)return {skipped:true};
  // Claim returns the configuration locked by the database. A save between
  // the initial GET and claim cannot make this worker use an older source.
  connection=run.connection||connection;
  try{
    const catalog=preview||await read(connection,{fetchSource:fetchSource||((url)=>fetchCatalogResource(url,{deadline:Math.min(deadline,Date.now()+150000)}))});
    const previous=await db.list('catalog_items',`connection_id=eq.${connection.id}&select=external_id,content_hash,material_hash,source_photos,uploaded_photos,property_id,last_attempt_at&limit=1000`);
    const byId=new Map((previous||[]).map(row=>[row.external_id,row]));
    const prepared=[],budget={remaining:100};let changes=0;
    // Oldest unprocessed records go first. Slow/broken images cannot keep
    // later records behind the same failed batch on every scheduled run.
    const ordered=[...catalog.items].sort((a,b)=>(Date.parse(byId.get(a.external_id)?.last_attempt_at)||0)-(Date.parse(byId.get(b.external_id)?.last_attempt_at)||0));
    for(const row of ordered){
      const old=byId.get(row.external_id),content_hash=canonicalFingerprint(row),material_hash=materialHash(row);
      const item={...row,warnings:[...row.warnings],content_hash,material_hash,uploaded_photos:old?.uploaded_photos||[],deferred:false,attempted:false};
      if(row.valid&&row.status!=='unavailable'&&content_hash!==old?.content_hash){
        const needsMedia=JSON.stringify(old?.source_photos||[])!==JSON.stringify(row.photos)||!old?.property_id;
        if(changes>=15||Date.now()>deadline-15000||(needsMedia&&row.photos.length>0&&budget.remaining<=0)){item.deferred=true;item.warnings.push('Ce bien sera traité dans le prochain lot automatique.');}
        else{
          item.attempted=true;
          if(needsMedia){
            try{item.uploaded_photos=await mirrorPhotos(row,connection,db,{fetchPhoto,deadline:deadline-15000,budget});}
            catch{item.deferred=true;item.warnings.push('Photos non reçues : nouvelle tentative au prochain passage.');}
          }
          if(!item.deferred)changes++;
        }
      }
      prepared.push(item);
    }
    return await db.rpc('catalog_apply_run',{p_run_id:run.id,p_items:prepared,p_complete:catalog.complete,p_warnings:catalog.warnings});
  }catch(error){
    const safe=safeSummaryError(error);
    try{await db.rpc('catalog_fail_run',{p_run_id:run.id,p_error_code:safe.code});}catch{}
    throw error;
  }
}
const requestRecent=new Map();
export async function registerCatalogRequest(req,db,body){
  if(!String(req.headers?.['content-type']||'').toLowerCase().startsWith('application/json'))throw new CatalogError('invalid_body','Requête invalide.',400);
  const origin=req.headers?.origin, host=req.headers?.host;
  if(origin&&host){try{if(new URL(origin).host!==host)throw Error();}catch{throw new CatalogError('invalid_origin','Requête invalide.',403);}}
  const email=String(body.email||'').trim().toLowerCase();
  if(body.consent!==true||email.length>254||!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}$/i.test(email))throw new CatalogError('invalid_contact','Indiquez un e-mail professionnel valide et confirmez votre demande.',400);
  let u;try{u=publicUrl(body.source_url);}catch{throw new CatalogError('invalid_source','Indiquez un lien HTTPS public valide.',400);}
  if(u.href.length>1500||/^\d+(?:\.\d+){3}$/.test(u.hostname)||/(?:^|\.)(localhost|local|internal|test|invalid)$/.test(u.hostname)||[...u.searchParams.keys()].some(k=>/(?:token|password|secret|signature|api.?key|auth|credential|^key$|^code$|session)/i.test(k)))throw new CatalogError('invalid_source','Indiquez un lien public sans clé, jeton ni identifiant privé.',400);
  // No source fetch or catalogue activation occurs during intake.
  const ip=String(req.headers?.['x-forwarded-for']||req.socket?.remoteAddress||'').split(',')[0].trim();
  const now=Date.now(),windowMs=60*60*1000;
  for(const [key,value] of requestRecent)if(now-value.time>windowMs)requestRecent.delete(key);
  if(ip){const key=hashing(ip),bucket=requestRecent.get(key)||{time:now,count:0};if(bucket.count>=25)throw new CatalogError('rate_limit','Trop de demandes. Réessayez plus tard.',429);bucket.count++;requestRecent.set(key,bucket);}
  const message='Lien public : '+u.href+'\nDemande de connexion : le représentant déclare autoriser Sokilé à le contacter.\nDiffusion et synchronisation non activées ; droits, compatibilité et identité à vérifier.';
  const params=new URLSearchParams({select:'id,message,traite,created_at',status:'eq.catalogue',email:'eq.'+email,order:'created_at.desc',limit:'20'});
  const recentLeads=await db.list('leads',params.toString());
  if(recentLeads.some(l=>l.message===message&&!l.traite))return;
  if(recentLeads.filter(l=>Date.parse(l.created_at)>now-86400000).length>=5)throw new CatalogError('rate_limit','Trop de demandes. Réessayez demain.',429);
  const lead=await db.insert('leads',{name:'Catalogue — '+u.hostname,email,message,status:'catalogue',traite:false});
  if(lead?.id==null)throw new CatalogError('database_unavailable','Votre demande n’a pas pu être enregistrée.',503);
}

export function createCatalogHandler({env=process.env,send=fetch,read=readCatalog,fetchPhoto=fetchCatalogPhoto}={}){
  return async function handler(req,res){
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    try{
      if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'Méthode non autorisée.'});
      let body;
      if(req.method==='POST'){
      const length=Number(req.headers?.['content-length']||0);if(length>32768)throw new CatalogError('body_limit','Requête trop volumineuse.',413);
      try{body=typeof req.body==='string'?JSON.parse(req.body):req.body;}catch{throw new CatalogError('invalid_body','Requête invalide.',400);}
      if(!body||JSON.stringify(body).length>32768)throw new CatalogError('invalid_body','Requête invalide.',400);
      }
      const db=catalogClient({env,send});
      if(body?.action==='request'){await registerCatalogRequest(req,db,body);return res.status(200).json({received:true});}
      const user=await authenticate(req,db);
      if(req.method==='GET'){
        const connections=await db.list('catalog_connections',`${user.admin?'':`owner_id=eq.${user.id}&`}select=*&order=created_at.desc&limit=100`);
        const ids=connections.map(c=>c.id);
        const runs=ids.length?await db.list('catalog_runs',`connection_id=in.(${ids.join(',')})&select=id,connection_id,status,started_at,finished_at,summary,error_code&order=started_at.desc&limit=50`):[];
        return res.status(200).json({connections,runs});
      }
      if(body.action==='preview'){
        limitRequest(user);
        const connection=body.id?await ownedConnection(db,body.id,user):normalizeConnection(body.connection,user);
        const preview=await read(connection);
        return res.status(200).json(preview);
      }
      if(body.action==='save'){
        const value=normalizeConnection(body.connection,user),old=body.id?await ownedConnection(db,body.id,user):null;
        if(old?.running_run_id&&Date.parse(old.lease_expires_at)>Date.now())throw new CatalogError('catalog_busy','Attendez la fin de la synchronisation pour modifier cette connexion.',409);
        if(old&&(old.source_url!==value.source_url||old.format!==value.format)){
          const items=await db.list('catalog_items',`connection_id=eq.${old.id}&select=external_id&limit=1`);
          if(items.length)throw new CatalogError('catalog_source_changed','Créez une nouvelle connexion pour changer de catalogue source.',409);
        }
        if(!old){const own=await db.list('catalog_connections',`owner_id=eq.${user.id}&select=id&limit=21`);if(own.length>=20)throw new CatalogError('connection_limit','Contactez Sokilé pour connecter davantage de catalogues.',409);}
        const payload={...value,status:'draft',consent_at:null,next_run_at:null,updated_at:stamp()};
        const connection=old?await updateConnection(db,old,payload):await db.insert('catalog_connections',{...payload,owner_id:user.id});
        return res.status(200).json({connection});
      }
      if(!['activate','pause','sync'].includes(body.action))throw new CatalogError('invalid_action','Action inconnue.',400);
      const connection=await ownedConnection(db,body.id,user);
      if(body.action==='pause')return res.status(200).json({connection:await updateConnection(db,connection,{status:'paused',next_run_at:null,updated_at:stamp()})});
      limitRequest(user);
      if(body.action==='activate'){
        if(body.consent!==true&&body.connection?.consent!==true)throw new CatalogError('consent_required','Confirmez votre autorisation de diffuser et actualiser les textes et photos de ce catalogue.',400);
        const preview=await read(connection);
        if(!preview.valid_count)throw new CatalogError('no_valid_items','Aucune annonce complète : corrigez le flux avant d’activer.',422);
        const active=await updateConnection(db,connection,{status:'active',consent_at:stamp(),consent_version:1,next_run_at:stamp(),updated_at:stamp()});
        return res.status(200).json({connection:active,preview});
      }
      const run=await synchronizeCatalog(connection,{db,read,fetchPhoto,force:true});
      return res.status(200).json({connection:await ownedConnection(db,connection.id,user),run});
    }catch(error){const safe=safeSummaryError(error);return res.status(error?.status||503).json({error:safe.message,code:safe.code});}
  };
}
export function createCatalogCronHandler({env=process.env,send=fetch,read=readCatalog,fetchPhoto=fetchCatalogPhoto}={}){
  return async function handler(req,res){
    res.setHeader('Cache-Control','no-store');
    if(req.method!=='GET')return res.status(405).json({error:'method_not_allowed'});
    const expected=Buffer.from(`Bearer ${env.CRON_SECRET||''}`),actual=Buffer.from(String(req.headers?.authorization||''));
    if(!env.CRON_SECRET||env.CRON_SECRET.length<32||actual.length!==expected.length||!timingSafeEqual(actual,expected))return res.status(401).json({error:'unauthorized'});
    try{
      const db=catalogClient({env,send}),deadline=Date.now()+240000;
      const connections=await db.list('catalog_connections',`status=eq.active&next_run_at=lte.${encodeURIComponent(stamp())}&select=*&order=next_run_at.asc&limit=2`);
      const results=[];
      for(const connection of connections){if(Date.now()>deadline-45000)break;try{results.push({id:connection.id,result:await synchronizeCatalog(connection,{db,read,fetchPhoto,deadline})});}catch(error){results.push({id:connection.id,error:safeSummaryError(error).code});}}
      return res.status(200).json({processed:results.length,results});
    }catch(error){return res.status(503).json({error:safeSummaryError(error).code});}
  };
}
