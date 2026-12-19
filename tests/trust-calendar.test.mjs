import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

test('Trust calendar: private availability, cross-service exclusion, booking and cancellation', async () => {
  const db=new PGlite()
  try {
    await db.exec(`
      create role authenticated;
      create role anon;
      create schema auth;
      create table auth.users(id uuid primary key);
      insert into auth.users select ('00000000-0000-0000-0000-00000000000'||i)::uuid from generate_series(1,4) i;
      create function auth.uid() returns uuid language sql as $$select current_setting('request.uid')::uuid$$;
      grant usage on schema auth to authenticated;`)
    for(const file of ['20261217103000_trust_requests','20261217120000_trust_matches',
      '20261217130000_trust_reviews','20261217140000_trust_portfolio',
      '20261217150000_trust_followup','20261217160000_trust_calendar']){
      await db.exec(readFileSync(new URL('../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'))
    }
    const login=n=>db.exec("set role authenticated;set request.uid='00000000-0000-0000-0000-00000000000"+n+"'")
    const create=async(kind,city)=>(await db.query(`insert into public.trust_requests
      (kind,sector,country,city,frequency,details,profile) values
      ($1,'Commerce et boutiques','Cameroun',$2,'Ponctuelle','Contrôler la livraison',$3) returning id`,
      [kind,city,kind==='service'?'{"alias":"Awa"}':null])).rows[0].id
    const match=async(...args)=>(await db.query('select public.trust_matches($1,$2,$3) as data',args)).rows[0].data
    const call=async(op,svc,job=null,id=null,starts=null,duration=null,booking=null)=>
      (await db.query('select public.trust_calendar($1,$2,$3,$4,$5,$6,$7) as data',
      [op,svc,job,id,starts,duration,booking])).rows[0].data
    const add=(svc,time,minutes)=>call('add',svc,null,null,time,minutes)
    const cancel=(svc,job,s)=>call('cancel',svc,job,s.id,null,null,s.booking)
    await login(1)
    const pro=await create('service','Douala')
    const second=await create('service','Douala')
    const year=new Date().getUTCFullYear()+1
    const day=year+'-03-19T'
    assert.equal(await add(pro,day+'11:30:00+01:00',90),true)
    assert.equal((await add(second,day+'11:30:00Z',60)).error,'overlap')
    assert.equal((await add(pro,day+'10:00:00Z',90)).error,'overlap')
    assert.equal((await add(pro,day+'14:20:00Z',30)).error,'invalid')
    assert.equal((await add(pro,day+'14:30:00Z',45)).error,'invalid')
    assert.equal((await add(pro,'2020-03-19T13:00:00Z',60)).error,'invalid')
    assert.equal(await add(second,day+'12:00:00Z',30),true)
    const [slot]=await call('list',pro)
    assert.equal(new Date(slot.starts).toISOString(),day+'10:30:00.000Z')
    await assert.rejects(db.query('select * from public.trust_slots'))
    await assert.rejects(db.query('select * from public.trust_slot_ticks'))
    await login(2)
    const job=await create('mission','Douala')
    await assert.rejects(call('list',pro))
    await assert.rejects(add(pro,day+'15:30:00Z',60))
    await match('open',job,null)
    await login(3)
    const anotherJob=await create('mission','Edéa')
    await match('open',anotherJob,null)
    await login(1)
    await match('apply',pro,job)
    await match('apply',pro,anotherJob)
    await login(2)
    await assert.rejects(call('list',pro,job))
    await match('star',job,pro)
    await assert.rejects(call('book',pro,job,slot.id))
    await match('assign',job,pro)
    await login(3)
    await match('star',anotherJob,pro)
    await match('assign',anotherJob,pro)
    await login(2)
    assert.equal(await call('book',pro,job,slot.id),true)
    const [booked]=await call('list',pro,job)
    assert.ok(booked.booking)
    assert.equal(booked.city,'Douala')
    assert.match((await match('thread',job,pro)).events.at(-1).body,/11:30/)
    assert.equal((await call('book',pro,job,slot.id)).error,'changed')
    await login(3)
    assert.deepEqual(await call('list',pro,anotherJob),[])
    await assert.rejects(call('list',pro,job))
    assert.equal((await call('book',pro,anotherJob,slot.id)).error,'changed')
    assert.equal((await cancel(pro,anotherJob,booked)).error,'changed')
    await login(1)
    assert.equal((await call('remove',pro,null,slot.id)).error,'changed')
    await login(2)
    assert.equal(await cancel(pro,job,booked),true)
    await login(3)
    const [free]=await call('list',pro,anotherJob)
    assert.equal(free.city,null)
    assert.equal(await call('book',pro,anotherJob,slot.id),true)
    await login(1)
    assert.equal((await cancel(pro,null,booked)).error,'changed')
    const [latest]=await call('list',pro)
    assert.equal(await cancel(pro,null,latest),true)
    assert.deepEqual(await call('list',pro),[])
    assert.match((await match('thread',pro,anotherJob)).events.at(-1).body,/annulé/)
    assert.equal(await add(pro,day+'11:30:00+01:00',90),true)
    const [replacement]=await call('list',pro)
    assert.equal(await call('remove',pro,null,replacement.id),true)
    await db.exec('set role anon')
    await assert.rejects(call('list',pro))
  } finally {
    await db.close()
  }
})
