import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

test('Provider companies preserve the registration gate, ownership and legacy individual profiles',async t=>{
  const db=new PGlite()
  t.after(()=>db.close())
  const owner='00000000-0000-0000-0000-000000000001'
  const other='00000000-0000-0000-0000-000000000002'
  const table='public.trust_provider_profiles'
  const login=id=>db.exec("set role authenticated;set request.uid='"+id+"'")
  const person={
    alias:'Awa D.',country:'Sénégal',sector:'Agriculture',city:'Mbour',
    training:'Agronomie',languages:'Français',mobility:'20 km',tools:'GPS',
    details:'Contrôler et documenter les cultures.',frequency:'Récurrente',price:'25000 XOF'
  }
  const representative={provider_type:'company',contact_name:'Awa D.',contact_role:'Gérante',authorized_representative:true}
  const company={alias:'Saly Agriculture',...representative}
  const individual={provider_type:'individual',contact_name:null,contact_role:null,authorized_representative:false}
  const rows=async(sql,params=[])=>(await db.query(sql,params)).rows
  const get=()=>rows('select * from '+table)
  const insert=async(extra={},merge=false)=>{
    const data={...person,...extra}
    const keys=Object.keys(data)
    const sql='insert into '+table+' ('+keys.join()+') values ('+
      keys.map((_,i)=>'$'+(i+1)).join()+')'+(merge?' on conflict(owner_id) do update set '+
      keys.map(k=>k+'=excluded.'+k).join():'')+' returning *'
    return (await rows(sql,Object.values(data)))[0]
  }
  const update=async extra=>{
    const set=Object.keys(extra).map((k,i)=>k+'=$'+(i+1)).join()
    return (await rows('update '+table+' set '+set+' returning *',Object.values(extra)))[0]
  }
  const verify=(actual,expected)=>{
    for(const [key,value] of Object.entries(expected))assert.equal(actual[key],value,key)
  }
  const migration=name=>readFileSync(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8')
  const base=migration('20261217171000_trust_provider_profiles')
  const extend=migration('20261217181000_trust_provider_companies')
  assert.ok(base.includes('statement_timestamp()'))
  const migrateAt=instant=>db.exec(base.replace('statement_timestamp()', "timestamptz '"+instant+"'"))
  await db.exec(`create role authenticated;create role anon;
    create schema auth;create table auth.users(id uuid primary key);
    insert into auth.users values ('${owner}'),('${other}');
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
    grant usage on schema auth to authenticated;`)

  // Both insert and type conversion are blocked one second before launch.
  await db.exec('begin')
  await migrateAt('2026-12-17 22:59:59+00')
  await insert({owner_id:owner})
  await db.exec(extend)
  await login(owner)
  await db.exec('savepoint locked_update')
  await assert.rejects(update(company),/row-level security/)
  await db.exec('rollback to locked_update')
  await login(other)
  await assert.rejects(insert(company),/row-level security/)
  await db.exec('rollback')

  // Include a pre-existing individual with no fields from this migration.
  await migrateAt('2026-12-17 23:00:00+00')
  await login(owner)
  const legacy=await insert()
  await db.exec('reset role')
  await db.exec(extend)
  await login(owner)
  const [existing]=await get()
  verify(existing,{...person,...individual,owner_id:owner})
  assert.deepEqual(existing.created_at,legacy.created_at)
  assert.deepEqual(existing.updated_at,legacy.updated_at)
  for(const field of [{contact_name:'AA'},{contact_role:'Responsable'},{authorized_representative:true},
      {provider_type:'agency'},{provider_type:null},{provider_type:'company'}, {authorized_representative:null}]){
    await assert.rejects(update(field))
  }
  await login(other)
  assert.deepEqual(await get(),[])
  assert.equal(await update(company),undefined)
  await assert.rejects(insert({...company,owner_id:owner},true))
  for(const invalid of [{contact_name:null},{contact_role:null},{authorized_representative:false},
      {authorized_representative:null},{alias:'x'.repeat(46)}]){
    await assert.rejects(insert({...company,...invalid}))
  }
  const created=await insert(company)
  verify(created,{...company,owner_id:other})
  for(const [key,max] of [['contact_name',100],['contact_role',80]]){
    for(const value of [null,'','\n \t',' A ','x'.repeat(max+1)])await assert.rejects(update({[key]:value}))
    for(const value of ['AB','x'.repeat(max)])assert.equal((await update({[key]:value}))[key],value)
  }
  await assert.rejects(update({owner_id:owner}))
  await assert.rejects(update({provider_type:'individual'}))
  verify(await update({...individual,alias:person.alias}),individual)
  verify(await insert({...company,owner_id:other},true),{...company,owner_id:other})
  await login(owner)
  verify((await get())[0],{...person,...individual})
  const changed=await update({...company,alias:'x'.repeat(45)})
  verify(changed,{...representative,owner_id:owner})
  assert.deepEqual(changed.created_at,legacy.created_at)
  assert.ok(changed.updated_at>legacy.updated_at)
  await assert.rejects(insert({...company,owner_id:other},true))
  await assert.rejects(update({updated_at:'2000-01-01'}))
  assert.deepEqual(await rows('delete from '+table+' returning owner_id'),[{owner_id:owner}])
  await db.exec('set role anon')
  await assert.rejects(get())
  await assert.rejects(insert(company))
  await assert.rejects(update(representative))
  await login(other)
  verify((await get())[0],{...company,owner_id:other})
  await assert.rejects(update({owner_id:owner}))
})
