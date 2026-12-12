import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {canonicalFingerprint} from '../server/catalog-source.mjs';

const db=new PGlite();after(()=>db.close());
const uid=n=>`30000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const owner=uid(1),other=uid(2),admin=uid(3);
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create table auth.users(id uuid primary key);insert into auth.users values('${owner}'),('${other}'),('${admin}');
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 grant usage on schema auth to authenticated,service_role;
 create function public.sokile_is_admin() returns boolean language sql stable as $$select coalesce(auth.uid()='${admin}'::uuid,false)$$;
 create table public.properties(id bigint generated always as identity primary key,owner_id uuid references auth.users,title text not null,type text not null,transaction text,nature text,country text not null,city text not null,neighborhood text,price bigint not null,price_eur integer not null,surface integer,rooms integer,bathrooms integer,description text,tags text[],details jsonb default '{}',photos text[] default '{}',status text default 'en_attente',active boolean default false,verified boolean default false,validated_at timestamptz,moderation_note text,motif_rejet text,submitted_at timestamptz default now(),updated_at timestamptz default now(),user_email text,user_name text,user_phone text,agency_name text,advertiser_type text,professional_activity text,assisted_agency_id uuid,expires_at timestamptz);
 alter table properties enable row level security;grant all on properties to service_role;grant usage on all sequences in schema public to service_role;
 create table property_writes(id bigint generated always as identity,property_id bigint);
 create function count_property_write() returns trigger language plpgsql as $$begin insert into public.property_writes(property_id) values(new.id);return new;end$$;
 create trigger count_writes after insert or update on properties for each row execute function count_property_write();grant all on property_writes to service_role;grant usage on all sequences in schema public to service_role;`);
await db.exec(await readFile(new URL('../supabase/migrations/20261212165732_agency_catalog_sync.sql',import.meta.url),'utf8'));
const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
async function as(role,fn,sub=''){await db.exec(`set role ${role}`);await q("select set_config('request.jwt.claim.sub',$1,false)",[sub]);try{return await fn();}finally{await db.exec('reset role');}}
async function connection(n,extra={}){return (await q(`insert into catalog_connections(owner_id,name,source_url,format,country,agency_name,contact_name,contact_email,contact_phone,status,consent_at,consent_version,next_run_at) values($1,$2,$3,$4,'Sénégal','Agence pilote','Contact','owner@example.com','+221771234567',$5,now(),1,now()) returning *`,[owner,'Pilote '+n,`https://agency${n}.example/feed`,'json',extra.status||'active']))[0];}
function item(ref,changes={}){const data={external_id:ref,title:'Villa '+ref,description:'Villa avec jardin et trois chambres dans un quartier calme.',source_url:`https://agency.example/property/${ref}`,transaction:'location',nature:'maison',country:'Sénégal',city:'Dakar',neighborhood:'',price:500000,price_period:'mois',surface:100,rooms:4,bathrooms:2,photos:[],status:'available',warnings:[],blocking_errors:[],valid:true,...changes};const {price,status,...material}=data;return {...data,content_hash:canonicalFingerprint(data),material_hash:canonicalFingerprint(material),uploaded_photos:[],deferred:false};}
async function claim(c){await q('update catalog_connections set last_run_at=null,next_run_at=now() where id=$1',[c.id]);return (await as('service_role',()=>q('select catalog_claim_run($1,true) r',[c.id])))[0].r;}
const apply=(run,items,complete=false)=>as('service_role',async()=>(await q('select catalog_apply_run($1,$2::jsonb,$3,$4::jsonb) r',[run.id,JSON.stringify(items),complete,'[]']))[0].r);
async function sync(c,items,complete=false){return apply(await claim(c),items,complete);}

