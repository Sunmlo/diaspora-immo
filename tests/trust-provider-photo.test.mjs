import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

// Fixed, face-free, black 2x2 JPEG from Chromium canvas, plus a 1x1 greyscale JPEG.
const canvas='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJUAB//Z'
const mono='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgFBgcGBQgHBgcJCAgJDBMMDAsLDBgREg4THBgdHRsYGxofIywlHyEqIRobJjQnKi4vMTIxHiU2OjYwOiwwMTD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP7//2Q=='
const bytes=Buffer.from(canvas,'base64')
const prepend=hex=>Buffer.concat([bytes.subarray(0,2),Buffer.from(hex,'hex'),bytes.subarray(2)]).toString('base64')
const dimension=(offset,value)=>{
 const raw=Buffer.from(bytes)
 raw.writeUInt16BE(value,raw.indexOf(Buffer.from('ffc0','hex'))+offset)
 return raw.toString('base64')
}

test('Optional provider JPEG is bounded, private and gated with the profile',async()=>{
 const db=new PGlite()
 const a='00000000-0000-0000-0000-000000000001', b='00000000-0000-0000-0000-000000000002'
 const table='public.trust_provider_profiles'
 const login=id=>db.exec("set role authenticated;set request.uid='"+id+"'")
 const insert=async(photo,owner=a)=>{
  const withPhoto=photo!==undefined
  const cols=withPhoto?',photo_jpeg':''
  const value=withPhoto?',$2':''
  return (await db.query(`insert into ${table}(owner_id,alias,country,sector,city,training,languages,mobility,tools,details,frequency,price${cols})
    values($1,'Awa','Sénégal','Agriculture','Mbour','Agronomie','Français','10 km','GPS','Relevés de terrain à Mbour','Ponctuelle','5000 XOF'${value})
    on conflict(owner_id) do update set owner_id=excluded.owner_id${withPhoto?',photo_jpeg=excluded.photo_jpeg':''}
    returning photo_jpeg`,withPhoto?[owner,photo]:[owner])).rows[0].photo_jpeg
 }
 const update=async photo=>(await db.query('update '+table+' set photo_jpeg=$1 returning photo_jpeg',[photo])).rows
 const read=async()=> (await db.query('select photo_jpeg from '+table)).rows
 try{
  await db.exec(`create role authenticated;create role anon;
   create schema auth;create table auth.users(id uuid primary key);
   insert into auth.users values ('${a}'),('${b}');
   create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
   grant usage on schema auth to authenticated;`)
  const migration=name=>readFileSync(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8')
  const base=migration('20261217171000_trust_provider_profiles')
  const photoSql=migration('20261217180000_trust_provider_photo')
  const migrateAt=instant=>db.exec(base.replace('statement_timestamp()', "timestamptz '"+instant+"'")+photoSql)
  await db.exec('begin')
  await migrateAt('2026-12-17 22:59:59+00')
  await login(a)
  await assert.rejects(insert(canvas),/row-level security/)
  await db.exec('rollback')
  await migrateAt('2026-12-17 23:00:00+00')
  await login(a)
  assert.equal(await insert(),null)
  assert.equal(await insert(canvas),canvas)
  assert.equal(await insert(),canvas)
  assert.deepEqual(await update(mono),[{photo_jpeg:mono}])
  for(const invalid of [
   '', 'data:image/jpeg;base64,'+canvas, 'https://example.invalid/photo.jpg', canvas+'\n',
   canvas+'!', mono.replace('2Q==','2R=='), canvas.slice(0,-4), 'A'.repeat(196612),
   Buffer.from('ffd8ff00010203ffd9','hex').toString('base64'),
   Buffer.concat([bytes,bytes]).toString('base64'),
   prepend('ffe10008457869660000'),prepend('ffe1000947505320646174'),
   dimension(5,513),dimension(7,513),dimension(7,0)
  ])await assert.rejects(update(invalid),error=>error.code==='23514')
  assert.deepEqual(await read(),[{photo_jpeg:mono}])
  await login(b)
  assert.deepEqual(await read(),[])
  assert.deepEqual(await update(null),[])
  await assert.rejects(insert(canvas,a),/row-level security/)
  assert.equal(await insert(canvas,b),canvas)
  await db.exec('set role anon')
  await assert.rejects(read())
  await assert.rejects(update(null))
  await assert.rejects(insert(canvas))
  await login(a)
  assert.deepEqual(await read(),[{photo_jpeg:mono}])
  assert.deepEqual(await update(null),[{photo_jpeg:null}])
  await login(b)
  assert.deepEqual(await read(),[{photo_jpeg:canvas}])
  assert.equal((await db.query("select count(*)::int as n from pg_policies where schemaname='public' and tablename='trust_provider_profiles'")).rows[0].n,4)
 }finally{await db.close()}
})
