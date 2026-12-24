import test from 'node:test'
import assert from 'node:assert/strict'
import {paymentSimulation,mockPaymentAdapter,splitMinor} from '../src/trust-psp-simulation.mjs'
const clock=()=>new Date('2026-12-24T08:00:00Z')
const pay=()=>paymentSimulation({clock})
test('all seven currencies, exact 20% in minor units, no real amounts or provider SDK',()=>{
 for(const unit of ['EUR','USD','CAD','GBP','CHF','XAF','XOF']){
  const p=pay(),total=25003
  const a=p.start('mission-1',{total,unit,method:unit==='XAF'||unit==='XOF'?'orange_money':'card'})
  assert.equal(a.simulation,true);assert.equal(a.state,'pending')
  assert.equal(a.commissionGross,0);assert.equal(a.processorCost,null)
  const b=p.collect('mission-1')
  assert.deepEqual([b.commissionGross,b.providerShare,b.retained],[5001,20002,total])
  assert.equal(b.platformNet,null)
  assert.deepEqual(p.collect('mission-1'),b)
  assert.equal(p.release('mission-1',{validated:true}).payout,'split')
 }
 assert.deepEqual(splitMinor(99999999999),{total:99999999999,fee:20000000000,net:79999999999})
 assert.deepEqual(splitMinor(1023,2000),{total:1023,fee:205,net:818})
})
test('all four Mobile Money brands are fictional and require local CFA; invalid intent fails closed',()=>{
 for(const method of ['orange_money','wave','mtn','moov']){
  const p=pay();assert.equal(p.start('x',{total:5000,unit:'XOF',method}).method,method)
  assert.throws(()=>p.start('y',{total:5000,unit:'EUR',method}))
 }
 for(const fields of [{total:4,unit:'EUR'},{total:10.1,unit:'XAF'},{total:NaN,unit:'USD'},{total:10,unit:'AUD'},{total:10,unit:'EUR',method:'unknown'}])
  assert.throws(()=>pay().start('x',fields))
 assert.throws(()=>paymentSimulation({adapter:{simulation:false,collect(){throw Error('must not call')}}}))
})
test('idempotent event replay and intent; mismatched data and contradictory result rejected',()=>{
 const p=pay(),intent=p.start('a',{total:1002,unit:'GBP'})
 assert.deepEqual(p.start('a',{total:1002,unit:'GBP'}),intent)
 assert.throws(()=>p.start('a',{total:1003,unit:'GBP'}))
 const event=mockPaymentAdapter().collect(intent)
 for(const diff of [{unit:'CAD'},{total:1003},{reference:'bad'},{method:'wave'}])
  assert.throws(()=>p.acceptEvent('a',{...event,...diff}))
 assert.equal(p.view('a').state,'pending')
 const captured=p.acceptEvent('a',event)
 assert.deepEqual(p.acceptEvent('a',event),captured)
 assert.throws(()=>p.acceptEvent('a',{...event,outcome:'failed'}))
 assert.throws(()=>p.acceptEvent('a',{...event,id:'another',outcome:'failed'}))
 assert.deepEqual(p.acceptEvent('a',{...event,id:'second-equivalent'}),captured)
 const other=p.start('b',{total:1002,unit:'GBP'})
 assert.throws(()=>p.acceptEvent('b',{...event,reference:other.reference}))
})
test('failure does not allocate money, release needs validation and is blocked by a dispute',()=>{
 const p=pay();p.start('a',{total:1000,unit:'XAF'})
 const failed=p.collect('a','failed')
 assert.equal(failed.state,'failed');assert.equal(failed.retained,0)
 assert.throws(()=>p.release('a',{validated:true}))
 assert.throws(()=>p.refund('a',{id:'f',amount:3,unit:'XAF'}))
 p.start('b',{total:1000,unit:'XAF'})
 assert.throws(()=>p.release('b',{validated:true}))
 p.collect('b');assert.throws(()=>p.release('b'))
 p.hold('b',true);assert.throws(()=>p.release('b',{validated:true}))
 p.hold('b',false);assert.equal(p.release('b',{validated:true}).payout,'split')
 assert.equal(p.hold('b',true).payout,'held')
})
test('partial and full refunds preserve the exact balance, with duplicate and conflicting refunds checked',()=>{
 const p=pay();p.start('a',{total:1003,unit:'CAD'});p.collect('a')
 let c=0
 for(const [id,amount] of [['one',1],['two',2],['three',1000]]){
  c+=amount
  const r=p.refund('a',{id,amount,unit:'CAD'})
  assert.equal(r.refunded,c)
  assert.equal(r.retained+r.refunded,r.total)
  assert.equal(r.commissionGross+r.providerShare,r.retained)
  assert.equal(r.commissionGross,splitMinor(r.retained).fee)
  assert.deepEqual(p.refund('a',{id,amount,unit:'CAD'}),r)
  assert.throws(()=>p.refund('a',{id,amount:amount+1,unit:'CAD'}))
 }
 assert.equal(p.view('a').retained,0)
 assert.throws(()=>p.release('a',{validated:true}))
 assert.throws(()=>p.refund('a',{id:'excess',amount:1,unit:'CAD'}))
 assert.throws(()=>p.refund('a',{id:'bad-unit',amount:1,unit:'USD'}))
})
test('mock adapter injection stays local; configured rate is snapshotted without affecting default',()=>{
 let called=0
 const p=paymentSimulation({clock,commissionBps:1500,adapter:{simulation:true,collect(i,o){called++;return mockPaymentAdapter().collect(i,o)}}})
 p.start('a',{total:101,unit:'CHF'})
 assert.equal(p.collect('a').commissionGross,15);p.collect('a')
 assert.equal(called,1)
 assert.equal(pay().start('b',{total:101,unit:'CHF'}).fee,20)
})

