import {PGlite} from '@electric-sql/pglite'
import {readFileSync,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

const migrations = new URL('../supabase/migrations/', import.meta.url)
const uid = n => '60000000-0000-0000-0000-' + String(n).padStart(12,'0')
const denied = error => error.code === '42501'
const apple = 'https://web.push.apple.com/A0_abc-def'
const fcm = 'https://fcm.googleapis.com/fcm/send/Ab_C:de-f'
const firefox = 'https://updates.push.services.mozilla.com/wpush/v2/a-B_c=='

test('Trust phone notifications target matching opted-in devices and only the service can lease or finish jobs',async t=>{
  const db = new PGlite()
  t.after(()=>db.close())
  const one = async(sql,params=[]) => (await db.query(sql,params)).rows[0]
  const value = async(sql,params) => Object.values(await one(sql,params))[0]
  const login = n => db.exec("set role authenticated;set request.uid='"+uid(n)+"'")
  const admin = () => db.exec("reset role;set request.uid=''")
  const service = () => db.exec("set role service_role;set request.uid=''")
  const phone = (op,addr=apple) => value('select public.trust_phone($1,$2)',[op,addr])
  const claim = () => value('select public.trust_claim_push()')
  const finish = ({id,lease},code) => value('select public.trust_finish_push($1,$2,$3)',[id,lease,code])
  const queue = () => value('select count(*)::int from public.trust_push_queue')
  const alerts = (op='list',id=null) => value('select public.trust_opportunities_for_me($1,$2)',[op,id])
  const setOpen = async (id,open) => {
    await login(1)
    await value('select public.trust_matches($1,$2)',[open?'open':'close',id])
  }
  const mission = async (open=true) => {
    await admin()
    const id = await value(`insert into public.trust_requests(owner_id,kind,sector,country,city,frequency,details,required_skill)
      values($1,'mission','Agriculture','Sénégal','Mbour','Ponctuelle','Vérifier la parcelle avant la récolte.','gPs') returning id`,[uid(1)])
    if(open)await setOpen(id,true)
    return id
  }
  const makeDue = async () => {
    await admin()
    await db.exec("update public.trust_push_queue set due_at=now()-interval '1 second'")
    await service()
  }
  const singleJob = async () => {
    const jobs=await claim()
    assert.equal(jobs.length,1)
    const [job]=jobs
    assert.deepEqual(Object.keys(job).sort(),['endpoint','id','lease'])
    assert.equal(job.endpoint,apple)
    assert.match(job.id,/^[a-f0-9-]{36}$/)
    assert.match(job.lease,/^[a-f0-9-]{36}$/)
    return job
  }
  await db.exec(`create role authenticated;create role anon;create role service_role;
    create schema auth;create table auth.users(id uuid primary key);
    insert into auth.users values ${[1,2,3,4,5].map(n=>"('"+uid(n)+"')").join(',')};
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
    grant usage on schema auth to authenticated;`)
  for (const name of readdirSync(migrations).sort()) {
    if (!/^20261217(103000|120000|171000|175000|180000|181000|182000|183000)_trust_.*\.sql$/.test(name))continue
    await db.exec(readFileSync(new URL(name,migrations),'utf8'))
  }

  // Authenticated clients cannot see raw push URLs or queue data, even when they know a job's ID.
  await db.exec('set role anon')
  await assert.rejects(phone('status'),denied)
  for(const role of ['anon','authenticated']){
    await db.exec('set role '+role)
    await assert.rejects(claim(),denied)
    await assert.rejects(finish({id:uid(1),lease:uid(2)},201),denied)
    await assert.rejects(queue(),denied)
    await assert.rejects(db.exec('select endpoint from public.trust_devices'),denied)
    await assert.rejects(db.exec('delete from public.trust_push_queue'),denied)
  }
  await login(5)
  await assert.rejects(phone('enable'),/unavailable/)
  // Provider 1 owns the mission, 2 matches, 3 lacks the skill and 4 has no device.
  for (const n of [1,2,3,4]){
    await login(n)
    await db.query(`insert into public.trust_provider_profiles
      (alias,sector,country,city,training,languages,mobility,tools,details,frequency,price)
      values('Awa','Agriculture','Sénégal','Mbour','Agronomie','Français','10 km',$1,
      'Suivi des parcelles de la ferme.','Récurrente','5000 XOF')`,[n===3?'Tableur':'GPS, tablette'])
    if(n<4)assert.equal(await phone('enable',[null,firefox,apple,fcm][n]),true)
  }
  await login(2)
  assert.equal(await phone('status'),true)
  assert.equal(await phone('enable'),true)
  for (const url of ['https://unrelated.invalid/x','http://web.push.apple.com/abc','https://web.push.apple.com@unrelated.invalid/abc',
    'https://web.push.apple.com.unrelated.invalid/x','https://web.push.apple.com:443/x','https://web.push.apple.com/%2e%2e',
    'https://fcm.googleapis.com/v1/abc/../fcm','https://fcm.googleapis.com/fcm/send/abc?secret=foo',
    'https://updates.push.services.mozilla.com/wpush/v2/a#fragment',apple+'\n'])
    await assert.rejects(phone('enable',url),e=>e.code==='23514')
  await assert.rejects(phone('enable',apple+'a'.repeat(2048)),/unavailable/)
  await login(3)
  assert.equal(await phone('status'),false)
  assert.equal(await phone('enable'),false)
  await phone('disable')
  await login(2)
  assert.equal(await phone('status'),true)

  const first=await mission(false)
  await service()
  assert.deepEqual(await claim(),[])
  await setOpen(first,true)
  await setOpen(first,true)
  await login(4)
  assert.equal((await alerts()).length,1)
  await login(3)
  assert.deepEqual(await alerts(),[])
  await service()
  const initial=await singleJob()
  assert.deepEqual(await claim(),[])
  await login(2)
  await assert.rejects(finish(initial,201),denied)
  await service()
  await finish({...initial,lease:uid(5)},410)
  await makeDue()
  const reclaimed=await singleJob()
  assert.equal(reclaimed.id,initial.id)
  assert.notEqual(reclaimed.lease,initial.lease)
  await finish(initial,410)
  await admin()
  assert.equal(await queue(),1)
  await service()
  await finish(reclaimed,201)
  await admin()
  assert.equal(await queue(),0)
  await login(2)
  assert.equal(await phone('status'),true)

  // A transient failure clears the lease and delays delivery. Stop after four attempts.
  await mission()
  await service()
  for (const [i,code] of [0,429,503,502].entries()){
    const current=await singleJob()
    await finish(current,code)
    assert.deepEqual(await claim(),[])
    await admin()
    assert.equal(await queue(),i<3?1:0)
    if(i<3){
      const row=await one('select lease,attempts, due_at>now() as future from public.trust_push_queue')
      assert.deepEqual(row,{lease:null,attempts:i+1,future:true})
      await makeDue()
    }
  }

  // Eligibility is rechecked at dispatch, even if a matching device was present at opening.
  for(const reason of ['expired','close','read','apply','move','disable']){
    const id=await mission()
    await admin()
    assert.equal(await queue(),1)
    if(reason==='expired')await db.query("update public.trust_opportunities set created_at=now()-interval '3 hours' where mission=$1",[id])
    if(reason==='close')await setOpen(id,false)
    await login(2)
    if(reason==='read'||reason==='apply')await alerts(reason,(await alerts())[0].id)
    if(reason==='move')await db.exec("update public.trust_provider_profiles set city='Dakar'")
    if(reason==='disable'){
      await phone('disable')
      assert.equal(await phone('status'),false)
    }
    await service()
    assert.deepEqual(await claim(),[],reason)
    await admin()
    assert.equal(await queue(),0,reason)
    await login(2)
    if(reason==='move')await db.exec("update public.trust_provider_profiles set city='Mbour'")
    if(reason==='disable')await phone('enable')
  }

  // A permanently expired subscription invalidates all of its outstanding jobs.
  for(const code of [404,410]){
    await mission()
    await mission()
    await service()
    const batch=await claim()
    assert.equal(batch.length,2)
    await finish(batch[0],code)
    await admin()
    assert.equal(await queue(),0)
    await login(2)
    assert.equal(await phone('status'),false)
    assert.equal(await phone('enable'),true)
  }
  await mission()
  await login(2)
  await db.exec('delete from public.trust_provider_profiles')
  await admin()
  assert.equal(await queue(),0)
  assert.equal(await value('select count(*)::int from public.trust_devices where recipient=$1',[uid(2)]),0)
})
