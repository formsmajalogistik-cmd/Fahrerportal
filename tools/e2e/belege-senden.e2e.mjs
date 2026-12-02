// „Belege senden" aus dem Dialog „Zusätze hinzufügen" (Protokollierung).
//
//   * Kennzeichen Hin im Dialog korrigiert → Mail (Betreff/Text) und
//     Belege-PDF zeigen das neue Kennzeichen.
//   * Vorschau: Empfänger (Auftraggeber), Betreff/Text mit Tourdaten,
//     Belege der Mail zum Anhaken — schon versendete Belege nicht vorgewählt,
//     mit Hinweis; ABA: Kennzeichen je Beleg (Hin/Rück).
//   * Versand über den Weg aus „Eingänge" (eingang-send), Belege-PDF nur als
//     OneDrive-Verweis (große Belege: Upload in Teilstücken, keine Anfrage
//     an die App über 4 MB), Vermerk „versendet am … an …".
//   * Der Mail-Thread bleibt unberührt (keine Antwort/kein reply).
//
// Argumente: <Ausgabeordner> <light|dark> [mobil]
import zlib from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { pw, START, BASIS, festeUhr, TESTTAG_MS } from './basis.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const UID = '00000000-0000-0000-0000-0000000000a1';
let f = 0; const pr = (n, c, i) => { if (c) console.log('  ok  ', n); else { f++; console.log('  FAIL', n, i === undefined ? '' : JSON.stringify(i).slice(0, 700)); } };
const MB = 1024 * 1024;
const TAG = new Date(TESTTAG_MS - 3 * 864e5).toISOString().slice(0, 10);

// ---- Testdaten: zwei „Fotos" (Rauschen, schlecht komprimierbar → großes PDF) + ein PDF-Beleg
function png(w, h, seed) {
  const crc = (buf) => zlib.crc32(buf);
  const chunk = (typ, daten) => { const l = Buffer.alloc(4); l.writeUInt32BE(daten.length); const t = Buffer.from(typ); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, daten])) >>> 0); return Buffer.concat([l, t, daten, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  // Echtes Rauschen: kaum komprimierbar → große Datei wie ein Handyfoto.
  const roh = randomBytes((w * 3 + 1) * h); void seed;
  for (let y = 0; y < h; y++) roh[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(roh)), chunk('IEND', Buffer.alloc(0))]);
}
const FOTO1 = png(1400, 1400, 1); const FOTO2 = png(1400, 1400, 2);
const pdfDoc = await PDFDocument.create(); const s1 = pdfDoc.addPage([400, 300]);
s1.drawText('Tankquittung 54,20', { x: 30, y: 150, size: 20, font: await pdfDoc.embedFont(StandardFonts.Helvetica) });
const PDF_BELEG = Buffer.from(await pdfDoc.save());
const ANHAENGE = {
  a1: { id: 'a1', name: 'foto_tank.png', contentType: 'image/png', size: FOTO1.length, bytes: FOTO1 },
  a2: { id: 'a2', name: 'quittung.pdf', contentType: 'application/pdf', size: PDF_BELEG.length, bytes: PDF_BELEG },
  a3: { id: 'a3', name: 'foto_maut.png', contentType: 'image/png', size: FOTO2.length, bytes: FOTO2 },
  logo: { id: 'logo', name: 'logo.png', contentType: 'image/png', size: 2000, bytes: png(10, 10, 3), isInline: true },
};
const TOUR = {
  id: 'q2', tour_id: 'T-2026-0302', start_stadt: 'Bremen', ziel_stadt: 'Hamburg', rueckfuehrung_stadt: 'Bremen', kundenname: 'Privatkunde Öztürk', auftraggeber_id: 'ag1', fahrer_id: null,
  status: 'geplant', startdatum: TAG, enddatum: TAG, tourenart: 'ABA', kennzeichen: ['HB-HI 1', 'HH-AB 1234'], fin: null, fin_rueck: null, barauslagen: 0, fahrer_honorar: 0,
  ist_sondervereinbarung: false, adresse_start: null, adresse_ziel: null, adresse_rueckfuehrung: null, zeit_start: null, zeit_ziel: null, zeit_rueckfuehrung: null,
  fahrzeugmodell: null, fahrzeugmodell_rueck: null, info: null, auftraggeber: { name: 'Arval', email1: 'rechnung@arval.example' }, updated_at: '2026-11-01T10:00:00Z',
};
const VERLAUF = [{ id: 'v0', tour_id: 'q2', gesendet_am: '2026-11-08T09:00:00Z', gesendet_von_name: 'Ad Min', an: ['alt@arval.example'], cc: [], betreff: 'Belege alt', pdf_pfad: 'x.pdf', anzahl_belege: 1, quellen: ['m1/a3'], kennzeichen: [] }];
const log = { send: [], andereMailAktionen: [], uploads: [], sessions: [], puts: [], versand: [], apiBytes: [], pdfTeile: [] };

