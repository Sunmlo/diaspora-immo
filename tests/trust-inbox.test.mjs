import {PGlite} from '@electric-sql/pglite'
import {readFileSync,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
const dir=new URL('../supabase/migrations/', import.meta.url)
test('Inbox ownership, staff membership, state transitions and private content', async()=>{
 const db=new PGlite()
 try{
  await db.exec(`create role authenticated;create role anon;create schema auth;
  create table auth.users(id uuid primary key);
  insert into auth.users select ('00000000-0000-0000-0000-00000000000'||n)::uuid from generate_series(1,3)n;
  create function auth.uid() returns uuid language sql as $$select current_setting('request.uid')::uuid$$;
  grant usage on schema auth to authenticated;`)
  for(const name of readdirSync(dir).filter(n=>/^202612(?:1[789]|2[01])[0-9]{6}_trust_.*[.]sql$/.test(n)).sort())
   await db.exec(readFileSync(new URL(name,dir),'utf8'))
  await db.exec("insert into trust_staff values ('00000000-0000-0000-0000-000000000003')")
  const login=n=>db.exec("set role authenticated;set request.uid='00000000-0000-0000-0000-00000000000"+n+"'")
  const make=async kind=>(await db.query("insert into trust_requests(kind,sector,country,city,frequency,details,profile) values($1,'Agriculture','Sénégal','Mbour','Ponctuelle','Vérifier la parcelle B',$2) returning id",[kind,kind==='service'?'{"alias":"Awa"}':null])).rows[0].id
  const send=(op,item,other=null,feedback=null)=>db.query('select trust_matches($1,$2,$3,$4)',[op,item,other,feedback?JSON.stringify(feedback):null])
  const inbox=async(op='list',target=null,before=null)=>(await db.query('select trust_alerts($1,$2,$3) as data',[op,target,before])).rows[0].data
  await login(1)
  await assert.rejects(db.exec('insert into trust_staff values(auth.uid())'))
  await assert.rejects(db.exec('select * from trust_alert_events'))
  const m=await make('mission')
  await send('open',m)
  await login(2)
  const s=await make('service')
  await send('apply',s,m)
  assert.equal((await inbox()).total,0)
  await db.query("select trust_quotes('offer',$1,$2,0,25000,'XOF','Contrôle de la parcelle')",[m,s])
  await login(1)
  const first=await inbox()
  assert.equal(first.total,2)
  assert.equal(first.staff,false)
  assert.equal(first.events[0].item,m)
  await login(3)
  assert.equal((await inbox('read',first.events[0].id)).total,0)
  assert.equal((await inbox()).staff,true)
  assert.deepEqual((await inbox()).events,[])
  await login(1)
  assert.equal((await inbox()).total,2)
  await send('star',m,s)
  await db.query("select trust_quotes('accept',$1,$2,1)",[m,s])
  await send('message',m,s,{body:'private text'})
  await login(2)
  const notices=await inbox()
  assert.deepEqual(notices.events.map(e=>e.category),['message','assigned','shortlist'])
  assert.equal(JSON.stringify(notices).includes('private text'),false)
  assert.equal((await inbox('read_all',notices.events[1].id)).total,1)
  assert.equal((await inbox('list',null,notices.events[1].id)).events.length,1)
  assert.equal((await inbox('read',notices.events[0].id)).total,0)
  await send('report',s,m,{body:'Le sol est encore humide.'})
  await login(1)
  assert.equal((await inbox()).events[0].category,'report')
  const query=async(sql,params=[])=>(await db.query('select '+sql+' as data',params)).rows[0].data
  const report=(await query("trust_matches('thread',$1,$2)",[m,s])).events.at(-1)
  const ticket=await query("trust_disputes('open',$1,$2,null,'quality','Vérification complémentaire requise.')",[m,s])
  await assert.rejects(send('accepted',m,s,{id:report.id}))
  await login(2)
  const notice=(await inbox()).events[0]
  assert.equal(notice.category,'dispute')
  assert.equal(notice.item,s)
  assert.equal(notice.other,m)
  assert.equal(JSON.stringify(notice).includes('complémentaire'),false)
  await query("trust_checks('submit',$1,'identity',$2)",[s,JSON.stringify({request:true})])
  await login(3)
  const last=(await query("trust_disputes('read',null,null,$1)",[ticket])).entries.at(-1)
  await query("trust_disputes('resolve',null,null,$1,null,'Les vérifications sont terminées.',$2)",[ticket,last.id])
  const queue=await query("trust_checks('queue')")
  await query("trust_checks('decide',$1,'identity',$2)",[s,JSON.stringify({id:queue[0].id,attested:true,decision:'approved',note:'Contrôle de test'})])
  await login(2)
  const updates=(await inbox()).events
  assert.deepEqual(updates.slice(0,2).map(e=>e.category),['check','dispute'])
  assert.equal(JSON.stringify(updates).includes('Contrôle de test'),false)
  await login(1)
  assert.equal((await inbox()).events[0].category,'dispute')
  await send('accepted',m,s,{id:report.id})
  await login(2)
  assert.equal((await inbox()).events[0].category,'accepted')
  await db.exec('set role anon')
  await assert.rejects(inbox())
 }finally{await db.close()}
})
