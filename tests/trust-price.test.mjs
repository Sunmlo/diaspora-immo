import test from 'node:test'
import assert from 'node:assert/strict'
import {estimate} from '../src/trust.mjs'
test('Trust estimates in minor units, never more than the gross price',()=>{
 assert.deepEqual(estimate('100,00','EUR'),{total:10000,fee:2000,net:8000,scale:100})
 for(const currency of ['XAF','XOF']){
  assert.equal(estimate('25000',currency).net,20000)
  assert.equal(estimate('1.10',currency),null)
  for(let n=5;n<500;n++){
   const {total,fee,net}=estimate(String(n),currency)
   assert.equal(net+fee,total)
   assert.equal(fee,Math.round(n/5))
  }
 }
 for(const v of ['','0','-1','1e9','0.001','34,3,2'])assert.equal(estimate(v,'EUR'),null)
 assert.equal(estimate('100','USD'),null)
})
