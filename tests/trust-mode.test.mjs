import test from 'node:test'
import assert from 'node:assert/strict'
import {trustDemoRoute} from '../src/trust-mode.mjs'
const route=(pathname,hostname='example.vercel.app',mode='production',search='',development=false)=>
 trustDemoRoute({pathname,hostname,mode,search,development})
test('Trust pilot preview is isolated before immobilier effects mount',()=>{
 assert.equal(route('/trust'),'pilot')
 assert.equal(route('/trust/','www.sokile.com'),'pilot')
 assert.equal(route('/trust/prestataire'),'provider')
 assert.equal(route('/trust/prestataire/','localhost','development','',true),'provider')
 assert.equal(route('/trust/prestataire','localhost','trust-test','',true),null)
 assert.equal(route('/trust','localhost','trust-test','',true),null)
 assert.equal(route('/trust','localhost','trust-test','?demo=1',true),'pilot')
 assert.equal(route('/trust/prestataire','www.sokile.com','production','?demo=1'),'provider')
 // Existing dedicated public registration and unrelated immobilier routes not changed.
 assert.equal(route('/trust/prestataire','www.sokile.com'),null)
 assert.equal(route('/'),null)
 assert.equal(route('/annonce/123'),null)
})
