// Browsertest: Adressen/Kundenname eines abgeschickten Formulars nachträglich
// korrigieren (Migration 127).
//   * Dialog zeigt NUR korrigierbare Felder (Adresse, Kundenname) — nicht
//     Kennzeichen, FIN, km, Unterschrift, Fotos
//   * Pflichtangaben (Grund, Einverständnis, Datum) vor „Weiter"
//   * Gegenüberstellung alt → neu; Speichern über die Server-Funktion
//   * bisherige PDFs als _v1 gesichert (vor dem Hochladen), neue PDFs mit
//     Korrekturvermerk (nur auf der Seite mit korrigierten Feldern)
//   * Tour: Vergleich, Übernahme NUR mit Haken (Default aus), Protokoll
//   * Tour auf gesperrter E-Rechnung mit eingebettetem Protokoll → Hinweis,
//     Rechnung unverändert
//   * „Korrigiertes Protokoll senden" verschickt die neue Fassung
//   * Verlauf + Original; Rückgängig = neue Version
//   * Test-Konto: keine Korrektur möglich
// Argumente: <Ausgabeordner> <light|dark> [mobil]
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { pw, START, BASIS } from './basis.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const UID = '00000000-0000-0000-0000-0000000000a1';
let f = 0; const pr = (n, c, i) => { if (c) console.log('  ok  ', n); else { f++; console.log('  FAIL', n, i === undefined ? '' : JSON.stringify(i).slice(0, 700)); } };
const rolle = { wert: 'admin' };

const vd = await PDFDocument.create(); vd.addPage([595, 842]); await vd.embedFont(StandardFonts.Helvetica);
const VORLAGE = Buffer.from(await vd.save());
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');
const TEMPLATE = {
  id: 'tpl1', name: 'Übergabe', pdfs_zusammenfuehren: true,
  email_config: { enabled: true, empfaenger: ['kunde@x.de'], betreff: 'Übergabeprotokoll {kennzeichen}', text: 'Anbei', attach_pdf_ids: ['gesamt'] },
  schema: { sections: [{ id: 's', title: 'S', fields: [
    { id: 'kennzeichen', type: 'text', label: 'Kennzeichen' },
    { id: 'fin', type: 'text', label: 'FIN' },
    { id: 'km_stand', type: 'number', label: 'km-Stand' },
    { id: 'kundenname', type: 'text', label: 'Kundenname' },
    { id: 'uebergabe_adresse', type: 'address', label: 'Adresse Ziel', vorschlaege: { enabled: true } },
    { id: 'sig_kunde', type: 'signature', label: 'Unterschrift Kunde' },
    { id: 'foto_front', type: 'photo', label: 'Foto Front' },
  ] }] },
  pdfs: [
    { id: 'protokoll', name: 'Protokoll', path: 'tpl1/p.pdf', filename_pattern: 'Uebergabe_{kennzeichen}', field_mapping: {
      kennzeichen: { type: 'text', page: 1, x: 300, y: 760 }, kundenname: { type: 'text', page: 1, x: 300, y: 740 },
      'uebergabe_adresse.strasse': { type: 'text', page: 1, x: 300, y: 720 }, 'uebergabe_adresse.stadt': { type: 'text', page: 1, x: 300, y: 700 } } },
    { id: 'fotos', name: 'Fotos', path: 'tpl1/f.pdf', field_mapping: { foto_front: { type: 'photo', page: 1, x: 300, y: 500, width: 200, height: 150 } } },
  ],
};
const ORDNER = 'Maja-Logistik/Formulare/2026-12/2026-12-09_HB-K_1_Übergabe';
const DATEN = { kennzeichen: 'HB-K 1', fin: 'WVW123', km_stand: 12345, kundenname: 'Autohaus Mueler', uebergabe_adresse: { strasse: 'Hafenweg 1', plz: '28195', stadt: 'Bremen' },
  sig_kunde: { bild: 'data:image/png;base64,AAAA' }, foto_front: { storage_path: `${ORDNER}/front.jpg` } };
