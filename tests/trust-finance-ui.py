"""Isolated browser smoke: the memory-only finance panel, responsive and downloadable."""
import os, tempfile, subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]
markup=(root/'src/trust.html').read_text()
with tempfile.TemporaryDirectory() as tmp:
    bundle=Path(tmp)/'finance.js'
    subprocess.run([str(root/'node_modules/.bin/esbuild'),'--bundle','--format=iife','--global-name=TrustPilotTest',
                    '--outfile='+str(bundle),str(root/'src/trust.mjs')],check=True,capture_output=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
        for width in [320,390,1280]:
            page=browser.new_page(viewport={'width':width,'height':844},locale='fr-FR',accept_downloads=True)
            errors=[]
            page.on('pageerror',lambda e: errors.append(str(e)))
            page.route('**/*',lambda route: route.abort())
            page.set_content('<!doctype html><html lang="fr"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main id="root">'+markup+'</main></body></html>')
            page.add_script_tag(path=str(bundle))
            page.evaluate("TrustPilotTest.mount(document.querySelector('#root'), ['Sénégal','Cameroun'], null)")
            page.locator('#mine').click()
            page.get_by_role('button',name='Simuler le rapprochement financier').click()
            expect(page.get_by_role('heading',name='Rapprochement financier')).to_be_visible()
            expect(page.get_by_role('heading',name='XOF · 3 reçus')).to_be_visible()
            assert page.evaluate("document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth + 1")
            if os.environ.get('QA_SCREEN') and width==390: page.screenshot(path=os.environ['QA_SCREEN'])
            page.get_by_label('Pays',exact=True).select_option('Gabon')
            expect(page.get_by_role('heading',name='XOF · 3 reçus')).to_have_count(0)
            page.get_by_role('button',name='Appliquer les filtres').click()
            expect(page.get_by_role('heading',name='CAD · 1 reçu')).to_be_visible()
            with page.expect_download() as downloaded:
                page.get_by_role('button',name='Exporter cette page · CSV fictif').click()
            csv=Path(downloaded.value.path()).read_text(encoding='utf-8-sig')
            assert 'Gabon' in csv and '1023' in csv and 'Non déterminé' in csv and 'Sénégal' not in csv
            assert not errors,errors
            page.get_by_role('button',name='Fermer',exact=True).click()
            expect(page.locator('dialog')).not_to_be_visible()
            page.close()
            print(f'{width}px: démo, filtres, export CSV, fermeture, aucun débordement')
        browser.close()
