import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

test('Trust simulation uses the selected provider rate once, only between participants',async t=>{
 const db=new PGlite()
 t.after(()=>db.close())
 const user=n=>'00000000-0000-0000-0000-00000000000'+n
 const login=n=>db.exec("set role authenticated; set request.uid='"+user(n)+"'")
 await db.exec(`create role anon; create role authenticated; create schema auth;
  create table auth.users(id uuid primary key);
  insert into auth.users values ${[1,2,3,4,5].map(n=>"('"+user(n)+"')").join(',')};
  create function auth.uid() returns uuid language sql as $$select current_setting('request.uid')::uuid$$;
  grant usage on schema auth to authenticated;`)
 for(const file of ['20261217103000_trust_requests','20261217120000_trust_matches',
  '20261217130000_trust_reviews','20261217140000_trust_portfolio',
  '20261217150000_trust_followup','20261217153000_trust_inbox',
  '20261217161000_trust_disputes','20261217163000_trust_payments']){
  await db.exec(readFileSync(new URL('../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'))
 }
 const create=async(kind,price)=>(await db.query("insert into trust_requests(kind,sector,country,city,frequency,details,profile,price) values($1,'Agriculture','Sénégal','Mbour','Ponctuelle','Vérifier la parcelle B',$2,$3) returning id",[kind,kind==='service'?'{"alias":"Awa"}':null,price])).rows[0].id
 const match=async(op,item,other=null,fields=null)=>(await db.query(
  'select trust_matches($1,$2,$3,$4) as data',[op,item,other,JSON.stringify(fields)])).rows[0].data
 await login(1)
 const job=await create('mission','30000 XOF')
 await match('open',job)
 const call=async(svc,op='view',minor=null,unit=null)=>(await db.query(
  'select trust_payments($1,$2,$3,$4,$5) as data',[op,job,svc,minor,unit])).rows[0].data
 const assign=async(n,price)=>{
  await login(n)
  const svc=await create('service',price)
  await match('apply',svc,job)
  await assert.rejects(call(svc))
  await login(1)
  await match('star',job,svc)
  await match('assign',job,svc)
  return svc
 }
 const svc=await assign(2,'25003 XOF')
 const eur=await assign(3,'10.23 EUR')
 const xaf=await assign(4,'1001 XAF')
 const invalid=await assign(5,'100.50 XAF')
 await assert.rejects(call(invalid))
 const fx=await call(xaf)
 assert.deepEqual([fx.total,fx.fee,fx.net,fx.unit],[1001,200,801,'XAF'])
 const quote=await call(svc)
 assert.deepEqual([quote.total,quote.fee,quote.net,quote.unit],[25003,5001,20002,'XOF'])
 assert.equal(quote.state,'quote')
 assert.equal(quote.simulation,true)
 assert.equal(quote.canSimulate,true)
 await assert.rejects(call(svc,'simulate',25003,'XAF'))
 await assert.rejects(call(svc,'simulate',30000,'XOF'))
 await assert.rejects(call(svc,'simulate'))
 const simulate=()=>call(svc,'simulate',25003,'XOF')
 await login(2)
 assert.equal((await call(svc)).canSimulate,false)
 await assert.rejects(simulate())
 await assert.rejects(call(eur))
 await assert.rejects(db.query('select * from public.trust_mock_receipts'))
 await login(1)
 const fake=await simulate()
 assert.equal(fake.state,'recorded')
 assert.ok(fake.reference)
 assert.deepEqual(fake,await simulate())
 await assert.rejects(call(svc,'simulate',25000,'XOF'))
 await login(2)
 assert.deepEqual(await call(svc),fake)
 await match('report',svc,job,{body:'La parcelle B a été contrôlée.'})
 const last=(await match('thread',svc,job)).events.at(-1)
 await login(1)
 assert.equal((await call(svc)).state,'recorded')
 await match('accepted',job,svc,{id:last.id})
 const final=await simulate()
 assert.equal(final.state,'split')
 assert.equal(final.reference,fake.reference)
 await login(2)
 assert.equal((await call(svc)).state,'split')
 await login(1)
 const cents=await call(eur)
 assert.deepEqual([cents.total,cents.fee,cents.net,cents.unit],[1023,205,818,'EUR'])
 await db.query("select trust_disputes('open',$1,$2,null,'price','Tarification à vérifier')",[job,eur])
 assert.equal((await call(eur)).paused,true)
 await assert.rejects(call(eur,'simulate',1023,'EUR'))
 await db.exec('set role anon')
 await assert.rejects(call(svc))
 await db.exec('reset role')
 assert.equal((await db.query('select count(*)::int as n from public.trust_mock_receipts')).rows[0].n,1)
})