const FORM = {
  id: 'f1', template_id: 'tpl1', fahrer_id: 'f1', status: 'submitted', created_at: '2026-12-09T08:00:00Z', gesehen_am: '2026-12-09T09:00:00Z',
  daten: structuredClone(DATEN), daten_original: null,
  pdf_paths: [{ pdf_id: 'gesamt', pdf_name: 'Gesamt-PDF', filename: 'Uebergabe_HB-K_1.pdf', onedrive_path: `${ORDNER}/Uebergabe_HB-K_1.pdf` }],
  pdf_teile: [{ teil: 'protokoll', pdf_ids: ['protokoll'], filename: 'Uebergabe_HB-K_1_Protokoll.pdf', onedrive_path: `${ORDNER}/Uebergabe_HB-K_1_Protokoll.pdf`, sha256: 'a'.repeat(64), bytes: 10 }],
  pdf_status: 'ok', pdf_fehler: null, email_send_log: [{ type: 'confirmation', recipients: ['kunde@x.de'], sent_at: '2026-12-09T10:00:00Z', success: true }], email_versendet_am: '2026-12-09T10:00:00Z',
  uebertragen_von_id: null, uebertragen_auf_id: null, zwischenprotokoll_url: null, zwischenprotokoll_erstellt_am: null, zwischenprotokoll_status: null, zwischenprotokoll_fehler: null, zwischenprotokoll_versendet_am: null,
  fahrer: { user_id: 'uf', user: { email: 'k@x.de', vorname: 'Kemal', nachname: 'Y' } }, template: TEMPLATE,
};
const TOUR = { id: 'T1', tour_id: 'T-1', eingang_id: 'f1', eingang_id_bc: null, kundenname: 'Autohaus Mueler', strasse_start: 'Lager 2', plz_start: '28816', start_stadt: 'Stuhr', adresse_start: 'Lager 2, 28816 Stuhr',
  strasse_ziel: 'Hafenweg 1', plz_ziel: '28195', ziel_stadt: 'Bremen', adresse_ziel: 'Hafenweg 1, 28195 Bremen', strasse_rueckfuehrung: null, plz_rueckfuehrung: null, rueckfuehrung_stadt: null, adresse_rueckfuehrung: null };
const drive = new Map([[FORM.pdf_paths[0].onedrive_path, VORLAGE], [FORM.pdf_teile[0].onedrive_path, VORLAGE]]);
const KORR = []; const log = { versionieren: [], uploads: [], reihenfolge: [], tourPatch: [], tourAend: [], mails: [], rechnungPatch: 0, rpc: [] };
let job = null;
const korrigierbar = new Set(['kundenname', 'uebergabe_adresse']);   // = Server-Regel für dieses Template (DB-Test prüft die Regel selbst)

