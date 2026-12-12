import { load } from 'cheerio';

const ORIGIN = 'https://aici.ci';
const API = `${ORIGIN}/wp-json/wp/v2/`;
const TAXONOMIES = ['type-offre', 'type-de-bien', 'ville-et-commune', 'nombre-de-pieces', 'etat'];
const MAX_ITEMS = 60;
const MAX_PHOTOS = 20;

export function isAiciSource(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['aici.ci', 'www.aici.ci'].includes(url.hostname)
      && !url.username && !url.password && (!url.port || url.port === '443');
  } catch { return false; }
}

export function canHandleAici(connection) {
  return isAiciSource(typeof connection === 'string' ? connection : connection?.source_url || connection?.url);
}

function text(value) {
  const $ = load(String(value ?? ''));
  $('script,style,noscript').remove();
  $('br').replaceWith('\n');
  $('p,div,li').append('\n');
  return $.root().text().replace(/[\u00a0\u202f]/g, ' ').replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n').trim().slice(0, 12000);
}

function normalized(value) {
  return text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function number(value, suffix = '') {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  let raw = text(value).trim();
  if (suffix) raw = raw.replace(new RegExp(`\\s*(?:${suffix})\\s*$`, 'i'), '');
  if (!/^\d[\d\s.,]*$/.test(raw)) return null;
  raw = raw.replace(/\s/g, '');
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(raw)) raw = raw.replace(/[.,]/g, '');
  else if (/^\d+(?:[.,]\d+)?$/.test(raw)) raw = raw.replace(',', '.');
  else return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= Number.MAX_SAFE_INTEGER ? parsed : null;
}

function id(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function unique(values) { return [...new Set(values.filter(value => value !== null && value !== undefined && value !== ''))]; }
function chunks(values, size) { return Array.from({ length: Math.ceil(values.length / size) }, (_, index) => values.slice(index * size, (index + 1) * size)); }

async function concurrently(values, action) {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(3, values.length) }, async () => {
    while (cursor < values.length) await action(values[cursor++]);
  }));
}

function header(response, name) {
  const value = typeof response.headers?.get === 'function' ? response.headers.get(name) : response.headers?.[name];
  if (value === undefined || value === null || value === '' || !/^\d+$/.test(String(value))) return null;
  return Number(value);
}

function endpoint(path, query) {
  const url = new URL(path, API);
  for (const [key, value] of Object.entries(query || {})) url.searchParams.set(key, String(value));
  return url.href;
}

function mediaIds(record) {
  const gallery = record.acf?.['galerie_d’images'] ?? record.acf?.["galerie_d'images"];
  return unique([
    ...(Array.isArray(gallery) ? gallery.slice(0, MAX_PHOTOS).map(value => id(typeof value === 'object' && value ? value.ID ?? value.id : value)) : []),
    id(record.featured_media),
  ]).slice(0, MAX_PHOTOS);
}

function imageUrl(value) {
  if (!isAiciSource(value)) return null;
  const url = new URL(value);
  // This adapter only emits AICI's published media, never arbitrary URLs supplied in prose.
  return url.pathname.startsWith('/wp-content/uploads/') ? url.href : null;
}

function termNames(record, taxonomy, terms) {
  return unique((Array.isArray(record[taxonomy]) ? record[taxonomy] : []).slice(0, 20)
    .map(value => terms.get(`${taxonomy}:${id(value)}`)?.name).map(value => text(value)));
}

function transactionFor(names) {
  const transactions = unique(names.map(name => {
    const value = normalized(name);
    if (/^(louer|location|a louer)$/.test(value)) return 'location';
    if (/^(acheter|vendre|vente|a vendre|achat)$/.test(value)) return 'vente';
    return null;
  }));
  return transactions.length === 1 ? transactions[0] : null;
}

