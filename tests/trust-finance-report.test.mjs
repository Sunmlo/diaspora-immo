import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {financeReport,financeCsv} from '../src/trust-finance.mjs'

test('Finance report: explicit finance role only, exact currency totals and no personal data',async t=>{
 const db=new PGlite()
 t.after(()=>db.close())
 const user=n=>'00000000-0000-0000-0000-00000000000'+n
 const login=async n=>db.exec("reset role; set role authenticated; set request.uid='"+user(n)+"'")
 await db.exec(`create role anon; create role authenticated; create schema auth;
  create table auth.users(id uuid primary key);
  insert into auth.users values ${[1,2,3,4,5].map(n=>"('"+user(n)+"')").join(',')};
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
  grant usage on schema auth to authenticated;`)
 for(const f of ['20261217103000_trust_requests','20261217120000_trust_matches',
  '20261217130000_trust_reviews','20261217140000_trust_portfolio',
  '20261217150000_trust_followup','20261217153000_trust_inbox',
  '20261217161000_trust_disputes','20261217163000_trust_payments',
  '20261217170000_trust_currencies','20261227080000_trust_finance_report']){
  await db.exec(readFileSync(new URL('../supabase/migrations/'+f+'.sql',import.meta.url),'utf8'))
 }
 await db.query('insert into public.trust_staff(account_id) values($1)',[user(4)])
 await db.query('insert into trust_finance_private.staff(account_id) values($1)',[user(5)])
 const create=async(kind,country,price)=>(await db.query(
  "insert into trust_requests(kind,sector,country,city,frequency,details,profile,price) values($1,'Agriculture',$2,'Ville fictive','Ponctuelle','Vérifier la parcelle privée ABC',$3,$4) returning id",
  [kind,country,kind==='service'?'{"alias":"Prestataire privé ABC"}':null,price])).rows[0].id
 const match=async(op,item,other=null,fields=null)=>(await db.query(
  'select trust_matches($1,$2,$3,$4) as data',[op,item,other,JSON.stringify(fields)])).rows[0].data
 const receipt=async(country,price,minor,currency,state)=>{
  await login(1)
  const job=await create('mission',country,price)
  await match('open',job)
  await login(2)
  const svc=await create('service',country,price)
  await match('apply',svc,job)
  await login(1)
  await match('star',job,svc)
  await match('assign',job,svc)
  const row=(await db.query("select trust_payments('simulate',$1,$2,$3,$4) as data",[job,svc,minor,currency])).rows[0].data
  if(state==='split'){
   await login(2)
   await match('report',svc,job,{body:'La parcelle fictive a été contrôlée.'})
   const last=(await match('thread',svc,job)).events.at(-1)
   await login(1)
   await match('accepted',job,svc,{id:last.id})
  }else if(state==='disputed'){
   await db.query("select trust_disputes('open',$1,$2,null,'price','Tarification à vérifier')",[job,svc])
  }
  return row.reference
 }
 const a=await receipt('Sénégal','25003 XOF',25003,'XOF','split')
 const b=await receipt('Sénégal','1002 XOF',1002,'XOF','disputed')
 const c=await receipt('Cameroun','10.23 CAD',1023,'CAD','held')
 // Fixed fixture times, including tied sort keys and exclusive period endpoint.
 await db.exec('reset role')
 await db.query("update public.trust_mock_receipts set simulated_at='2026-12-27T09:00:00Z' where reference in ($1,$2)",[a,b])
 await db.query("update public.trust_mock_receipts set simulated_at='2026-12-27T10:00:00Z' where reference=$1",[c])
 const start='2026-12-27T00:00:00Z',end='2026-12-28T00:00:00Z'
 const report=async(country=null,currency=null,limit=50,offset=0,from=start,to=end)=>(await db.query(
  'select public.trust_finance_report($1,$2,$3,$4,$5,$6) as data',[from,to,country,currency,limit,offset])).rows[0].data
 for(const n of [1,2,3,4]){
  await login(n)
  await assert.rejects(report(),/unavailable/)
  await assert.rejects(db.query('select * from public.trust_mock_receipts'))
  await assert.rejects(db.query('select * from trust_finance_private.staff'))
  await assert.rejects(db.query('insert into trust_finance_private.staff values($1)',[user(n)]))
 }
 await db.exec('reset role; set role anon')
 await assert.rejects(report(),/permission denied/)
 await login(5)
 const result=await report()
 assert.equal(result.simulation,true)
 assert.equal(result.real_settlement,false)
 assert.equal(result.scope,'legacy_mock_receipts')
 assert.equal(result.refunds_supported,false)
 for(const x of ['processor_cost_minor','tax_minor','platform_net_minor']) assert.equal(result[x],null)
 assert.equal(result.total_count,3)
 const projected=financeReport(result,{period_start:start,period_end:end,country_filter:null,currency_filter:null,page_size:50,page_offset:0},true)
 assert.equal(projected.entries.length,3)
 assert.match(financeCsv(projected),/Non couvert/)
 assert.doesNotMatch(financeCsv(projected),/privé ABC/)
 assert.deepEqual(result.totals,[
  {currency:'CAD',receipts:1,total_minor:'1023',gross_commission_minor:'205',provider_minor:'818',split_total_minor:'0',held_total_minor:'1023',disputed_total_minor:'0'},
  {currency:'XOF',receipts:2,total_minor:'26005',gross_commission_minor:'5201',provider_minor:'20804',split_total_minor:'25003',held_total_minor:'1002',disputed_total_minor:'1002'}
 ])
 assert.equal(result.entries[0].reference,c)
 const entries=Object.fromEntries(result.entries.map(e=>[e.reference,e]))
 assert.equal(entries[a].state,'split')
 assert.equal(entries[b].state,'disputed')
 assert.equal(entries[c].state,'held')
 assert.deepEqual(Object.keys(entries[a]).sort(),['reference','simulated_at','country','currency','total_minor','gross_commission_minor','provider_minor','state'].sort())
 assert.ok(!JSON.stringify(result).includes(user(1)))
 assert.ok(!JSON.stringify(result).includes('privé ABC'))
 assert.deepEqual((await report('Sénégal')).totals,[result.totals[1]])
 assert.deepEqual((await report(null,'CAD')).entries,[entries[c]])
 assert.deepEqual((await report('Gabon')).entries,[])
 assert.deepEqual((await report('Gabon')).totals,[])
 assert.deepEqual((await report(null,null,1)).entries,[result.entries[0]])
 const second=await report(null,null,1,1)
 assert.equal(second.total_count,3)
 assert.deepEqual(second.totals,result.totals)
 assert.deepEqual(second.entries,[result.entries[1]])
 assert.deepEqual((await report(null,null,1,2)).entries,[result.entries[2]])
 assert.equal((await report(null,null,50,0,start,'2026-12-27T10:00:00Z')).total_count,2)
 for(const args of [['France'],[null,'AUD'],[null,null,0],[null,null,101],[null,null,50,-1],[null,null,50,0,start,start],[null,null,50,0,start,'2028-01-01'],[null,null,50,0,'-infinity',end]])
  await assert.rejects(report(...args),/invalid filters/)
 await assert.rejects(db.query('update public.trust_mock_receipts set total_minor=5'))
 await assert.rejects(db.query('delete from trust_finance_private.staff'))
 await db.exec('reset role')
 assert.equal((await db.query('select count(*)::int as n from public.trust_mock_receipts')).rows[0].n,3)
 await db.query('delete from trust_finance_private.staff where account_id=$1',[user(5)])
 await login(5)
 await assert.rejects(report(),/unavailable/)
})
