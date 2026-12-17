// Line-oriented fixture used only by trust-opportunity-ui.py. No external traffic.
import {PGlite} from '@electric-sql/pglite'
import {readFileSync,readdirSync} from 'node:fs'
import {createInterface} from 'node:readline'
const db=new PGlite()
const dir=new URL('../supabase/migrations/',import.meta.url)
const id=n=>'30000000-0000-0000-0000-00000000000'+n
await db.exec(`create role authenticated;create role anon;create role service_role;
 create schema auth;create table auth.users(id uuid primary key);
 insert into auth.users values ('${id(1)}'),('${id(2)}'),('${id(3)}');
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
 grant usage on schema auth to authenticated;`)
for(const name of readdirSync(dir).sort()){
 if(!/^20261217(103000|120000|171000|175000|180000|181000|182000|183000|184000|185000)_trust_.*sql$/.test(name))continue
 await db.exec(readFileSync(new URL(name,dir),'utf8'))
}
await db.exec(readFileSync(new URL('../releases/trust_client_open.sql',dir),'utf8'))
for(const n of [2,3])await db.query(`insert into public.trust_provider_profiles
 (owner_id,alias,city,sector,country,training,languages,tools,mobility,details,frequency,price)
 values($1,'Ferme Test','Saint Louis','Agriculture','Sénégal',$2,'Français','GPS','20 km',
 'Vérification des cultures maraîchères.','Récurrente','25000 XOF')`,[id(n),n===2?'Irrigation':'Apiculture'])
const operations={
 trust_provider_profiles:()=>['select coalesce(jsonb_agg(p),\'[]\'::jsonb) as data from public.trust_provider_profiles p',[]],
 trust_client_available:()=>['select public.trust_client_available() as data',[]],
 trust_client_requests:q=>['select public.trust_client_requests($1,$2) as data',[q.op,JSON.stringify(q.payload)]],
 trust_opportunities_for_me:q=>['select public.trust_opportunities_for_me($1,$2) as data',[q.op,q.target]],
 trust_phone:q=>['select public.trust_phone($1,$2) as data',[q.op,q.addr]]
}
console.log('READY')
for await(const line of createInterface({input:process.stdin})){
 const {n,fn,params}=JSON.parse(line)
 try{
  if(![1,2,3].includes(n)||!Object.hasOwn(operations,fn))throw Error('Unknown fixture')
  await db.exec("set role authenticated;set request.uid='"+id(n)+"'")
  const result=await db.query(...operations[fn](params))
  console.log(JSON.stringify({data:result.rows[0].data}))
 }catch(e){console.log(JSON.stringify({error:e.message}))}
}
await db.close()