test('existing in-memory payment screen selects mock Mobile Money, keeps the receipt, and pauses split',async()=>{
 const {payments}=await import('../src/trust-payments.mjs')
 const node=(tag,text='')=>({tag,text,children:[],textContent:text,replaceChildren(){this.children=[]},contains(n){return this.children.includes(n)}})
 const body=node('main'),root={querySelector:n=>n==='dialog'?dialog:n==='.tag'?tag:title}
 const dialog={open:true,scrollTop:0},tag=node('span'),title=node('h1'),status=node('p')
 const add=(parent,tag,text)=>{const n=node(tag,text);parent.children.push(n);return n}
 const action=(parent,text,fn)=>{const n=add(parent,'button',text);n.run=fn;return n}
 const walk=n=>[n,...n.children.flatMap(walk)]
 const button=t=>walk(body).find(n=>n.tag==='button'&&n.text===t)
 let paused=false
 const ui=payments({root,body,open(){body.replaceChildren()},add,action,status,api:null,back(){},
  money:{selector(){},quote(){}},isOpen:()=>paused,acceptedQuote:()=>({unit:'XOF',total:25003,fee:5001,net:20002})})
 const job={id:'j',kind:'mission',city:'Dakar',sector:'Agriculture',country:'Sénégal'}
 const svc={id:'s',kind:'service',phase:'assigned',profile:{alias:'Exemple'}}
 await ui.manage(job,svc,false)
 await button('Simuler le règlement').run()
 const select=walk(body).find(n=>n.name==='demo-payment-method')
 assert.equal(select.children.length,5)
 select.value='wave'
 await button('Confirmer sans payer').run()
 assert.ok(walk(body).some(n=>n.text==='Wave (simulation)'))
 assert.ok(walk(body).some(n=>n.text==='Réf. ESSAI-0001'))
 svc.phase='done'
 paused=true
 await ui.manage(job,svc,false)
 assert.ok(walk(body).some(n=>n.text==='Simulation suspendue pendant le litige.'))
 assert.ok(!walk(body).some(n=>n.text==='Répartition simulée après validation'))
 paused=false
 await ui.manage(job,svc,false)
 assert.ok(walk(body).some(n=>n.text==='Répartition simulée après validation'))
 assert.ok(walk(body).some(n=>n.text==='Réf. ESSAI-0001'))
})
