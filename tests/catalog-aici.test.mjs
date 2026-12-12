import test from 'node:test';
import assert from 'node:assert/strict';
import { isAiciSource, readAiciCatalog } from '../server/catalog-aici.mjs';

// Synthetic records exercise the source's shape without storing agency listing copy or photos.
const term = (taxonomy, termId, name) => ({ id: termId, taxonomy, name });
const saleFixture = () => ({
  id: 501, status: 'publish', link: 'https://aici.ci/biens-immobilier/exemple-vente/',
  title: { rendered: 'Maison de démonstration' }, content: { rendered: '<p>Un seul bien de test.</p>' },
  acf: { prix_en_fcfa: '90 000 000', chambres: 3, salles_de_bain: 2, surface: '210m²', 'galerie_d’images': [701, 702] },
  featured_media: 701, 'type-offre': [1], 'type-de-bien': [2], 'ville-et-commune': [3], 'nombre-de-pieces': [4], etat: [],
  _embedded: { 'wp:term': [[term('type-offre', 1, 'Vendre')], [term('type-de-bien', 2, 'Villa')],
    [term('ville-et-commune', 3, 'Ville Exemple')], [term('nombre-de-pieces', 4, '4 pièces')]] },
});
const groupedRentalFixture = () => ({
  id: 502, status: 'publish', link: 'https://aici.ci/biens-immobilier/exemple-locations/',
  title: { rendered: 'Appartements de démonstration' },
  content: { rendered: '<p>Deux offres : 420 000 FCFA/mois ou 25 000 FCFA/nuit.</p>' },
  acf: { prix_en_fcfa: '', surface: '', chambres: '', salles_de_bain: '', 'galerie_d’images': [703] },
  featured_media: 703, 'type-offre': [5], 'type-de-bien': [6], 'ville-et-commune': [], 'nombre-de-pieces': [7], etat: [],
  _embedded: { 'wp:term': [[term('type-offre', 5, 'Louer')], [term('type-de-bien', 6, 'Appartement')],
    [term('nombre-de-pieces', 7, '4 pièces et plus')]] },
});

function source(records, { total = records.length, missingMedia = false, fallbackTerms = [] } = {}) {
  const calls = [];
  return {
    calls,
    fetchSource: async value => {
      const url = new URL(value); calls.push(url);
      assert.equal(url.origin, 'https://aici.ci');
      assert.ok(url.pathname.startsWith('/wp-json/wp/v2/'));
      let data;
      const headers = {};
      if (url.pathname.endsWith('/biens-immobilier')) {
        const size = Number(url.searchParams.get('per_page')), page = Number(url.searchParams.get('page'));
        data = records.slice((page - 1) * size, page * size); headers['x-wp-total'] = String(total);
      } else if (url.pathname.endsWith('/media')) {
        data = missingMedia ? [] : url.searchParams.get('include').split(',').map(value => ({
          id: Number(value), source_url: `https://aici.ci/wp-content/uploads/2026/test-${value}.jpg`, mime_type: 'image/jpeg',
        }));
      } else data = fallbackTerms.filter(item => url.pathname.endsWith('/' + item.taxonomy));
      return { body: Buffer.from(JSON.stringify(data)), type: 'application/json', url: value, headers };
    },
  };
}

test('AICI source recognition excludes foreign hosts, credentials and insecure URLs', () => {
  assert.equal(isAiciSource('https://aici.ci/recherche/'), true);
  assert.equal(isAiciSource('https://www.aici.ci/'), true);
  for (const url of ['https://aici.ci.attacker.example/', 'http://aici.ci/', 'https://user:pass@aici.ci/', 'https://aici.ci:444/']) {
    assert.equal(isAiciSource(url), false);
  }
});

test('structured sale retains stable identity, exact values and real media references without inventing availability', async () => {
  const fake = source([saleFixture()]);
  const result = await readAiciCatalog({ source_url: 'https://aici.ci/', country: 'SN', city: 'Default City' }, fake);
  const item = result.items[0];
  assert.equal(result.complete, true);
  assert.equal(item.external_id, 'aici:501');
  assert.equal(item.country, 'CI');
  assert.equal(item.city, 'Ville Exemple');
  assert.equal(item.transaction, 'vente');
  assert.equal(item.nature, 'maison');
  assert.equal(item.price, 90000000);
  assert.equal(item.price_period, null);
  assert.equal(item.surface, 210);
  assert.equal(item.rooms, 4);
  assert.equal(item.bedrooms, 3);
  assert.equal(item.bathrooms, 2);
  assert.equal(item.status, null);
  assert.equal(item.photos.length, 2);
  assert.deepEqual(item.blocking_errors, []);
  assert.ok(item.warnings.some(value => /Disponibilité/.test(value)));
  assert.equal(fake.calls.length, 2, 'metadata only: catalogue and media JSON, no image download');
});

