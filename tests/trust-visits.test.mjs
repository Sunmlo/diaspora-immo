import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {readFileSync,readdirSync} from 'node:fs'
import {recurring,instantOf,localMinute,visitQueue} from '../src/trust-visits.mjs'

test('Visit times follow the mission country even across midnight',()=>{
 const utc=Date.parse('2026-12-17T23:15Z')
 for(const country of ['Cameroun','Niger','Bénin','Gabon','Congo','Centrafrique','Tchad']){
  assert.equal(localMinute(utc,country),'2026-12-18T00:15')
  assert.equal(instantOf('2026-12-18T00:15',country),utc)
 }
 for(const country of ['Sénégal','Mali','Togo','Burkina Faso',"Côte d'Ivoire"])
  assert.equal(localMinute(utc,country),'2026-12-17T23:15')
 assert.ok(Number.isNaN(instantOf('2026-02-29T10:00','Sénégal')))
 assert.equal(recurring('Ponctuelle'),false)
 assert.ok(recurring('Récurrente')&&recurring('Longue durée'))
})

test('Only booked, undocumented visits in the next 24 hours or overdue are shown',()=>{
 const now=Date.now()
 const slots=[24,25,-1,-5,2].map((h,i)=>({booking:i?'r'+i:null,starts:new Date(now+h*3600000).toISOString()}))
 slots.push({booking:'edge',starts:new Date(now+86400000).toISOString()})
 assert.deepEqual(visitQueue(slots,[{booking:'r3'}],now).map(s=>s.booking),['r2','r4','edge'])
})

test('Recurring visits isolate each pair, keep private photos and clear reminders without finalising',async()=>{
 const db=new PGlite()
 try{
  await db.exec(`create role authenticated;create role anon;create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users select ('00000000-0000-0000-0000-00000000000'||n)::uuid from generate_series(1,4)n;
    create function auth.uid() returns uuid language sql as $$select current_setting('request.uid')::uuid$$;
    grant usage on schema auth to authenticated;`)
  const dir=new URL('../supabase/migrations/', import.meta.url)
  for(const name of readdirSync(dir).filter(n=>/^202612(?:1[789]|2[01])[0-9]{6}_trust_.*[.]sql$/.test(n)).sort())
   await db.exec(readFileSync(new URL(name,dir),'utf8'))
  const login=n=>db.exec("set role authenticated;set request.uid='00000000-0000-0000-0000-00000000000"+n+"'")
  const query=async(sql,...args)=>(await db.query('select '+sql+' as data',args)).rows[0].data
  const make=async (kind,f='Récurrente')=>(await db.query(`insert into trust_requests(kind,sector,country,city,frequency,details,profile)
   values($1,'Agriculture','Sénégal','Mbour',$2,'Vérifier la parcelle B',$3) returning id`,
    [kind,f,kind==='service'?'{"alias":"Awa"}':null])).rows[0].id
  const match=(op,item,other)=>query('trust_matches($1,$2,$3,$4)',op,item,other,null)
  await login(1)
  const job=await make('mission'),once=await make('mission','Ponctuelle')
  for(const id of [job,once])await match('open',id,null)
  await login(2)
  const svc=await make('service')
  for(const id of [job,once]){
   await match('apply',svc,id)
   await query("trust_quotes('offer',$1,$2,0,25000,'XOF','Contrôle de la parcelle')",id,svc)
  }
  const list=(id=job)=>query("trust_visits('list',$1,$2)",id,svc)
  const queue=()=>query("trust_visits('reminders')")
  const photos=id=>query("trust_visits('photos',$1,$2,visit_id=>$3)",job,svc,id)
  const text='Irrigation en état sur les deux rangées.'
  const jpeg='/9j/2Q=='
  const save=(time,booking=null,pics=[],note=text)=>query("trust_visits('record',$1,$2,$3,$4,$5,$6)",job,svc,booking,time,note,JSON.stringify(pics))
  await assert.rejects(list())
  await login(1)
  for(const id of [job,once]){
   await match('star',id,svc)
   await query("trust_quotes('accept',$1,$2,1)",id,svc)
  }
  await assert.rejects(list(once))
  await assert.rejects(save('2025-01-03T08:30:00Z'))
  await login(2)
  await assert.rejects(db.exec('select * from trust_visit_notes'))
  const future=new Date(Math.ceil(Date.now()/1800000)*1800000+3600000).toISOString()
  await query("trust_calendar('add',$1,starts=>$2,duration=>60)",svc,future)
  const [slot]=await query("trust_calendar('list',$1)",svc)
  await login(1)
  const book=()=>query("trust_calendar('book',$1,$2,$3)",svc,job,slot.id)
  await book()
  const [reminder]=await queue()
  assert.equal(reminder.pro,false)
  await query("trust_calendar('cancel',$1,$2,$3,booking=>$4)",svc,job,slot.id,reminder.booking)
  assert.deepEqual(await queue(),[])
  await book()
  await login(2)
  const [next]=await queue()
  assert.notEqual(next.booking,reminder.booking)
  assert.equal(next.pro,true)
  const report=()=>query("trust_matches('report',$1,$2,$3)",svc,job,JSON.stringify({body:text}))
  await assert.rejects(report(),/open visits/)
  assert.equal((await list()).phase,'assigned')
  await assert.rejects(save(null,next.booking))
  await assert.rejects(save(null,reminder.booking))
  await assert.rejects(save(future))
  // Advance only this isolated fixture's appointment, without waiting a day.
  await db.exec("reset role; update trust_slots set starts_at='2025-01-04 10:00 UTC'")
  await login(2)
  await assert.rejects(report(),/open visits/)
  await assert.rejects(save('2025-01-04T10:00Z'))
  await assert.rejects(save(null,next.booking,['bad']))
  await assert.rejects(save(null,next.booking,Array(4).fill(jpeg)))
  await assert.rejects(save(null,next.booking,[],'court'))
  await save(null,next.booking,[jpeg])
  await assert.rejects(save(null,next.booking))
  await save('2025-01-03T08:30Z')
  await assert.rejects(save('2025-01-03T08:30Z'))
  assert.deepEqual(await queue(),[])
  await login(1)
  const {phase,notes,slots}=await list()
  assert.equal(phase,'assigned')
  assert.equal(notes.length,2)
  assert.deepEqual(slots,[])
  assert.equal(notes[0].booking,next.booking)
  assert.equal(notes[0].count,1)
  assert.ok(!JSON.stringify(notes).includes(jpeg))
  assert.deepEqual(await photos(notes[0].id),[jpeg])
  assert.equal(notes[1].count,0)
  assert.equal((await match('thread',job,svc)).phase,'assigned')
  await login(3)
  await assert.rejects(list())
  await assert.rejects(photos(notes[0].id))
  await assert.rejects(save('2025-01-05T08:00Z'))
  await login(2)
  await report()
  await assert.rejects(save('2025-01-05T08:00Z'))
  await login(1)
  const last=(await match('thread',job,svc)).events.at(-1)
  await query("trust_matches('accepted',$1,$2,$3)",job,svc,JSON.stringify({id:last.id}))
  assert.equal((await list()).phase,'done')
  assert.deepEqual((await list()).notes,notes)
  await db.exec('set role anon')
  await assert.rejects(queue())
 }finally{await db.close()}
})
