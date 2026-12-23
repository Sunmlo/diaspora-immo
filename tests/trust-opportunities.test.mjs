import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {readFileSync,readdirSync} from 'node:fs'
import {pilotMatches,cityKey,skillWords,skillMatches} from '../src/trust-matching.mjs'

const mission={kind:'mission',country:'Sénégal',sector:'Agriculture',city:'Saint-Louis',required_skill:'Contrôle pompe'}
const service={kind:'service',country:'Sénégal',sector:'Agriculture',city:' saint louis ',profile:{training:'Contrôle-pompe',tools:'GPS'},details:'Rapport photo et relevé des incidents'}
test('Memory demo matches city, country, sector and a whole skill phrase',()=>{
 assert.equal(cityKey(" Sàint–Louis "),'saintlouis')
 assert.equal(skillWords('Contrôle-pompe'),' controle pompe ')
 assert.equal(skillWords('...'),null)
 assert.ok(pilotMatches(mission,service))
 assert.ok(pilotMatches({...mission,required_skill:null},service))
 assert.ok(!pilotMatches(mission,{...service,city:'Dakar'}))
 assert.ok(!pilotMatches(mission,{...service,country:'Cameroun'}))
 assert.ok(!pilotMatches(mission,{...service,sector:'Immobilier'}))
 assert.ok(!skillMatches('pompe',{...service,profile:{training:'pompeur'}}))
 assert.ok(!skillMatches('contrôle pompe',{...service,profile:{training:'contrôle',tools:'pompe'}}))
})

