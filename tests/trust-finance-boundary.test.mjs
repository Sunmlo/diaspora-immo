import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {trustApi} from '../src/trust-api.mjs'
import {financeReport,financeCsv} from '../src/trust-finance.mjs'
import {movementReport,movementCsv} from '../src/trust-psp-report.mjs'

const uid=n=>'00000000-0000-0000-0000-'+String(n).padStart(12,'0')

test('Two finance reports share an explicit revocable read boundary, never expose one scope as the other',async t=>{
 const db=new PGlite()
 const previous=globalThis.fetch
 t.after(async()=>{globalThis.fetch=previous;await db.close()})
 await db.exec(`create role anon; create role authenticated; create schema auth;
  create table auth.users(id uuid primary key);
  insert into auth.users values ${[1,2,3,4,5].map(n=>"('"+uid(n)+"')").join(',')};
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
  grant usage on schema auth to authenticated;`)
 for(const f of ['20261217103000_trust_requests','20261217120000_trust_matches',
  '20261217130000_trust_reviews','20261217140000_trust_portfolio',
  '20261217150000_trust_followup','20261217153000_trust_inbox',
  '20261217161000_trust_disputes','20261217163000_trust_payments',
  '20261217170000_trust_currencies','20261227080000_trust_finance_report',
  '20261229080000_trust_simulated_psp_journal']){
  await db.exec(readFileSync(new URL('../supabase/migrations/'+f+'.sql',import.meta.url),'utf8'))
 }
 const login=n=>db.exec("reset role; set role authenticated; set request.uid='"+uid(n)+"'")
 await db.query('insert into public.trust_staff(account_id) values($1)',[uid(3)])
 await db.query('insert into trust_finance_private.staff(account_id) values($1),($2)',[uid(4),uid(5)])
 await db.query('insert into trust_finance_private.simulation_operators(account_id) values($1)',[uid(5)])

 const create=async(kind)=>(await db.query(
  "insert into public.trust_requests(kind,sector,country,city,frequency,details,profile,price) values($1,'Agriculture','Sénégal','Ville fictive','Ponctuelle','QA private marker - entretien fictif de la parcelle',$2,'10003 XOF') returning id",
  [kind,kind==='service'?'{"alias":"QA private provider"}':null])).rows[0].id
 const match=async(op,item,other=null)=>(await db.query('select public.trust_matches($1,$2,$3,null) as v',[op,item,other])).rows[0].v
 await login(1)
 const mission=await create('mission')
 await match('open',mission)
 await login(2)
 const provider=await create('service')
 await match('apply',provider,mission)
 await login(1)
 await match('star',mission,provider)
 await match('assign',mission,provider)
 const receipt=(await db.query("select public.trust_payments('simulate',$1,$2,10003,'XOF') as v",[mission,provider])).rows[0].v.reference
 await login(5)
 await db.query("select public.trust_simulated_psp_event(true,$1,$2,'prepare',1023,'Cameroun','CAD','card')",[uid(100),uid(101)])
 await db.query("select public.trust_simulated_psp_event(true,$1,$2,'capture')",[uid(100),uid(102)])
 await db.query("select public.trust_simulated_psp_event(true,$1,$2,'release')",[uid(100),uid(103)])
 await db.exec("reset role; update public.trust_mock_receipts set simulated_at='2027-01-01T04:00:00Z'; update trust_finance_private.simulated_events set occurred_at='2027-01-01T04:00:00Z'")

 const filters={period_start:'2027-01-01T00:00:00Z',period_end:'2027-01-02T00:00:00Z',country_filter:null,currency_filter:null,page_size:50,page_offset:0}
 const calls=[]
 let session=null,prompts=0
 // HTTP adapter is deliberately local-only: real SQL roles and RPCs behind
 // a fake transport. This does not claim a hosted Auth/PostgREST test.
 globalThis.fetch=async (url,options)=>{
  const name=new URL(url).pathname.split('/').pop()
  assert.equal(new URL(url).hostname,'local.invalid')
  assert.ok(['trust_finance_report','trust_simulated_psp_report'].includes(name))
  assert.equal(options.cache,'no-store')
  assert.equal(options.method,'POST')
  const m=String(options.headers.Authorization).match(/^Bearer qa-token-([1-5])$/)
  assert.ok(m)
  calls.push(name)
  await login(Number(m[1]))
  const f=JSON.parse(options.body)
  try {
   const result=await db.query('select public.'+name+'($1,$2,$3,$4,$5,$6) as v',
    [f.period_start,f.period_end,f.country_filter,f.currency_filter,f.page_size,f.page_offset])
   return Response.json(result.rows[0].v)
  } catch(e) {
   if(e.code==='42501')return Response.json({message:'unavailable'},{status:403})
   throw e
  }
 }
 const api=trustApi({url:'https://local.invalid',key:'qa-public',session:()=>session,
  signin:()=>{prompts++},signal:new AbortController().signal})
 const setSession=n=>{session={id:uid(n),token:'qa-token-'+n}}
 for(const rpc of ['finance','movements'])await assert.rejects(api(filters,rpc),/Connexion requise/)
 assert.equal(calls.length,0); assert.equal(prompts,2)
 for(const n of [1,2,3]){
  setSession(n)
  for(const rpc of ['finance','movements'])await assert.rejects(api(filters,rpc),/ne pouvez pas accéder/)
 }
 setSession(4)
 const rawReceipt=await api(filters,'finance'),rawMovement=await api(filters,'movements')
 const r=financeReport(rawReceipt,filters,true),m=movementReport(rawMovement,filters,true)
 assert.equal(r.total_count,1);assert.equal(r.entries[0].reference,receipt)
 assert.deepEqual(r.totals.map(x=>[x.currency,x.gross_commission_minor]),[['XOF','2001']])
 assert.equal(m.total_count,3);assert.ok(m.entries.every(x=>x.reference===uid(100)))
 assert.deepEqual(m.totals.map(x=>[x.currency,x.commission_delta]),[['CAD','205']])
 assert.throws(()=>financeReport(rawMovement,filters,true))
 assert.throws(()=>movementReport(rawReceipt,filters,true))
 const csv=[financeCsv(r),movementCsv(m)]
 assert.doesNotMatch(csv.join(' '),/QA private|account_id|mission_id|provider_id/)
 assert.ok(!csv[0].includes(uid(100)));assert.ok(!csv[1].includes(receipt))
 // Revoking finance staff invalidates both queries, and cascades operator
 // enrollment. A token still present cannot bypass the server-side checks.
 await db.exec('reset role')
 await db.query('delete from trust_finance_private.staff where account_id in ($1,$2)',[uid(4),uid(5)])
 assert.equal((await db.query('select count(*)::int as n from trust_finance_private.simulation_operators')).rows[0].n,0)
 for(const n of [4,5]){
  setSession(n)
  for(const rpc of ['finance','movements'])await assert.rejects(api(filters,rpc),/ne pouvez pas accéder/)
 }
 await assert.rejects(db.query("select public.trust_simulated_psp_event(true,$1,$2,'refund',1)",[uid(100),uid(104)]),/unavailable/)
 await db.exec('reset role')
 assert.equal((await db.query('select count(*)::int as n from trust_finance_private.simulated_events')).rows[0].n,3)
})
