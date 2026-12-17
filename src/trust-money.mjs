// Canonical amounts stay in the original currency. Estimates are for display only.
const west=['Bénin','Burkina Faso',"Côte d'Ivoire",'Mali','Niger','Sénégal','Togo']
const central=['Cameroun','Centrafrique','Congo','Gabon','Tchad']
export const localUnit=country=>west.includes(country)?'XOF':central.includes(country)?'XAF':null
export const units=['EUR','CAD','GBP','USD','CHF','XOF','XAF']
export const labels={EUR:'Euro',CAD:'Dollar canadien',GBP:'Livre sterling',USD:'Dollar américain',CHF:'Franc suisse',XOF:'Franc CFA · Ouest',XAF:'Franc CFA · Centre'}
const currencies={CA:'CAD',GB:'GBP',US:'USD',CH:'CHF',SN:'XOF',BJ:'XOF',BF:'XOF',CI:'XOF',ML:'XOF',NE:'XOF',TG:'XOF',CM:'XAF',CF:'XAF',CG:'XAF',GA:'XAF',TD:'XAF'}
export function preferredUnit(locale){
 try{return currencies[new Intl.Locale(locale).region]||'EUR'}catch{return 'EUR'}
}
export const isCfa=code=>code==='XOF'||code==='XAF'
const factor=unit=>isCfa(unit)?1:100
export function estimate(raw,unit){
 if(typeof raw!=='string'||!units.includes(unit))return null
 const input=raw.trim().replace(',','.')
 if(!/^(?:[0-9]{1,9}|[0-9]{1,3}(?:[ \u00a0\u202f][0-9]{3}){1,2})(?:\.[0-9]{1,2})?$/.test(input))return null
 const [whole,fraction='']=input.replace(/\s/g,'').split('.')
 if(isCfa(unit)&&fraction)return null
 const scale=factor(unit)
 const total=Number(whole)*scale+Number(fraction.padEnd(2,'0'))
 if(total<5)return null
 const fee=Math.round(total/5)
 return {total,fee,net:total-fee,scale}
}
export function parsePrice(price){
 const m=typeof price==='string'&&price.trim().match(/^([0-9., \u00a0\u202f]+)\s+([A-Z]{3})$/)
 const data=m&&estimate(m[1],m[2])
 return data?{...data,unit:m[2]}:null
}
export function formatMoney(minor,unit){
 if(!units.includes(unit)||!Number.isSafeInteger(minor))return '—'
 const digits=isCfa(unit)?0:2
 const n=(minor/factor(unit)).toLocaleString('fr-FR',{minimumFractionDigits:digits,maximumFractionDigits:digits})
 return n+' '+(unit==='EUR'?'€':unit)
}
// European Central Bank, EUR reference rates, 2026-12-16.
// https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml
export const snapshot=Object.freeze({date:'2026-12-16',rates:Object.freeze({USD:1.0704,GBP:0.83885,CHF:0.9326,CAD:1.5461})})
export function validRates(data,now=Date.now()){
 if(!data||typeof data.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(data.date))return false
 const t=Date.parse(data.date+'T00:00:00Z')
 return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===data.date&&t<=now&&
  Math.floor((now-t)/86400000)<=7&&['USD','GBP','CHF','CAD'].every(k=>{
   const n=data.rates?.[k]
   return Number.isFinite(n)&&n>=0.1&&n<10
  })
}
// BCEAO and BEAC maintain separate CFA francs, each at 655.957 per EUR.
// Round only at the destination minor unit, without intermediate rounding.
export function convert(minor,from,to,fx=snapshot){
 if(!units.includes(from)||!units.includes(to)||!Number.isSafeInteger(minor)||minor<0)return null
 if(from===to)return minor
 const ratio=unit=>isCfa(unit)?655.957:unit==='EUR'?1:fx?.rates?.[unit]
 const a=ratio(from), b=ratio(to)
 if(!a||!b)return null
 const x=BigInt(Math.round(a*1e8))*BigInt(factor(from))
 const y=BigInt(Math.round(b*1e8))*BigInt(factor(to))
 const value=Number((BigInt(minor)*y+x/2n)/x)
 return Number.isSafeInteger(value)?value:null
}
