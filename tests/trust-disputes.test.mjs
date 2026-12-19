import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
test('Trust mediation is private and locks acceptance until independent resolution',async t=>{
 const db=new PGlite()
 t.after(()=>db.close())
 const user=n=>'00000000-0000-0000-0000-00000000000'+n
 const login=n=>db.exec("set role authenticated; set request.uid='"+user(n)+"'")
 await db.exec(`create role anon; create role authenticated; create schema auth;
  create table auth.users(id uuid primary key);
  insert into auth.users values ${[1,2,3,4,5].map(n=>"('"+user(n)+"')").join(',')};
  create function auth.uid() returns uuid language sql as $$select current_setting('request.uid')::uuid$$;
  grant usage on schema auth to authenticated;
  create table public.trust_staff(account_id uuid primary key references auth.users(id) on delete cascade);
  insert into public.trust_staff values ('${user(1)}'),('${user(4)}');`)
 for(const file of ['20261217103000_trust_requests','20261217120000_trust_matches',
  '20261217130000_trust_reviews','20261217140000_trust_portfolio',
  '20261217150000_trust_followup','20261217161000_trust_disputes']){
  await db.exec(readFileSync(new URL('../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'))
 }
 const create=async kind=>(await db.query("insert into trust_requests(kind,sector,country,city,frequency,details,profile) values($1,'Agriculture','Sénégal','Mbour','Ponctuelle','Vérifier la parcelle B',$2) returning id",[kind,kind==='service'?'{"alias":"Awa"}':null])).rows[0].id
 const call=async (op,job=null,svc=null,ticket=null,reason=null,msg=null,last=null)=>(await db.query(
  'select trust_disputes($1,$2,$3,$4,$5,$6,$7) as data',[op,job,svc,ticket,reason,msg,last])).rows[0].data
 const match=async (op,item,other=null,fields=null)=>(await db.query(
  'select trust_matches($1,$2,$3,$4) as data',[op,item,other,JSON.stringify(fields)])).rows[0].data
 await login(1)
 const job=await create('mission')
 await match('open',job)
 await login(2)
 const svc=await create('service')
 await match('apply',svc,job)
 const open=()=>call('open',job,svc,null,'quality','Rapport incomplet sur la livraison.')
 await assert.rejects(open())
 await login(3)
 const alternate=await create('service')
 await match('apply',alternate,job)
 await login(1)
 for(const service of [svc,alternate]){
  await match('star',job,service)
  await match('assign',job,service)
 }
 await login(2)
 await assert.rejects(call('open',job,svc,null,'unknown','Aucun motif recevable.'))
 await assert.rejects(call('open',job,svc,null,'delay','  '))
 const ticket=await open()
 const read=()=>call('read',null,null,ticket)
 const resolve=last=>call('resolve',null,null,ticket,null,'Les vérifications sont terminées.',last)
 assert.equal(await call('active',job,svc),true)
 await assert.rejects(open())
 await assert.rejects(call('queue'))
 await assert.rejects(resolve((await read()).entries[0].id))
 await assert.rejects(db.query('select * from public.trust_dispute_entries'))
 await assert.rejects(db.query('select * from public.trust_dispute_cases'))
 await assert.rejects(db.query('insert into public.trust_staff values(auth.uid())'))
 await match('report',svc,job,{body:'Rangée A vérifiée pendant la visite.'})
 const last=(await match('thread',svc,job)).events.at(-1)
 await login(3)
 await assert.rejects(read())
 await assert.rejects(call('reply',null,null,ticket,null,'Non autorisé'))
 await assert.rejects(call('active',job,svc))
 assert.equal(await call('active',job,alternate),false)
 await match('report',alternate,job,{body:'Contrôle indépendant du stock.'})
 const other=(await match('thread',alternate,job)).events.at(-1)
 await login(1)
 assert.equal((await call('queue')).length,0)
 assert.equal((await call('list',job,svc)).cases[0].id,ticket)
 assert.equal((await read()).viewer,'client')
 await assert.rejects(resolve((await read()).entries[0].id))
 await assert.rejects(match('accepted',job,svc,{id:last.id}))
 await match('accepted',job,alternate,{id:other.id})
 await login(4)
 assert.equal((await call('queue'))[0].id,ticket)
 const stale=(await read()).entries[0].id
 assert.equal((await read()).viewer,'mediator')
 await call('reply',null,null,ticket,null,'Merci de préciser les faits.')
 await login(1)
 await call('reply',null,null,ticket,null,'Nous avons reçu les informations.')
 await login(4)
 await assert.rejects(resolve(stale))
 const entries=(await read()).entries
 assert.deepEqual(entries.map(e=>e.role),['provider','mediator','client'])
 await resolve(entries.at(-1).id)
 assert.deepEqual(await call('queue'),[])
 await assert.rejects(resolve(entries.at(-1).id))
 await login(1)
 assert.equal(await call('active',job,svc),false)
 assert.equal((await read()).entries.at(-1).decision,true)
 await assert.rejects(call('reply',null,null,ticket,null,'Ne peut plus répondre.'))
 await match('accepted',job,svc,{id:last.id})
 await assert.rejects(open())
 await db.exec('set role anon')
 await assert.rejects(read())
})
