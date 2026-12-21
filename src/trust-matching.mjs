// Display-only and memory-demo equivalent of the database eligibility rules.
// The server checks its own rows for every connected list and application.
const fold=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/œ/g,'oe')
export const cityKey=value=>fold(value).replace(/[\s\u2010-\u2015’'-]+/g,'')||null
export const skillWords=value=>{
 const phrase=fold(value).replace(/[^\p{L}\p{N}]+/gu,' ').trim()
 return phrase?' '+phrase+' ':null
}
export function skillMatches(needed,service){
 if(needed==null||needed==='')return true
 const phrase=skillWords(needed)
 return Boolean(phrase&&[service.profile?.training,service.details,service.profile?.tools]
  .some(field=>skillWords(field)?.includes(phrase)))
}
export function pilotMatches(mission,service){
 const city=cityKey(mission.city)
 return Boolean(mission.kind==='mission'&&service.kind==='service'&&service.profile&&
  mission.country===service.country&&mission.sector===service.sector&&city&&city===cityKey(service.city)&&skillMatches(mission.required_skill,service))
}
