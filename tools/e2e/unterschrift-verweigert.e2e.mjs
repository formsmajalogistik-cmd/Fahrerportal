// „Unterschrift verweigert" bei Unterschriftsfeldern (Fahrer-Formular):
//   * Button am Feld → Bestätigung (mit Anmerkung) → Stempel im Feld,
//     Unterschreiben gesperrt, „Markierung entfernen" bis zum Absenden
//   * zwei Unterschriftsfelder unabhängig (eins verweigert, eins unterschrieben)
//   * Dark Mode: Stempel auf weißem Grund, nicht invertiert
//   * offline markiert → lokal gesichert → online abgeglichen
//   * Pflichtfeld erfüllt → Formular absendbar, Namensfeld bleibt leer
//   * Eingänge (Admin): Badge „Unterschrift verweigert"
// Argumente: <Ausgabeordner> <light|dark> [mobil]
import { pw, START, BASIS } from './basis.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const UID = '00000000-0000-0000-0000-0000000000a1';
let f = 0; const pr = (n, c, i) => { if (c) console.log('  ok  ', n); else { f++; console.log('  FAIL', n, i === undefined ? '' : JSON.stringify(i).slice(0, 600)); } };

const TEMPLATE = { id: 'tpl1', name: 'Übergabeprotokoll', sichtbar: true, ist_einmalig: false, archiviert: false, archiviert_am: null, pdfs_zusammenfuehren: false,
  pdfs: [], email_config: null, schema: { sections: [{ id: 's1', title: 'Übergabe', fields: [
    { id: 'name_uebernehmender', type: 'text', label: 'Name Übernehmender' },
    { id: 'signatur_uebergebender', type: 'signature', label: 'Unterschrift Übergebender', required: true },
    { id: 'signatur_uebernehmender', type: 'signature', label: 'Unterschrift Übernehmender', required: true },
  ] }] } };
const FORMULAR = { id: 'af1', template_id: 'tpl1', fahrer_id: 'f1', status: 'draft', daten: {}, daten_geaendert_am: null, created_at: '2026-12-03T08:00:00Z',
  updated_at: '2026-12-03T08:00:00Z', eingereicht_am: null, pdf_url: null, pdf_paths: [], uebertragen_auf_id: null, uebertragen_von_id: null, bearbeiter_version: 1, gesehen_am: null };
const log = { patches: [] };

