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
 assert.equal(estimate('100','JPY'),null)
})
import {localUnit,parsePrice,formatMoney,preferredUnit,convert,validRates,snapshot} from '../src/trust-money.mjs'
test('Local currency and viewer preference are independent',()=>{
 for(const c of ['Bénin','Burkina Faso',"Côte d'Ivoire",'Mali','Niger','Sénégal','Togo'])assert.equal(localUnit(c),'XOF')
 for(const c of ['Cameroun','Gabon','Congo','Tchad','Centrafrique'])assert.equal(localUnit(c),'XAF')
 assert.equal(localUnit('Canada'),null)
 for(const [locale,unit] of Object.entries({'fr-CA':'CAD','en-CA':'CAD','en-GB':'GBP','en-US':'USD','fr-CH':'CHF','fr-FR':'EUR','fr-SN':'XOF','fr-CM':'XAF',fr:'EUR'}))assert.equal(preferredUnit(locale),unit)
})
test('Rates are indicative. Original minor units stay exact in all seven currencies',()=>{
 assert.equal(convert(10000,'EUR','XOF'),65596)
 assert.equal(convert(10000,'EUR','XAF'),65596)
 assert.equal(convert(10000,'EUR','CAD'),15461)
 assert.equal(convert(25000,'XOF','CAD'),5893)
 assert.equal(convert(25000,'XOF','GBP'),3197)
 assert.equal(convert(25000,'XOF','XAF'),25000)
 assert.equal(convert(50,'USD','JPY'),null)
 for(const currency of ['EUR','GBP','USD','CAD','CHF']){
  const amount=estimate('25 000,15',currency)
  assert.equal(amount.total,2500015)
  assert.equal(amount.net+amount.fee,amount.total)
  assert.equal(convert(amount.total,currency,currency),amount.total)
  assert.equal(estimate('0,05',currency).total,5)
  assert.equal(estimate('0,04',currency),null)
  assert.ok(formatMoney(125,currency).includes('1,25'))
 }
 for(const v of ['25 00','1 2','0,000','-1','1,1.2','99  500','1.000,00'])assert.equal(estimate(v,'CAD'),null)
 assert.equal(parsePrice('25 000 XOF').total,25000)
 assert.equal(parsePrice('50.15 CAD').total,5015)
 assert.equal(parsePrice('12.7 XAF'),null)
})
test('Ignore malformed, future and outdated FX sets',()=>{
 const now=Date.parse('2026-12-17T06:00:00Z')
 assert.ok(validRates(snapshot,now))
 for(const wrong of [{date:'2026-12-18'},{date:'2026-11-30'},{date:'2026-13-34'},{rates:{}},{rates:{...snapshot.rates,CAD:0}}]){
  assert.equal(validRates({...snapshot,...wrong},now),false)
 }
})
