import test from 'node:test'
import assert from 'node:assert/strict'
import {inspectIntegration,inspectSnapshot} from '../scripts/trust-integration-preflight.mjs'
const canonical=()=>({
 config:{redirects:['/trust','/trust/','/trust/client','/trust/client/'].map(source=>({
 source,destination:'/trust/prestataire?demande=1',permanent:false})),
 rewrites:['/trust/prestataire','/trust/prestataire/'].map(source=>({
 source,destination:'/trust/prestataire/index.html'}))},
 app:'<CatalogQuickEntry initialOpen={new URLSearchParams(location.search).get("connexion")==="rapide"}/>',
 provider:'import {TrustClient} from "./TrustClient.jsx"',
 providerRoute:"const clientMode=new URLSearchParams(location.search).get('demande')==='1'",
 catalogPresent:true,demoMode:false
})
test('public contract static checks are necessary, never authorization or runtime proof',()=>{
 const result=inspectIntegration(canonical())
 assert.equal(result.staticPass,true)
 assert.equal(result.readyToMerge,false)
 assert.ok(result.runtimeRequired.includes('client-dm-utm'))
 assert.ok(result.runtimeRequired.includes('finance-anonymous-denied'))
 assert.ok(result.runtimeRequired.includes('no-public-fixtures'))
})
test('blocks lost, ambiguous, conditional or permanent client alias and provider collisions',()=>{
 for(const patch of [
  c=>c.config.redirects.splice(2,1),
  c=>c.config.redirects[0].destination='/trust/prestataire',
  c=>c.config.redirects[1].permanent=true,
  c=>c.config.redirects[1].has=[{type:'host',value:'preview.example'}],
  c=>c.config.redirects.push({...c.config.redirects[0]}),
  c=>c.config.redirects.push({source:'/trust/prestataire',destination:'/trust'}),
  c=>c.config.rewrites.pop(),
  c=>c.providerRoute=''
 ]){const c=canonical();patch(c);assert.equal(inspectIntegration(c).staticPass,false)}
})
test('blocks missing express catalogue or demo mounted by public app',()=>{
 for(const patch of [c=>c.catalogPresent=false,c=>c.app='',c=>c.demoMode=true,
  c=>c.app+='\nimport {TrustPilot} from "./TrustPilot.jsx"']){
  const c=canonical();patch(c);assert.equal(inspectIntegration(c).staticPass,false)
 }
})
test('current pilot snapshot is not a public integration candidate',()=>{
 const result=inspectSnapshot(new URL('..',import.meta.url).pathname)
 assert.equal(result.staticPass,false)
 assert.equal(result.checks.find(c=>c.id==='demo-separation').ok,false)
})
