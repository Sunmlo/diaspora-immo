"""Two independent client/provider sessions, real local Postgres functions and no network."""
from playwright.sync_api import sync_playwright,expect
from pathlib import Path
from urllib.parse import urlparse
import json,os,subprocess,re
root=Path(__file__).resolve().parents[1]
dist=Path(os.environ.get("TEST_DIST",root/"dist")).resolve()
url="https://test.invalid/trust/prestataire"
headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"*","Access-Control-Allow-Methods":"GET,POST,OPTIONS"}
errors=[]
def page_for(br,n,w):
    args=dict(viewport={"width":w,"height":812},locale="fr-FR",service_workers="block")
    if n==3:args["user_agent"]="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)"
    page=br.new_page(**args)
    page.set_default_timeout(7000)
    page.on("pageerror",lambda e: errors.append(str(e)))
    def route(rt):
        rq=rt.request
        address=urlparse(rq.url)
        path=address.path
        if address.hostname=="test.invalid":
            if path=="/trust/prestataire":return rt.fulfill(path=dist/"trust/prestataire/index.html")
            resource=(dist/path[1:]).resolve()
            if dist in resource.parents and resource.is_file():return rt.fulfill(path=resource)
        if rq.method=="OPTIONS":return rt.fulfill(status=204,headers=headers)
        def result(value):return rt.fulfill(json=value,headers=headers)
        if path=="/auth/v1/user":
            return result({"id":"30000000-0000-0000-0000-00000000000"+str(n),"email":"test@example.invalid","user_metadata":{"signup_intent":"trust_client" if n==1 else "trust_provider"}})
        if path.endswith("/trust_registration_delay"):return result(0)
        if path.startswith("/rest/v1/rpc/trust_") or path=="/rest/v1/trust_provider_profiles":
            db.stdin.write(json.dumps({"n":n,"fn":path.split("/")[-1],"params":rq.post_data_json or {}})+"\n")
            db.stdin.flush()
            resp=json.loads(db.stdout.readline())
            if "error" in resp:
                errors.append(resp["error"])
                return rt.fulfill(status=400,json={},headers=headers)
            return result(resp["data"])
        if path.startswith("/rest/"):return result([])
        return rt.fulfill(status=204,headers=headers)
    page.route("**/*",route)
    page.goto(url+"#type=signup&refresh_token=fictif&access_token=fictif&expires_in=3600")
    return page
def click(p,label): p.get_by_role('button',name=label,exact=True).click()
def visible(p,label):expect(p.get_by_text(label,exact=True).first).to_be_visible()
def screen(p,label):
    assert p.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    if os.environ.get('QA_SCREEN'):p.screenshot(path=label+str(p.viewport_size['width'])+'.png',full_page=True)
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"),args=['--no-sandbox'])
    for width in [390,1280,320]:
        db=subprocess.Popen(['node',str(root/'tests/trust-opportunity-db.mjs')],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
        try:
            assert db.stdout.readline().strip()=='READY'
            c=page_for(br,1,width)
            visible(c,'Mes demandes')
            click(c,'Nouvelle demande')
            for k,v in [('country','Sénégal'),('sector','Agriculture'),('frequency','Ponctuelle')]:c.select_option('#stc-'+k,v)
            for k,v in [('city','Saint-Louis'),('required_skill','Irrigation'),('price','25000'),('details','Suivi hebdomadaire des parcelles et compte rendu de terrain.')]:c.fill('#stc-'+k,v)
            click(c,'Relire ma demande')
            screen(c,'review')
            click(c,'Ouvrir aux candidatures')
            visible(c,'Demande ouverte aux candidatures.')
            p=page_for(br,2,width)
            visible(p,'1 nouvelle')
            p.goto(url+'?missions=1')
            visible(p,'Nouvelle demande · ' + p.locator('.sto-list article small').inner_text().split(' · ')[-1])
            click(p,'Voir la demande')
            click(p,'Postuler')
            screen(p,'apply')
            click(p,'Confirmer ma candidature')
            visible(p,'Candidature envoyée au client.')
            p.reload()
            expect(p.locator('.sto-list article small')).to_contain_text('Candidature envoyée')
            assert p.get_by_role('button',name='Postuler',exact=True).count()==0
            not_matched=page_for(br,3,width)
            expect(not_matched.locator('.sto-phone')).to_contain_text('Sur l’écran d’accueil')
            not_matched.locator('.sto-toggle').click()
            expect(not_matched.locator('.sto-list')).to_contain_text('Aucune demande')
            click(c,'Actualiser')
            visible(c,'Ferme Test')
            screen(c,'received')
            click(c,'Clôturer la demande')
            click(c,'Confirmer la clôture')
            visible(c,'Demande clôturée.')
            click(p,'Actualiser')
            click(p,'Voir la demande')
            visible(p,'Demande clôturée')
            assert not errors,errors
            print(width,'verified client, skill match, non-match, iOS hint, application, delivery and closure')
            for page in [p,c,not_matched]:page.close()
        finally:
            db.stdin.close()
            db.wait(timeout=10)
    br.close()
