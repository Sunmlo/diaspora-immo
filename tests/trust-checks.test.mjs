import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

test('Trust credentials stay private and require separate independent decisions',async()=>{
 const db=new PGlite()
 const uid=n=>'00000000-0000-0000-0000-00000000000'+n
 const login=n=>db.exec("set role authenticated; set request.uid='"+uid(n)+"'")
 try{
  await db.exec(`create role authenticated;create role anon;
   create schema auth;create table auth.users(id uuid primary key);
   insert into auth.users values ('${uid(1)}'),('${uid(2)}'),('${uid(3)}'),('${uid(4)}');
   create function auth.uid() returns uuid language sql as $$select current_setting('request.uid')::uuid$$;
   grant usage on schema auth to authenticated;
   create table public.trust_staff(account_id uuid primary key references auth.users(id) on delete cascade);
   insert into public.trust_staff values ('${uid(2)}'),('${uid(3)}');`)
  for(const name of ['20261217103000_trust_requests','20261217120000_trust_matches','20261217162000_trust_checks']){
   await db.exec(readFileSync(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8'))
  }
  async function create(kind){
   const q=await db.query("insert into trust_requests(kind,sector,country,city,frequency,details,profile) values($1,'Agriculture','Sénégal','Mbour','Ponctuelle','Faire le relevé terrain', $2) returning id",[kind,kind==='service'?'{"alias":"Awa"}':null])
   return q.rows[0].id
  }
  await login(1)
  const mission=await create('mission')
  await db.query("select trust_matches('open',$1)",[mission])
  await login(2)
  const service=await create('service')
  const call=async(op,area=null,data={},svc=service)=>(await db.query('select trust_checks($1,$2,$3,$4) as value',[op,svc,area,JSON.stringify(data)])).rows[0].value
  const queue=async area=>(await call('queue')).find(row=>row.area===area)
  await assert.rejects(call('submit','identity',{request:true,document:'forbidden'}))
  await assert.rejects(call('submit','training',{title:'BTS',institution:'Test',year:2050}))
  await call('submit','identity',{request:true})
  await call('submit','training',{title:'BTS',institution:'Test',year:'2024',extra:'do not store'})
  const reply={response:'A fonctionne. B reste sec. Observons le prochain arrosage pour identifier la cause.',evidence:'A',zone:'B'}
  await call('submit','exercise',reply)
  await assert.rejects(call('submit','exercise',reply))
  assert.equal((await call('mine')).length,3)
  assert.deepEqual(await call('queue'),[])
  await assert.rejects(db.query('select * from trust_check_cases'))
  await login(1)
  await assert.rejects(call('badge'))
  await assert.rejects(call('queue'))
  await login(2)
  await db.query("select trust_matches('apply',$1,$2)",[service,mission])
  await login(1)
  assert.deepEqual(await call('badge'),[])
  await assert.rejects(call('mine'))
  await login(3)
  const identity=await queue('identity')
  const training=await queue('training')
  assert.equal(training.data.extra,undefined)
  const verdict={decision:'approved',note:'Contrôle simulé',id:identity.id}
  await assert.rejects(call('decide','identity',verdict))
  await login(2)
  await assert.rejects(call('decide','identity',{...verdict,attested:true}))
  await login(3)
  await call('decide','identity',{...verdict,attested:true})
  await call('decide','training',{...verdict,id:training.id,decision:'returned'})
  const initial={...verdict,id:(await queue('exercise')).id,points:6}
  await assert.rejects(call('decide','exercise',initial))
  await call('decide','exercise',{...initial,decision:'returned'})
  await login(2)
  await call('submit','exercise',{...reply,evidence:'B'})
  await login(3)
  await assert.rejects(call('decide','exercise',initial))
  const current={...initial,id:(await queue('exercise')).id}
  await assert.rejects(call('decide','exercise',{...current,points:3}))
  await call('decide','exercise',{...current,points:4})
  await login(1)
  assert.deepEqual(await call('badge'),['exercise','identity'])
  await login(3)
  await call('decide','identity',{...verdict,decision:'revoked'})
  await login(1)
  assert.deepEqual(await call('badge'),['exercise'])
  await login(4)
  await assert.rejects(call('badge'))
  await assert.rejects(call('decide','exercise',{...current,decision:'revoked'}))
  await db.exec('set role anon')
  await assert.rejects(call('badge'))
 }finally{await db.close()}
})
