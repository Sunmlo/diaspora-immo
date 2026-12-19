'use strict'

const {load} = require('cheerio/slim')
const DAILY = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml'
const UNITS = ['CAD', 'GBP', 'USD', 'CHF']
const MAX_BYTES = 64 * 1024
const DAY = 86_400_000

async function dailyXML() {
  const response = await fetch(DAILY, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(4500),
    headers: {Accept: 'application/xml, text/xml'}
  })
  if (response.status !== 200 || !response.body ||
      Number(response.headers.get('content-length')) > MAX_BYTES) {
    await response.body?.cancel()
    throw Error('ECB response unavailable')
  }
  // Also bound the decoded bytes for compressed or chunked responses.
  let size = 0
  const parts = []
  for await (const part of response.body) {
    size += part.byteLength
    if (size > MAX_BYTES) throw Error('ECB payload too large')
    parts.push(part)
  }
  return new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(parts))
}

function readRates(xml) {
  if (/<!/u.test(xml) || !/<\/Cube>\s*<\/Cube>\s*<\/gesmes:Envelope>\s*$/u.test(xml))
    throw Error('Unexpected XML')
  const $ = load(xml,{xml:true})
  const envelope = $.root().children()
  const group = envelope.children('Cube')
  const daily = group.children('Cube')
  if (envelope.length !== 1 || envelope[0].name !== 'gesmes:Envelope' ||
      group.length !== 1 || daily.length !== 1) throw Error('Unexpected ECB format')

  const date = daily.attr('time')
  const stamp = Date.parse(date+'T00:00:00Z')
  const today = Math.floor(Date.now()/DAY)*DAY
  // Allow the previous working day over weekends and TARGET holidays.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(stamp) ||
      new Date(stamp).toISOString().slice(0,10) !== date ||
      stamp > today || stamp < today - 7*DAY) throw Error('Invalid ECB date')

  const rates = {}
  for (const code of UNITS) {
    const row = daily.children('Cube[currency="'+code+'"]')
    const value = row.attr('rate')
    // Decimal units per euro. Reject implausible decimal shifts on these four pairs.
    if (row.length !== 1 || row.children().length || !/^\d{1,2}(?:\.\d{1,8})?$/.test(value) ||
        Number(value) < 0.1 || Number(value) > 10) throw Error('Invalid ECB rate')
    rates[code] = Number(value)
  }
  return {date,rates}
}

module.exports = async function trustRates(req,res) {
  res.setHeader('Cache-Control','no-store')
  if (req.method !== 'GET') {
    res.setHeader('Allow','GET')
    return res.status(405).json({error:'method_not_allowed'})
  }
  let data
  try {
    data = readRates(await dailyXML())
  } catch {
    return res.status(503).json({error:'rates_unavailable'})
  }
  res.setHeader('Cache-Control','public, max-age=0, s-maxage=7200')
  return res.status(200).json(data)
}