test('new imports are pending; replay and unchanged snapshots produce no duplicate or extra writes',async()=>{
 const c=await connection(1),run=await claim(c),i=item('one');
 const first=await apply(run,[i],true);assert.equal(first.created,1);
 const [p]=await q("select * from properties where details->>'import_reference'='one'");assert.equal(p.owner_id,owner);assert.equal(p.status,'en_attente');assert.equal(p.active,false);assert.equal(p.verified,false);
 assert.deepEqual(await apply(run,[i],true),first);
 const before=(await q('select count(*)::int n from property_writes'))[0].n;
 assert.equal((await sync(c,[i],true)).unchanged,1);assert.equal((await q('select count(*)::int n from property_writes'))[0].n,before);
});
test('price-only update preserves decision and expiry; text changes require a new review',async()=>{
 const c=await connection(2);await sync(c,[item('two')]);
 await q("update properties set status='validee',active=true,verified=true,expires_at='2027-01-01T00:00:00Z' where details->>'import_reference'='two'");
 await sync(c,[item('two',{price:450000})]);
 let [p]=await q("select * from properties where details->>'import_reference'='two'");assert.equal(p.price,450000);assert.equal(p.status,'validee');assert.equal(p.active,true);assert.equal(p.expires_at.toISOString(),'2027-01-01T00:00:00.000Z');
 await sync(c,[item('two',{price:450000,description:'Villa rénovée avec une nouvelle description complète et vérifiable.'})]);
 [p]=await q("select * from properties where id=$1",[p.id]);assert.equal(p.status,'en_attente');assert.equal(p.active,false);
});
test('explicit withdrawal hides a property and a reappearance is never published automatically',async()=>{
 const c=await connection(3);await sync(c,[item('three')]);await q("update properties set status='validee',active=true where details->>'import_reference'='three'");
 assert.equal((await sync(c,[item('three',{status:'unavailable'})])).withdrawn,1);
 await sync(c,[item('three')]);const [p]=await q("select * from properties where details->>'import_reference'='three'");assert.equal(p.active,false);assert.equal(p.status,'en_attente');
});
test('withdrawals also retire pending or rejected records so they cannot remain in the approval queue',async()=>{
 const c=await connection(20);await sync(c,[item('twenty-a'),item('twenty-b')]);
 await q("update properties set status='rejetee' where details->>'import_reference'='twenty-b'");
 const result=await sync(c,[item('twenty-a',{status:'unavailable',source_url:null}),item('twenty-b',{status:'unavailable'})]);
 assert.equal(result.withdrawn,2);
 const rows=await q("select status,active,verified from properties where details->>'catalog_connection_id'=$1",[c.id]);
 assert.equal(rows.length,2);for(const row of rows){assert.equal(row.status,'retiree');assert.equal(row.active,false);assert.equal(row.verified,false);}
 const writes=(await q('select count(*)::int n from property_writes'))[0].n;
 assert.equal((await sync(c,[item('twenty-a',{status:'unavailable',source_url:null}),item('twenty-b',{status:'unavailable'})])).withdrawn,0);
 assert.equal((await q('select count(*)::int n from property_writes'))[0].n,writes);
 const d=await connection(21),a=item('twenty-one-a'),b=item('twenty-one-b');await sync(d,[a,b],true);await sync(d,[a],true);
 assert.equal((await sync(d,[a],true)).withdrawn,1);
 assert.equal((await q("select status from properties where details->>'import_reference'='twenty-one-b'"))[0].status,'retiree');
});
test('expired professional verification leaves a changed price pending and never blocks withdrawal',async()=>{
 const c=await connection(13);await sync(c,[item('thirteen')]);
 await q("update properties set status='validee',active=true where details->>'import_reference'='thirteen'");
 await db.exec(`create function expired_dossier_fixture() returns trigger language plpgsql as $$begin if new.details->>'import_reference'='thirteen' and new.status='validee' then raise exception 'Professional dossier expired';end if;return new;end$$;
 create trigger fixture_expired before update on properties for each row execute function expired_dossier_fixture();`);
 await sync(c,[item('thirteen',{price:450000})]);
 let [p]=await q("select * from properties where details->>'import_reference'='thirteen'");assert.equal(p.price,450000);assert.equal(p.status,'en_attente');assert.equal(p.active,false);
 await db.exec('drop trigger fixture_expired on properties;drop function expired_dossier_fixture();');
});
test('missing records require two complete snapshots; empty, incomplete and large disappearance cannot retire records',async()=>{
 const c=await connection(4),rows=[item('four-a'),item('four-b')];await sync(c,rows,true);await q("update properties set status='validee',active=true where details->>'catalog_connection_id'=$1",[c.id]);
 await sync(c,[],true);await sync(c,[rows[0]],false);
 assert.equal((await q("select count(*)::int n from properties where details->>'catalog_connection_id'=$1 and active",[c.id]))[0].n,2);
 assert.equal((await sync(c,[rows[0]],true)).withdrawn,0);assert.equal((await sync(c,[rows[0]],true)).withdrawn,1);
 const d=await connection(5);await sync(d,[item('five-a'),item('five-b'),item('five-c')],true);await q("update properties set status='validee',active=true where details->>'catalog_connection_id'=$1",[d.id]);
 assert.equal((await sync(d,[item('five-a')],true)).missing_guard,true);assert.equal((await sync(d,[item('five-a')],true)).withdrawn,0);
});
test('one-off imports are linked by exact owner/source; ambiguous duplicates are held',async()=>{
 const c=await connection(6),i=item('six');
 await q("insert into properties(owner_id,title,type,country,city,price,price_eur,agency_name,details) values($1,'Existing','Location','Sénégal','Dakar',500000,762,'Agence pilote',$2::jsonb)",[owner,JSON.stringify({import_reference:'six',import_source_url:i.source_url})]);
 const result=await sync(c,[i]);assert.equal(result.linked,1);assert.equal(result.created,0);
 const d=await connection(7),j=item('seven');
 await q("insert into properties(owner_id,title,type,country,city,price,price_eur,agency_name,details) select $1,'Duplicate','Location','Sénégal','Dakar',500000,762,'Agence pilote',$2::jsonb from generate_series(1,2)",[owner,JSON.stringify({import_reference:'seven'})]);
 assert.equal((await sync(d,[j])).blocked,1);assert.equal((await q('select property_id from catalog_items where connection_id=$1',[d.id]))[0].property_id,null);
});
test('references cannot overwrite another agency, country or source; exact coherent URLs take precedence',async()=>{
 for(const [offset,agency,country,url] of [[0,'Autre agence','Sénégal','https://agency.example/old'],[1,'Agence pilote',"Côte d'Ivoire",'https://agency.example/old'],[2,'Agence pilote','Sénégal','https://different.example/old']]){
  const c=await connection(30+offset),i=item(`collision-${offset}`);
  const [existing]=await q("insert into properties(owner_id,title,type,country,city,price,price_eur,agency_name,details) values($1,'Existing','Location',$2,'Dakar',700000,1067,$3,$4::jsonb) returning id",[owner,country,agency,JSON.stringify({import_reference:i.external_id,import_source_url:url})]);
  const result=await sync(c,[i]);assert.equal(result.blocked,1);assert.equal(result.linked,0);assert.equal(result.created,0);
  const [untouched]=await q('select title,price,agency_name,country from properties where id=$1',[existing.id]);assert.equal(untouched.price,700000);assert.equal(untouched.title,'Existing');assert.equal(untouched.agency_name,agency);assert.equal(untouched.country,country);
 }
 const c=await connection(33),i=item('url-precedence');
 const [exact]=await q("insert into properties(owner_id,title,type,country,city,price,price_eur,agency_name,details) values($1,'Exact','Location','Sénégal','Dakar',700000,1067,'Agence pilote',$2::jsonb) returning id",[owner,JSON.stringify({import_reference:'old-ref',import_source_url:i.source_url})]);
 const [otherProperty]=await q("insert into properties(owner_id,title,type,country,city,price,price_eur,agency_name,details) values($1,'Other','Location','Sénégal','Dakar',900000,1372,'Autre agence',$2::jsonb) returning id",[owner,JSON.stringify({import_reference:i.external_id,import_source_url:'https://other.example/old'})]);
 assert.equal((await sync(c,[i])).linked,1);
 assert.equal((await q('select property_id from catalog_items where connection_id=$1',[c.id]))[0].property_id,exact.id);
 assert.equal((await q('select price from properties where id=$1',[otherProperty.id]))[0].price,900000);
 const d=await connection(34),j=item('same-host-reference');
 await q("insert into properties(owner_id,title,type,country,city,price,price_eur,agency_name,details) values($1,'Exact reference','Location','Sénégal','Dakar',700000,1067,'Agence pilote',$2::jsonb)",[owner,JSON.stringify({import_reference:j.external_id,import_source_url:'https://agency.example/old-property-path'})]);
 assert.equal((await sync(d,[j])).linked,1);
});
test('identity changes after a connection cannot be overwritten by updates or missing-record retirement',async()=>{
 const c=await connection(35),a=item('thirty-five-a'),b=item('thirty-five-b');await sync(c,[a,b],true);
 await q("update properties set agency_name='Autre agence' where details->>'import_reference'='thirty-five-b'");
 assert.equal((await sync(c,[a,item('thirty-five-b',{price:10})],true)).blocked,1);
 await sync(c,[a],true);assert.equal((await sync(c,[a],true)).blocked,1);
 const [p]=await q("select status,price,agency_name from properties where details->>'import_reference'='thirty-five-b'");assert.equal(p.price,500000);assert.equal(p.status,'en_attente');assert.equal(p.agency_name,'Autre agence');
});
test('ownership changes, invalid items, and failed photos cannot modify existing properties',async()=>{
 const c=await connection(8);await sync(c,[item('eight')]);await q("update properties set owner_id=$1 where details->>'import_reference'='eight'",[other]);
 assert.equal((await sync(c,[item('eight',{price:1})])).blocked,1);
 assert.equal((await q("select price from properties where details->>'import_reference'='eight'"))[0].price,500000);
 const d=await connection(9);assert.equal((await sync(d,[{...item('nine'),deferred:true}])).deferred,1);assert.equal((await q("select count(*)::int n from properties where details->>'import_reference'='nine'"))[0].n,0);
});
test('lease, pause and all-or-nothing transaction protect concurrent work',async()=>{
 const c=await connection(10),run=await claim(c);
 await assert.rejects(as('service_role',()=>q('select catalog_claim_run($1,true)',[c.id])),/catalog_busy/);
 await q("update catalog_connections set status='paused' where id=$1",[c.id]);await assert.rejects(apply(run,[item('ten')]),/catalog_not_active/);
 await as('service_role',()=>q('select catalog_fail_run($1,$2)',[run.id,'paused']));
 assert.equal((await q('select next_run_at from catalog_connections where id=$1',[c.id]))[0].next_run_at,null);
 const d=await connection(11),bad=await claim(d);
 await assert.rejects(apply(bad,[item('eleven-a'),item('eleven-b',{price:'invalid'})]));
 assert.equal((await q('select count(*)::int n from catalog_items where connection_id=$1',[d.id]))[0].n,0);
});
test('RLS prevents cross-agency reads and all direct client writes; RPCs are service-only invoker',async()=>{
 const c=await connection(12);
 assert.equal((await as('authenticated',()=>q('select id from catalog_connections where id=$1',[c.id]),other)).length,0);
 assert.equal((await as('authenticated',()=>q('select id from catalog_connections where id=$1',[c.id]),owner)).length,1);
 assert.equal((await as('authenticated',()=>q('select id from catalog_connections where id=$1',[c.id]),admin)).length,1);
 await assert.rejects(as('anon',()=>q('select * from catalog_connections')));
 await assert.rejects(as('authenticated',()=>q("update catalog_connections set status='active' where id=$1",[c.id]),owner));
 for(const name of ['catalog_claim_run','catalog_fail_run','catalog_apply_run']){
  const [f]=await q("select prosecdef,has_function_privilege('authenticated',oid,'EXECUTE') allowed from pg_proc where proname=$1",[name]);assert.equal(f.prosecdef,false);assert.equal(f.allowed,false);
 }
});
