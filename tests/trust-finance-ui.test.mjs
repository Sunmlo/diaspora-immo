import test from 'node:test'
import assert from 'node:assert/strict'
import {financeFilters,formatFinance,demoFinanceReport,financeReport,financeCsv,financePanel} from '../src/trust-finance.mjs'
const clock=()=>new Date('2026-12-28T07:00:00Z')
const filters=financeFilters('2026-12-01','2026-12-28')
const demo=f=>financeReport(demoFinanceReport(f,clock),f,false)
test('UTC period, country and currency filters, minor-unit strings, no cross-currency totals',()=>{
 assert.equal(filters.period_end,'2026-12-29T00:00:00.000Z')
 for(const args of [['2026-02-31','2026-03-01'],['2026-12-28','2026-12-27'],['2025-01-01','2026-12-28'],['2026-12-01','2026-12-28','France'],['2026-12-01','2026-12-28','','AUD']])assert.throws(()=>financeFilters(...args))
 assert.equal(formatFinance('900719925474099399','CAD').replace(/\s/g,''),'9007199254740993,99CAD')
 assert.equal(formatFinance('0','XAF'),'0 XAF')
 assert.equal(formatFinance(null,'EUR'),'Non déterminé')
 const report=demo(filters);assert.equal(report.total_count,6)
 const xof=report.totals.find(t=>t.currency==='XOF')
 assert.deepEqual([xof.total_minor,xof.gross_commission_minor,xof.provider_minor,xof.attempted_minor,xof.refunded_minor,xof.split_total_minor,xof.held_total_minor],['45003','9001','36002','67003','10000','25003','20000'])
 assert.equal(report.entries.find(r=>r.state==='failed').total_minor,'0')
 assert.equal(report.entries.find(r=>r.state==='refunded').refunded_minor,'1023')
 assert.equal(demo(financeFilters('2026-12-01','2026-12-28','Cameroun','XAF')).entries.length,1)
 assert.equal(demo(financeFilters('2026-12-01','2026-12-27')).total_count,0)
})
test('Legacy server report fails closed for wrong scope, amounts, filter or settlement; exports only safe page',()=>{
 const raw=demoFinanceReport(filters,clock)
 const {entries,totals}=raw
 const sample=entries.find(r=>r.state==='split')
 const t=totals.find(r=>r.currency===sample.currency)
 const {attempted_minor,refunded_minor,...legacyRow}=sample
 const row={...legacyRow,reference:'=HYPERLINK("https://example.invalid")',owner_id:'private-user'}
 const legacy={...raw,scope:'legacy_mock_receipts',refunds_supported:false,total_count:1,entries:[row],
  totals:[{...t,receipts:1,total_minor:row.total_minor,gross_commission_minor:row.gross_commission_minor,provider_minor:row.provider_minor,split_total_minor:row.total_minor,held_total_minor:'0',disputed_total_minor:'0'}]}
 const projected=financeReport(legacy,filters,true)
 assert.equal(projected.entries[0].owner_id,undefined)
 const csv=financeCsv(projected)
 assert.match(csv,/="'|"'=HYPERLINK/)
 assert.match(csv,/Non couvert/)
 assert.match(csv,/Non déterminé/)
 assert.doesNotMatch(csv,/private-user/)
 for(const patch of [{simulation:false},{real_settlement:true},{scope:'demo_mock_scenarios'},{refunds_supported:true},{processor_cost_minor:0},{page_offset:2},{entries:[{...row,total_minor:'1'}]},{totals:[{...legacy.totals[0],gross_commission_minor:'2'}]}]) assert.throws(()=>financeReport({...legacy,...patch},filters,true))
 assert.throws(()=>financeReport(raw,filters,true))
})
function harness(api=null){
 const node=(tag,text='')=>({tag,textContent:text,children:[],value:'',open:true,
  replaceChildren(){this.children=[]},contains(n){return this===n||this.children.some(c=>c.contains(n))},
  insertBefore(child,before){this.children=this.children.filter(c=>c!==child);this.children.splice(this.children.indexOf(before),0,child)},
  get lastElementChild(){return this.children.at(-1)}})
 const body=node('main'),dialog=node('dialog'),status=node('p'),downloads=[]
 const add=(parent,tag,text)=>{const n=node(tag,text);parent.children.push(n);return n}
 const action=(parent,text,run)=>{const n=add(parent,'button',text);n.run=run;return n}
 const walk=n=>[n,...n.children.flatMap(walk)]
 const button=name=>walk(body).find(n=>n.tag==='button'&&n.textContent===name)
 return {body,dialog,status,downloads,walk:()=>walk(body),button,
  show:financePanel({root:{querySelector:()=>dialog},body,open:()=>body.replaceChildren(),add,action,status,api,back(){},clock,
  download:csv=>downloads.push(csv)}).show}
}
test('Demo panel renders exact amounts, selects filters and exports one page; stale results cleared',async()=>{
 const h=harness();await h.show()
 assert.ok(h.walk().some(n=>n.textContent==='XOF · 3 reçus'))
 await h.button('Exporter cette page · CSV fictif').run()
 assert.equal(h.downloads.length,1)
 const country=h.walk().filter(n=>n.tag==='select')[0]
 country.value='Gabon';country.onchange()
 assert.equal(h.button('Exporter cette page · CSV fictif'),undefined)
 await h.button('Appliquer les filtres').run()
 assert.ok(h.walk().some(n=>n.textContent==='CAD · 1 reçu'))
 assert.equal(h.walk().some(n=>n.textContent==='XOF · 3 reçus'),false)
})
test('Connected panel never falls back to fixtures; denied or stale data cannot display/export',async()=>{
 let resolve
 const h=harness(async(f,rpc)=>{assert.equal(rpc,'finance');return new Promise(r=>resolve=r)})
 let opening=h.show();resolve(demoFinanceReport(filters,clock));await opening
 assert.ok(h.status.textContent.includes('indisponible'))
 assert.equal(h.button('Exporter cette page · CSV fictif'),undefined)
 opening=h.show();h.dialog.open=false;resolve(demoFinanceReport(filters,clock));await opening
 assert.equal(h.downloads.length,0)
 assert.equal(h.button('Exporter cette page · CSV fictif'),undefined)
 const denied=harness(async()=>{throw Error('Vous ne pouvez pas accéder à ce dossier.')})
 await denied.show();assert.match(denied.status.textContent,/ne pouvez pas/)
 assert.equal(denied.button('Exporter cette page · CSV fictif'),undefined)
})
