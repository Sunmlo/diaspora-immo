import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

test('Immediate opening with all profile migrations applies to companies and preserves owner isolation',async()=>{
 const db=new PGlite()
 const jpeg=process.env.TRUST_TEST_JPEG_B64 ? readFileSync(process.env.TRUST_TEST_JPEG_B64,'utf8').trim() : fixture
 const owner='00000000-0000-0000-0000-000000000001'
 try{
  await db.exec(`create role authenticated;create role anon;
   create schema auth;create table auth.users(id uuid primary key);
   insert into auth.users values ('${owner}');
   create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
   grant usage on schema auth to authenticated;`)
  for(const name of ['20261217171000_trust_provider_profiles','20261217175000_trust_open_registration','20261217180000_trust_provider_photo','20261217181000_trust_provider_companies']){
   const sql=readFileSync(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8')
   await db.exec(sql.replace('statement_timestamp()', "timestamptz '2026-12-17 10:00:00+00'"))
  }
  await db.exec('set role anon')
  assert.equal((await db.query('select public.trust_registration_delay() as delay')).rows[0].delay,0)
  await assert.rejects(db.query('select * from public.trust_provider_profiles'),e=>e.code==='42501')
  await db.exec("set role authenticated;set request.uid='"+owner+"'")
  const data=await db.query(`insert into public.trust_provider_profiles(alias,country,sector,city,training,languages,mobility,tools,details,frequency,price,
   provider_type,contact_name,contact_role,authorized_representative,photo_jpeg)
   values('Saly Agriculture','Sénégal','Agriculture','Mbour','Agronomie','Français','10 km','GPS','Relevés de terrain à Mbour','Ponctuelle','5000 XOF',
   'company','Awa D.','Gérante',true,$1) returning owner_id, photo_jpeg`,[jpeg])
  assert.deepEqual(data.rows,[{owner_id:owner,photo_jpeg:jpeg}])
  await db.exec("set request.uid='00000000-0000-0000-0000-000000000002'")
  assert.deepEqual((await db.query('select * from public.trust_provider_profiles')).rows,[])
  assert.deepEqual((await db.query('update public.trust_provider_profiles set photo_jpeg=null returning owner_id')).rows,[])
  await db.exec("set request.uid='"+owner+"'")
  assert.deepEqual((await db.query('update public.trust_provider_profiles set photo_jpeg=null returning photo_jpeg,provider_type')).rows,[{photo_jpeg:null,provider_type:'company'}])
 }finally{await db.close()}
})
const fixture='/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJUAB//Z'