const b = await pw.chromium.launch(START);
const ctx = await b.newContext({ viewport: MOBIL ? { width: 390, height: 844 } : { width: 1280, height: 950 }, isMobile: MOBIL });
await ctx.addInitScript(([uid, theme]) => { try { localStorage.setItem('maja-theme', theme); localStorage.setItem('maja-logistik-auth', JSON.stringify({
  access_token: 'x.eyJzdWIiOiJhZG1pbiJ9.y', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' } })); } catch { /* */ } }, [UID, THEME]);
await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url()); const m = req.method();
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const body = () => { try { return JSON.parse(req.postData() || 'null'); } catch { return null; } };
  const p = u.pathname; const sp = u.searchParams;
  if (p.startsWith('/api/onedrive')) {
    const a = sp.get('action');
    if (a === 'versionieren') {
      const x = body(); log.versionieren.push(x.paths); log.reihenfolge.push('versionieren');
      const versionen = {};
      for (const pfad of x.paths) {
        if (!drive.has(pfad)) { versionen[pfad] = null; continue; }
        const neu = pfad.replace(/\.pdf$/, '_v1.pdf'); drive.set(neu, drive.get(pfad)); drive.delete(pfad); versionen[pfad] = neu.split('/').pop();
      }
      return json({ ok: true, versionen });
    }
    if (a === 'upload') { const x = body(); drive.set(x.path, Buffer.from(x.content_base64, 'base64')); log.uploads.push(x.path); log.reihenfolge.push(`upload ${x.path.split('/').pop()}`); return json({ ok: true, path: x.path }); }
    if (a === 'download' || (m === 'GET' && !a)) return r.fulfill({ status: 200, contentType: 'image/jpeg', body: JPEG });
    return json({ ok: true });
  }
  if (p.startsWith('/api/emails')) { if (m === 'POST') log.mails.push(body()); return json({ ok: true, missing: [], attached: 1, bereits_gesendet: false }); }
  if (p.startsWith('/api/')) return json({ ok: true });
  if (u.hostname !== 'stub.supabase.co') return r.continue();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  const eqW = (k) => (sp.get(k) ?? '').replace(/^eq\./, '');
  const sel = sp.get('select') ?? '';
  if (p.startsWith('/storage/v1/object')) return r.fulfill({ status: 200, contentType: 'application/pdf', body: VORLAGE });
  if (p.startsWith('/auth/v1/user')) return json({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' });
  if (p === '/rest/v1/app_users') { const a = { id: UID, role: rolle.wert, email: 'a@m.de', vorname: 'Ad', nachname: 'Min', aktiv: true }; return json(obj ? a : [a]); }
  if (p === '/rest/v1/ausgefuellte_formulare') {
    if (m === 'HEAD') return r.fulfill({ status: 200, body: '', headers: { 'content-range': '0-0/0', 'access-control-expose-headers': 'content-range' } });
    if (m === 'PATCH') { Object.assign(FORM, body()); return json(obj ? FORM : [FORM]); }
    if (sel === 'daten_original') return json(obj ? { daten_original: FORM.daten_original } : [{ daten_original: FORM.daten_original }]);
    if (sel === 'daten') return json(obj ? { daten: FORM.daten } : [{ daten: FORM.daten }]);
    return json(obj ? FORM : [FORM]);
  }
  if (p === '/rest/v1/formular_korrekturen') return json(KORR.filter((k) => !sp.get('formular_id') || sp.get('formular_id').includes(k.formular_id)).slice().sort((a, c) => c.version - a.version));
  if (p === '/rest/v1/rpc/formular_korrigieren') {
    const x = body(); log.rpc.push(x);
    const fremd = Object.keys(x.p_werte).filter((k) => !korrigierbar.has(k));
    if (fremd.length) return json({ code: '42501', message: `FELD_NICHT_KORRIGIERBAR: ${fremd[0]}` }, 403);
    if (!x.p_grund?.trim() || !x.p_einverstaendnis_von?.trim()) return json({ code: 'P0001', message: 'KORREKTUR_GRUND_FEHLT' }, 400);
    const labels = Object.fromEntries(TEMPLATE.schema.sections[0].fields.map((y) => [y.id, y.label]));
    const aend = Object.entries(x.p_werte).map(([feld, neu]) => ({ feld, label: labels[feld], alt: FORM.daten[feld], neu }));
    const version = KORR.length + 1;
    KORR.push({ id: `k${version}`, formular_id: 'f1', version, aenderungen: aend, felder: Object.keys(x.p_werte), grund: x.p_grund, einverstaendnis_von: x.p_einverstaendnis_von,
      einverstaendnis_datum: x.p_einverstaendnis_datum, rueckgaengig_von: x.p_rueckgaengig_von, erzeugt_am: '2026-12-11T10:00:00Z', erzeugt_von_name: 'Ad Min' });
    FORM.daten_original = FORM.daten_original ?? structuredClone(FORM.daten);
    Object.assign(FORM.daten, x.p_werte);
    return json({ version, aenderungen: aend });
  }
  if (p === '/rest/v1/pdf_jobs') {
    if (m === 'POST') { job = { ...body(), id: 'job1', halter: null, lease_bis: null, gestartet_am: new Date().toISOString(), aktualisiert_am: null, fehler: null }; return json(obj ? job : [job], 201); }
    if (m === 'PATCH') { Object.assign(job, body()); return json([{ id: 'job1' }]); }
    if ((sp.get('status') ?? '').startsWith('in.')) return json(obj ? null : []);
    return job ? json(obj ? job : [job]) : json(obj ? null : []);
  }
  if (p === '/rest/v1/rpc/pdf_job_beanspruchen' || p === '/rest/v1/rpc/pdf_job_puls') return json(true);
  if (p === '/rest/v1/touren') {
    if (m === 'PATCH') { log.tourPatch.push(body()); Object.assign(TOUR, body()); return json([]); }
    if (sel.includes('eingang_id, eingang_id_bc') || sel.startsWith('id,tour_id,eingang_id') || sel.startsWith('id, tour_id, eingang_id')) return json([TOUR]);
    return json(obj ? TOUR : [TOUR]);
  }
  if (p === '/rest/v1/tour_aenderungen') { if (m === 'POST') log.tourAend.push(...[body()].flat()); return json([], 201); }
  if (p === '/rest/v1/rechnungspositionen') return json([{ rechnung: { id: 'r9', rechnungsnummer: 'Re_26/4711', status: 'offen' } }]);
  if (p === '/rest/v1/rechnung_anlagen') return json([{ rechnung_id: 'r9', art: 'eingebettet' }]);
  if (p === '/rest/v1/rechnungen' && m !== 'GET') { log.rechnungPatch++; return json([]); }
  if (p === '/rest/v1/feld_vorschlaege') { if (sel === 'anzahl') { log.poolAbfrage = `${sp.get('feld_typ')}|${sp.get('wert')}`; return json(obj ? { anzahl: 1 } : [{ anzahl: 1 }]); } return json([]); }
  return json(obj ? null : []);
});
const pg = await ctx.newPage();
const fehler = []; pg.on('pageerror', (e) => fehler.push(e.message));
pg.on('dialog', (d) => d.accept());
async function pdfText(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const seiten = [];
  for (let i = 1; i <= doc.numPages; i++) seiten.push((await (await doc.getPage(i)).getTextContent()).items.map((it) => it.str ?? '').join(' '));
  return seiten;
}

await pg.goto(`${BASIS}/eingaenge`);
// Das Formular ist mit einer Tour verknüpft → Ansicht „Alle eingereichten"
await pg.getByTestId('eingang-ansicht').getByRole('button', { name: /^Alle eingereichten/ }).click({ timeout: 20000 });
await pg.getByRole('button', { name: 'Angaben korrigieren' }).waitFor({ timeout: 20000 });
await pg.getByRole('button', { name: 'Angaben korrigieren' }).click();
const dlg = pg.getByTestId('korrektur-dialog');
await dlg.waitFor();
const felder = await pg.getByTestId('korrektur-felder').locator('[data-feld]').evaluateAll((l) => l.map((e) => e.getAttribute('data-feld')));
pr('Dialog zeigt nur Adresse + Kundenname (nicht Kennzeichen, FIN, km, Unterschrift, Foto)', JSON.stringify(felder.sort()) === '["kundenname","uebergabe_adresse"]', felder);
await pg.locator('#korr-kundenname').fill('Autohaus Müller');
const strasse = pg.getByTestId('korrektur-felder').locator('[data-feld="uebergabe_adresse"] input').first();
await strasse.fill('Hafenweg 11');
pr('Pflichtangaben: „Weiter" gesperrt ohne Grund/Einverständnis', await dlg.getByRole('button', { name: 'Weiter zur Gegenüberstellung' }).isDisabled());
await pg.locator('#korr-grund').fill('falsche Hausnummer vom Fahrer angegeben');
await pg.locator('#korr-einverstaendnis').fill('Fahrer Kemal Y. und Herr Müller, Autohaus');
await pg.screenshot({ path: `${OUT}/korrektur_eingabe_${THEME}${MOBIL ? '_mobil' : ''}.png`, fullPage: true });
await dlg.getByRole('button', { name: 'Weiter zur Gegenüberstellung' }).click();
const vgl = await pg.getByTestId('korrektur-vergleich').innerText();
pr('Gegenüberstellung alt → neu', vgl.includes('Autohaus Mueler') && vgl.includes('Autohaus Müller') && vgl.includes('Hafenweg 1, 28195 Bremen') && vgl.includes('Hafenweg 11, 28195 Bremen'), vgl);
await pg.screenshot({ path: `${OUT}/korrektur_vergleich_${THEME}${MOBIL ? '_mobil' : ''}.png` });
await dlg.getByRole('button', { name: 'Korrektur speichern' }).click();
await pg.getByTestId('korrektur-ergebnis').waitFor({ timeout: 60000 });
const rpc1 = log.rpc[0];
pr('Server-Funktion mit nur den geänderten Feldern, Grund, Einverständnis, Datum', JSON.stringify(Object.keys(rpc1.p_werte).sort()) === '["kundenname","uebergabe_adresse"]' && rpc1.p_grund.includes('Hausnummer') && /^\d{4}-\d{2}-\d{2}$/.test(rpc1.p_einverstaendnis_datum), rpc1);
pr('Bisherige PDFs als _v1 gesichert — VOR dem Hochladen der neuen', log.reihenfolge[0] === 'versionieren' && JSON.stringify(log.versionieren[0].sort()) === JSON.stringify([`${ORDNER}/Uebergabe_HB-K_1.pdf`, `${ORDNER}/Uebergabe_HB-K_1_Protokoll.pdf`].sort())
  && drive.has(`${ORDNER}/Uebergabe_HB-K_1_v1.pdf`) && drive.has(`${ORDNER}/Uebergabe_HB-K_1_Protokoll_v1.pdf`), [log.versionieren, log.uploads]);
const prot = drive.get(`${ORDNER}/Uebergabe_HB-K_1_Protokoll.pdf`);
const gesamt = drive.get(`${ORDNER}/Uebergabe_HB-K_1.pdf`);
const tp = prot ? await pdfText(prot) : []; const tg = gesamt ? await pdfText(gesamt) : [];
pr('Neues Protokoll: korrigierte Werte + Korrekturvermerk mit Datum und Feldern', tp[0]?.includes('Autohaus Müller') && tp[0].includes('Hafenweg 11') && /Angaben nachträglich korrigiert am \d\d\.\d\d\.\d{4} \(Kundenname, Adresse Ziel\) [—-] im Einverständnis der Beteiligten\./.test(tp[0]), tp);
pr('Gesamt-PDF: Vermerk nur auf der Protokollseite, nicht auf der Fotoseite', tg.length === 2 && tg[0].includes('nachträglich korrigiert') && !tg[1].includes('korrigiert'), tg);
pr('Unveränderte Angaben bleiben (Kennzeichen im PDF)', tp[0]?.includes('HB-K 1'));
const erg = await pg.getByTestId('korrektur-ergebnis').innerText();
pr('Ergebnis nennt Version und alte Fassungen _v1', erg.includes('Version 1') && erg.includes('Uebergabe_HB-K_1_v1.pdf'), erg);
pr('Tour-Vergleich: Ziel + Kundenname angeboten, Haken standardmäßig aus, Tour unverändert', /Übergabe \(Ziel\)/.test(erg) && /Kundenname/.test(await pg.getByTestId('korrektur-tour').innerText())
  && (await pg.getByTestId('korrektur-tour').locator('input[type=checkbox]').evaluateAll((l) => l.every((e) => !e.checked))) && log.tourPatch.length === 0);
pr('Gesperrte E-Rechnung mit eingebettetem Protokoll: Hinweis, Rechnung unverändert', (await pg.getByTestId('korrektur-rechnung').innerText()).includes('Die E-Rechnung Re_26/4711 enthält das Protokoll mit den alten Angaben. Änderung nur über Storno und neue Rechnung.') && log.rechnungPatch === 0);
pr('Feldvorschläge: Hinweis zur alten Adresse mit Link', erg.includes('Die alte Angabe „Hafenweg 1"') && await pg.getByRole('link', { name: 'Feldvorschläge pflegen' }).count() === 1);
await pg.screenshot({ path: `${OUT}/korrektur_ergebnis_${THEME}${MOBIL ? '_mobil' : ''}.png`, fullPage: true });
// nur Kundenname in die Tour übernehmen
await pg.getByTestId('korrektur-tour').locator('label', { hasText: 'Kundenname' }).locator('input').check();
await pg.getByRole('button', { name: 'Ausgewählte in der Tour übernehmen' }).click();
await pg.getByText(/In Tour T-1 übernommen: Kundenname/).waitFor({ timeout: 10000 });
pr('Tour nur mit Haken geändert: nur Kundenname, Änderungsprotokoll (Quelle formular_korrektur)', log.tourPatch.length === 1 && JSON.stringify(Object.keys(log.tourPatch[0])) === '["kundenname"]' && TOUR.strasse_ziel === 'Hafenweg 1'
  && log.tourAend.some((x) => x.feld === 'kundenname' && x.quelle === 'formular_korrektur' && x.wert_neu === 'Autohaus Müller'), [log.tourPatch, log.tourAend]);
// korrigiertes Protokoll senden
await pg.getByRole('button', { name: 'Korrigiertes Protokoll senden' }).click();
await pg.getByRole('button', { name: 'Senden', exact: true }).click({ timeout: 15000 });
for (let i = 0; i < 40 && log.mails.length === 0; i++) await pg.waitForTimeout(200);
const mail = log.mails.at(-1);
pr('„Korrigiertes Protokoll senden": neue Gesamt-PDF, Empfänger wie beim ursprünglichen Versand, Betreff „Korrigiert:"', !!mail && JSON.stringify(mail).includes(`${ORDNER}/Uebergabe_HB-K_1.pdf`) && JSON.stringify(mail.to ?? mail).includes('kunde@x.de') && /Korrigiert: /.test(mail.subject ?? ''), mail && { to: mail.to, subject: mail.subject, attachments: mail.attachments });

// Verlauf, Original, Rückgängig
await pg.waitForTimeout(800);
await pg.getByTestId('badge-korrigiert').click({ timeout: 15000 });
const verlauf = pg.getByTestId('korrektur-verlauf');
await verlauf.getByText('Version 1').waitFor({ timeout: 10000 });
const vt = await verlauf.innerText();
pr('Verlauf: Version 1 mit alt → neu, Grund, Einverständnis, wer', vt.includes('Version 1') && vt.includes('Autohaus Mueler') && vt.includes('falsche Hausnummer') && vt.includes('Herr Müller') && vt.includes('Ad Min'), vt);
await verlauf.getByText('Original anzeigen').click();
await pg.getByTestId('korrektur-original').getByText('Hafenweg 1, 28195 Bremen').waitFor({ timeout: 5000 });
pr('Original einsehbar (Stand vor der Korrektur)', true);
await verlauf.getByRole('button', { name: /Rückgängig/ }).click();
await dlg.waitFor();
pr('Rückgängig: Dialog mit den vorherigen Werten vorbelegt', (await pg.locator('#korr-kundenname').inputValue()) === 'Autohaus Mueler' && (await pg.locator('#korr-grund').inputValue()).includes('Rückgängig'));
await pg.locator('#korr-einverstaendnis').fill('Herr Müller, Autohaus');
await dlg.getByRole('button', { name: 'Weiter zur Gegenüberstellung' }).click();
await dlg.getByRole('button', { name: 'Korrektur speichern' }).click();
await pg.getByTestId('korrektur-ergebnis').waitFor({ timeout: 60000 });
pr('Rückgängig = neue Version 2 (Verlauf bleibt), Original unverändert', KORR.length === 2 && KORR[1].rueckgaengig_von === 1 && FORM.daten.kundenname === 'Autohaus Mueler' && FORM.daten_original.kundenname === 'Autohaus Mueler' && log.rpc[1].p_rueckgaengig_von === 1);
pr('Keine Seitenfehler', fehler.length === 0, fehler);
await pg.getByTestId('korrektur-ergebnis').getByRole('button', { name: 'Schließen', exact: true }).click();

if (!MOBIL) {
  rolle.wert = 'test';
  await pg.goto(`${BASIS}/eingaenge`);
  await pg.waitForTimeout(2500);
  if (await pg.getByTestId('eingang-ansicht').count()) await pg.getByTestId('eingang-ansicht').getByRole('button', { name: /^Alle eingereichten/ }).click();
  pr('Test-Konto: „Angaben korrigieren" nicht verfügbar', await pg.getByRole('button', { name: 'Angaben korrigieren' }).count() === 0);
}
await b.close();
console.log(f ? `${f} FEHLER` : 'alle ok');
process.exit(f ? 1 : 0);