function natureFor(names) {
  const natures = unique(names.map(name => {
    const value = normalized(name);
    if (/^(villa|maison|duplex|triplex)(?:\s|$)/.test(value)) return 'maison';
    if (/^(appartement|studio|penthouse)(?:\s|$)/.test(value)) return 'appartement';
    if (/agricole|plantation|ferme/.test(value)) return 'agricole';
    if (/^terrain(?:\s|$)/.test(value)) return 'terrain';
    if (/^(local commercial|bureau|bureaux|commerce|magasin|entrepot|hangar)(?:\s|$)/.test(value)) return 'commercial';
    return null;
  }));
  return natures.length === 1 ? natures[0] : null;
}

function priceFor(record, description, title, transaction) {
  const warnings = [], blocking_errors = [];
  const structured = number(record.acf?.prix_en_fcfa, 'f\\s*cfa|cfa|xof');
  const source = normalized(description);
  const amounts = [];
  const pattern = /(?<![\d.,])(\d[\d\s.,]*?)(?:\s*(millions?|milliards?))?\s*(?:f\s*cfa|cfa|xof)\b/g;
  for (const match of source.matchAll(pattern)) {
    let amount = number(match[1]);
    if (amount && match[2]) amount *= match[2].startsWith('milliard') ? 1e9 : 1e6;
    if (amount && Number.isSafeInteger(amount)) amounts.push(amount);
  }
  const candidates = unique([structured, ...amounts]);
  const periods = [];
  for (const match of source.matchAll(/(?:\/|\bpar\s+|\ble\s+|\bla\s+)\s*(mois|nuit|jour|semaine)\b/g)) periods.push(match[1]);
  if (/\b(?:loyer|prix|tarif)\s+mensuel(?:le)?\b/.test(source)) periods.push('mois');
  const uniquePeriods = unique(periods);
  const multiLots = /\b(?:appartements|logements|villas|studios)\b/.test(normalized(title))
    || /\b\d+\s*(?:,|et|ou)\s*\d+(?:\s*(?:,|et|ou)\s*\d+)*\s*pieces?\b/.test(source);
  const perArea = /(?:\/|\bpar\s+|\bau\s+|\ble\s+)\s*(?:m\s*[2²]|metre\s+carre)/.test(source);
  const startingAt = /\ba partir de\s+\d[\d\s.,]*(?:millions?\s*)?(?:f\s*cfa|cfa|xof)\b/.test(source);
  if (multiLots) blocking_errors.push('La fiche regroupe plusieurs biens ou typologies : les lots doivent être précisés.');
  if (candidates.length > 1) blocking_errors.push('Plusieurs prix différents sont indiqués : le prix de ce bien doit être confirmé.');
  if (uniquePeriods.length > 1) blocking_errors.push('Plusieurs périodes de location sont indiquées : les tarifs doivent être distingués.');
  if (perArea) blocking_errors.push('Un prix au m² est indiqué : le prix total doit être confirmé.');
  if (startingAt) blocking_errors.push('Le prix est annoncé « à partir de » : le tarif exact doit être confirmé.');
  let price = candidates.length === 1 ? candidates[0] : null;
  let price_period = transaction === 'location' && uniquePeriods.length === 1 ? uniquePeriods[0] : null;
  if (blocking_errors.length) price = null;
  if (!candidates.length) blocking_errors.push('Le prix en FCFA est absent ou non exploitable.');
  if (transaction === 'location' && !price_period) blocking_errors.push('La périodicité du loyer doit être confirmée.');
  if (price && !structured) warnings.push('Prix repris du texte de l’annonce ; vérifier le montant avant validation.');
  return { price, price_period, warnings, blocking_errors };
}

