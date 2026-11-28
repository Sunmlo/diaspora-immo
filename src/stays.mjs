import { propertyNature, propertyTransaction } from './form-fields.mjs';

export const STAY_NATURES = ['maison', 'appartement', 'immeuble', 'hotel'];
export const STAY_PATH = '/sejours';
export const STAY_LENGTHS = { courte: 'Courte durée', moyenne: 'Moyenne durée', mixte: 'Courte et moyenne durée' };
export const RENT_PERIODS = { nuit: 'À la nuit', jour: 'À la journée', semaine: 'À la semaine', mois: 'Au mois', a_confirmer: 'À confirmer' };

export function stayLength(property) {
  if (propertyTransaction(property) !== 'location' || !STAY_NATURES.includes(propertyNature(property))) return '';
  const { duree_bail, rent_period } = property.details || {};
  for (const [key, label] of Object.entries(STAY_LENGTHS)) {
    if (duree_bail === label) return key;
  }
  if (!duree_bail && ['nuit', 'jour', 'semaine'].includes(rent_period)) return 'courte';
  return '';
}

export function filterStays(properties, country, duration) {
  return properties.filter(property => {
    const length = stayLength(property);
    return length && (country === 'Tous' || property.country === country)
      && (!duration || length === duration || length === 'mixte');
  });
}