async function kontext(rolle) {
  const ctx = await b.newContext({ viewport: MOBIL ? { width: 390, height: 844 } : { width: 1280, height: 950 }, isMobile: MOBIL });
  await ctx.addInitScript(([uid, theme]) => { try { localStorage.setItem('maja-theme', theme); localStorage.setItem('maja-logistik-auth', JSON.stringify({
    access_token: 'x.eyJzdWIiOiJhZG1pbiJ9.y', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' } })); } catch { /* kein Speicher */ } }, [UID, THEME]);
  await ctx.route('**/*', async (r) => {
    const req = r.request(); const u = new URL(req.url());
    if (u.pathname.startsWith('/api/')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    if (u.hostname !== 'stub.supabase.co') return r.continue();
    const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
    const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
    const p = u.pathname; const m = req.method(); const sp = u.searchParams;
    if (p.startsWith('/auth/v1/user')) return json({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' });
    if (p.startsWith('/auth/') || p.startsWith('/realtime/')) return json({});
    if (p === '/rest/v1/app_users') { const a = { id: UID, role: rolle, email: 'a@m.de', vorname: 'Erika', nachname: 'Muster', aktiv: true, auftraggeber_id: null }; return json(obj ? a : [a]); }
    if (p === '/rest/v1/fahrer') { const fa = [{ id: 'f1', user_id: UID, aktiv: true, vorname: 'Kemal', nachname: 'Y', ist_unterkonto: false, haupt_user_id: null, user: null }]; return json(obj ? fa[0] : fa); }
    if (p === '/rest/v1/formular_templates') return json(obj ? TEMPLATE : [TEMPLATE]);
    if (p === '/rest/v1/ausgefuellte_formulare') {
      if (m === 'PATCH') { const x = JSON.parse(req.postData() ?? '{}'); log.patches.push(x); Object.assign(FORMULAR, x); return json(obj ? FORMULAR : [FORMULAR]); }
      if (rolle === 'admin') {
        const row = { ...FORMULAR, fahrer: { user_id: UID, user: { email: 'k@x.de', vorname: 'Kemal', nachname: 'Y' } }, template: TEMPLATE, email_send_log: [], email_versendet_am: null,
          zwischenprotokoll_url: null, zwischenprotokoll_erstellt_am: null, zwischenprotokoll_status: null, zwischenprotokoll_fehler: null, zwischenprotokoll_versendet_am: null, pdf_status: null, pdf_fehler: null };
        return json(obj ? row : [row]);
      }
      if ((sp.get('id') ?? '') === 'eq.af1') return json(obj ? FORMULAR : [FORMULAR]);
      return json(obj ? null : [FORMULAR]);
    }
    return json(obj ? null : []);
  });
  return ctx;
}

const b = await pw.chromium.launch(START);
const ctx = await kontext('fahrer');
const pg = await ctx.newPage();
const fehler = []; pg.on('pageerror', (e) => fehler.push(e.message));
const bild = (name, seite = pg) => seite.screenshot({ path: `${OUT}/${name}_${THEME}${MOBIL ? '_mobil' : ''}.png`, fullPage: true });
const feld = (id) => pg.locator(`[data-unterschrift="${id}"]`);

await pg.goto(`${BASIS}/formular/af1`);
await feld('signatur_uebergebender').waitFor({ timeout: 20000 });

// ---- 1) Pflichtfelder offen → Absenden blockiert
await pg.getByRole('button', { name: 'Endgültig abschließen' }).click();
await pg.getByText(/Bitte fülle die Pflichtfelder aus/).waitFor({ timeout: 5000 });
pr('Ohne Unterschriften: Absenden blockiert (Pflichtfelder)', !log.patches.some((x) => x.status === 'submitted'));

// ---- 2) Offline: Unterschrift Übergebender verweigern (mit Anmerkung)
await ctx.setOffline(true);
await feld('signatur_uebergebender').getByRole('button', { name: 'Unterschrift verweigert' }).click();
await pg.getByText('Unterschrift als verweigert markieren?').waitFor({ timeout: 5000 });
await pg.getByLabel('Anmerkung (optional)').fill('Kunde nicht anwesend');
await bild('bestaetigung');
await pg.getByRole('button', { name: 'Als verweigert markieren' }).click();
const stempel = feld('signatur_uebergebender').getByTestId('stempel-verweigert');
await stempel.waitFor({ timeout: 5000 });
pr('Stempel im Feld (PNG), Info mit Datum/Uhrzeit und Anmerkung', (await stempel.getAttribute('src'))?.startsWith('data:image/png')
  && /Unterschrift verweigert · \d\d\.\d\d\.\d{4}, \d\d:\d\d Uhr · Anmerkung: Kunde nicht anwesend/.test(await feld('signatur_uebergebender').getByTestId('verweigert-info').innerText()));
const stil = await stempel.evaluate((img) => { const btn = img.closest('button'); return { bg: getComputedStyle(btn).backgroundColor, filter: getComputedStyle(img).filter, imgFilter: getComputedStyle(btn).filter }; });
pr(`Stempel auf weißem Grund, nicht invertiert (${THEME})`, stil.bg === 'rgb(255, 255, 255)' && stil.filter === 'none' && stil.imgFilter === 'none', stil);
// Stempel-Pixel: dunkelrot vorhanden, Hintergrund transparent
const pixel = await stempel.evaluate(async (img) => {
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data;
  let rot = 0; let transparent = 0; for (let i = 0; i < d.length; i += 4) { if (d[i + 3] === 0) transparent++; else if (d[i] > 100 && d[i + 1] < 60 && d[i + 2] < 60) rot++; }
  return { rot, transparent, n: d.length / 4 };
});
pr('Stempelbild: dunkelrote Schrift/Rahmen, transparenter Hintergrund', pixel.rot > 1000 && pixel.transparent > pixel.n * 0.5, pixel);
pr('Unterschreiben gesperrt, solange markiert', await feld('signatur_uebergebender').getByRole('button', { name: /Unterschrift verweigert$/ }).first().isDisabled());
await bild('verweigert');
// lokal gesichert (IndexedDB), offline nichts an den Server
await pg.waitForTimeout(2500);
const lokal = await pg.evaluate(() => new Promise((ok) => {
  const req = indexedDB.open('maja-logistik-db');
  req.onerror = () => ok('');
  req.onsuccess = () => {
    const db = req.result; const store = [...db.objectStoreNames].find((n) => /draft/i.test(n));
    if (!store) { ok(''); return; }
    const g = db.transaction(store).objectStore(store).getAll();
    g.onsuccess = () => ok(JSON.stringify(g.result));
  };
}));
pr('Offline: Markierung lokal gesichert (verweigert, Zeitpunkt, Anmerkung, Stempelbild)', lokal.includes('"verweigert":true') && lokal.includes('Kunde nicht anwesend') && lokal.includes('data:image/png'));
const vorOnline = log.patches.length;
await ctx.setOffline(false);
await pg.evaluate(() => window.dispatchEvent(new Event('online')));
for (let i = 0; i < 60 && !log.patches.slice(vorOnline).some((x) => JSON.stringify(x).includes('"verweigert":true')); i++) await pg.waitForTimeout(200);
pr('Wieder online: Entwurf mit der Markierung an den Server abgeglichen', log.patches.slice(vorOnline).some((x) => x.daten?.signatur_uebergebender?.verweigert === true));

// ---- 3) Markierung entfernen → Unterschreiben wieder möglich; erneut markieren
await feld('signatur_uebergebender').getByRole('button', { name: 'Markierung entfernen' }).click();
await feld('signatur_uebergebender').getByText('Unterschrift erfassen').waitFor({ timeout: 5000 });
pr('Markierung entfernt: Feld wieder leer und unterschreibbar', !(await feld('signatur_uebergebender').getByRole('button', { name: 'Unterschrift erfassen' }).isDisabled()));
await feld('signatur_uebergebender').getByRole('button', { name: 'Unterschrift verweigert' }).click();
await pg.getByRole('button', { name: 'Als verweigert markieren' }).click();
await stempel.waitFor({ timeout: 5000 });

// ---- 4) Zweites Feld normal unterschreiben (unabhängig)
await feld('signatur_uebernehmender').getByRole('button', { name: 'Unterschrift erfassen' }).click();
const canvas = pg.locator('canvas').last();
await canvas.waitFor({ timeout: 5000 });
const box = await canvas.boundingBox();
await pg.mouse.move(box.x + 40, box.y + box.height / 2); await pg.mouse.down();
for (let i = 1; i <= 12; i++) await pg.mouse.move(box.x + 40 + i * 20, box.y + box.height / 2 + (i % 2 ? -25 : 25));
await pg.mouse.up();
await pg.getByRole('button', { name: 'Bestätigen' }).click();
await feld('signatur_uebernehmender').locator('img').waitFor({ timeout: 5000 });
pr('Zwei Felder unabhängig: Übergebender verweigert, Übernehmender unterschrieben', await feld('signatur_uebergebender').getByTestId('stempel-verweigert').count() === 1
  && await feld('signatur_uebernehmender').getByTestId('stempel-verweigert').count() === 0
  && await feld('signatur_uebernehmender').getByRole('button', { name: 'Unterschrift verweigert' }).isVisible());

// ---- 5) Absenden: Pflichtfelder erfüllt
await pg.getByRole('button', { name: 'Endgültig abschließen' }).click();
for (let i = 0; i < 80 && !log.patches.some((x) => x.status === 'submitted'); i++) await pg.waitForTimeout(150);
const ab = log.patches.find((x) => x.status === 'submitted');
pr('Formular absendbar: verweigert = {verweigert, zeitpunkt, anmerkung, bild}, zweites Feld Unterschrift, Name nicht befüllt',
  ab?.daten?.signatur_uebergebender?.verweigert === true && typeof ab.daten.signatur_uebergebender.zeitpunkt === 'string' && ab.daten.signatur_uebergebender.anmerkung === null
  && ab.daten.signatur_uebergebender.bild.startsWith('data:image/png') && typeof ab.daten.signatur_uebernehmender === 'string' && ab.daten.signatur_uebernehmender.startsWith('data:image/png')
  && !ab.daten.name_uebernehmender, ab && { ...ab, daten: Object.keys(ab.daten) });
await bild('abgesendet');
pr('Keine Fehler im Fahrer-Ablauf', fehler.length === 0, fehler);
await ctx.close();

// ---- 6) Eingänge (Admin): Badge
const actx = await kontext('admin');
const apg = await actx.newPage();
await apg.goto(`${BASIS}/eingaenge`);
const badge = apg.getByTestId('badge-unterschrift-verweigert').first();
await badge.waitFor({ timeout: 20000 });
pr('Eingänge: Badge „Unterschrift verweigert" (Tooltip mit Feld)', (await badge.innerText()) === 'Unterschrift verweigert' && (await badge.getAttribute('title')).includes('Unterschrift Übergebender'));
await bild('eingaenge_badge', apg);
await actx.close();

await b.close();
console.log(f ? `${f} FEHLER` : 'alle ok');
process.exit(f ? 1 : 0);