function normalizeRecord(record, connection, terms, media) {
  const warnings = [], blocking_errors = [];
  const title = text(record.title?.rendered).slice(0, 240);
  const description = text(record.acf?.descriptions || record.content?.rendered);
  const transaction = transactionFor(termNames(record, 'type-offre', terms));
  const nature = natureFor(termNames(record, 'type-de-bien', terms));
  const localities = termNames(record, 'ville-et-commune', terms);
  const fallbackCity = text(connection.city ?? connection.defaults?.city).slice(0, 160);
  const city = localities.length === 1 ? localities[0] : fallbackCity || null;
  const neighborhood = localities.length > 1 ? localities.join(', ') : null;
  if (localities.length > 1) warnings.push('Plusieurs localisations sont classées sur la source : préciser la ville et le quartier.');
  if (!localities.length && fallbackCity) warnings.push('Ville reprise du réglage de la connexion ; elle est absente du classement de la source.');
  if (!city) blocking_errors.push('La ville doit être renseignée ; aucune ville n’est déduite du titre ou du texte.');
  if (!title) blocking_errors.push('Le titre de l’annonce manque.');
  if (!transaction) blocking_errors.push('Le type de transaction est absent ou ambigu.');
  if (!nature) blocking_errors.push('Le type de bien est absent, ambigu ou nécessite une correspondance manuelle.');
  const source_url = isAiciSource(record.link) && new URL(record.link).pathname.startsWith('/biens-immobilier/') ? new URL(record.link).href : null;
  if (!source_url) blocking_errors.push('Le lien public de la fiche source est absent ou invalide.');
  const price = priceFor(record, description, title, transaction);
  warnings.push(...price.warnings); blocking_errors.push(...price.blocking_errors);
  const roomsNames = termNames(record, 'nombre-de-pieces', terms);
  const rooms = roomsNames.length === 1 ? number(roomsNames[0], 'pi[eèé]ces?') : null;
  if (roomsNames.length && rooms === null) warnings.push('Le nombre exact de pièces doit être confirmé.');
  const stateNames = termNames(record, 'etat', terms).map(normalized);
  const explicitlyUnavailable = stateNames.some(value => /^(vendue?|louee?|indisponible|non disponible|retiree?|archivee?)$/.test(value));
  const explicitlyAvailable = stateNames.some(value => /^(disponible|available)$/.test(value));
  const status = explicitlyUnavailable !== explicitlyAvailable ? (explicitlyUnavailable ? 'unavailable' : 'available') : null;
  if (status === null) warnings.push('Disponibilité à confirmer auprès de l’agence ; une page publiée ne confirme pas que le bien est libre.');
  const ids = mediaIds(record);
  const photos = unique(ids.map(value => media.get(value))).slice(0, MAX_PHOTOS);
  if (photos.length < ids.length) warnings.push('Certaines photos sources n’ont pas pu être résolues.');
  if (!photos.length) blocking_errors.push('Aucune photo source exploitable n’a été trouvée.');
  return {
    external_id: `aici:${id(record.id)}`, source_url, title, description, transaction, nature,
    country: 'CI', city, neighborhood, price: price.price, price_period: price.price_period,
    surface: number(record.acf?.surface, 'm\\s*[2²]'), rooms,
    bedrooms: number(record.acf?.chambres), bathrooms: number(record.acf?.salles_de_bain),
    photos, status, warnings: unique(warnings), blocking_errors: unique(blocking_errors),
  };
}

