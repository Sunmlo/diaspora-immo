import {PGlite} from '@electric-sql/pglite'
import {readFileSync,readdirSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'

const migrations=new URL('../supabase/migrations/',import.meta.url)
const account=n=>'20000000-0000-0000-0000-'+String(n).padStart(12,'0')
const denied=error=>error.code==='42501'
const mission={country:'Sénégal',city:'Saint-Louis',sector:'Agriculture',frequency:'Ponctuelle',
 required_skill:'Contrôle qualité',details:'Contrôler la qualité des tomates au moment de la récolte.',price:'25000 XOF'}
const candidate={provider_type:'company',alias:'Ferme Test',city:'Saint Louis',training:'Contrôle-qualité',
 languages:'Français',tools:'GPS',mobility:'20 km',details:'Vérification des cultures maraîchères.',frequency:'Récurrente',price:'35.50 CAD'}

for(const pilot of [false,true])test('Trust client request, targeted notification, private application and closure '+(pilot?'with pilot':'with limited release'),async()=>{
 const db=new PGlite()
 const login=n=>db.exec("set role authenticated;set request.uid='"+account(n)+"'")
 const value=async(sql,params=[])=>Object.values((await db.query(sql,params)).rows[0])[0]
 const client=(op='list',payload={})=>value('select public.trust_client_requests($1,$2::jsonb)',[op,JSON.stringify(payload)])
 const open=(fields={})=>client('open',{...mission,...fields})
 const alerts=(op='list',target=null)=>value('select public.trust_opportunities_for_me($1,$2)',[op,target])
 const phone='https://web.push.apple.com/testOnlyNotARealDevice'
 const profile=async(n,training)=>{
  await login(n)
  await db.query(`insert into public.trust_provider_profiles
    (alias,city,sector,country,training,languages,tools,mobility,details,frequency,price,
     provider_type,contact_name,contact_role,authorized_representative)
    values('Ferme Test','Saint Louis','Agriculture','Sénégal',$1,'Français','GPS','20 km',
      'Vérification des cultures maraîchères.','Récurrente','35.50 CAD','company',
      'Représentante privée','Fonction privée',true)`,[training])
 }
 try{
  await db.exec(`create role authenticated;create role anon;create role service_role;
   create schema auth;create table auth.users(id uuid primary key);
   insert into auth.users values ${[1,2,3,4,5].map(n=>"('"+account(n)+"')").join(',')};
   create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.uid',true),'')::uuid$$;
   grant usage on schema auth to authenticated;`)
  for(const name of readdirSync(migrations).sort()){
   if(!/^20261217\d{6}_trust_.*\.sql$/.test(name))continue
   const time=Number(name.slice(8,14))
   if(time>185000||(!pilot&&time!==103000&&time!==120000&&time<171000))continue
   await db.exec(readFileSync(new URL(name,migrations),'utf8'))
  }
  await login(1)
  assert.equal(await value('select public.trust_client_available()'),false)
  await assert.rejects(client(),denied)
  await assert.rejects(open(),denied)
  await db.exec('reset role;reset request.uid')
  await db.exec(readFileSync(new URL('../releases/trust_client_open.sql',migrations),'utf8'))
  assert.equal(await value('select public.trust_client_available()'),true)
  await db.exec('set role anon')
  await assert.rejects(client(),denied)
  await assert.rejects(open(),denied)
  await db.exec('set role authenticated')
  await assert.rejects(client(),/authentication required/)
  // A client cannot be alerted on their own request. Only 2 and 4 have matching experience.
  await profile(1,'Contrôle qualité')
  await profile(2,candidate.training)
  // Only the provider sees the optional preference, even after applying for a job.
  const payout=method=>value('update public.trust_provider_profiles set payout_preference=$1 returning payout_preference',[method])
  assert.equal(await value('select payout_preference from public.trust_provider_profiles'),null)
  for(const method of ['bank_transfer','cash_pickup',null,'mobile_money'])assert.equal(await payout(method),method)
  await assert.rejects(payout('custom'),e=>e.code==='23514')
  assert.equal(await value('select payout_preference from public.trust_provider_profiles'),'mobile_money')
  assert.equal(await value("select public.trust_phone('enable',$1)",[phone]),true)
  await profile(3,'Contrôle des produits')
  await profile(4,'CONTROLE QUALITE des fruits')
  await login(1)
  assert.deepEqual(await client(),[])
  await assert.rejects(client('grant'),/unavailable/)
  for(const bad of [
   {details:'Une description courte avec a@example.invalid'},
   {details:'Appeler au +221 77 000 00 00 pour un rendez-vous.'},
   {details:'Voici ma page https://example.invalid/test'},
   {required_skill:'www.example.invalid'}, {city:'Saint Louis wa.me/123'},
   {details:'Trop court'},{city:'--'},{required_skill:'_._'}
  ])await assert.rejects(open(bad),/invalid request/)
  for(const price of ['0.04 EUR','01 USD','-1 GBP','2.001 CHF','1,50 CAD','4 XOF','12.50 XOF','2500 XAF','800 MAD','1000000000 XOF'])
   await assert.rejects(open({price}),/invalid price/)
  assert.deepEqual(await client(),[])
  const [created]=await open({required_skill:'  Contrôle qualité  ',owner_id:account(2),kind:'service',accepting:false,profile:{alias:'Forbidden'}})
  const {id,created_at,...visible}=created
  assert.ok(id&&Date.parse(created_at))
  assert.deepEqual(visible,{...mission,accepting:true,candidates:[]})
  assert.deepEqual(await alerts(),[])
  await assert.rejects(open({city:' SâINT   LoUis ',details:mission.details.toUpperCase(),price:'21000 XOF'}),e=>e.code==='23505')
  assert.equal((await client()).length,1)
  await assert.rejects(db.exec("update public.trust_requests set accepting=false"),denied)
  await assert.rejects(db.exec('select * from public.trust_applications'),denied)
  if(!pilot){
   await assert.rejects(db.exec(`insert into public.trust_requests(kind,sector,country,city,frequency,details)
    values('mission','Agriculture','Sénégal','Saint-Louis','Ponctuelle','Vérifier cette parcelle avant la récolte.')`),denied)
   await assert.rejects(value("select public.trust_matches('close',$1,null)",[id]),denied)
   assert.equal(await value("select has_any_column_privilege('public.trust_requests','INSERT')"),false)
  }else{
   assert.deepEqual(await value("select public.trust_matches('list',$1,null,null)",[id]),[])
  }
  await db.exec('set role service_role')
  const jobs=await value('select public.trust_claim_push()')
  assert.equal(jobs.length,1)
  assert.equal(jobs[0].endpoint,phone)
  await login(2)
  assert.deepEqual(await client(),[])
  assert.equal(await value("select count(*)::int from public.trust_requests where kind='mission'"),0)
  const [notice]=await alerts()
  const {id:alert,created_at:time,...offer}=notice
  assert.ok(alert&&Date.parse(time))
  assert.deepEqual(offer,{...mission,applied:false,seen:false,accepting:true})
  await assert.rejects(client('close',{id}),/unavailable/)
  await login(3)
  assert.deepEqual(await alerts(),[])
  await assert.rejects(alerts('apply',alert),/unavailable/)
  await login(4)
  const [other]=await alerts()
  assert.notEqual(other.id,alert)
  await assert.rejects(alerts('read',alert),/unavailable/)
  await login(2)
  assert.equal((await alerts('read',alert))[0].seen,true)
  await login(1)
  assert.deepEqual((await client())[0].candidates,[])
  await login(2)
  assert.equal((await alerts('apply',alert))[0].applied,true)
  await assert.rejects(alerts('apply',alert),/unavailable/)
  assert.deepEqual(await client(),[])
  await db.exec("update public.trust_provider_profiles set alias='Changement ultérieur'")
  await login(5)
  assert.deepEqual(await client('list',{id,owner_id:account(1)}),[])
  await assert.rejects(client('close',{id,owner_id:account(1)}),/unavailable/)
  await login(1)
  const [submitted]=await client()
  assert.equal(await value('select payout_preference from public.trust_provider_profiles'),null)
  assert.equal((await db.query('update public.trust_provider_profiles set payout_preference=$1 where owner_id=$2 returning *',['cash_pickup',account(2)])).rows.length,0)
  assert.deepEqual(submitted,{...created,candidates:[candidate]})
  assert.doesNotMatch(JSON.stringify(submitted),/privée|contact_|photo_jpeg|owner_id|authorized_representative|endpoint/)
  const [closed]=await client('close',{id})
  assert.deepEqual(closed,{...submitted,accepting:false})
  await assert.rejects(client('close',{id}),/unavailable/)
  await login(2)
  assert.deepEqual(await alerts(),[{...notice,applied:true,seen:true,accepting:false}])
  await login(4)
  assert.deepEqual(await alerts(),[])
  await assert.rejects(alerts('apply',other.id),/unavailable/)
  // The quota is per author and counts closed requests. The budget is optional.
  await login(5)
  for(const [i,price] of [null,'','0.05 EUR','999999999.99 CAD','15 GBP','41 USD','20 CHF','5 XOF','30000 XAF','150 XOF'].entries()){
   const details='Relevé de la parcelle numéro '+i+' avant récolte.'
   const rows=await open({country:price==='30000 XAF'?'Cameroun':'Sénégal',city:'Autre ville',details,price,required_skill:' '})
   const row=rows.find(item=>item.details===details)
   assert.equal(row.price,price||null)
   assert.equal(row.required_skill,null)
   if(i===0)await client('close',{id:row.id})
  }
  await assert.rejects(open(),/quota/)
  assert.equal((await client()).length,10)
  await login(1)
  assert.deepEqual(await client(),[closed])
 }finally{await db.close()}
})
