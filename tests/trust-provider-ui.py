# Browser smoke test. All requests are intercepted. No connections to Supabase or real signups.
from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlparse
import os
base=Path(os.environ.get("TEST_DIST","dist")).resolve()
assert (base/"index.html").is_file(), "Build the app before running the browser test"
with sync_playwright() as pw:
 br=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"),args=['--no-sandbox'])
 for width in [390,1280,320,768]:
  profile=[]
  state={"delay":3600}
  errors=[]
  calls=[]
  p=br.new_page(viewport={'width':width,'height':844},locale='fr-FR',timezone_id='Europe/Paris')
  p.set_default_timeout(7500)
  p.on('pageerror',lambda e: errors.append(str(e)))
  def route(rt):
   rq=rt.request
   addr=urlparse(rq.url)
   path=addr.path
   if path=='/trust/prestataire':return rt.fulfill(path=base/'trust/prestataire/index.html')
   resource=(base/path[1:]).resolve()
   if addr.hostname=='test.invalid' and base in resource.parents and resource.is_file():return rt.fulfill(path=resource)
   headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS,DELETE,PATCH'}
   if rq.method=='OPTIONS':return rt.fulfill(status=204,headers=headers)
   def result(data):return rt.fulfill(json=data,headers=headers)
   user={'id':'00000000-0000-0000-0000-000000000001','email':'test@example.invalid','user_metadata':{'signup_intent':'trust_provider'}}
   if path=='/rest/v1/rpc/trust_registration_delay':
    return result(state['delay'])
   if path.startswith('/auth/v1/'):
    calls.append(path)
    if path.endswith('signup'):
     assert 'trust_provider'==rq.post_data_json['data']['signup_intent']
     assert 'prestataire' in rq.url
     return result(user)
    if path.endswith('user'):return result(user)
    return result({'user':user,'access_token':'fictif','refresh_token':'fictif','expires_in':3600})
   if path=='/rest/v1/trust_provider_profiles':
    calls.append(rq.method)
    assert rq.headers.get('authorization')=='Bearer fictif'
    if rq.method=='POST':
     assert rq.post_data_json['owner_id']==user['id']
     profile[:]=[rq.post_data_json]
    if rq.method=='PATCH':
     assert list(rq.post_data_json)==['payout_preference']
     if state.pop('fail_patch',False):return rt.fulfill(status=503,headers=headers)
     profile[0].update(rq.post_data_json)
    if rq.method=='DELETE':
     rows=profile.copy()
     profile.clear()
     return result(rows)
    return result(profile)
   if path.startswith('/rest/'):return result([])
   return rt.fulfill(status=204,headers=headers)
  p.route('**/*',route)
  def click(label):
   try:p.get_by_role('button',name=label,exact=True).first.click()
   except:
    print('failure',label,p.inner_text('body')[:1100],errors,calls)
    raise
  def shot(name):
   assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1"),name

  link='https://test.invalid/trust/prestataire'
  p.goto(link)
  p.wait_for_selector('.stp-page')
  p.get_by_text('Les inscriptions sont temporairement suspendues',exact=False).wait_for()
  assert p.locator('form').count()==0 and not calls
  assert p.locator('meta[property="og:title"]').get_attribute('content')=='Sokilé Trust · Devenir prestataire'
  shot('Ouverture')
  state['delay']=0
  p.evaluate("window.dispatchEvent(new Event('online'))")
  p.get_by_text('Créer un compte gratuit',exact=True).wait_for()
  shot('AccueilPro')
  click('Créer un compte gratuit')
  p.fill('#auth-email','test@example.invalid')
  p.fill('input[type=password]','motdepassefictif')
  p.check('input[type=checkbox]')
  click('Créer mon compte')
  p.get_by_text('Consultez votre boîte mail',exact=False).wait_for()
  p.goto('about:blank')
  p.goto(link+'#type=signup&refresh_token=fictif&access_token=fictif&expires_in=3600')
  if not p.locator('#stp-alias').is_visible():
   try:p.wait_for_selector('#stp-alias',timeout=2700)
   except: print('after auth',p.inner_text('body')[:500],errors,calls);raise
  def field(name,value):p.fill('#stp-'+name,value)
  p.click('.stp-privacy summary')
  assert 'contact@sokile.com' in p.inner_text('.stp-privacy')
  p.click('.stp-privacy summary')
  field('alias','Awa D.')
  p.select_option('#stp-country','Sénégal')
  field('city','Mbour')
  p.select_option('#stp-sector','Agriculture')
  shot('ProfilPro')
  click('Continuer')
  for key,val in [('languages','Français'),('tools','GPS, téléphone'),('training','Agronome'),('details','Suivi des parcelles agricoles chaque lundi.')]:field(key,val)
  click('Continuer')
  field('mobility','Dans un rayon de 25 km')
  p.select_option('#stp-frequency','Récurrente')
  assert p.input_value('#stp-unit')=='XOF'
  field('price','25 000')
  def choice(value):return p.locator(f'input[name="payout_preference"][value="{value}"]')
  assert choice('').is_checked()
  choice('mobile_money').check()
  shot('DevisesPro')
  click('Continuer')
  assert 'Mobile Money' in p.inner_text('.stp-editor dl')
  click('Enregistrer mon profil')
  p.get_by_text('Votre profil privé a été enregistré.').wait_for()
  assert profile[0]['price']=='25000 XOF'
  assert profile[0]['payout_preference']=='mobile_money'
  p.reload()
  click('Modifier mon choix')
  assert choice('mobile_money').is_checked()
  choice('bank_transfer').check()
  shot('Modifier le versement')
  click('Annuler')
  click('Modifier mon choix')
  assert choice('mobile_money').is_checked()
  choice('cash_pickup').check()
  state['fail_patch']=True
  click('Enregistrer mon choix')
  p.locator('.stp-error').wait_for()
  assert profile[0]['payout_preference']=='mobile_money'
  click('Enregistrer mon choix')
  p.get_by_text('Votre préférence de versement a été enregistrée.').wait_for()
  p.reload()
  click('Modifier mon choix')
  assert choice('cash_pickup').is_checked()
  choice('').check()
  click('Enregistrer mon choix')
  p.get_by_text('Votre préférence de versement a été retirée.').wait_for()
  assert profile[0]['payout_preference'] is None
  p.reload()
  click('Modifier mon profil')
  p.select_option('#stp-country','Cameroun')
  click('Continuer')
  click('Continuer')
  assert p.input_value('#stp-unit')=='XAF'
  p.select_option('#stp-unit','CAD')
  field('price','85,50')
  click('Continuer')
  click('Enregistrer mon profil')
  p.get_by_text('Votre profil privé a été enregistré.').wait_for()
  assert profile[0]['price']=='85.5 CAD'
  assert profile[0]['payout_preference'] is None
  click('Supprimer mon profil')
  click('Confirmer la suppression')
  p.get_by_text('Créer un nouveau profil').wait_for()
  assert not profile
  click('Se déconnecter')
  click('Se connecter')
  p.fill('#auth-email','test@example.invalid')
  p.fill('input[type=password]','motdepassefictif')
  p.click('form button[type=submit]')
  p.wait_for_selector('#stp-alias')
  assert not errors,errors
  print(width,'OK',calls)
  p.close()
