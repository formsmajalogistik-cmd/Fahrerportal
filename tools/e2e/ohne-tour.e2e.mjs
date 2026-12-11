// Browsertest: Formular „ohne Tour erledigt" (Migration 127) in Eingänge.
//   * „Ohne Tour erledigt" (Notiz) → verschwindet aus „nicht verknüpft",
//     Zähler sinkt (Ansicht + Eingänge-Badge), Filter „Ohne Tour erledigt"
//     zeigt es mit wer/wann/Notiz, Suche findet es
//   * „Markierung entfernen" → wieder „nicht verknüpft"
//   * Mehrfachauswahl „Ausgewählte ohne Tour erledigen"
//   * Später mit Tour verknüpft → Markierung weg (Datenbank-Trigger, hier
//     nachgebildet), normal verknüpft; Protokoll
//   * Test-Konto: keine Aktion sichtbar
// Argumente: <Ausgabeordner> <light|dark> [mobil]
import { pw, START, BASIS } from './basis.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const UID = '00000000-0000-0000-0000-0000000000a1';
let f = 0; const pr = (n, c, i) => { if (c) console.log('  ok  ', n); else { f++; console.log('  FAIL', n, i === undefined ? '' : JSON.stringify(i).slice(0, 600)); } };
const rolle = { wert: 'admin' };

const TEMPLATE = { id: 'tpl1', name: 'Übergabe', pdfs_zusammenfuehren: false, email_config: null, pdfs: [],
  schema: { sections: [{ id: 's', title: 'S', fields: [{ id: 'kennzeichen', type: 'text', label: 'Kennzeichen' }, { id: 'kundenname', type: 'text', label: 'Kunde' }] }] } };
const F = (id, kz, kunde, gesehen = null) => ({
  id, template_id: 'tpl1', fahrer_id: 'f1', status: 'submitted', created_at: '2026-12-10T08:00:00Z', gesehen_am: gesehen,
  daten: { kennzeichen: kz, kundenname: kunde }, pdf_paths: null, pdf_status: null, pdf_fehler: null, email_send_log: [], email_versendet_am: null,
  uebertragen_von_id: null, uebertragen_auf_id: null, zwischenprotokoll_url: null, zwischenprotokoll_erstellt_am: null, zwischenprotokoll_status: null,
  zwischenprotokoll_fehler: null, zwischenprotokoll_versendet_am: null,
  fahrer: { user_id: 'uf', user: { email: 'k@x.de', vorname: 'Kemal', nachname: 'Y' } }, template: TEMPLATE,
});
const FORM = { f1: F('f1', 'TEST-1', 'Testkunde'), f2: F('f2', 'HB-B 2', 'Autohaus B'), f3: F('f3', 'HB-C 3', 'Autohaus C'), f4: F('f4', 'HB-D 4', 'Autohaus D', '2026-12-10T09:00:00Z') };
const TOUREN = { T1: { id: 'T1', tour_id: 'T-1', eingang_id: 'f4', eingang_id_bc: null, tourenart: 'AB', start_stadt: 'Bremen', ziel_stadt: 'Hamburg', startdatum: '2026-12-10', enddatum: '2026-12-10', kennzeichen: ['HB-D 4'], auftraggeber_id: 'ag1', fahrer_id: 'f1' },
  T2: { id: 'T2', tour_id: 'T-2', eingang_id: null, eingang_id_bc: null, tourenart: 'AB', start_stadt: 'Kiel', ziel_stadt: 'Lübeck', startdatum: '2026-12-10', enddatum: '2026-12-10', kennzeichen: ['HB-C 3'], auftraggeber_id: 'ag1', fahrer_id: 'f1' } };
const MARK = new Map(); const PROT = []; const log = { rpc: [], countAbfragen: 0 };
const name = 'Ad Min';
const markieren = (ids, notiz) => {
  let n = 0;
  for (const id of ids) {
    const verknuepft = Object.values(TOUREN).some((t) => t.eingang_id === id || t.eingang_id_bc === id);
    if (FORM[id]?.status !== 'submitted' || verknuepft || MARK.has(id)) continue;
    MARK.set(id, { formular_id: id, notiz, gesetzt_am: '2026-12-11T10:00:00Z', gesetzt_von_name: name });
    PROT.push({ id: `p${PROT.length}`, formular_id: id, aktion: 'erledigt', notiz, tour_id: null, wer_name: name, wann: '2026-12-11T10:00:00Z' });
    FORM[id].gesehen_am = FORM[id].gesehen_am ?? '2026-12-11T10:00:00Z';
    n++;
  }
  return n;
};

