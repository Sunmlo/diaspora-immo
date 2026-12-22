import test from 'node:test'
import assert from 'node:assert/strict'
import {phonePreview} from '../src/trust-phone-preview.mjs'

test('Permission, install, refusal, cancellation and reset are local only',()=>{
 const p=phonePreview()
 assert.equal(p.state().support,'supported')
 assert.throws(()=>p.enable(),/Autorisation/)
 p.device('ios')
 assert.equal(p.state().support,'ios-install')
 assert.throws(()=>p.permission('granted'))
 p.install()
 assert.equal(p.state().support,'supported')
 p.permission('denied')
 assert.equal(p.state().support,'denied')
 assert.throws(()=>p.enable())
 p.permission('default')
 p.permission('granted')
 p.enable();p.enable()
 assert.equal(p.state().subscribed,true)
 p.device('unsupported')
 assert.equal(p.state().support,'unsupported')
 assert.equal(p.state().permission,'default')
 assert.equal(p.state().subscribed,false)
 assert.throws(()=>p.permission('granted'))
 assert.throws(()=>p.device('other'))
})

test('Only fresh compatible opportunities display generic content, no details nor persisted state',()=>{
 const p=phonePreview()
 const event={category:'opportunity',read:false,compatible:true,city:'Dakar',name:'PRIVATE',budget:'40000'}
 assert.equal(p.receive(event),false)
 p.permission('granted');p.enable()
 for(const e of [{...event,category:'message'},{...event,read:true},{...event,compatible:false}]){
  assert.equal(p.receive(e),false);assert.equal(p.state().notification,null)
 }
 assert.equal(p.receive(event),true)
 assert.deepEqual(Object.keys(p.state().notification).sort(),['body','title'])
 assert.doesNotMatch(JSON.stringify(p.state().notification),/PRIVATE|Dakar|40000/)
 p.dismiss();assert.equal(p.state().notification,null)
 p.receive(event);p.disable();assert.equal(p.state().notification,null);assert.equal(p.receive(event),false)
 p.enable();p.receive(event);p.permission('denied')
 assert.equal(p.state().notification,null);assert.equal(p.state().subscribed,false)
 assert.equal(phonePreview().state().permission,'default')
})
