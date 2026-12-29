import assert from 'node:assert/strict';
import {createCatalogHandler} from '../server/catalog-runtime.mjs';
let records=[]; const send=async(url,opts)=>{
 const u=new URL(url);assert.equal(u.hostname,'test123.supabase.co');assert.equal(u.pathname,'/rest/v1/leads');
 if(opts.method==='GET')return Response.json(records.filter(r=>u.searchParams.get('email')==='eq.'+r.email));
 const payload=JSON.parse(opts.body);records.push({id:records.length+1,created_at:new Date().toISOString(),...payload});return Response.json([records.at(-1)]);
};
const handler=createCatalogHandler({env:{SUPABASE_URL:'https://test123.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fake-test-key'},send});
const invoke=async(body,headers={},method='POST')=>{let result;await handler({method,headers:{'content-type':'application/json',host:'www.sokile.com',origin:'https://www.sokile.com',...headers},body},{setHeader(){},status(s){this.s=s;return this;},json(data){result={status:this.s,data};return result;}});return result};
const payload={action:'request',source_url:'https://example.org/catalogue',email:'catalog-test@example.com',consent:true};
assert.deepEqual(await invoke(payload),{status:200,data:{received:true}});
assert.equal(records.length,1);assert.equal(records[0].status,'catalogue');assert.equal(records[0].traite,false);
assert.equal((await invoke(payload)).status,200);assert.equal(records.length,1);
for(const invalid of [{...payload,consent:false},{...payload,email:'bad'},{...payload,source_url:'https://127.0.0.1/'},{...payload,source_url:'https://example.org/?token=private'}])assert.equal((await invoke(invalid)).status,400);
assert.equal((await invoke(payload,{origin:'https://other.example'})).status,403);
assert.equal((await invoke({action:'preview'})).status,401);
assert.equal((await invoke(null,{},'GET')).status,401);
assert.equal(records.length,1);console.log('PASS: intake, deduplication, consent, email, public link, credential rejection, origin, private routes');