const b = await pw.chromium.launch(START);
const ctx = await b.newContext({ viewport: MOBIL ? { width: 390, height: 844 } : { width: 1300, height: 1000 }, isMobile: MOBIL });
await festeUhr(ctx);
// try: das Skript läuft auch in Rahmen ohne localStorage (z.B. Bildverarbeitung).
await ctx.addInitScript(([uid, theme]) => { try { localStorage.setItem('maja-theme', theme); localStorage.setItem('maja-logistik-auth', JSON.stringify({
  access_token: 'x.eyJzdWIiOiJhZG1pbiJ9.y', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' } })); } catch { /* kein Speicher */ } }, [UID, THEME]);
await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url());
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const p = u.pathname; const sp = u.searchParams; const m = req.method();
  const body = () => { try { return JSON.parse(req.postData() || 'null'); } catch { return null; } };
  if (u.hostname === 'upload.example') { const d = req.postDataBuffer(); log.puts.push(d?.length ?? 0); if (d) log.pdfTeile.push(d); return json({ id: 'x' }, 201); }
  if (p.startsWith('/api/')) log.apiBytes.push(req.postDataBuffer()?.length ?? 0);
  if (p.startsWith('/api/onedrive')) {
    if (sp.get('action') === 'upload-session') { log.sessions.push(body().path); return json({ ok: true, uploadUrl: 'https://upload.example/s' }); }
    if (sp.get('action') === 'upload') { const x = body(); log.uploads.push(x.path); log.pdfTeile.push(Buffer.from(x.content_base64, 'base64')); return json({ ok: true, path: x.path }); }
    return json({ ok: true });
  }
  if (p.startsWith('/api/emails')) {
    const a = sp.get('action') ?? body()?.action;
    const mail = { id: 'm1', subject: 'Belege Tour T-2026-0302', from: { name: 'Kemal', address: 'k@x.de' }, receivedDateTime: '2026-11-02T08:00:00Z', bodyPreview: 'Anbei', hasAttachments: true, isRead: true, flagged: false, flagStatus: 'notFlagged', inferenceClassification: 'focused', conversationId: 'c1' };
    const meta = Object.values(ANHAENGE).map(({ bytes: _b, ...x }) => x);
    if (a === 'attachment') { const att = ANHAENGE[sp.get('attachmentId')]; return r.fulfill({ status: 200, contentType: att.contentType, body: att.bytes }); }
    if (a === 'eingang-send') { log.send.push(body()); return json({ ok: true, missing: [], attached: 1, bereits_gesendet: false }); }
    if (a === 'anhang-groessen') return json({ groessen: {} });   // nur lesend
    if (m === 'POST') { log.andereMailAktionen.push(a); return json({ ok: true }); }
    if (a === 'list' || !a) return json({ value: [mail], totalCount: 1 });
    if (a === 'message') return json({ ...mail, to: [], cc: [], bodyHtml: '<p>Anbei</p>', bodyContentType: 'html', attachments: meta });
    if (a === 'conversation') return json({ value: [{ ...mail, attachments: meta }] });
    return json({ value: [] });
  }
  if (u.hostname !== 'stub.supabase.co') return r.continue();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  const eqW = (k) => { const v = sp.get(k) ?? ''; return v.startsWith('eq.') ? v.slice(3) : ''; };
  if (p.startsWith('/auth/v1/user')) return json({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' });
  if (p === '/rest/v1/app_users') { const a = { id: UID, role: 'admin', email: 'a@m.de', vorname: 'Ad', nachname: 'Min', aktiv: true }; return json(obj ? a : [a]); }
  if (p === '/rest/v1/app_settings') return json(obj ? null : [{ key: 'mail_inbox_1', value: { address: 'info@maja.de', label: 'Info' } }, { key: 'mail_inbox_2', value: { address: 'protokoll@maja.de', label: 'Protokollierung' } }]);
  if (p === '/rest/v1/tour_belege_versand') {
    if (m === 'POST') { const x = body(); log.versand.push(x); VERLAUF.unshift({ ...x, id: 'v1', gesendet_am: '2026-11-12T10:00:00Z', gesendet_von_name: 'Ad Min' }); return json([], 201); }
    return json(VERLAUF);
  }
  if (p === '/rest/v1/touren') {
    if (m === 'PATCH') { Object.assign(TOUR, body()); return json([TOUR]); }
    return json(obj ? TOUR : [TOUR]);
  }
  if (p === '/rest/v1/tour_zusaetze' && sp.get('select') === 'kennzeichen_slot') return json([]);
  if (p === '/rest/v1/tour_aenderungen') return json([], 201);
  if (p === '/rest/v1/auftraggeber') return json(obj ? TOUR.auftraggeber : [{ id: 'ag1', name: 'Arval', email1: 'rechnung@arval.example', email2: null, sachbearbeiter: null }]);
  return json(obj ? null : []);
});
const pg = await ctx.newPage();
const fehler = []; pg.on('pageerror', (e) => fehler.push(`${e.message} @ ${(e.stack ?? '').split('\n').slice(1, 4).join(' | ')}`));
const bild = (name) => pg.screenshot({ path: `${OUT}/${name}_${THEME}${MOBIL ? '_mobil' : ''}.png`, fullPage: true });

await pg.goto(`${BASIS}/posteingang`);
await pg.getByText(/protokoll@maja\.de/).first().click({ timeout: 15000 });
await pg.getByText('Belege Tour T-2026-0302').first().click({ timeout: 15000 });
await pg.getByRole('button', { name: 'Zusätze hinzufügen', exact: true }).click();
await pg.locator('div.fixed.inset-0').getByText('T-2026-0302').first().click({ timeout: 10000 });
if (MOBIL) await pg.getByRole('button', { name: 'Zusätze', exact: true }).click().catch(() => {});
await pg.getByTestId('tour-fahrzeug').waitFor({ timeout: 10000 });

// Kennzeichen Hin im Dialog korrigieren
await pg.getByTestId('tour-fahrzeug').getByRole('button', { name: /bearbeiten/i }).click();
await pg.locator('#fz-kz-hin').fill('HB-NEU 5');
await pg.getByTestId('tour-fahrzeug').getByRole('button', { name: 'Übernehmen' }).click();
await pg.getByText(/Kennzeichen gespeichert/).waitFor({ timeout: 10000 });
pr('Vermerk vor dem Senden: zuletzt am 08.11. an alt@… versendet', (await pg.getByTestId('belege-vermerk').innerText()).includes('alt@arval.example'));

await pg.getByRole('button', { name: 'Belege senden', exact: true }).click();
const dlg = pg.getByTestId('belege-senden');
await dlg.getByLabel('Betreff').waitFor({ timeout: 15000 });
await pg.waitForTimeout(500);
const betreff = await dlg.getByLabel('Betreff').inputValue();
const text = await dlg.locator('#bs-text').inputValue();
pr('Vorschau: Betreff/Text mit Tourdaten und NEUEM Kennzeichen (Zielort, Datum, Tour-ID)',
  betreff.includes('T-2026-0302') && betreff.includes('HB-NEU 5') && betreff.includes('Hamburg') && text.includes('Kennzeichen Rück: HH-AB 1234') && text.includes('Privatkunde Öztürk'), { betreff, text: text.slice(0, 300) });
pr('Empfänger: Auftraggeber vorbelegt', (await dlg.innerText()).includes('rechnung@arval.example'));
const zeilen = dlg.locator('li[data-beleg]');
pr(`Große Belege: Anhänge zusammen ${((FOTO1.length + FOTO2.length + PDF_BELEG.length) / MB).toFixed(1)} MB (> 3 MB)`, FOTO1.length + FOTO2.length > 3 * MB);
pr('Belege: 3 Anhänge (Signatur-Logo ausgelassen); schon versendeter nicht vorgewählt', (await zeilen.count()) === 3
  && await dlg.locator('li[data-beleg="foto_tank.png"] input[type=checkbox]').isChecked()
  && await dlg.locator('li[data-beleg="quittung.pdf"] input[type=checkbox]').isChecked()
  && !(await dlg.locator('li[data-beleg="foto_maut.png"] input[type=checkbox]').isChecked())
  && (await dlg.locator('li[data-beleg="foto_maut.png"]').innerText()).includes('versendet'));
// ABA: Quittung gehört zur Rückfahrt
await dlg.getByLabel('Kennzeichen für quittung.pdf').selectOption('rueck');
// schon versendeten Beleg dazunehmen → Hinweis
await dlg.locator('li[data-beleg="foto_maut.png"] input[type=checkbox]').check();
pr('Erneutes Senden eines versendeten Belegs: Hinweis', await dlg.getByTestId('belege-schon-versendet').isVisible());
await dlg.locator('li[data-beleg="foto_maut.png"] input[type=checkbox]').uncheck();
await bild('vorschau');

await dlg.getByRole('button', { name: 'Belege senden' }).click();
for (let i = 0; i < 150 && log.versand.length === 0; i++) await pg.waitForTimeout(200);
const s = log.send[0];
const pfad = s?.attachments?.[0]?.onedrive_path ?? '';
pr('Versand über eingang-send (wie Eingänge): Belege-PDF nur als OneDrive-Verweis, keine eingebetteten Dateien',
  log.send.length === 1 && s.attachments.length === 1 && /^Maja-Logistik\/Tour-Dokumente\/q2\/\d+_Belege_T-2026-0302\.pdf$/.test(pfad)
    && !s.manualAttachments && s.to.includes('rechnung@arval.example') && s.from === 'protokoll@maja.de', s && { ...s, bodyHtml: undefined });
const pdfBytes = Buffer.concat(log.pdfTeile);
pr(`Belege-PDF ${(pdfBytes.length / MB).toFixed(1)} MB: abgelegt (${log.sessions.length ? 'Upload-Session in Teilstücken' : 'direkt'}), keine Anfrage an die App über 4 MB`,
  pdfBytes.length > 0 && (log.sessions.length === 1 || log.uploads.length === 1) && Math.max(...log.apiBytes) < 4 * MB, { bytes: pdfBytes.length, sessions: log.sessions, uploads: log.uploads, maxApi: Math.max(...log.apiBytes) });
// PDF-Text: Kennzeichen je Beleg
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { createRequire } = await import('node:module'); const { dirname } = await import('node:path');
const fonts = `${dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))}/standard_fonts/`;
const pdf = await pdfjs.getDocument({ data: new Uint8Array(pdfBytes), standardFontDataUrl: fonts, verbosity: 0 }).promise;
let pdfText = ''; for (let i = 1; i <= pdf.numPages; i++) pdfText += (await (await pdf.getPage(i)).getTextContent()).items.map((x) => x.str).join(' ');
const seitenTexte = []; for (let i = 1; i <= pdf.numPages; i++) seitenTexte.push((await (await pdf.getPage(i)).getTextContent()).items.map((x) => x.str).join(' '));
pr(`Belege-PDF „Einzeln": 2 Belege → 2 Seiten, Kopf „Beleg x von 2", PDF-Quittung als Text übernommen (${(pdfBytes.length / 1024).toFixed(0)} KB)`,
  pdf.numPages === 2 && /Beleg 1 von 2/.test(seitenTexte[0]) && /Beleg 2 von 2/.test(seitenTexte[1]) && seitenTexte[1].includes('Tankquittung 54,20')
  && seitenTexte[0].includes('HB-NEU 5') && seitenTexte[1].includes('HH-AB 1234'), seitenTexte);
console.log(`  info  Belege-PDF Größe: ${pdfBytes.length} Bytes`);
pr('Belege-PDF: neues Hin-Kennzeichen am Foto, Rück-Kennzeichen an der Quittung (ABA)', pdfText.includes('HB-NEU 5') && pdfText.includes('HH-AB 1234') && !pdfText.includes('HB-HI 1'), pdfText.slice(0, 200));
const v = log.versand[0];
pr('Vermerk gespeichert: 2 Belege, Quellen m1/a1 + m1/a2, Kennzeichen, Empfänger, PDF-Pfad',
  v?.anzahl_belege === 2 && JSON.stringify(v.quellen) === '["m1/a1","m1/a2"]' && v.kennzeichen.includes('HB-NEU 5') && v.kennzeichen.includes('HH-AB 1234') && v.pdf_pfad === pfad && v.an.includes('rechnung@arval.example'), v);
await pg.getByText(/2 Belege an rechnung@arval\.example gesendet/).waitFor({ timeout: 10000 });
pr('Nach dem Senden: Meldung und Vermerk „versendet am … an …" aktualisiert', (await pg.getByTestId('belege-vermerk').innerText()).includes('rechnung@arval.example'));
pr('Ursprünglicher Mail-Thread unberührt (keine Antwort, kein Verschieben)', log.andereMailAktionen.length === 0, log.andereMailAktionen);
await bild('nach_versand');
pr('Keine Fehler im Ablauf', fehler.length === 0, fehler);
await b.close();
console.log(f ? `${f} FEHLER` : 'alle ok');
process.exit(f ? 1 : 0);
