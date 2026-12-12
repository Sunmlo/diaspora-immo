import {useEffect,useRef,useState} from 'react';
import './catalog-sync.css';

const money=value=>value==null?'Prix à confirmer':`${new Intl.NumberFormat('fr-FR').format(value)} FCFA`;
const when=value=>value?new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeStyle:'short'}).format(new Date(value)):'Pas encore effectuée';
const stateLabel={draft:'À préparer',active:'Connexion active',paused:'En pause'};
const empty=(user,countries)=>({name:'',source_url:'',format:'website',country:countries.includes(user.country)?user.country:'',city:'',agency_name:user.agency||'',contact_name:user.name||'',contact_email:user.email||'',contact_phone:user.phone||'',consent:false});

export function CatalogSync({user,apiKey,countries,onClose,onSaved}){
  const dialog=useRef(null),lock=useRef(false);
  const [connections,setConnections]=useState([]),[runs,setRuns]=useState([]),[form,setForm]=useState(()=>empty(user,countries)),[selectedId,setSelectedId]=useState(null);
  const [preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const request=async(body)=>{
    const response=await fetch('/api/catalog-connections',{method:body?'POST':'GET',headers:{Authorization:`Bearer ${user.token}`,apikey:apiKey,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(data.error||data.message||'La connexion est momentanément indisponible. Réessayez dans quelques instants.');
    return data;
  };
  const refresh=async()=>{const data=await request();setConnections(data.connections||[]);setRuns(data.runs||[]);};
  useEffect(()=>{const d=dialog.current;d?.showModal();refresh().catch(e=>setError(e.message)).finally(()=>setLoading(false));return()=>d?.close();},[]);
  const change=(key,value)=>{setForm(current=>({...current,[key]:value}));if(key!=='consent')setPreview(null);setNotice('');};
  const choose=connection=>{setSelectedId(connection.id);setForm({...empty(user,countries),...connection,consent:Boolean(connection.consent_at||connection.consent)});setPreview(null);setError('');setNotice('');};
  const run=async work=>{
    if(lock.current)return;lock.current=true;setBusy(true);setError('');setNotice('');
    try{await work();}catch(e){setError(e.message);}finally{lock.current=false;setBusy(false);}
  };
  const prepare=event=>{event.preventDefault();run(async()=>{
    const saved=await request({action:'save',...(selectedId?{id:selectedId}:{}),connection:form});
    const id=saved.connection?.id;if(!id)throw Error('La connexion n’a pas pu être enregistrée.');
    setSelectedId(id);await refresh();
    const result=await request({action:'preview',id});setPreview(result);await refresh();
    setNotice(result.valid_count?`${result.valid_count} annonce(s) prête(s) à être importée(s). Vérifiez l’aperçu avant d’activer la connexion.`:'La source a été lue. Les informations signalées ci-dessous doivent être complétées avant l’activation.');
  });};
  const action=(name,id)=>run(async()=>{
    const result=await request({action:name,id,...(name==='activate'?{consent:form.consent}:{})});await refresh();onSaved?.();
    setNotice(name==='activate'?'Votre connexion est activée. Les annonces seront récupérées en arrière-plan et soumises aux contrôles de Sokilé.':name==='pause'?'La connexion est en pause. Vous pouvez la reprendre après un nouveau test.':result.run?.deferred>0?'Le premier lot est traité. Les éléments restants seront repris automatiquement.':result.run?.blocked>0?'La synchronisation est terminée. Certaines fiches demandent votre attention : testez la source pour consulter les informations à compléter.':'La synchronisation est terminée. Consultez le dernier passage ci-dessous.');
  });
  const previewSaved=connection=>run(async()=>{choose(connection);setPreview(await request({action:'preview',id:connection.id}));});
  const selected=connections.find(c=>c.id===selectedId);
  const locked=selected?.status==='active';
  return <dialog className="catalog-dialog" ref={dialog} onCancel={event=>{event.preventDefault();if(!busy)onClose();}} aria-labelledby="catalog-title">
    <header className="catalog-header"><div><span className="catalog-eyebrow">ESPACE PROFESSIONNEL</span><h2 id="catalog-title">Votre catalogue, connecté.</h2><p>Gérez vos biens dans votre outil habituel. Sokilé reprend les changements transmis par votre source.</p></div><button className="catalog-close" disabled={busy} onClick={onClose} aria-label="Fermer les connexions">×</button></header>
    <div className="catalog-body">
      <div className="catalog-benefits"><span>Nouvelles annonces</span><span>Prix actualisés</span><span>Biens indisponibles retirés</span></div>
      {error&&<p className="catalog-alert catalog-error" role="alert">{error}</p>}
      {notice&&<p className="catalog-alert" role="status">{notice}</p>}
      <section aria-labelledby="catalog-connections-title"><div className="catalog-section-heading"><h3 id="catalog-connections-title">Mes connexions</h3><button className="catalog-secondary" disabled={busy} onClick={()=>{setSelectedId(null);setForm(empty(user,countries));setPreview(null);setNotice('');setError('');}}>Ajouter une source</button></div>
        {loading?<p role="status">Chargement de vos connexions…</p>:!connections.length?<p className="catalog-help">Préparez votre première connexion ci-dessous. Le test affiche un aperçu de votre catalogue avant toute importation.</p>:<div className="catalog-connections">{connections.map(c=><article className="catalog-connection" key={c.id}>
          <div className="catalog-section-heading"><h4>{c.name}</h4><span className={`catalog-status catalog-${c.status}`}>{stateLabel[c.status]||c.status}</span></div>
          <p className="catalog-source">{c.source_url}</p><p className="catalog-help">Dernier passage : {when(c.last_run_at)}{c.next_run_at&&c.status==='active'?` · Prochain passage : ${when(c.next_run_at)}`:''}</p>
          {['error','failed'].includes(c.last_status)&&<p className="catalog-error">Le dernier passage a rencontré une difficulté. Consultez l’historique ; les annonces n’ont pas été retirées sur la seule base de cette erreur.</p>}
          {c.last_status==='attention'&&<p className="catalog-help">{c.last_summary?.deferred>0?'Des fiches restent à traiter lors du prochain passage. ':''}{c.last_summary?.blocked>0?'Certaines fiches ont des informations à compléter. ':''}{c.last_summary?.missing_guard?'Un retrait important a été suspendu pour vérification de la source.':''}</p>}
          <div className="catalog-actions"><button className="catalog-secondary" disabled={busy} onClick={()=>choose(c)}>{c.status==='active'?'Voir les réglages':'Préparer / reprendre'}</button><button className="catalog-secondary" disabled={busy} onClick={()=>previewSaved(c)}>Voir l’aperçu</button>{c.status==='active'&&<><button className="catalog-secondary" disabled={busy} onClick={()=>action('sync',c.id)}>Actualiser maintenant</button><button className="catalog-quiet" disabled={busy} onClick={()=>action('pause',c.id)}>Mettre en pause</button></>}</div>
        </article>)}</div>}
      </section>
      <section className="catalog-setup" aria-labelledby="catalog-setup-title"><span className="catalog-eyebrow">UNE CONFIGURATION PAR SOURCE</span><h3 id="catalog-setup-title">{selectedId?'Préparer cette connexion':'Connecter votre site ou votre logiciel'}</h3>
        <p>Indiquez le lien de votre catalogue. Pour un logiciel immobilier, votre prestataire peut vous fournir un lien d’export. La compatibilité est vérifiée pendant le test.</p>
        {locked&&<p className="catalog-alert">Cette connexion fonctionne. Mettez-la en pause pour modifier ses réglages ou ses coordonnées.</p>}
        <form onSubmit={prepare}><fieldset disabled={busy||locked}>
          <div className="catalog-grid"><label>Nom de la connexion<input required maxLength={120} value={form.name} onChange={e=>change('name',e.target.value)} placeholder="Catalogue de mon agence"/></label><label>Source des annonces<select value={form.format} onChange={e=>change('format',e.target.value)}><option value="website">Mon site internet</option><option value="json">Export de mon logiciel — JSON</option><option value="xml">Export de mon logiciel — XML</option><option value="csv">Export de mon logiciel — CSV</option></select></label></div>
          <label>Lien du catalogue ou de l’export<input required type="url" inputMode="url" maxLength={2500} value={form.source_url} onChange={e=>change('source_url',e.target.value)} placeholder="https://votre-agence.com/annonces"/></label>
          <div className="catalog-grid"><label>Pays des biens<select required value={form.country} onChange={e=>change('country',e.target.value)}><option value="">Choisir un pays</option>{countries.map(country=><option key={country}>{country}</option>)}</select></label><label>Ville par défaut, si absente de la source<input maxLength={120} value={form.city} onChange={e=>change('city',e.target.value)} placeholder="À renseigner seulement si elle vaut pour tous les biens"/></label></div>
          <h4>Les personnes intéressées contacteront votre agence</h4>
          <div className="catalog-grid"><label>Nom de l’agence<input required maxLength={160} value={form.agency_name} onChange={e=>change('agency_name',e.target.value)}/></label><label>Nom du contact<input required maxLength={120} value={form.contact_name} onChange={e=>change('contact_name',e.target.value)}/></label><label>Email professionnel<input required type="email" maxLength={254} value={form.contact_email} onChange={e=>change('contact_email',e.target.value)}/></label><label>Téléphone avec indicatif<input required type="tel" maxLength={32} value={form.contact_phone} onChange={e=>change('contact_phone',e.target.value)} placeholder="+225…"/></label></div>
          <label className="catalog-consent"><input type="checkbox" checked={form.consent} onChange={e=>change('consent',e.target.checked)}/><span>J’autorise Sokilé à reprendre et actualiser les annonces, textes et photos de ce catalogue. Je suis habilité à autoriser cette diffusion.</span></label>
          <div className="catalog-actions"><button className="catalog-primary" type="submit" disabled={busy||locked}>{busy?'Préparation en cours…':'Enregistrer et tester la connexion'}</button><a href="/professionnels/connexion-catalogue.html" target="_blank" rel="noopener noreferrer">Comprendre le fonctionnement</a></div>
        </fieldset></form>
      </section>
      {preview&&<section className="catalog-preview" aria-labelledby="catalog-preview-title"><h3 id="catalog-preview-title">Votre aperçu</h3><p>{preview.total||preview.items?.length||0} fiche(s) lue(s) · {preview.valid_count||0} prête(s) pour l’import.</p>
        {!!preview.warnings?.length&&<ul className="catalog-help">{preview.warnings.map((w,i)=><li key={i}>{w}</li>)}</ul>}
        <div className="catalog-preview-list">{(preview.items||[]).slice(0,30).map((item,i)=><article key={item.external_id||i}><div><strong>{item.title||item.external_id||'Titre à compléter'}</strong><p>{[item.city,item.country].filter(Boolean).join(' · ')}</p><p>{money(item.price)}{['mois','nuit','jour','semaine'].includes(item.price_period)?` / ${item.price_period}`:''} · {item.photos?.length||0} photo(s)</p></div><span className={`catalog-status ${item.valid?'catalog-valid':'catalog-review'}`}>{!item.valid?'À vérifier':item.status==='unavailable'?'Retrait transmis':'Prête à importer'}</span>{!![...(item.blocking_errors||[]),...(item.warnings||[])].length&&<ul>{[...(item.blocking_errors||[]),...(item.warnings||[])].map((warning,n)=><li key={n}>{warning}</li>)}</ul>}</article>)}</div>
        {preview.items?.length>30&&<p className="catalog-help">Les 30 premières fiches sont affichées. Le test porte sur les {preview.total} fiches reçues.</p>}
        <p className="catalog-help">Les nouvelles annonces et les changements de contenu restent soumis aux contrôles de Sokilé. Une source inaccessible ou une lecture incomplète ne provoque pas de retrait massif.</p>
        <button className="catalog-primary" disabled={busy||!selectedId||!form.consent||!preview.valid_count||locked} onClick={()=>action('activate',selectedId)}>Activer les mises à jour automatiques</button>
        {!form.consent&&<p className="catalog-help">Cochez l’autorisation dans le formulaire ci-dessus pour activer cette connexion.</p>}
      </section>}
      {!!runs.length&&<section aria-labelledby="catalog-history-title"><h3 id="catalog-history-title">Derniers passages</h3><div className="catalog-history">{runs.slice(0,12).map(r=><article key={r.id||`${r.connection_id}-${r.started_at}`}><strong>{connections.find(c=>c.id===r.connection_id)?.name||'Catalogue'}</strong><span>{when(r.started_at)}</span><span>{r.status==='completed'&&r.summary?.deferred>0?'Suite programmée':({success:'Terminé',completed:'Terminé',partial:'Suite programmée',error:'À vérifier',failed:'À vérifier',running:'En cours',preview:'Aperçu'})[r.status]||r.status}</span>{r.summary&&<p>{[['created','nouvelles'],['updated','mises à jour'],['withdrawn','retirées'],['blocked','à vérifier'],['deferred','au prochain passage'],['unchanged','inchangées']].filter(([key])=>Number(r.summary[key])>0).map(([key,label])=>`${r.summary[key]} ${label}`).join(' · ')||'Consultez le dernier aperçu pour le détail des fiches.'}</p>}{r.summary?.missing_guard&&<p>Retrait important suspendu : vérifiez que le flux contient bien tous vos biens.</p>}{r.error_code&&<p className="catalog-error">La source n’a pas pu être traitée complètement. Un nouveau test permet de vérifier son état.</p>}</article>)}</div></section>}
      <p className="catalog-footnote">La connexion fonctionne en arrière-plan. Vous pouvez fermer cette fenêtre après l’activation. Continuez à tenir votre catalogue d’origine à jour pour transmettre les bonnes disponibilités.</p>
    </div>
  </dialog>;
}