test('Isolated pilot opportunities are private, deduplicated and rechecked for applications',async()=>{
 const db=new PGlite()
 try{
  await db.exec(`create role authenticated;create role anon;create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users select ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid from generate_series(1,9)n;
    create function auth.uid() returns uuid language sql as $$select current_setting('request.uid')::uuid$$;
    grant usage on schema auth to authenticated;`)
  const dir=new URL('../supabase/migrations/', import.meta.url)
  for(const name of readdirSync(dir).filter(n=>/^202612(?:1[789]|2[01])[0-9]{6}_trust_.*[.]sql$/.test(n)).sort())
   await db.exec(readFileSync(new URL(name,dir),'utf8'))
  const login=n=>db.exec("set role authenticated;set request.uid='00000000-0000-0000-0000-"+String(n).padStart(12,'0')+"'")
  const query=async(sql,...args)=>(await db.query('select '+sql+' as data',args)).rows[0].data
  const make=async row=>(await db.query(`insert into trust_requests(kind,country,sector,city,frequency,details,profile,price,required_skill)
     values($1,$2,$3,$4,'Récurrente',$5,$6,'25000 XOF',$7) returning id`,
    [row.kind,row.country,row.sector,row.city,row.details||'Instructions privées de la parcelle',row.profile?JSON.stringify(row.profile):null,row.required_skill||null])).rows[0].id
  const match=(action,item,other=null)=>query('trust_matches($1,$2,$3)',action,item,other)
  const inbox=(op='list',target=null,before=null)=>query('trust_alerts($1,$2,$3)',op,target,before)
  await login(1)
  const job=await make(mission), own=await make(service)
  await login(2)
  const eligible=await make(service), duplicate=await make(service)
  assert.deepEqual(await match('list',eligible),[])
  const candidates={}
  for(const [n,row] of [[3,{city:'Dakar'}],[4,{country:'Cameroun'}],[5,{sector:'Immobilier'}],[6,{profile:{training:'Contrôle pompeur'}}],[7,{profile:{training:'Contrôle',tools:'pompe'}}]]){
   await login(n);candidates[n]=await make({...service,...row})
  }
  await login(1);await match('open',job)
  assert.equal((await inbox()).total,0)
  assert.deepEqual(await match('list',own),[])
  await login(2)
  const alert=await inbox()
  assert.equal(alert.total,1)
  assert.equal(alert.events.length,1)
  assert.equal(alert.events[0].category,'opportunity')
  assert.equal(alert.events[0].other,job)
  assert.ok([eligible,duplicate].includes(alert.events[0].item))
  assert.ok(!JSON.stringify(alert).includes('Instructions privées'))
  assert.ok(!JSON.stringify(alert).includes('Contrôle pompe'))
  assert.equal((await match('list',eligible))[0].required_skill,mission.required_skill)
  await assert.rejects(db.exec('select * from trust_alert_events'))
  await assert.rejects(db.exec("insert into trust_alert_events(recipient,item,category) values(auth.uid(),auth.uid(),'opportunity')"))
  for(const n of [3,4,5,6,7]){
   await login(n)
   assert.equal((await inbox()).total,0)
   assert.deepEqual(await match('list',candidates[n]),[])
   await assert.rejects(match('apply',candidates[n],job))
   assert.equal((await inbox('read',alert.events[0].id)).total,0)
  }
  await login(2);assert.equal((await inbox()).total,1)
  await login(1);await match('close',job)
  await login(2)
  assert.deepEqual((await inbox()).events,[])
  assert.deepEqual(await match('list',eligible),[])
  await assert.rejects(match('apply',eligible,job))
  await login(1);await match('open',job)
  await login(2)
  assert.equal((await inbox()).events.length,1)
  assert.equal((await inbox()).events[0].id,alert.events[0].id)
  assert.equal((await inbox('read',alert.events[0].id)).total,0)
  await match('apply',eligible,job)
  assert.deepEqual((await inbox()).events,[])
  assert.ok((await match('list',eligible))[0].applied)
  await assert.rejects(match('apply',duplicate,job))
  await login(1)
  assert.equal((await inbox()).events[0].category,'application')
  // A new matching service also sees currently open jobs, without duplicate alerts.
  await login(8)
  const late=await make({...service,profile:{training:'Technicienne',tools:'Contrôle pompe'}})
  assert.equal((await inbox()).total,1)
  assert.equal((await match('list',late)).length,1)
  await login(1);await match('close',job)
  await login(8);assert.equal((await inbox()).total,0)
  // Deliberately omit trigger effects to model the committed state from two
  // concurrent transactions. PGlite is a single connection: this is a
  // recovery invariant test, not a genuine two-session race.
  await db.exec('reset role;alter table public.trust_requests disable trigger trust_pilot_opportunity_notice')
  await login(1)
  const missed=await make(mission), unopened=await make(mission)
  const otherCity=await make({...mission,city:'Dakar'})
  await match('open',missed);await match('open',otherCity)
  await login(9)
  const lateAgain=await make(service), lateDuplicate=await make(service)
  await db.exec('reset role;alter table public.trust_requests enable trigger trust_pilot_opportunity_notice')
  const countOwn=async n=>(await db.query("select count(*)::int as n from public.trust_alert_events where category='opportunity' and counterpart=$1 and recipient=('00000000-0000-0000-0000-'||lpad($2::text,12,'0'))::uuid",[missed,n])).rows[0].n
  assert.equal(await countOwn(9),0)
  await login(1)
  await inbox('list')
  await db.exec('reset role')
  assert.equal(await countOwn(9),0, 'client refresh may not reconcile someone else')
  await login(9)
  assert.equal((await inbox('count')).total,1)
  const repaired=await inbox()
  assert.equal(repaired.events.length,1)
  assert.equal(repaired.events[0].other,missed)
  assert.ok([lateAgain,lateDuplicate].includes(repaired.events[0].item))
  assert.ok(!JSON.stringify(repaired).includes(unopened))
  assert.ok(!JSON.stringify(repaired).includes(otherCity))
  assert.ok(!JSON.stringify(repaired).includes('Instructions privées'))
  assert.equal((await inbox('read',repaired.events[0].id)).total,0)
  assert.equal((await inbox('count')).total,0)
  assert.equal((await inbox()).events[0].id,repaired.events[0].id)
  assert.equal((await inbox()).events[0].read,true)
  await db.exec('reset role')
  assert.equal(await countOwn(9),1)
  await login(9)
  await match('apply',lateAgain,missed)
  assert.equal((await inbox()).events.length,0)
  assert.equal((await inbox('count')).total,0)
  await login(1)
  await match('close',missed)
  await login(2)
  assert.ok(!(await inbox()).events.some(e=>e.other===missed))
  await db.exec('set role anon');await assert.rejects(inbox())
 }finally{await db.close()}
})

