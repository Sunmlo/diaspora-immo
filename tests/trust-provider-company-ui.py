"""Company onboarding and conversion smoke test. All network requests are intercepted locally."""
from base64 import b64decode
import os
import re
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright


project = Path(__file__).resolve().parents[1]
dist = Path(os.environ.get("TEST_DIST", project / "dist")).resolve()
asset = project / "public" / "trust-field.webp"
assert (dist / "trust/prestataire/index.html").is_file(), "Build the provider route first"
assert asset.is_file()
url = "https://test.invalid/trust/prestataire"
user = {
    "id": "00000000-0000-0000-0000-000000000001",
    "email": "test@example.invalid",
    "user_metadata": {"signup_intent": "trust_provider"},
}
headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
}


def check_company(browser, width, with_logo):
    context = browser.new_context(
        viewport={"width": width, "height": 844},
        locale="fr-FR", timezone_id="Europe/Paris", service_workers="block"
    )
    profile, writes, reads, errors = [], [], [], []

    def route(rt):
        request = rt.request
        address = urlparse(request.url)
        path = address.path
        if address.hostname == "test.invalid":
            if path == "/trust/prestataire":
                return rt.fulfill(path=dist / "trust/prestataire/index.html")
            resource = (dist / path.lstrip("/")).resolve()
            if dist in resource.parents and resource.is_file():
                return rt.fulfill(path=resource)
        if request.method == "OPTIONS":
            return rt.fulfill(status=204, headers=headers)

        def result(data):
            return rt.fulfill(json=data, headers=headers)

        if path == "/rest/v1/rpc/trust_registration_delay":
            return result(0)
        if path.startswith("/auth/v1/"):
            if path.endswith("/user"):
                return result(user)
            return result({"user": user, "access_token": "fictif", "refresh_token": "fictif", "expires_in": 3600})
        if path == "/rest/v1/trust_provider_profiles":
            assert request.headers.get("authorization") == "Bearer fictif"
            if request.method == "GET":
                reads.append(path)
            elif request.method == "POST":
                data = request.post_data_json
                assert data["owner_id"] == user["id"]
                writes.append(("POST", data))
                # Upserts only update columns included by the client.
                profile[:] = [{**(profile[0] if profile else {}), **data}]
            elif request.method == "PATCH":
                data = request.post_data_json
                writes.append(("PATCH", data))
                assert data == {"photo_jpeg": None}, "Only the avatar should be removed"
                profile[0].update(data)
            else:
                raise AssertionError(request.method)
            return result(profile)
        if path.startswith("/rest/"):
            return result([])
        return rt.fulfill(status=204, headers=headers)

    context.route("**/*", route)
    page = context.new_page()
    page.set_default_timeout(7500)
    page.on("pageerror", lambda exc: errors.append(str(exc)))

    def button(name):
        return page.get_by_role("button", name=name, exact=True).first

    def avatar():
        image = page.locator("img.stp-avatar-img").first
        expect(image).to_be_visible()
        src = image.get_attribute("src")
        prefix = "data:image/jpeg;base64,"
        assert src.startswith(prefix), "Expected an embedded JPEG"
        payload = src[len(prefix):]
        assert 0 < len(payload) <= 196608
        jpeg = b64decode(payload, validate=True)
        assert jpeg.startswith(b"\xff\xd8\xff") and jpeg.endswith(b"\xff\xd9")
        image.evaluate("(img) => img.decode()")
        assert image.evaluate("(img) => img.naturalWidth > 0 && img.naturalHeight > 0")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
        return payload

    def select_type(value, text):
        radio = page.locator(f'input[name="provider_type"][value="{value}"]')
        expect(radio).to_have_count(1)
        label = page.locator("label").filter(has_text=re.compile(text)).first
        label.click()
        expect(radio).to_be_checked()

    def company_values():
        company = profile[0]
        assert company["provider_type"] == "company"
        assert company["alias"] == "Saly Agriculture"
        assert company["contact_name"] == "Awa Ndiaye"
        assert company["contact_role"] == "Gérante"
        assert company["authorized_representative"] is True
        expect(page.locator(".stp-editor")).to_contain_text(company["alias"])
        expect(page.locator(".stp-editor")).to_contain_text(company["contact_name"])
        expect(page.locator(".stp-editor")).to_contain_text(company["contact_role"])
        if with_logo:
            assert company["photo_jpeg"] == avatar()
        else:
            assert company.get("photo_jpeg") is None
            expect(page.locator("img.stp-avatar-img")).to_have_count(0)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")

    def individual_values():
        person = profile[0]
        assert person["provider_type"] == "individual"
        assert person["alias"] == "Awa D."
        assert person["contact_name"] is None
        assert person["contact_role"] is None
        assert person["authorized_representative"] is False
        assert person["photo_jpeg"] is None
        expect(page.locator(".stp-editor")).to_contain_text(person["alias"])
        expect(page.locator(".stp-editor")).not_to_contain_text("Awa Ndiaye")
        expect(page.locator(".stp-editor")).not_to_contain_text("Gérante")
        expect(page.locator("img.stp-avatar-img")).to_have_count(0)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")

    try:
        page.goto(url + "#type=signup&refresh_token=fictif&access_token=fictif&expires_in=3600")
        page.wait_for_selector("#stp-alias")
        select_type("company", "Entreprise")
        page.fill("#stp-alias", "Saly Agriculture")
        page.fill("#stp-contact_name", "Awa Ndiaye")
        page.fill("#stp-contact_role", "Gérante")
        page.select_option("#stp-country", "Sénégal")
        page.fill("#stp-city", "Mbour")
        page.select_option("#stp-sector", "Agriculture")
        if with_logo:
            page.locator("#stp-photo-file").set_input_files(str(asset))
            button("Utiliser ce logo").click()
            avatar()
        else:
            expect(page.locator("img.stp-avatar-img")).to_have_count(0)

        authorization = page.locator("#stp-authorization")
        expect(authorization).not_to_be_checked()
        if button("Continuer").is_enabled():
            button("Continuer").click()
        expect(authorization).to_be_visible()
        expect(page.locator("#stp-training")).not_to_be_visible()
        assert not writes
        authorization.check()
        button("Continuer").click()
        for name, value in [
            ("languages", "Français"), ("tools", "GPS, téléphone"),
            ("training", "Agronome"), ("details", "Suivi des parcelles agricoles chaque lundi.")
        ]:
            page.fill("#stp-" + name, value)
        button("Continuer").click()
        page.fill("#stp-mobility", "Dans un rayon de 25 km")
        page.select_option("#stp-frequency", "Récurrente")
        page.fill("#stp-price", "25 000")
        button("Continuer").click()
        expect(button("Enregistrer mon profil")).to_be_visible()
        if with_logo:
            avatar()
        assert not writes
        button("Enregistrer mon profil").click()
        expect(button("Modifier mon profil")).to_be_visible()
        assert len(writes) == 1 and writes[0][0] == "POST"
        company_values()

        previous = len(reads)
        page.reload()
        expect(button("Modifier mon profil")).to_be_visible()
        assert len(reads) > previous
        company_values()
        button("Modifier mon profil").click()
        expect(page.locator('input[name="provider_type"][value="company"]')).to_be_checked()
        select_type("individual", "Indépendant")
        for selector in ("#stp-contact_name", "#stp-contact_role", "#stp-authorization"):
            expect(page.locator(selector)).not_to_be_visible()
        expect(page.locator("img.stp-avatar-img")).to_have_count(0)
        page.fill("#stp-alias", "Awa D.")
        for _ in range(3):
            button("Continuer").click()
        expect(button("Enregistrer mon profil")).to_be_visible()
        assert len(writes) == 1, "Conversion requires an explicit save"
        button("Enregistrer mon profil").click()
        expect(button("Modifier mon profil")).to_be_visible()
        assert len(writes) == 2 and writes[-1][0] == "POST"
        individual_values()

        previous = len(reads)
        page.reload()
        expect(button("Modifier mon profil")).to_be_visible()
        assert len(reads) > previous and len(writes) == 2
        individual_values()
        assert not errors, errors
        print(width, "OK · company, authority, persistence, switch to individual · logo", with_logo)
    finally:
        context.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"), args=["--no-sandbox"])
    try:
        for size in (390, 1280):
            for with_logo in (True, False):
                check_company(browser, size, with_logo)
    finally:
        browser.close()
