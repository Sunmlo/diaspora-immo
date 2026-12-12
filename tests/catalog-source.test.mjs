import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCatalogItem,parseStructuredCatalog,readCatalog,canonicalFingerprint} from '../server/catalog-source.mjs';
import {normalizeConnection,createCatalogHandler,createCatalogCronHandler,synchronizeCatalog} from '../server/catalog-runtime.mjs';

const c={source_url:'https://agency.example/catalog.json',format:'json',country:"Côte d'Ivoire",city:'Abidjan'};
const listing={external_id:'CI-123',title:'Villa à louer à Cocody',description:'Villa de cinq chambres avec jardin, terrasse et garage couvert.',transaction:'location',nature:'maison',country:'CI',city:'Abidjan',price:800000,currency:'XOF',price_period:'mois',status:'available',photos:[]};
test('canonical item preserves units and unknown availability, and rejects ambiguous or foreign prices',()=>{
 const row=normalizeCatalogItem(listing,c);assert.equal(row.valid,true);assert.equal(row.country,"Côte d'Ivoire");assert.equal(row.price_period,'mois');
 const missing=normalizeCatalogItem({...listing,price:null,status:null,price_period:null},c);
 assert.equal(missing.price,null);assert.equal(missing.status,'unknown');assert.equal(missing.valid,false);assert.ok(missing.blocking_errors.length>=2);
 assert.equal(normalizeCatalogItem({...listing,currency:'EUR'},c).valid,false);
 assert.equal(normalizeCatalogItem({...listing,blocking_errors:['Plusieurs lots et plusieurs prix.']},c).valid,false);
 assert.equal(normalizeCatalogItem({...listing,external_id:'EXEMPLE-V01'},c).valid,false);
 assert.equal(normalizeCatalogItem({external_id:'CI-123',status:'loué'},c).valid,true);
});
test('private feed links do not become public source URLs',()=>{
 assert.equal(normalizeCatalogItem(listing,{...c,source_url:'https://agency.example/feed?api_key=secret'}).source_url,null);
 assert.equal(normalizeCatalogItem({...listing,source_url:'https://agency.example/property?token=secret'},c).source_url,null);
 assert.equal(normalizeCatalogItem({...listing,source_url:'https://agency.example/property?id=123'},c).source_url,'https://agency.example/property?id=123');
});
test('JSON manifests, CSV and XML parse without executing markup or trusting omitted records',()=>{
 assert.equal(parseStructuredCatalog(JSON.stringify({complete:true,items:[listing]}),'json',c).complete,true);
 assert.equal(parseStructuredCatalog(JSON.stringify([listing]),'json',c).complete,false);
 assert.equal(parseStructuredCatalog(JSON.stringify({complete:true,next:'page2',items:[listing]}),'json',c).complete,false);
 const csv='external_id;title;description\nCI-1;"Villa; Cocody";"Texte sur\ndeux lignes"';
 const result=parseStructuredCatalog(csv,'csv',c);assert.equal(result.items[0].title,'Villa; Cocody');assert.equal(result.complete,false);
 const xml=parseStructuredCatalog('<catalog complete="true"><property><external_id>CI-1</external_id><title>Villa</title><photos><photo>https://agency.example/p.jpg</photo></photos></property></catalog>','xml',c);
 assert.equal(xml.complete,true);assert.deepEqual(xml.items[0].photos,['https://agency.example/p.jpg']);
 assert.throws(()=>parseStructuredCatalog('<!DOCTYPE foo [<!ENTITY x SYSTEM "file:///etc/passwd">]><catalog/>','xml',c),/entités/);
});
test('duplicate references and malformed rows make a snapshot incomplete',async()=>{
 const fetchSource=async()=>({body:Buffer.from(JSON.stringify({complete:true,items:[listing,listing]}))});
 const preview=await readCatalog(c,{fetchSource});assert.equal(preview.valid_count,0);assert.equal(preview.complete,false);assert.ok(preview.items.every(i=>i.blocking_errors.some(e=>e.includes('répétée'))));
 const empty=await readCatalog(c,{fetchSource:async()=>({body:Buffer.from('{"complete":true,"items":[]}')})});assert.equal(empty.complete,false);assert.equal(empty.total,0);
});
test('website pages infer only explicit monthly period, and never form an authoritative snapshot',async()=>{
 const html='<html><h1>Villa à louer à Dakar</h1><main><p class="property-description">Villa de trois chambres dans un quartier calme, avec jardin.</p><span class="price">400 000 FCFA / mois</span></main></html>';
 const preview=await readCatalog({...c,format:'website',country:'Sénégal',city:'Dakar'},{fetchSource:async()=>({body:Buffer.from(html),url:'https://agency.example/property/villa'})});
 assert.equal(preview.items[0].price_period,'mois');assert.equal(preview.items[0].valid,true);assert.equal(preview.complete,false);
});
test('a generic website cannot pair a nightly price with a monthly period or choose among several prices',async()=>{
 for(const priceText of ['25 000 FCFA/nuit ; 420 000 FCFA/mois.','250 000 FCFA/mois ; 420 000 FCFA/mois.']){
  const html=`<html><h1>Appartement à louer</h1><main><p class="property-description">Appartement avec terrasse et chambres dans un quartier calme.</p><span class="property-price">${priceText}</span><p class="property-city">Ville Exemple</p></main></html>`;
  const preview=await readCatalog({...c,format:'website'},{fetchSource:async()=>({body:Buffer.from(html),url:'https://agency.example/property/villa'})});
  assert.equal(preview.valid_count,0);assert.equal(preview.items[0].valid,false);assert.ok(preview.items[0].blocking_errors.some(e=>e.includes('Plusieurs montants')));
  if(priceText.includes('/nuit'))assert.equal(preview.items[0].price_period,null);
 }
});
test('connection fields never accept client ownership, state, or scheduling privileges',()=>{
 const input={...c,name:'Agence pilote',agency_name:'Agence pilote',contact_name:'Contact',contact_email:'contact@example.com',contact_phone:'+2250700000000',owner_id:'attacker',status:'active',consent_at:'2026-01-01',next_run_at:'now'};
 const result=normalizeConnection(input,{email:'owner@example.com'});assert.equal(result.owner_id,undefined);assert.equal(result.status,undefined);assert.equal(result.next_run_at,undefined);
 assert.throws(()=>normalizeConnection({...input,source_url:'https://user:password@agency.example/catalog'}),/HTTPS/);
});
function response(){return {code:0,body:null,setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;return this;}};}
test('routes and cron reject unauthenticated requests before source access',async()=>{
 let read=0;const env={SUPABASE_URL:'https://project.supabase.co',SERVICE_ROLE:'server-only',CRON_SECRET:'a'.repeat(40)};
 const res=response();await createCatalogHandler({env,read:async()=>{read++;}})({method:'POST',headers:{},body:{action:'preview',connection:c}},res);assert.equal(res.code,401);assert.equal(read,0);
 const cron=response();await createCatalogCronHandler({env,read:async()=>{read++;}})({method:'GET',headers:{authorization:'Bearer wrong'}},cron);assert.equal(cron.code,401);assert.equal(read,0);
});
test('a connected user cannot preview or change another owner connection',async()=>{
 const own='30000000-0000-4000-8000-000000000001',other='30000000-0000-4000-8000-000000000002',id='30000000-0000-4000-8000-000000000003';let reads=0;
 const env={SUPABASE_URL:'https://project.supabase.co',SERVICE_ROLE:'server-only'};
 const send=async url=>new Response(JSON.stringify(url.includes('/auth/v1/user')?{id:own,email_confirmed_at:'2026-01-01',email:'owner@example.com'}:url.includes('sokile_is_admin')?false:[{id,owner_id:other}]),{status:200});
 for(const action of ['preview','activate','pause','sync']){const res=response();await createCatalogHandler({env,send,read:async()=>{reads++;}})({method:'POST',headers:{authorization:'Bearer token'},body:{action,id,consent:true}},res);assert.equal(res.code,404);}
 assert.equal(reads,0);
});
test('activation and save reject a concurrent configuration change or claimed lease',async()=>{
 const own='30000000-0000-4000-8000-000000000101',id='30000000-0000-4000-8000-000000000103';
 const connection={...c,id,owner_id:own,revision:7,name:'Agence pilote',agency_name:'Agence pilote',contact_name:'Contact',contact_email:'contact@example.com',contact_phone:'+2250700000000'};
 const env={SUPABASE_URL:'https://project.supabase.co',SERVICE_ROLE:'server-only'};
 for(const action of ['activate','save']){
  let patched=false;
  const send=async(url,options)=>{
   if(url.includes('/auth/v1/user'))return Response.json({id:own,email_confirmed_at:'2026-01-01',email:'owner@example.com'});
   if(url.includes('sokile_is_admin'))return Response.json(false);
   if(options.method==='PATCH'){patched=true;assert.equal(new URL(url).searchParams.get('revision'),'eq.7');return Response.json([]);}
   return Response.json([connection]);
  };
  const res=response();await createCatalogHandler({env,send,read:async()=>({valid_count:1,items:[]})})({method:'POST',headers:{authorization:'Bearer token'},body:{action,id,connection,consent:true}},res);
  assert.equal(patched,true);assert.equal(res.code,409);assert.equal(res.body.code,'catalog_config_changed');
 }
});
test('a failed source read records failure and never applies a run',async()=>{
 const calls=[];const db={rpc:async(name,args)=>{calls.push({name,args});return name==='catalog_claim_run'?{id:'run'}:{};}};
 await assert.rejects(synchronizeCatalog({id:'c'},{db,read:async()=>{throw Error('provider response with secret');}}));
 assert.deepEqual(calls.map(c=>c.name),['catalog_claim_run','catalog_fail_run']);assert.equal(calls[1].args.p_error_code,'sync_failed');
});
test('unchanged entries do not re-download photos; failed media is deferred',async()=>{
 const row=normalizeCatalogItem({...listing,photos:['https://agency.example/image.jpg']},c);
 let applied;const db={rpc:async(name,args)=>{if(name==='catalog_claim_run')return {id:'run'};if(name==='catalog_apply_run'){applied=args;return {deferred:1};}},list:async()=>[]};
 await synchronizeCatalog({id:'c'},{db,preview:{items:[row],complete:true,warnings:[]},fetchPhoto:async()=>{throw Error('blocked photo');}});
 assert.equal(applied.p_items[0].deferred,true);assert.deepEqual(applied.p_items[0].uploaded_photos,[]);
 let fetched=0;db.list=async()=>[{external_id:row.external_id,content_hash:canonicalFingerprint(row),property_id:1,source_photos:row.photos,uploaded_photos:['https://stored.example/image.jpg']}];
 await synchronizeCatalog({id:'c'},{db,preview:{items:[row],complete:true,warnings:[]},fetchPhoto:async()=>{fetched++;throw Error('must not fetch');}});
 assert.equal(fetched,0);assert.equal(applied.p_items[0].deferred,false);
});
test('failed first photos do not starve healthy later records, and oldest unattempted records are prepared first',async()=>{
 const rows=Array.from({length:16},(_,index)=>normalizeCatalogItem({...listing,external_id:`fair-${index}`,photos:index<15?['https://agency.example/broken.jpg']:[]},c));
 let applied;const db={rpc:async(name,args)=>{if(name==='catalog_claim_run')return {id:'run'};if(name==='catalog_apply_run'){applied=args;return {}; }},list:async()=>[]};
 await synchronizeCatalog({id:'c'},{db,preview:{items:rows,complete:true,warnings:[]},fetchPhoto:async()=>{throw Error('broken image');}});
 assert.equal(applied.p_items.find(i=>i.external_id==='fair-15').deferred,false);
 assert.ok(applied.p_items.filter(i=>i.external_id!=='fair-15').every(i=>i.deferred&&i.attempted));
 const noPhotos=rows.map(row=>({...row,photos:[]}));
 db.list=async()=>noPhotos.slice(0,15).map(row=>({external_id:row.external_id,last_attempt_at:'2026-12-12T10:00:00Z'}));
 await synchronizeCatalog({id:'c'},{db,preview:{items:noPhotos,complete:true,warnings:[]}});
 assert.equal(applied.p_items[0].external_id,'fair-15');assert.equal(applied.p_items[0].deferred,false);
 assert.equal(applied.p_items.filter(i=>i.attempted).length,15);
 assert.equal(applied.p_items.find(i=>i.deferred).attempted,false);
});
test('the worker reads the configuration locked by claim rather than a stale caller snapshot',async()=>{
 const locked={id:'c',source_url:'https://new.example/feed',format:'json'};let readUrl;
 const db={rpc:async name=>name==='catalog_claim_run'?{id:'run',connection:locked}:{},list:async()=>[]};
 await synchronizeCatalog({id:'c',source_url:'https://old.example/feed'},{db,read:async connection=>{readUrl=connection.source_url;return {items:[],complete:false,warnings:[]};}});
 assert.equal(readUrl,locked.source_url);
});
