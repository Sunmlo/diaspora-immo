// Read-only preflight of a checked-out snapshot. No HTTP, credentials or deploy.
// This intentionally does NOT prove runtime behavior, auth or readiness to merge.
import {readFileSync, existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const providerPath='/trust/prestataire'
const clientPaths=['/trust','/trust/','/trust/client','/trust/client/']
const clientDestination=providerPath+'?demande=1'
export function inspectIntegration({config,app,provider,providerRoute,catalogPresent,demoMode}){
 const redirects=config.redirects||[],rewrites=config.rewrites||[]
 const exactClientRule=path=>{
  const rules=redirects.filter(r=>r.source===path)
  return rules.length===1 && rules[0].destination===clientDestination &&
   rules[0].permanent===false && !rules[0].has && !rules[0].missing
 }
 const checks=[
  {id:'client',ok:clientPaths.slice(0,2).every(exactClientRule)},
  {id:'client-dm',ok:clientPaths.slice(2).every(exactClientRule)},
  {id:'provider',ok:[providerPath,providerPath+'/'].every(path=>
    rewrites.some(r=>r.source===path&&r.destination==='/trust/prestataire/index.html')&&
    !redirects.some(r=>r.source===path)) &&
    providerRoute.includes("get('demande')==='1'") && provider.includes('TrustClient')},
  {id:'catalogue',ok:catalogPresent&&app.includes('CatalogQuickEntry')&&
    /get\(["']connexion["']\)\s*===\s*["']rapide["']/.test(app)},
  // Presence of a demo router in the public application is deliberately a
  // review blocker, not proof of exposure: use a distinct protected origin.
  {id:'demo-separation',ok:!demoMode&&!/\bTrustPilot\b|\btrustDemoRoute\b/.test(app)}
 ]
 return {checks,staticPass:checks.every(c=>c.ok),
  runtimeRequired:['client-form','client-dm-utm','provider-form','catalogue-express',
   'finance-anonymous-denied','finance-unprivileged-denied',
   'finance-role-receipts-only','finance-role-movements-only','no-public-fixtures'],
  readyToMerge:false}
}
export function inspectSnapshot(root){
 const read=name=>existsSync(resolve(root,name))?readFileSync(resolve(root,name),'utf8'):''
 return inspectIntegration({
  config:JSON.parse(read('vercel.json')),app:read('src/App.jsx'),
  provider:read('src/TrustProvider.jsx'),providerRoute:read('src/TrustProviderRoute.jsx'),
  catalogPresent:existsSync(resolve(root,'src/catalog-quick-entry.jsx')),
  demoMode:existsSync(resolve(root,'src/trust-mode.mjs'))
 })
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 if(!process.argv[2]){console.error('Usage: node scripts/trust-integration-preflight.mjs <snapshot>');process.exitCode=2}
 else{
  const result=inspectSnapshot(resolve(process.argv[2]))
  console.log(JSON.stringify(result,null,2))
  if(!result.staticPass)process.exitCode=1
 }
}
