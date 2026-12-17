import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

test('Provider onboarding stays private across CRUD, merge and owner deletion',async()=>{
 const db=new PGlite()
 const a='00000000-0000-0000-0000-000000000001', b='00000000-0000-0000-0000-000000000002'
 const table='public.trust_provider_profiles'
 const login=id=>db.exec("set role authenticated;set request.uid='"+id+"'")
 const provider={alias:'Awa D.',country:'Sénégal',sector:'Agriculture',city:'Mbour',training:'Agronomie',languages:'Français',mobility:'20 km',tools:'GPS',details:'Contrôler et documenter les cultures.',frequency:'Récurrente',price:'25000 XOF'}
 const read=async q=>(await db.query(q||'select * from '+table)).rows
 const save=async(fields={},merge=false)=>{
  const data={...provider,...fields}
  const keys=Object.keys(data)
  return (await db.query('insert into '+table+' ('+keys.join()+') values ('+
    keys.map((k,i)=>'$'+(i+1)).join()+')'+(merge?' on conflict(owner_id) do update set '+
    keys.map(k=>k+'=excluded.'+k).join():'')+' returning *',Object.values(data))).rows[0]
 }
 try{
  await db.exec(`create role authenticated;create role anon;
   create schema auth;create table auth.users(id uuid primary key);
   insert into auth.users values ('${a}'),('${b}');
   create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
   grant usage on schema auth to authenticated;`)
  const sql=readFileSync(new URL('../supabase/migrations/20261217171000_trust_provider_profiles.sql',import.meta.url),'utf8')
  const cutoff="timestamptz '2026-12-17 23:00:00+00'"
  assert.ok(sql.includes(cutoff))
  // Set a deterministic database clock for both sides of the launch time.
  const migrateAt=instant=>db.exec(sql.replace("statement_timestamp()","timestamptz '"+instant+"'"))
  await db.exec('begin')
  await migrateAt('2026-12-17 22:59:59+00')
  await db.exec('set role anon')
  assert.equal((await read('select public.trust_registration_delay() as wait'))[0].wait,1)
  await login(a)
  await assert.rejects(save({owner_id:a},true),/row-level security/)
  await db.exec('rollback')
  await migrateAt('2026-12-17 23:00:00+00')
  await login(a)
  assert.equal((await read('select public.trust_registration_delay() as wait'))[0].wait,0)
  await assert.rejects(save({owner_id:b}))
  await assert.rejects(save({created_at:'2000-01-01'}))
  const first=await save({owner_id:a},true)
  assert.equal(first.owner_id,a)
  await assert.rejects(save())
  await db.exec('select pg_sleep(0.01)')
  const second=await save({owner_id:a,price:'10.25 CAD'},true)
  assert.equal(second.price,'10.25 CAD')
  assert.deepEqual(second.created_at,first.created_at)
  assert.ok(second.updated_at>first.updated_at)
  await assert.rejects(db.exec("update "+table+" set updated_at='2000-01-01'"))
  await assert.rejects(db.exec("update "+table+" set owner_id='"+b+"'"))
  for(const [field,min,max] of [['alias',2,45],['city',1,80],['training',2,120],['languages',2,80],['mobility',2,120],['tools',2,120],['details',20,1600]]){
   for(const size of [min-1,max+1])await assert.rejects(save({owner_id:a,[field]:'x'.repeat(size)},true))
   await assert.rejects(save({owner_id:a,[field]:' \t\n '},true))
   for(const size of [min,max])await save({owner_id:a,[field]:'x'.repeat(size)},true)
  }
  for(const country of ['Cameroun','Centrafrique','Congo','Gabon','Tchad','Bénin','Burkina Faso',"Côte d'Ivoire",'Mali','Niger','Sénégal','Togo']){
   const central=['Cameroun','Centrafrique','Congo','Gabon','Tchad'].includes(country)
   await save({owner_id:a,country,price:central?'5 XAF':'5 XOF'},true)
   await assert.rejects(save({owner_id:a,country,price:central?'5 XOF':'5 XAF'},true))
  }
  for(const unit of ['EUR','USD','CAD','GBP','CHF'])await save({owner_id:a,price:'0.05 '+unit},true)
  for(const price of ['0.04 EUR','00.1 CHF','1.345 GBP','1,2 CAD','1  USD','1 EUR ','4 XOF','5.00 XOF','-25 XOF','500 XYZ','1e3 USD','1000000000 XOF']){
   await assert.rejects(save({owner_id:a,price},true))
  }
  for(const bad of [{country:'France'},{sector:'Other'},{frequency:'Jamais'}])await assert.rejects(save({...bad,owner_id:a},true))
  await save({owner_id:a},true)
  await login(b)
  assert.deepEqual(await read(),[])
  await assert.rejects(save({owner_id:a,alias:'Fake'},true))
  assert.deepEqual(await read("update "+table+" set alias='Fake' returning *"),[])
  assert.deepEqual(await read("delete from "+table+" returning *"),[])
  assert.equal((await save()).owner_id,b)
  assert.deepEqual((await read()).map(row=>row.owner_id),[b])
  await db.exec('set role anon')
  await assert.rejects(read())
  await assert.rejects(save({owner_id:a},true))
  await assert.rejects(db.exec("update "+table+" set alias='Fake'"))
  await assert.rejects(db.exec('delete from '+table))
  await login(a)
  assert.equal((await read())[0].alias,provider.alias)
  assert.equal((await read("update "+table+" set city='Dakar' returning city"))[0].city,'Dakar')
  assert.deepEqual(await read("delete from "+table+" returning owner_id"),[{owner_id:a}])
  await login(b)
  assert.equal((await read()).length,1)
  await db.exec("reset role;delete from auth.users where id='"+b+"'")
  assert.equal((await read()).length,0)
 }finally{await db.close()}
})