const b = await pw.chromium.launch(START);
const ctx = await b.newContext({ viewport: MOBIL ? { width: 390, height: 844 } : { width: 1280, height: 950 }, isMobile: MOBIL });
await ctx.addInitScript(([uid, theme]) => { try { localStorage.setItem('maja-theme', theme); localStorage.setItem('maja-logistik-auth', JSON.stringify({
  access_token: 'x.eyJzdWIiOiJhZG1pbiJ9.y', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' } })); } catch { /* */ } }, [UID, THEME]);
await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url()); const m = req.method();
  const json = (x, status = 200, headers = {}) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x), headers });
  const body = () => { try { return JSON.parse(req.postData() || 'null'); } catch { return null; } };
  if (u.pathname.startsWith('/api/')) return json({ ok: true });
  if (u.hostname !== 'stub.supabase.co') return r.continue();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  const p = u.pathname; const sp = u.searchParams;
  const inW = (k) => (sp.get(k) ?? '').replace(/^in\.\(|\)$/g, '').split(',').map((x) => x.replace(/"/g, '')).filter(Boolean);
  const eqW = (k) => (sp.get(k) ?? '').replace(/^eq\./, '');
  if (p.startsWith('/auth/v1/user')) return json({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' });
  if (p === '/rest/v1/app_users') { const a = { id: UID, role: rolle.wert, email: 'a@m.de', vorname: 'Ad', nachname: 'Min', aktiv: true }; return json(obj ? a : [a]); }
  if (p === '/rest/v1/ausgefuellte_formulare') {
    if (m === 'HEAD' || (sp.get('select') === 'id' && req.headers()['prefer']?.includes('count'))) {
      // Zähler: ungesehene (Badge) bzw. Tabs
      let l = Object.values(FORM).filter((x) => !sp.get('status') || x.status === eqW('status'));
      if ((sp.get('gesehen_am') ?? '') === 'is.null') { log.countAbfragen++; l = l.filter((x) => !x.gesehen_am); }
      return r.fulfill({ status: 200, contentType: 'application/json', body: '[]', headers: { 'content-range': `0-0/${l.length}`, 'access-control-expose-headers': 'content-range', 'access-control-allow-origin': '*' } });
    }
    if (m === 'PATCH') { const id = eqW('id'); const x = body(); if (FORM[id]) Object.assign(FORM[id], x); return json([]); }
    const id = eqW('id'); if (id) return json(obj ? FORM[id] ?? null : [FORM[id]].filter(Boolean));
    return json(Object.values(FORM));
  }
  if (p === '/rest/v1/formular_ohne_tour') { const ids = inW('formular_id'); return json([...MARK.values()].filter((x) => !ids.length || ids.includes(x.formular_id))); }
  if (p === '/rest/v1/formular_ohne_tour_protokoll') return json(PROT.filter((x) => x.formular_id === eqW('formular_id')).slice().reverse());
  if (p === '/rest/v1/rpc/formular_ohne_tour_setzen') { const x = body(); log.rpc.push(['setzen', x]); return json(markieren(x.p_ids, x.p_notiz)); }
  if (p === '/rest/v1/rpc/formular_ohne_tour_entfernen') {
    const x = body(); log.rpc.push(['entfernen', x]); const had = MARK.delete(x.p_id);
    if (had) PROT.push({ id: `p${PROT.length}`, formular_id: x.p_id, aktion: 'entfernt', notiz: null, tour_id: null, wer_name: name, wann: '2026-12-11T11:00:00Z' });
    return json(had);
  }
  if (p === '/rest/v1/touren') {
    if (m === 'PATCH') {
      const id = eqW('id'); const x = body(); Object.assign(TOUREN[id], x);
      // Trigger touren_ohne_tour_aufheben (Migration 127) nachgebildet
      for (const fid of [TOUREN[id].eingang_id, TOUREN[id].eingang_id_bc]) {
        if (fid && MARK.delete(fid)) PROT.push({ id: `p${PROT.length}`, formular_id: fid, aktion: 'verknuepft', notiz: null, tour_id: id, wer_name: name, wann: '2026-12-11T12:00:00Z' });
      }
      return json([]);
    }
    const or = (sp.get('or') ?? '').replace(/^\(/, '').replace(/\)$/, '').replace(/"/g, '');
    let l = Object.values(TOUREN);
    if (or.startsWith('eingang_id.in.')) { const ids = /eingang_id\.in\.\(([^)]*)\)/.exec(or)[1].split(','); l = l.filter((t) => ids.includes(t.eingang_id) || ids.includes(t.eingang_id_bc)); }
    else if (or.startsWith('eingang_id.is.null')) l = l.filter((t) => !t.eingang_id);
    return json(obj ? l[0] ?? null : l.map((t) => ({ ...t, auftraggeber: { name: 'AG' }, fahrer: null })));
  }
  if (p === '/rest/v1/pdf_jobs') return json(obj ? null : []);
  return json(obj ? null : []);
});
const pg = await ctx.newPage();
const fehler = []; pg.on('pageerror', (e) => fehler.push(e.message));
const ansicht = (t) => pg.getByTestId('eingang-ansicht').getByRole('button', { name: new RegExp(`^${t}`) });
const zahl = async (t) => Number(/\((\d+)\)/.exec(await ansicht(t).innerText())?.[1] ?? -1);
const badge = async () => { const l = pg.locator('[aria-label$="ungesehene Eingänge"]').first(); return (await l.count()) ? (/^(\d+)/.exec(await l.getAttribute('aria-label'))?.[1] ?? '0') : '0'; };
const karte = (kz) => pg.locator('li.card').filter({ hasText: kz });

await pg.goto(`${BASIS}/eingaenge`);
await pg.getByTestId('eingang-ansicht').waitFor({ timeout: 20000 });
await pg.waitForTimeout(800);
pr('Start: „Nicht verknüpft (3)", Badge 3 ungesehene', await zahl('Nicht verknüpft') === 3 && await karte('HB-D 4').count() === 0, [await zahl('Nicht verknüpft'), await badge()]);
const badgeVorher = await badge();

// ---- 1) Einzeln ohne Tour erledigen
await karte('TEST-1').getByRole('button', { name: 'Ohne Tour erledigt' }).click();
await pg.getByTestId('ohne-tour-dialog').waitFor();
await pg.locator('#ohne-tour-notiz').fill('Testformular vom Schulungstag');
await pg.screenshot({ path: `${OUT}/ohne_tour_dialog_${THEME}${MOBIL ? '_mobil' : ''}.png` });
await pg.getByTestId('ohne-tour-dialog').getByRole('button', { name: 'Ohne Tour erledigt' }).click();
await pg.waitForTimeout(1200);
pr('Markiert: RPC mit Notiz, verschwindet aus „nicht verknüpft", Zähler 3 → 2', log.rpc.some(([a, x]) => a === 'setzen' && x.p_ids.join() === 'f1' && x.p_notiz === 'Testformular vom Schulungstag')
  && await karte('TEST-1').count() === 0 && await zahl('Nicht verknüpft') === 2, log.rpc);
pr('Eingänge-Badge sinkt 3 → 2 (gesehen gesetzt, Zähler neu geladen)', badgeVorher === '3' && (await badge()) === '2', [badgeVorher, await badge()]);
await ansicht('Ohne Tour erledigt').click();
await karte('TEST-1').waitFor({ timeout: 5000 });
const k1 = await karte('TEST-1').innerText();
pr('Filter „Ohne Tour erledigt (1)": Badge, wer/wann/Notiz', await zahl('Ohne Tour erledigt') === 1 && k1.includes('Ohne Tour erledigt') && k1.includes('Ad Min') && k1.includes('Testformular vom Schulungstag'), k1);
await karte('TEST-1').getByText('Protokoll').click();
await pg.getByTestId('ohne-tour-protokoll').getByText(/Ohne Tour erledigt · Ad Min — Testformular/).waitFor({ timeout: 5000 });
pr('Protokoll: Eintrag mit wer/Notiz', true);
await pg.screenshot({ path: `${OUT}/ohne_tour_filter_${THEME}${MOBIL ? '_mobil' : ''}.png`, fullPage: true });
await ansicht('Alle eingereichten').click();
await pg.locator('#eingang-suche').fill('schulungstag');
await pg.waitForTimeout(300);
pr('Suche findet es über die Notiz (Ansicht „Alle")', await pg.locator('li.card').count() === 1 && await karte('TEST-1').count() === 1);
await pg.locator('#eingang-suche').fill('');

// ---- 2) Rückgängig
await ansicht('Ohne Tour erledigt').click();
await karte('TEST-1').getByRole('button', { name: 'Markierung entfernen' }).click();
await pg.waitForTimeout(600);
await ansicht('Nicht verknüpft').click();
pr('Markierung entfernt → wieder „nicht verknüpft" (3), Protokoll „entfernt"', await karte('TEST-1').count() === 1 && await zahl('Nicht verknüpft') === 3 && PROT.at(-1).aktion === 'entfernt');

// ---- 3) Mehrfachauswahl
await karte('TEST-1').getByLabel('Formular auswählen').check();
await karte('HB-C 3').getByLabel('Formular auswählen').check();
await pg.getByTestId('bulk-ohne-tour').click();
await pg.getByTestId('ohne-tour-dialog').getByRole('button', { name: 'Ohne Tour erledigt' }).click();
await pg.waitForTimeout(1200);
pr('Mehrfachauswahl: 2 Formulare in einem Aufruf erledigt, „nicht verknüpft" (1)', log.rpc.some(([a, x]) => a === 'setzen' && x.p_ids.sort().join() === 'f1,f3') && await zahl('Nicht verknüpft') === 1 && await zahl('Ohne Tour erledigt') === 2);

// ---- 4) Später doch verknüpfen
await ansicht('Ohne Tour erledigt').click();
await karte('HB-C 3').getByRole('button', { name: 'Mit Tour verknüpfen' }).click();
await pg.getByRole('button', { name: /T-2/ }).first().click({ timeout: 15000 });
for (let i = 0; i < 30 && TOUREN.T2.eingang_id !== 'f3'; i++) {
  const ok = pg.locator('[aria-labelledby="abgleich-titel"]').getByRole('button').last();
  if (await ok.isVisible().catch(() => false)) await ok.click().catch(() => {});
  await pg.waitForTimeout(200);
}
await pg.waitForTimeout(800);
// Routen-Dialog nach dem Verknüpfen (keine Routen im Stub) schließen
const schliessen = pg.getByRole('button', { name: 'Schließen', exact: true }).last();
if (await schliessen.isVisible().catch(() => false)) await schliessen.click();
await pg.waitForTimeout(1200);
await ansicht('Alle eingereichten').click();
const k3 = await karte('HB-C 3').innerText();
pr('Später verknüpft: Markierung weg, normal verknüpft, Protokoll „verknuepft"', TOUREN.T2.eingang_id === 'f3' && !MARK.has('f3') && k3.includes('Verknüpft · T-2') && !k3.includes('Ohne Tour erledigt') && PROT.some((x) => x.formular_id === 'f3' && x.aktion === 'verknuepft'), k3);
pr('Keine Seitenfehler', fehler.length === 0, fehler);

// ---- 5) Test-Konto: keine Aktion
if (!MOBIL) {
  rolle.wert = 'test';
  await pg.goto(`${BASIS}/eingaenge`);
  await pg.waitForTimeout(2500);
  pr('Test-Konto: weder „Ohne Tour erledigt" noch Mehrfachauswahl', await pg.getByRole('button', { name: 'Ohne Tour erledigt' }).count() === 0 && await pg.getByTestId('bulk-ohne-tour').count() === 0);
}
await b.close();
console.log(f ? `${f} FEHLER` : 'alle ok');
process.exit(f ? 1 : 0);
