import {movementReport,movementCsv} from '../src/trust-psp-report.mjs'
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
const migration=f=>readFileSync(new URL('../supabase/migrations/'+f+'.sql',import.meta.url),'utf8')
const uid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0')

test('Synthetic PSP journal: exact signed movements, idempotency, counterpass and permissions',async t=>{
 const db=new PGlite()
 t.after(()=>db.close())
 await db.exec(`create role anon; create role authenticated; create schema auth;
  create table auth.users(id uuid primary key);
  insert into auth.users values ('${uid(1)}'),('${uid(2)}'),('${uid(3)}');
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
  grant usage on schema auth to authenticated;`)
 for(const f of ['20261217103000_trust_requests','20261217120000_trust_matches',
  '20261217130000_trust_reviews','20261217140000_trust_portfolio',
  '20261217150000_trust_followup','20261217153000_trust_inbox',
  '20261217161000_trust_disputes','20261217163000_trust_payments',
  '20261217170000_trust_currencies','20261227080000_trust_finance_report',
  '20261229080000_trust_simulated_psp_journal'])await db.exec(migration(f))
 await db.query('insert into public.trust_staff(account_id) values($1)',[uid(2)])
 await db.query('insert into trust_finance_private.staff(account_id) values($1)',[uid(3)])
 const login=n=>db.exec("reset role; set role authenticated; set request.uid='"+uid(n)+"'")
 const event=async(a,e,op,amount=null,country=null,currency=null,method=null,simulation=true)=>(await db.query(
  'select public.trust_simulated_psp_event($1,$2,$3,$4,$5,$6,$7,$8) as v',
  [simulation,uid(a),uid(e),op,amount,country,currency,method])).rows[0].v
 const from='2020-01-01T00:00:00Z', until='2020-01-02T00:00:00Z'
 const report=async(country=null,currency=null,limit=50,offset=0,start=from,end=until)=>(await db.query(
  'select public.trust_simulated_psp_report($1,$2,$3,$4,$5,$6) as v',[start,end,country,currency,limit,offset])).rows[0].v
 const prepare=(a,e,amount,country,currency,method)=>event(a,e,'prepare',amount,country,currency,method)
 for(const n of [1,2]){
  await login(n)
  await assert.rejects(prepare(100,1000,25003,'Sénégal','XOF','wave'),/unavailable/)
  await assert.rejects(report(),/unavailable/)
  await assert.rejects(db.query('select * from trust_finance_private.simulated_attempts'))
  await assert.rejects(db.query('insert into trust_finance_private.staff values($1)',[uid(n)]))
 }
 await db.exec('reset role; set role anon')
 await assert.rejects(report(),/permission denied/)
 await login(3)
 assert.equal((await report()).total_count,0)
 await assert.rejects(prepare(100,1000,25003,'Sénégal','XOF','wave'),/unavailable/)
 await assert.rejects(db.query('insert into trust_finance_private.simulation_operators values($1)',[uid(3)]))
 await db.exec('reset role')
 await db.query('insert into trust_finance_private.simulation_operators(account_id) values($1)',[uid(3)])
 await login(3)
 await assert.rejects(event(100,1000,'prepare',25003,'Sénégal','XOF','wave',false),/unavailable/)
 await assert.rejects(event(100,1000,'capture'),/unknown synthetic attempt/)
 await assert.rejects(prepare(100,1000,1,'Sénégal','XOF','wave'),/invalid event/)
 await assert.rejects(prepare(100,1000,25003,'France','XOF','wave'),/check constraint/)
 await assert.rejects(prepare(100,1000,25003,'Sénégal','AUD','wave'),/check constraint/)
 await assert.rejects(prepare(100,1000,25003,'Sénégal','XOF','bank_details'),/check constraint/)
 let s=await prepare(100,1000,25003,'Sénégal','XOF','wave')
 assert.equal(s.state,'prepared')
 assert.equal(s.captured_minor,'0')
 assert.equal(s.simulation,true)
 assert.equal(s.real_settlement,false)
 assert.equal((await prepare(100,1000,25003,'Sénégal','XOF','wave')).duplicate,true)
 await assert.rejects(prepare(100,1000,25002,'Sénégal','XOF','wave'),/conflicting attempt/)
 await assert.rejects(prepare(100,1001,25003,'Sénégal','XOF','wave'),/attempt already prepared/)
 await assert.rejects(prepare(999,1000,25003,'Sénégal','XOF','wave'),/conflicting event/)
 await assert.rejects(event(100,1001,'release'),/invalid transition/)
 await assert.rejects(event(100,1001,'capture',25003),/invalid event/)
 s=await event(100,1001,'capture')
 assert.equal(s.held_minor,'25003')
 assert.equal((await event(100,1001,'capture')).duplicate,true)
 await assert.rejects(event(100,1001,'fail'),/conflicting event/)
 await assert.rejects(event(100,1002,'capture'),/invalid transition/)
 await event(100,1002,'dispute_open')
 await assert.rejects(event(100,1003,'release'),/invalid transition/)
 await assert.rejects(event(100,1003,'refund',1),/invalid refund/)
 await event(100,1003,'dispute_close')
 // Refund before split, then release and counterpass after it.
 s=await event(100,1004,'refund',2)
 assert.equal(s.held_minor,'25001')
 s=await event(100,1005,'release')
 assert.equal(s.held_minor,'0')
 assert.equal(s.commission_allocated_minor,'5000')
 assert.equal(s.provider_allocated_minor,'20001')
 await event(100,1006,'dispute_open')
 await assert.rejects(event(100,1007,'refund',1),/invalid refund/)
 await event(100,1007,'dispute_close')
 s=await event(100,1008,'refund',4)
 assert.equal(s.commission_allocated_minor,'4999')
 assert.equal(s.provider_allocated_minor,'19998')
 assert.equal(s.refunded_minor,'6')
 assert.equal((await event(100,1008,'refund',4)).duplicate,true)
 await assert.rejects(event(100,1008,'refund',5),/conflicting event/)
 await assert.rejects(event(100,1009,'refund',25000),/invalid refund/)
 await assert.rejects(event(100,1009,'refund',0),/invalid event/)
 s=await event(100,1009,'refund',24997)
 assert.equal(s.state,'refunded')
 assert.equal(s.refunded_minor,'25003')
 assert.equal(s.commission_allocated_minor,'0')
 assert.equal(s.provider_allocated_minor,'0')
 assert.equal((await event(100,1001,'capture')).state,'refunded')
 await assert.rejects(event(100,1010,'refund',1),/invalid refund/)
 // Failed attempt remains visible; new reference explicit retry.
 await prepare(101,1100,1023,'Cameroun','CAD','card')
 await event(101,1101,'fail')
 await assert.rejects(event(101,1102,'capture'),/invalid transition/)
 await prepare(102,1200,1023,'Cameroun','CAD','card')
 await event(102,1201,'capture')
 s=await event(102,1202,'release')
 assert.equal(s.commission_allocated_minor,'205')
 assert.equal(s.provider_allocated_minor,'818')
 assert.equal(s.platform_net_minor,null)
 // Direct read/write remains refused even for finance.
 await assert.rejects(db.query('delete from trust_finance_private.simulated_events'))
 await assert.rejects(db.query('update trust_finance_private.simulated_attempts set captured_minor=0'))
 // Dates pinned for deterministic filtering, with counterpass in next period.
 await db.exec('reset role')
 await db.exec("update trust_finance_private.simulated_events set occurred_at='2020-01-01T08:00:00Z'")
 await db.query("update trust_finance_private.simulated_events set occurred_at='2020-01-02T00:00:00Z' where event_id in ($1,$2)",[uid(1008),uid(1009)])
 // Snapshot balances equal sum of all journal movements.
 const balance=(await db.query(`select a.reference, a.captured_minor=sum(e.captured_delta) and
 a.refunded_minor=sum(e.refunded_delta) and a.held_minor=sum(e.held_delta) and
 a.commission_minor=sum(e.commission_delta) and a.provider_minor=sum(e.provider_delta) as balanced
 from trust_finance_private.simulated_attempts a join trust_finance_private.simulated_events e on e.reference=a.reference
 group by a.reference`)).rows
 assert.equal(balance.length,3)
 assert.ok(balance.every(r=>r.balanced))
 assert.equal((await db.query('select count(*)::int as n from public.trust_mock_receipts')).rows[0].n,0)
 await login(3)
 let r=await report()
 assert.equal(r.scope,'synthetic_psp_movements')
 assert.equal(r.total_count,13)
 assert.deepEqual(r.totals,[
  {currency:'CAD',events:5,failures:1,captured_delta:'1023',refunded_delta:'0',held_delta:'0',commission_delta:'205',provider_delta:'818'},
  {currency:'XOF',events:8,failures:0,captured_delta:'25003',refunded_delta:'2',held_delta:'0',commission_delta:'5000',provider_delta:'20001'}
 ])
 assert.equal(r.entries.length,13)
 assert.equal((await report(null,null,1)).entries[0].event_id,r.entries[0].event_id)
 assert.equal((await report(null,null,1,1)).entries[0].event_id,r.entries[1].event_id)
 assert.equal((await report('Gabon')).total_count,0)
 assert.equal((await report(null,'CAD')).total_count,5)
 r=await report('Sénégal','XOF',50,0,until,'2020-01-03T00:00:00Z')
 assert.equal(r.total_count,2)
 assert.deepEqual(r.totals,[{currency:'XOF',events:2,failures:0,captured_delta:'0',refunded_delta:'25001',held_delta:'0',commission_delta:'-5000',provider_delta:'-20001'}])
 assert.equal(r.entries.find(x=>x.event_id===uid(1008)).commission_delta,'-1')
 assert.equal(r.entries.find(x=>x.event_id===uid(1009)).commission_delta,'-4999')
 const projected=movementReport(r,{period_start:until,period_end:'2020-01-03T00:00:00Z',country_filter:'Sénégal',currency_filter:'XOF',page_size:50,page_offset:0},true)
 assert.equal(projected.total_count,2)
 assert.equal(projected.totals[0].commission_delta,'-5000')
 assert.ok(movementCsv(projected).includes("'-4999"))
 assert.ok(!JSON.stringify(r).includes('account_id'))
 for(const args of [['France'],[null,'AUD'],[null,null,0],[null,null,101],[null,null,50,-1],[null,null,50,0,from,from],[null,null,50,0,from,'2022-01-01']])await assert.rejects(report(...args),/invalid filters/)
 await db.exec('reset role')
 await db.query('delete from trust_finance_private.simulation_operators where account_id=$1',[uid(3)])
 await login(3)
 assert.equal((await report()).total_count,13)
 await assert.rejects(prepare(103,1300,10,'Gabon','XAF','mtn'),/unavailable/)
 await db.exec('reset role')
 await db.query('delete from trust_finance_private.staff where account_id=$1',[uid(3)])
 await login(3)
 await assert.rejects(report(),/unavailable/)
 await assert.rejects(prepare(103,1300,10,'Gabon','XAF','mtn'),/unavailable/)
})
