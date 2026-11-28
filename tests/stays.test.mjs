import test from 'node:test';
import assert from 'node:assert/strict';
import { filterStays, stayLength, STAY_LENGTHS } from '../src/stays.mjs';
import { listingPrice } from '../src/assisted-listings.mjs';

const apt = (id, details, country='Sénégal') => ({id, nature:'appartement', type:'Location', country, price:20000, details});
const rows = [
  apt(1,{rent_period:'nuit'}),
  apt(2,{rent_period:'mois', duree_bail:STAY_LENGTHS.moyenne}),
  apt(3,{rent_period:'semaine', duree_bail:STAY_LENGTHS.mixte},'Cameroun'),
  apt(4,{rent_period:'mois'}), apt(5,{rent_period:'a_confirmer'}),
  apt(6,{rent_period:'nuit', duree_bail:'1 an'}),
  {...apt(7,{rent_period:'jour'}),transaction:'vente'}, {...apt(8,{rent_period:'jour'}),nature:'bureau'},
  apt(9,{duree_bail:'Courte durée'})
];
test('séjours classés par durée déclarée, y compris les anciens tarifs explicites à la nuit',()=>{
  const ids = (country,duration) => filterStays(rows,country,duration).map(p=>p.id);
  assert.deepEqual(ids('Tous',''),[1,2,3,9]);
  assert.deepEqual(ids('Sénégal','courte'),[1,9]);
  assert.deepEqual(ids('Tous','moyenne'),[2,3]);
  assert.deepEqual(ids('Cameroun','courte'),[3]);
  assert.equal(stayLength(rows[3]),'');
  assert.match(listingPrice(rows[0]),/FCFA \/ nuit$/);
});