test('grouped offers with monthly and nightly prices require review and retain empty fields as null', async () => {
  const fake = source([groupedRentalFixture()]);
  const { items } = await readAiciCatalog({ source_url: 'https://aici.ci/recherche/', city: 'Ville choisie' }, fake);
  const item = items[0];
  assert.equal(item.price, null);
  assert.equal(item.price_period, null);
  assert.equal(item.rooms, null, 'a lower bound is not an exact room count');
  assert.equal(item.surface, null);
  assert.equal(item.city, 'Ville choisie');
  assert.equal(item.status, null);
  for (const expression of [/plusieurs biens/, /Plusieurs prix/, /Plusieurs périodes/]) {
    assert.ok(item.blocking_errors.some(value => expression.test(value)));
  }
});

test('a single text price is usable only with its explicit period; location is never guessed from prose', async () => {
  const record = groupedRentalFixture();
  record.title.rendered = 'Appartement à Ville Mentionnée';
  record.content.rendered = '<p>Loyer : 420 000 FCFA / mois. <script>ignore()</script></p>';
  record['nombre-de-pieces'] = [];
  const { items } = await readAiciCatalog({ source_url: 'https://aici.ci/' }, source([record]));
  assert.equal(items[0].price, 420000);
  assert.equal(items[0].price_period, 'mois');
  assert.equal(items[0].city, null);
  assert.equal(items[0].description.includes('ignore'), false);
  assert.ok(items[0].blocking_errors.some(value => /ville/.test(value)));
  record.content.rendered = '<p>Loyer : 420 000 FCFA.</p>';
  const second = await readAiciCatalog({ source_url: 'https://aici.ci/' }, source([record]));
  assert.equal(second.items[0].price, 420000);
  assert.equal(second.items[0].price_period, null);
  assert.ok(second.items[0].blocking_errors.some(value => /périodicité/.test(value)));
});

test('taxonomies are fetched from the fixed API when not embedded; only explicit unavailable states are retained', async () => {
  const record = saleFixture();
  const fallbackTerms = record._embedded['wp:term'].flat();
  delete record._embedded;
  record.etat = [8];
  fallbackTerms.push(term('etat', 8, 'Vendu'));
  const fake = source([record], { fallbackTerms });
  const { items } = await readAiciCatalog({ source_url: 'https://aici.ci/' }, fake);
  assert.equal(items[0].city, 'Ville Exemple');
  assert.equal(items[0].transaction, 'vente');
  assert.equal(items[0].status, 'unavailable');
  assert.ok(fake.calls.every(value => !value.href.includes('wp-admin')));
});

test('bounded imports report incomplete catalogues and never treat absence as withdrawal', async () => {
  const fake = source([saleFixture(), groupedRentalFixture()], { total: 25 });
  const result = await readAiciCatalog({ source_url: 'https://aici.ci/' }, { ...fake, limit: 1 });
  assert.equal(result.items.length, 1);
  assert.equal(result.complete, false);
  assert.ok(result.warnings.some(value => /aucune absence/.test(value)));
  assert.equal(fake.calls.filter(value => value.pathname.endsWith('/biens-immobilier')).length, 1);
});

test('missing media and zero prices remain review errors instead of fabricated images or free offers', async () => {
  const record = saleFixture(); record.acf.prix_en_fcfa = 0;
  const { items } = await readAiciCatalog({ source_url: 'https://aici.ci/' }, source([record], { missingMedia: true }));
  assert.equal(items[0].price, null);
  assert.deepEqual(items[0].photos, []);
  assert.ok(items[0].blocking_errors.some(value => /prix/.test(value)));
  assert.ok(items[0].blocking_errors.some(value => /photo/.test(value)));
});

test('foreign source and non-catalogue responses are rejected before use', async () => {
  let called = false;
  await assert.rejects(() => readAiciCatalog({ source_url: 'https://example.com' }, { fetchSource: async () => { called = true; } }), /AICI/);
  assert.equal(called, false);
  await assert.rejects(() => readAiciCatalog({ source_url: 'https://aici.ci' }, {
    fetchSource: async () => ({ body: Buffer.from('{"error":"restricted"}'), type: 'application/json' }),
  }), /liste publique/);
});