/** Read public AICI data. All network access is delegated to the caller's SSRF-safe fetcher. */
export async function readAiciCatalog(connection, { fetchSource, limit = MAX_ITEMS } = {}) {
  if (!canHandleAici(connection)) throw Error('Cette adresse ne correspond pas au site public AICI Côte d’Ivoire.');
  if (typeof fetchSource !== 'function') throw Error('La lecture sécurisée du catalogue doit être fournie.');
  const config = typeof connection === 'string' ? { source_url: connection } : connection;
  const maximum = Number.isFinite(Number(limit)) ? Math.max(1, Math.min(MAX_ITEMS, Math.floor(Number(limit)))) : MAX_ITEMS;
  const perPage = Math.min(20, maximum);
  const warnings = [], records = [], seen = new Set(), terms = new Map(), media = new Map();
  let complete = false, consistent = true, requests = 0, expectedTotal = null;
  const started = Date.now();
  async function get(path, query) {
    if (++requests > 24 || Date.now() - started > 85000) throw Error('Limite de lecture du catalogue atteinte.');
    const url = endpoint(path, query);
    const response = await fetchSource(url);
    if (response.url && !isAiciSource(response.url)) throw Error('La réponse ne provient pas du domaine AICI.');
    if (response.type && !/\bjson\b/i.test(response.type)) throw Error('La source AICI n’a pas retourné de données JSON.');
    const body = Buffer.isBuffer(response.body) ? response.body : Buffer.from(response.body);
    if (body.length > 2 * 1024 * 1024) throw Error('Réponse AICI trop volumineuse.');
    let data;
    try { data = JSON.parse(body.toString('utf8')); } catch { throw Error('Les données JSON du catalogue AICI ne sont pas lisibles.'); }
    if (!Array.isArray(data)) throw Error('Le catalogue AICI doit fournir une liste publique.');
    return { data, response };
  }
  for (let page = 1; page <= 3 && records.length < maximum; page++) {
    let result;
    try { result = await get('biens-immobilier', { per_page: perPage, page, orderby: 'id', order: 'asc', _embed: 'wp:term' }); }
    catch (error) {
      if (page === 1) throw error;
      warnings.push('Une page du catalogue n’a pas pu être lue ; le résultat est incomplet.');
      consistent = false; break;
    }
    const { data, response } = result;
    const total = header(response, 'x-wp-total');
    if (expectedTotal !== null && total !== null && expectedTotal !== total) consistent = false;
    if (total !== null) expectedTotal = total;
    for (const record of data.slice(0, perPage)) {
      const recordId = id(record?.id);
      if (!recordId || seen.has(recordId) || (record.status && record.status !== 'publish')) { consistent = false; continue; }
      seen.add(recordId); records.push(record);
      if (records.length === maximum) break;
    }
    if (data.length > perPage) consistent = false;
    if (data.length < perPage || (total !== null && records.length >= total)) { complete = true; break; }
  }
  complete = complete && consistent && (expectedTotal === null || expectedTotal === records.length);
  if (!complete) warnings.push('Catalogue partiel : aucune absence ne doit être interprétée comme un retrait de bien.');

  for (const record of records) {
    const embedded = record._embedded?.['wp:term'];
    for (const group of Array.isArray(embedded) ? embedded : []) {
      for (const term of Array.isArray(group) ? group : []) {
        if (TAXONOMIES.includes(term?.taxonomy) && id(term.id)) terms.set(`${term.taxonomy}:${id(term.id)}`, term);
      }
    }
  }
  const termTasks = TAXONOMIES.map(taxonomy => ({
    taxonomy,
    ids: unique(records.flatMap(record => (Array.isArray(record[taxonomy]) ? record[taxonomy] : []).slice(0, 20)).map(id))
      .filter(value => !terms.has(`${taxonomy}:${value}`)),
  })).filter(task => task.ids.length);
  await concurrently(termTasks, async ({ taxonomy, ids }) => {
    try {
      const { data } = await get(taxonomy, { include: ids.slice(0, 100).join(','), per_page: 100, _fields: 'id,name,slug,taxonomy' });
      for (const term of data) if (ids.includes(id(term.id))) terms.set(`${taxonomy}:${id(term.id)}`, term);
      if (ids.length > 100) warnings.push('Certaines catégories dépassent la limite de lecture et restent à préciser.');
    } catch { warnings.push(`Le classement « ${taxonomy} » n’a pas pu être entièrement lu.`); }
  });
  const allMedia = unique(records.flatMap(mediaIds));
  await concurrently(chunks(allMedia, 100), async ids => {
    try {
      const { data } = await get('media', { include: ids.join(','), per_page: 100, _fields: 'id,source_url,mime_type' });
      for (const item of data) {
        const url = imageUrl(item.source_url);
        if (ids.includes(id(item.id)) && url && /^image\/(?:jpeg|png|webp)$/.test(item.mime_type || '')) media.set(id(item.id), url);
      }
    } catch { warnings.push('Une partie des références de photos n’a pas pu être lue.'); }
  });
  return { items: records.map(record => normalizeRecord(record, config, terms, media)), complete, warnings: unique(warnings) };
}
