import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {readFileSync,readdirSync} from 'node:fs'

test('Private, versioned quotes lock the agreed amount and require explicit acceptance',async()=>{
 const db=new PGlite()
 try{
  await db.exec(`create role authenticated;create role anon;create schema auth;
  create table auth.users(id uuid primary key);
  insert into auth.users select ('00000000-0000-0000-0000-00000000000'||n)::uuid from generate_series(1,3)n;
  create function auth.uid() returns uuid language sql as $$select current_setting('request.uid')::uuid$$;
  grant usage on schema auth to authenticated;`)
  const dir=new URL('../supabase/migrations/',import.meta.url)
  for(const name of readdirSync(dir).filter(n=>/^202612(?:1[789]|2[01])[0-9]{6}_trust_.*[.]sql$/.test(n)).sort())
   await db.exec(readFileSync(new URL(name,dir),'utf8'))
  const login=n=>db.exec("set role authenticated;set request.uid='00000000-0000-0000-0000-00000000000"+n+"'")
  const query=async(sql,...args)=>(await db.query('select '+sql+' as data',args)).rows[0].data
  const make=async kind=>(await db.query("insert into trust_requests(kind,sector,country,city,frequency,details,profile,price) values($1,'Agriculture','Sénégal','Mbour','Récurrente','Contrôle de la parcelle fictive',$2,'9000 XOF') returning id",[kind,kind==='service'?'{"alias":"Awa"}':null])).rows[0].id
  await login(1);const job=await make('mission')
  await query("trust_matches('open',$1)",job)
  await login(2);const svc=await make('service')
  await query("trust_matches('apply',$1,$2)",svc,job)
  const view=()=>query("trust_quotes('view',$1,$2)",job,svc)
  const offer=(v,amount,unit='CAD')=>query("trust_quotes('offer',$1,$2,$3,$4,$5,'Contrôle de la parcelle et relevé')",job,svc,v,amount,unit)
  const accept=v=>query("trust_quotes('accept',$1,$2,$3)",job,svc,v)
  assert.equal((await view()).version,0)
  await assert.rejects(offer(0,4))
  await assert.rejects(offer(0,5000,'XAF'))
  await assert.rejects(accept(0))
  assert.equal((await offer(0,5025)).version,1)
  await assert.rejects(offer(0,6000))
  await login(3)
  await assert.rejects(view())
  await assert.rejects(offer(1,99))
  await assert.rejects(accept(1))
  await assert.rejects(db.exec('select * from trust_quotes_history'))
  await login(1)
  await assert.rejects(offer(1,5000))
  assert.equal((await view()).total,5025)
  await assert.rejects(accept(1))
  await query("trust_matches('star',$1,$2)",job,svc)
  await assert.rejects(query("trust_matches('assign',$1,$2)",job,svc),/accept quote first/)
  await login(2);assert.equal((await offer(1,5326)).version,2)
  await login(1);await assert.rejects(accept(1),/stale/)
  const q=await accept(2)
  assert.equal(q.phase,'assigned');assert.equal(q.total,5326);assert.equal(q.unit,'CAD');assert.ok(q.acceptedAt)
  await assert.rejects(accept(2))
  await login(2);await assert.rejects(offer(2,7000))
  await assert.rejects(db.exec("update trust_quotes_history set total_minor=5"))
  await login(1)
  const quote=await query("trust_payments('view',$1,$2)",job,svc)
  assert.deepEqual([quote.total,quote.fee,quote.net,quote.unit],[5326,1065,4261,'CAD'])
  await assert.rejects(query("trust_payments('simulate',$1,$2,9000,'XOF')",job,svc))
  const receipt=await query("trust_payments('simulate',$1,$2,5326,'CAD')",job,svc)
  assert.equal(receipt.total,5326);assert.equal(receipt.simulation,true)
  const repeat=await query("trust_payments('simulate',$1,$2,5326,'CAD')",job,svc)
  assert.equal(receipt.reference,repeat.reference)
 }finally{await db.close()}
})
