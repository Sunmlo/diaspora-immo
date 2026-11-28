import { useEffect, useState } from 'react';
import { CountryFilter } from './country-filter.jsx';
import { SOKILE_WHATSAPP_URL } from './contact.mjs';
import { STAY_LENGTHS, filterStays } from './stays.mjs';
import './stays.css';

export function StayListings({ properties, countries, loading, error, onPublish, renderCard }) {
  const query = new URLSearchParams(window.location.search);
  const [country, setCountry] = useState(() => countries.some(c => c.name === query.get('pays')) ? query.get('pays') : 'Tous');
  const [duration, setDuration] = useState(() => ['courte', 'moyenne'].includes(query.get('duree')) ? query.get('duree') : '');
  const listings = filterStays(properties, country, duration);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (country === 'Tous') url.searchParams.delete('pays'); else url.searchParams.set('pays', country);
    if (duration) url.searchParams.set('duree', duration); else url.searchParams.delete('duree');
    window.history.replaceState(window.history.state, '', url);
  }, [country, duration]);

  const request = 'Bonjour Sokilé, je cherche une location de ' + (STAY_LENGTHS[duration]?.toLowerCase() || 'courte ou moyenne durée')
    + (country === 'Tous' ? '' : ' (' + country + ')') + '.\nVille : \nArrivée : \nDépart : \nBudget en FCFA : ';
  return <section className="stay-list">
    <a className="stay-back" href="/?tab=biens">Tous les biens</a>
    <header className="stay-heading">
      <div><h1>Locations de courte et moyenne durée</h1><p>Un logement pour quelques nuits, plusieurs semaines ou quelques mois en Afrique de l’Ouest et centrale.</p></div>
      <button className="stay-publish" type="button" onClick={() => onPublish(duration, country)}>Publier une location</button>
    </header>
    <div className="stay-filters">
      <CountryFilter id="stay-country" countries={countries} value={country} onChange={setCountry}/>
      <div className="sok-country-filter"><label htmlFor="stay-length">Durée du séjour</label>
        <select id="stay-length" value={duration} onChange={e => setDuration(e.target.value)}>
          <option value="">Toutes les durées</option><option value="courte">Courte durée</option><option value="moyenne">Moyenne durée</option>
        </select>
      </div>
    </div>
    {loading ? <p role="status">Chargement des annonces…</p>
      : error ? <p role="alert">Les annonces n’ont pas pu être chargées. <a href={window.location.href}>Réessayer</a></p>
      : <><p role="status" className="stay-count">{listings.length ? listings.length + (listings.length > 1 ? ' annonces' : ' annonce') : 'Aucune annonce pour cette sélection.'}</p>
        <div className="sok-grid">{listings.map(renderCard)}</div></>}
    <aside className="stay-request"><div><h2>Vous avez déjà vos dates ?</h2><p>Précisez votre ville, vos dates et votre budget à Sokilé.</p></div>
      <a className="stay-link" href={SOKILE_WHATSAPP_URL + '?text=' + encodeURIComponent(request)} target="_blank" rel="noopener noreferrer">Décrire mon séjour sur WhatsApp</a>
    </aside>
  </section>;
}
