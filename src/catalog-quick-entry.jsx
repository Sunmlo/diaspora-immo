import {useEffect,useRef,useState} from 'react';

const normalizeLink=value=>{
  const raw=value.trim();
  if(!raw)throw new Error('Collez le lien de votre catalogue.');
  const url=new URL(/^https?:\/\//i.test(raw)?raw:'https://'+raw);
  if(url.protocol!=='https:'||url.username||url.password||!url.hostname.includes('.')||url.href.length>2500)throw new Error('Indiquez un lien HTTPS public, sans identifiant ni mot de passe.');
  return url.href;
};

export function CatalogQuickEntry({initialOpen=false,hasAccount=false}){
  const [link,setLink]=useState('');
  const [email,setEmail]=useState('');
  const [consent,setConsent]=useState(false);
  const [expanded,setExpanded]=useState(initialOpen);
  const [busy,setBusy]=useState(false);
  const [done,setDone]=useState(false);
  const [error,setError]=useState('');
  const emailRef=useRef(null), linkRef=useRef(null);
  useEffect(()=>{if(initialOpen){setExpanded(true);linkRef.current?.focus();}},[initialOpen]);
  async function submit(event){
    event.preventDefault();if(busy||done)return;setError('');
    let source;
    try{source=normalizeLink(link);}catch(e){setError(e.message==='Invalid URL'?'Collez une adresse web valide.':e.message);return;}
    setLink(source);
    if(!expanded){setExpanded(true);setTimeout(()=>emailRef.current?.focus(),0);return;}
    const cleanEmail=email.trim().toLowerCase();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)||!consent){setError('Indiquez votre e-mail professionnel et confirmez votre demande.');return;}
    setBusy(true);
    try{
      const response=await fetch('/api/catalog-connections',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'request',source_url:source,email:cleanEmail,consent:true})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok||result.received!==true)throw new Error(result.error||'Votre demande n’a pas pu être enregistrée. Réessayez dans quelques instants.');
      setDone(true);
    }catch(e){setError(e.message||'La connexion est momentanément indisponible.');}
    finally{setBusy(false);}
  }
  return <section className="catalog-quick" aria-labelledby="catalog-quick-title" id="connexion-express">
    <style>{`
      .catalog-quick{max-width:1160px;margin:12px auto;padding:16px 21px;background:#edf2eb;border:1px solid #cdd9ce;border-radius:12px;box-sizing:border-box;font-family:'DM Sans',sans-serif;color:#1a3c2e}
      .catalog-quick-layout{display:grid;grid-template-columns:minmax(0,1.08fr) minmax(0,1fr);align-items:center;gap:24px}
      .catalog-quick h2{font-family:'Fraunces',serif;font-size:clamp(20px,2.1vw,26px);font-weight:500;line-height:1.15;margin:0 0 7px;color:#1a3c2e;letter-spacing:-.02em}
      .catalog-quick p{font-size:13px;line-height:1.5;margin:0;color:#465b4d}
      .catalog-quick label{display:block;font-size:12px;font-weight:700;color:#1a3c2e;margin:0 0 5px}
      .catalog-quick input:not([type=checkbox]){width:100%;min-width:0;border:1px solid #aebfb0;background:#fff;border-radius:7px;box-sizing:border-box;padding:12px;font:inherit;font-size:14px;color:#172d22;min-height:44px}
      .catalog-quick input:focus-visible,.catalog-quick button:focus-visible,.catalog-quick a:focus-visible{outline:2px solid #b85c3a;outline-offset:3px}
      .catalog-quick-row{display:flex;align-items:stretch;gap:8px}
      .catalog-quick button{background:#1a3c2e;border:0;border-radius:7px;color:#fff;padding:11px 16px;font:inherit;font-size:13px;font-weight:700;cursor:pointer;min-height:44px;white-space:nowrap}
      .catalog-quick button:disabled{opacity:.6;cursor:wait}
      .catalog-quick-detail{margin-top:12px;display:grid;gap:10px}
      .catalog-quick-consent{display:flex!important;align-items:flex-start;gap:8px;line-height:1.45;font-weight:500!important}
      .catalog-quick-consent input{accent-color:#1a3c2e;width:18px;height:18px;flex-shrink:0;margin:1px 0}
      .catalog-quick small{display:block;font-size:11.5px;color:#465b4d;margin-top:6px;line-height:1.45}
      .catalog-quick a{color:#1a3c2e;text-underline-offset:3px}
      .catalog-quick-error{margin:8px 0 0!important;color:#9c3122!important;font-weight:600}
      .catalog-quick-ok{padding:12px 14px;background:#fff;border:1px solid #aebfb0;border-radius:7px}
      @media(max-width:720px){.catalog-quick{margin:10px 12px;padding:14px;max-width:none}.catalog-quick-layout{grid-template-columns:1fr;gap:12px}.catalog-quick h2{font-size:21px}.catalog-quick-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px}.catalog-quick button{padding:10px 11px;font-size:12px}}
      @media(max-width:359px){.catalog-quick-row{grid-template-columns:1fr}.catalog-quick button{width:100%}}
    `}</style>
    <div className="catalog-quick-layout">
      <div>
        <h2 id="catalog-quick-title">Agences : connectez vos annonces à Sokilé</h2>
        <p>Un lien vers votre site, Instagram, Facebook ou logiciel suffit pour commencer. Après vérification et activation d’une source compatible, les mises à jour se font automatiquement.</p>
      </div>
      {done?<div className="catalog-quick-ok" role="status"><strong>Demande reçue.</strong><p>Nous étudierons votre source et vous contacterons pour finaliser la connexion. Aucun compte n’a été créé.</p></div>:
        <form onSubmit={submit}>
          <label htmlFor="catalog-quick-link">Lien de votre catalogue</label>
          <div className="catalog-quick-row">
            <input id="catalog-quick-link" ref={linkRef} type="text" inputMode="url" autoComplete="url" maxLength={2500} placeholder="https://votre-site.com" value={link} onChange={e=>{setLink(e.target.value);setError('');}} required disabled={busy}/>
            {!expanded&&<button type="submit">Commencer</button>}
          </div>
          {expanded?<div className="catalog-quick-detail">
            <div><label htmlFor="catalog-quick-email">Votre e-mail professionnel</label><input id="catalog-quick-email" ref={emailRef} type="email" autoComplete="email" maxLength={254} placeholder="contact@votre-agence.com" value={email} onChange={e=>setEmail(e.target.value)} required disabled={busy}/></div>
            <label className="catalog-quick-consent"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} required disabled={busy}/> Je représente ce catalogue et j’autorise Sokilé à me contacter pour étudier sa connexion. <span><a href="/confidentialites.html" target="_blank" rel="noreferrer">Confidentialité</a></span></label>
            <button type="submit" disabled={busy}>{busy?'Envoi en cours…':'Envoyer ma demande'}</button>
            <p>Aucun identifiant, mot de passe ou clé privée. La diffusion sera validée séparément.</p>
          </div>:<small>Première demande gratuite, sans créer de compte. {hasAccount?<a href="/?tab=compte&connexion=catalogue">Gérer ma connexion</a>:<a href="/professionnels/connexion-catalogue.html">En savoir plus</a>}</small>}
          {error&&<p className="catalog-quick-error" role="alert">{error}</p>}
        </form>}
    </div>
  </section>;
}
