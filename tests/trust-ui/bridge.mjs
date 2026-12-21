import {PGlite} from '@electric-sql/pglite'
import {readFileSync,readdirSync} from 'node:fs'
import {createInterface} from 'node:readline'
const db=new PGlite()
await db.exec(`create role authenticated;create role anon;create schema auth;
  create table auth.users(id uuid primary key);
  insert into auth.users select ('00000000-0000-0000-0000-00000000000'||n)::uuid from generate_series(1,3)n;
  create function auth.uid() returns uuid language sql as $$select current_setting('request.uid')::uuid$$;
  grant usage on schema auth to authenticated;`)
const dir='supabase/migrations/'
for(const name of readdirSync(dir).filter(n=>/^202612(?:1[789]|2[01])[0-9]{6}_trust_.*[.]sql$/.test(n)).sort())
 await db.exec(readFileSync(dir+name,'utf8'))
await db.exec("insert into trust_staff values ('00000000-0000-0000-0000-000000000003')")
const login=n=>db.exec("set role authenticated;set request.uid='00000000-0000-0000-0000-00000000000"+n+"'")
const make=async kind=>(await db.query("insert into trust_requests(kind,sector,country,city,frequency,details,profile,price) values($1,'Agriculture','Sénégal','Mbour','Ponctuelle','Vérifier la parcelle B',$2,'25000 XOF') returning id",[kind,kind==='service'?'{"alias":"Awa","training":"Agronome","tools":"Photos","languages":"Français","mobility":"30 km"}':null])).rows[0].id
await login(1)
await make('mission')
await login(2)
await make('service')
const allowed=new Set(['trust_alerts','trust_requests','trust_matches','trust_disputes','trust_calendar','trust_visits','trust_quotes','trust_checks','trust_payments','trust_gallery','trust_photo_access'])
const {build}=await import('esbuild')
const bundle=await build({entryPoints:['tests/trust-ui/entry.jsx'],bundle:true,loader:{'.html':'text'},outfile:'trust-ui.js',external:['/trust-field.webp'],write:false})
const rl=createInterface({input:process.stdin})
const css=bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.text||''
const script=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text
console.log(JSON.stringify({script:'document.head.appendChild(Object.assign(document.createElement("style"),{textContent:'+JSON.stringify(css)+'}));'+script}))
for await (const line of rl){
 try{
 const {url,options}=JSON.parse(line)
 const token=options.headers.Authorization.split(' ')[1]
 if(token==='anon')await db.exec('set role anon')
 else if(['1','2','3'].includes(token))await login(token)
 else throw Error('token')
 const name=new URL(url).pathname.split('/').pop()
 if(!allowed.has(name))throw Error('endpoint')
 const body=JSON.parse(options.body||'{}')
 const keys=Object.keys(body)
 if(keys.some(k=>!/^\w+$/.test(k)))throw Error('key')
 const params=Object.values(body).map(v=>v&&typeof v==='object'?JSON.stringify(v):v)
 if(name==='trust_requests'){
 const rows=(await db.query('select id,kind,sector,country,city,frequency,details,price,profile,accepting,required_skill from trust_requests order by created_at desc')).rows
 console.log(JSON.stringify({data:rows}))
 }else{
 const result=(await db.query('select '+name+'('+keys.map((k,i)=>'"'+k+'" => $'+(i+1)).join(',')+') as data',params)).rows[0]
 console.log(JSON.stringify(result))
 }
 }catch(e){console.log(JSON.stringify({error:e.message}))}
}
await db.close()
