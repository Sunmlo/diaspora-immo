import {PGlite} from '@electric-sql/pglite'
import {readFileSync,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

const migrations=new URL('../supabase/migrations/',import.meta.url)
const user=n=>'10000000-0000-0000-0000-'+String(n).padStart(12,'0')

for(const pilot of [false,true])test('Trust opportunity privacy, targeting and application '+(pilot?'with pilot':'with onboarding only'),async()=>{
 const db=new PGlite()
 const login=n=>db.exec("set role authenticated;set request.uid='"+user(n)+"'")
 const value=async(sql,params=[])=>Object.values((await db.query(sql,params)).rows[0])[0]
 const alerts=(op='list',target=null)=>value('select public.trust_opportunities_for_me($1,$2)',[op,target])
 const match=(op,id,other=null)=>value('select public.trust_matches($1,$2,$3)',[op,id,other])
 const valid=(n,id)=>value('select public.trust_opportunity_valid($1,$2)',[user(n),id])
 const count=()=>value('select count(*)::int from public.trust_opportunities')
 const serviceCount=()=>value("select count(*)::int from public.trust_requests where kind='service'")
 const denied=e=>e.code==='42501'
 try{
  await db.exec(`create role authenticated;create role anon;
   create schema auth;create table auth.users(id uuid primary key);
   insert into auth.users values ${[1,2,3,4,5,6,7,8].map(n=>"('"+user(n)+"')").join(',')};
   create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
   grant usage on schema auth to authenticated;`)
  for(const name of readdirSync(migrations).sort()){
   if(!/^20261217\d{6}_trust_.*\.sql$/.test(name))continue
   const time=Number(name.slice(8,14))
   if(time>182000||(!pilot&&time!==103000&&time!==120000&&time<171000))continue
   await db.exec(readFileSync(new URL(name,migrations),'utf8'))
  }
  await db.exec('set role anon')
  await assert.rejects(alerts(),denied)
  await assert.rejects(count(),denied)
  await db.exec('set role authenticated')
  await assert.rejects(alerts(),/authentication required/)
  const zone='Saint-Louis'
  // Client, matching firm, wrong sector, wrong country, wrong city, matching independent.
  for(const n of [1,2,3,4,5,6]){
   await login(n)
   const company=n===2
   await db.query(`insert into public.trust_provider_profiles
    (alias,sector,country,city,training,languages,mobility,tools,details,frequency,price,
      provider_type,contact_name,contact_role,authorized_representative)
    values('Saly Agriculture',$1,$2,$3,'Agronomie','Français','10 km','GPS',
      'Suivi des parcelles de la ferme.','Récurrente','5000 XOF',$4,$5,$6,$7)`,
    [n===3?'Immobilier':'Agriculture',n===4?'Bénin':'Sénégal',
     n===2?' SAÏNT  LoUiS ':n===5?'Saint-Louis Nord':n===6?'Sa\u0069\u0308nt\u2011Louis':zone,
     company?'company':'individual',company?'Contact privé':null,company?'Gérante privée':null,company])
  }
  await login(1)
  const job=await value(`insert into public.trust_requests(kind,sector,country,city,frequency,details,price)
    values('mission','Agriculture','Sénégal','Saint-Louis','Ponctuelle','Vérifier la parcelle avant la récolte.','9000 XOF') returning id`)
  await login(2)
  assert.deepEqual(await alerts(),[])
  await assert.rejects(match('open',job),/unavailable/)
  await login(1)
  await match('open',job)
  await match('open',job)
  assert.deepEqual(await match('list',job),[])
  for(const n of [1,3,4,5,7]){
   await login(n)
   assert.deepEqual(await alerts(),[])
  }
  await db.exec('reset role')
  assert.equal(await count(),2)
  assert.equal(await valid(2,job),true)
  assert.equal(await valid(3,job),false)
  await login(2)
  const [notice]=await alerts()
  const {id,created_at,...display}=notice
  assert.match(id,/^\d+$/)
  assert.ok(Date.parse(created_at))
  assert.deepEqual(display,{country:'Sénégal',sector:'Agriculture',required_skill:null,city:zone,
   frequency:'Ponctuelle',details:'Vérifier la parcelle avant la récolte.',price:'9000 XOF',
   applied:false,seen:false,accepting:true})
  await assert.rejects(count(),denied)
  await assert.rejects(valid(2,job),denied)
  await assert.rejects(db.exec("update public.trust_opportunities set seen_at=now()"),denied)
  await assert.rejects(alerts('delete',id),/unavailable/)
  for(const bad of [null,'','0','-1','1 OR 1=1','9999999999999999999'])await assert.rejects(alerts('apply',bad),/unavailable/)
  await login(6)
  await assert.rejects(alerts('read',id),/unavailable/)
  await assert.rejects(alerts('apply',id),/unavailable/)
  assert.equal((await alerts())[0].seen,false)
  await login(2)
  assert.equal((await alerts())[0].seen,false)
  assert.equal((await alerts('read',id))[0].seen,true)
  assert.equal(await serviceCount(),0)
  await db.exec("update public.trust_provider_profiles set city='Dakar'")
  assert.deepEqual(await alerts(),[])
  await assert.rejects(alerts('apply',id),/unavailable/)
  await db.exec("update public.trust_provider_profiles set city='Saint-Louis'")
  await login(1)
  await match('close',job)
  await login(2)
  assert.deepEqual(await alerts(),[])
  await assert.rejects(alerts('apply',id),/unavailable/)
  await login(1)
  await match('open',job)
  await login(2)
  assert.deepEqual(await alerts(),[{...notice,seen:true}])
  assert.deepEqual(await alerts('apply',id),[{...notice,seen:true,applied:true}])
  await assert.rejects(alerts('apply',id),/unavailable/)
  assert.equal(await serviceCount(),1)
  await db.exec("update public.trust_provider_profiles set alias='Nom modifié'")
  await db.exec('reset role')
  assert.equal(await valid(2,job),false)
  assert.equal(await count(),2)
  await login(1)
  const candidates=await match('list',job)
  assert.equal(candidates.length,1)
  assert.deepEqual(candidates[0].profile,{alias:'Saly Agriculture',training:'Agronomie',languages:'Français',
   tools:'GPS',mobility:'10 km',provider_type:'company'})
  assert.equal(candidates[0].price,'5000 XOF')
  assert.equal(candidates[0].details,'Suivi des parcelles de la ferme.')
  assert.doesNotMatch(JSON.stringify(candidates),/privé|owner_id|photo_jpeg|contact_|authorized_representative/)
  assert.equal(await value('select count(*)::int from public.trust_provider_profiles'),1)
  await match('close',job)
  await login(2)
  assert.deepEqual(await alerts(),[{...notice,seen:true,applied:true,accepting:false}])
  await login(6)
  assert.deepEqual(await alerts(),[])
  await db.exec('reset role')
  const direct=await value(`insert into public.trust_requests(owner_id,kind,sector,country,city,frequency,details,accepting)
    values($1,'mission','Agriculture','Sénégal','Saint-Louis','Ponctuelle','Contrôle du terrain au plus tôt.',true) returning id`,[user(1)])
  assert.equal(await count(),4)
  // Reopening never alerts a provider who has already applied via an existing service.
  await login(6)
  const service=await value(`insert into public.trust_requests(kind,sector,country,city,frequency,details,profile)
    values('service','Agriculture','Sénégal','Saint-Louis','Ponctuelle','Contrôle du terrain au plus tôt.','{"alias":"Sali"}') returning id`)
  await match('apply',service,direct)
  await db.exec('delete from public.trust_provider_profiles')
  await db.exec('reset role')
  assert.equal(await count(),2)
  await login(6)
  await db.exec(`insert into public.trust_provider_profiles
    (alias,sector,country,city,training,languages,mobility,tools,details,frequency,price)
    values('Sali','Agriculture','Sénégal','Saint-Louis','Agronomie','Français','10 km','GPS',
      'Suivi des parcelles de la ferme.','Récurrente','5000 XOF')`)
  await login(1)
  await match('close',direct)
  await match('open',direct)
  await login(6)
  assert.deepEqual(await alerts(),[])
  await db.exec(`update public.trust_provider_profiles
     set training='Technicien en ÉLEVAGE',tools='GPS, caméra-drone',details='À votre service pour le contrôle des récoltes.'`)
  await assert.rejects(db.exec(`insert into public.trust_requests(kind,sector,country,city,frequency,details,required_skill)
    values('mission','Agriculture','Sénégal','Saint-Louis','Ponctuelle','Contrôle du terrain au plus tôt.','élevage')`),denied)
  await db.exec('reset role')
  assert.equal(await count(),2)
  const skilledJob=skill=>value(`insert into public.trust_requests(owner_id,kind,sector,country,city,frequency,details,required_skill,accepting)
    values($1,'mission','Agriculture','Sénégal','Saint-Louis','Ponctuelle','Contrôle du terrain au plus tôt.',$2,true) returning id`,[user(1),skill])
  for(const skill of ['', ' x ', 'a'.repeat(65)])await assert.rejects(skilledJob(skill),e=>e.code==='23514')
  // Match a whole phrase in one field, never an arbitrary substring or across two fields.
  for(const skill of ['levage','ÉLEVAGE à','%_', 'Pêche']){
   const unmatched=await skilledJob(skill)
   assert.equal(await valid(6,unmatched),false)
   assert.equal(await count(),2)
  }
  const required=['elevage','CONTROLE, DES   RECOLTES','camera drone']
  const skilled=[]
  for(const skill of required){
   const opened=await skilledJob(skill)
   skilled.push(opened)
   assert.equal(await valid(2,opened),false)
   assert.equal(await valid(6,opened),true)
  }
  assert.equal(await count(),5)
  await login(6)
  const targeted=await alerts()
  assert.deepEqual(targeted.map(row=>row.required_skill),required.slice().reverse())
  const first=targeted.find(row=>row.required_skill===required[0])
  await db.exec("update public.trust_provider_profiles set training='Agronomie'")
  assert.equal((await alerts()).length,2)
  await assert.rejects(alerts('apply',first.id),/unavailable/)
  await db.exec('reset role')
  assert.equal(await valid(6,skilled[0]),false)
  await login(6)
  assert.equal((await alerts('apply',targeted[0].id))[0].applied,true)
 }finally{await db.close()}
})
