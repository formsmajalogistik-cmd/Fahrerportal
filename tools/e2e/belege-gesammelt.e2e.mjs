// Belege einer ABA-Tour gesammelt senden (Migration 124):
//   * Mail 1 (Hin) → Zusatz hinzufügen → Belege der Mail an der Tour erfasst (Platz Hin)
//   * „Belege senden": nur Hin-Belege → Hinweis „Für Rück-Kennzeichen … noch keine Belege",
//     „Später senden" → Vermerk + Badge in Tourenliste/Tour-Detail
//   * Mail 2 (Rück) → Zusatz → aus dem Tour-Detail senden: beide Kennzeichen
//     vorausgewählt (gruppiert, mit Herkunft), eine Mail, eine PDF (erst Hin, dann Rück),
//     {kennzeichen_liste}, Vermerk weg
//   * erneut öffnen: versendete Belege nicht vorausgewählt; AB-Tour wie bisher
// Argumente: <Ausgabeordner> <light|dark> [mobil]
import zlib from 'node:zlib';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { pw, START, BASIS, festeUhr, TESTTAG_MS } from './basis.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const UID = '00000000-0000-0000-0000-0000000000a1';
let f = 0; const pr = (n, c, i) => { if (c) console.log('  ok  ', n); else { f++; console.log('  FAIL', n, i === undefined ? '' : JSON.stringify(i).slice(0, 700)); } };
const TAG = new Date(TESTTAG_MS - 3 * 864e5).toISOString().slice(0, 10);

function png(w, h, grau) {
  const crc = (buf) => zlib.crc32(buf);
  const chunk = (typ, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const t = Buffer.from(typ); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, d])) >>> 0); return Buffer.concat([l, t, d, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const roh = Buffer.alloc((w * 3 + 1) * h, grau); for (let y = 0; y < h; y++) roh[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(roh)), chunk('IEND', Buffer.alloc(0))]);
}
const pdfDoc = await PDFDocument.create();
pdfDoc.addPage([400, 300]).drawText('Mautquittung RUECK 9,80', { x: 30, y: 150, size: 18, font: await pdfDoc.embedFont(StandardFonts.Helvetica) });
const MAUT = Buffer.from(await pdfDoc.save());
const TANK = png(600, 800, 200);
// Zwei Mails (je Fahrzeug eine), dazu eine Mail zur AB-Tour
const MAILS = {
  m1: { id: 'm1', internetMessageId: '<hin@x.de>', subject: 'Belege Hin T-2026-0302', from: { name: 'Kemal', address: 'kemal@x.de' }, receivedDateTime: '2026-11-09T08:00:00Z', conversationId: 'c1',
    anh: { h1: { id: 'h1', name: 'tank_hin.png', contentType: 'image/png', size: TANK.length, bytes: TANK } } },
  m2: { id: 'm2', internetMessageId: '<rueck@x.de>', subject: 'Belege Rück T-2026-0302', from: { name: 'Jonas', address: 'jonas@x.de' }, receivedDateTime: '2026-11-10T17:30:00Z', conversationId: 'c2',
    anh: { r1: { id: 'r1', name: 'maut_rueck.pdf', contentType: 'application/pdf', size: MAUT.length, bytes: MAUT } } },
  m3: { id: 'm3', internetMessageId: '<ab@x.de>', subject: 'Belege T-2026-0303', from: { name: 'Kemal', address: 'kemal@x.de' }, receivedDateTime: '2026-11-10T09:00:00Z', conversationId: 'c3',
    anh: { a1: { id: 'a1', name: 'park_ab.png', contentType: 'image/png', size: TANK.length, bytes: TANK } } },
};
const tour = (id, nr, art, kz) => ({
  id, tour_id: nr, start_stadt: 'Bremen', ziel_stadt: 'Hamburg', rueckfuehrung_stadt: art === 'AB' ? null : 'Bremen', kundenname: 'Kunde', auftraggeber_id: 'ag1', fahrer_id: null, status: 'geplant',
  startdatum: TAG, enddatum: TAG, tourenart: art, kennzeichen: kz, protokoll_art: 'app', schriftliches_protokoll_id: null, greimel_zugang_id: null,
  ist_e_fahrzeug: false, fin: null, eingang_id: null, eingang_id_bc: null, km_gesamt: 100, km_hin: 100, km_rueck: null, bearbeitet_markiert_am: null, bestaetigt: true,
  erstellt_von_rolle: 'admin', created_at: '2026-10-01T10:00:00Z', updated_at: '2026-10-01T10:00:00Z', abgelehnt: false, zurueckgestellt: false, zeit_start: null, zeit_ziel: null, zeit_rueckfuehrung: null,
  auf_eis: false, auf_eis_notiz: null, verguetung: 120, barauslagen: 0, fahrer_honorar: 0, ist_sondervereinbarung: false, sondervereinbarung: null, info: null,
  rechnungsdatum_abweichend: false, rechnungsdatum: null, fin_rueck: null, adresse_start: null, adresse_ziel: null, adresse_rueckfuehrung: null, fahrzeugmodell: null, fahrzeugmodell_rueck: null,
  auftraggeber: { id: 'ag1', name: 'Arval', email1: 'rechnung@arval.example', kontakt: null, externe_app_name: null, externe_app_url: null },
  fahrer: null, schriftliches_protokoll: null, protokoll_zuweisungen: [], eingang: null, kontakt: null,
});
const TOUREN = [tour('q2', 'T-2026-0302', 'ABA', ['HB-XY 55', 'HH-AB 1234']), tour('q3', 'T-2026-0303', 'AB', ['HB-AB 7'])];
let zid = 0; const ZUSAETZE = [];
const QUELLEN = []; const VERMERKE = new Map(); const VERLAUF = [];
const log = { send: [], quellenPosts: [], vermerkPosts: [], versand: [], pdfTeile: [], slotPatches: [] };
let mailWahl = 'm1';

const b = await pw.chromium.launch(START);
const ctx = await b.newContext({ viewport: MOBIL ? { width: 390, height: 844 } : { width: 1300, height: 1000 }, isMobile: MOBIL });
await festeUhr(ctx);
await ctx.addInitScript(([uid, theme]) => { try { localStorage.setItem('maja-theme', theme); localStorage.setItem('maja-logistik-auth', JSON.stringify({
  access_token: 'x.eyJzdWIiOiJhZG1pbiJ9.y', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' } })); } catch { /* kein Speicher */ } }, [UID, THEME]);
await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url());
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const p = u.pathname; const sp = u.searchParams; const m = req.method();
  const body = () => { try { return JSON.parse(req.postData() || 'null'); } catch { return null; } };
  if (p.startsWith('/api/onedrive')) {
    if (sp.get('action') === 'upload') { const x = body(); log.pdfTeile.push(Buffer.from(x.content_base64, 'base64')); return json({ ok: true, path: x.path }); }
    return json({ ok: true });
  }
  if (p.startsWith('/api/emails')) {
    const a = sp.get('action') ?? body()?.action;
    const kopf = (mm) => ({ id: mm.id, internetMessageId: mm.internetMessageId, subject: mm.subject, from: mm.from, receivedDateTime: mm.receivedDateTime, bodyPreview: 'Anbei', hasAttachments: true, isRead: true, flagged: false, flagStatus: 'notFlagged', inferenceClassification: 'focused', conversationId: mm.conversationId });
    const meta = (mm) => Object.values(mm.anh).map(({ bytes: _b, ...x }) => x);
    if (a === 'attachment') { const mm = MAILS[sp.get('messageId')]; const att = mm?.anh[sp.get('attachmentId')]; return att ? r.fulfill({ status: 200, contentType: att.contentType, body: att.bytes }) : r.fulfill({ status: 404 }); }
    if (a === 'eingang-send') { log.send.push(body()); return json({ ok: true, missing: [], attached: 1, bereits_gesendet: false }); }
    if (a === 'anhang-groessen') return json({ groessen: {} });
    if (m === 'POST') return json({ ok: true });
    if (a === 'list' || !a) return json({ value: [kopf(MAILS[mailWahl])], totalCount: 1 });
    if (a === 'message') { const mm = MAILS[sp.get('messageId') ?? sp.get('id')] ?? MAILS[mailWahl]; return json({ ...kopf(mm), to: [], cc: [], bodyHtml: '<p>Anbei</p>', bodyContentType: 'html', attachments: meta(mm) }); }
    if (a === 'conversation') { const mm = MAILS[mailWahl]; return json({ value: [{ ...kopf(mm), attachments: meta(mm), to: [], cc: [], bodyHtml: '<p>Anbei</p>', bodyContentType: 'html' }] }); }
    return json({ value: [] });
  }
  if (u.hostname !== 'stub.supabase.co') return r.continue();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  const eqW = (k) => { const v = sp.get(k) ?? ''; return v.startsWith('eq.') ? v.slice(3) : ''; };
  const inL = (k) => { const mm = (sp.get(k) ?? '').match(/^in\.\((.*)\)$/); return mm ? mm[1].split(',').map((x) => x.replace(/"/g, '')) : null; };
  const page = (l) => { const o = Number(sp.get('offset') ?? 0); return sp.has('offset') || sp.has('limit') ? l.slice(o, o + Number(sp.get('limit') ?? 1000)) : l; };
  if (p.startsWith('/auth/v1/user')) return json({ id: UID, aud: 'authenticated', role: 'authenticated', email: 'a@m.de' });
  if (p === '/rest/v1/app_users') { const a = { id: UID, role: 'admin', email: 'a@m.de', vorname: 'Ad', nachname: 'Min', aktiv: true }; return json(obj ? a : [a]); }
  if (p === '/rest/v1/app_settings') {
    if (eqW('key') === 'belege_email') { const v = { value: { from: 'mail_inbox_2', subject: 'Belege {tour_id} — {kennzeichen_liste}', body: 'Anbei die Belege zu {tour_id}.\nKennzeichen: {kennzeichen_liste}' } }; return json(obj ? v : [v]); }
    return json(obj ? null : [{ key: 'mail_inbox_1', value: { address: 'info@maja.de', label: 'Info' } }, { key: 'mail_inbox_2', value: { address: 'protokoll@maja.de', label: 'Protokollierung' } }]);
  }
  if (p === '/rest/v1/auftraggeber') return json(obj ? TOUREN[0].auftraggeber : [{ id: 'ag1', name: 'Arval', email1: 'rechnung@arval.example', email2: null, sachbearbeiter: null, kontakt: null, rechnungsformat: null, rechnungsadressen: [] }]);
  if (p === '/rest/v1/zusatz_arten') return json([]);
  if (p === '/rest/v1/tour_zusaetze') {
    if (m === 'POST') {
      const rows = [body()].flat();
      const neu = rows.map((x) => { const t = TOUREN.find((y) => y.id === x.tour_id); const kz = x.kennzeichen_slot === 'rueck' ? t.kennzeichen[1] : x.kennzeichen_slot === 'hin' ? t.kennzeichen[0] : x.kennzeichen; return { id: `z${++zid}`, anzahl: 1, notiz: null, dauer_min: null, preis_quelle: null, herkunft: null, created_at: new Date().toISOString(), ...x, kennzeichen: kz }; });
      ZUSAETZE.push(...neu); return json(obj ? neu[0] : neu, 201);
    }
    if (sp.get('select') === 'kennzeichen_slot') return json([]);
    const t = eqW('tour_id'); return json(ZUSAETZE.filter((z) => !t || z.tour_id === t));
  }
  if (p === '/rest/v1/tour_beleg_quellen') {
    if (m === 'POST') {
      const rows = [body()].flat(); log.quellenPosts.push(...rows);
      for (const x of rows) if (!QUELLEN.some((q) => q.tour_id === x.tour_id && q.quelle === x.quelle)) QUELLEN.push({ ...x, id: `bq${QUELLEN.length + 1}`, erfasst_am: new Date().toISOString() });
      return json([], 201);
    }
    if (m === 'PATCH') { const x = body(); const id = eqW('id'); log.slotPatches.push({ id, ...x }); Object.assign(QUELLEN.find((q) => q.id === id) ?? {}, x); return json([]); }
    const t = eqW('tour_id'); return json(QUELLEN.filter((q) => !t || q.tour_id === t));
  }
  if (p === '/rest/v1/tour_belege_vermerk') {
    if (m === 'POST') { const x = body(); log.vermerkPosts.push(x); VERMERKE.set(x.tour_id, { tour_id: x.tour_id, hinweis: x.hinweis, gesetzt_am: new Date().toISOString() }); return json([], 201); }
    const ids = inL('tour_id'); return json([...VERMERKE.values()].filter((v) => !ids || ids.includes(v.tour_id)));
  }
  if (p === '/rest/v1/tour_belege_versand') {
    if (m === 'POST') { const x = body(); log.versand.push(x); VERLAUF.unshift({ ...x, id: `v${VERLAUF.length + 1}`, gesendet_am: '2026-11-12T10:00:00Z', gesendet_von_name: 'Ad Min' }); VERMERKE.delete(x.tour_id); return json([], 201); }
    const t = eqW('tour_id'); return json(VERLAUF.filter((v) => !t || v.tour_id === t));
  }
  if (p === '/rest/v1/tour_aenderungen') return json([], 201);
  if (p === '/rest/v1/touren') {
    if (sp.get('select')?.startsWith('kontakt') || sp.get('select') === 'id') return json([]);
    const ids = inL('id'); const eq = eqW('id');
    let l = TOUREN.map((t) => ({ ...t, zusaetze: ZUSAETZE.filter((z) => z.tour_id === t.id) }));
    if (ids) l = l.filter((t) => ids.includes(t.id));
    if (eq) l = l.filter((t) => t.id === eq);
    return obj ? json(l[0] ?? null) : json(page(l));
  }
  return json(obj ? null : []);
});
const pg = await ctx.newPage();
const fehler = []; pg.on('pageerror', (e) => fehler.push(e.message));
const bild = (name) => pg.screenshot({ path: `${OUT}/${name}_${THEME}${MOBIL ? '_mobil' : ''}.png`, fullPage: true });

async function zusatzAusMail(mailId, betreff, nr, kat, slot) {
  mailWahl = mailId;
  await pg.goto(`${BASIS}/posteingang`);
  await pg.getByText(/protokoll@maja\.de/).first().click({ timeout: 15000 });
  await pg.getByText(betreff).first().click({ timeout: 15000 });
  await pg.getByRole('button', { name: 'Zusätze hinzufügen', exact: true }).click();
  await pg.locator('div.fixed.inset-0').getByText(nr).first().click({ timeout: 10000 });
  if (MOBIL) await pg.getByRole('button', { name: 'Zusätze', exact: true }).click().catch(() => {});
  await pg.locator('#z-kat').waitFor({ timeout: 10000 });
  await pg.locator('#z-kat').selectOption(kat);
  if (slot) await pg.locator('#z-kz').selectOption(slot);
  await pg.locator('#z-betrag').fill('10,00').catch(() => {});
  const vorher = log.quellenPosts.length;
  await pg.getByRole('button', { name: '+ Hinzufügen' }).click();
  for (let i = 0; i < 50 && log.quellenPosts.length === vorher; i++) await pg.waitForTimeout(100);
}
const dlg = pg.getByTestId('belege-senden');

// ---- 1) Mail 1 (Hin): Zusatz → Belege an der Tour erfasst
await zusatzAusMail('m1', 'Belege Hin T-2026-0302', 'T-2026-0302', 'Tankauslagen', 'hin');
pr('Mail 1: Belege an der Tour erfasst (Platz Hin, Herkunft, internetMessageId)', QUELLEN.length === 1 && QUELLEN[0].slot === 'hin' && QUELLEN[0].quelle === 'm1/h1'
  && QUELLEN[0].absender === 'kemal@x.de' && QUELLEN[0].internet_message_id === '<hin@x.de>', QUELLEN);

// ---- 2) Nur Hin-Belege → Hinweis, „Später senden" → Vermerk
await pg.getByRole('button', { name: 'Belege senden', exact: true }).click();
await dlg.getByLabel('Betreff').waitFor({ timeout: 15000 });
await dlg.getByTestId('belege-unvollstaendig').waitFor({ timeout: 8000 });
const hinweis = await dlg.getByTestId('belege-unvollstaendig').innerText();
pr('Nur Hin-Belege: „Für Rück-Kennzeichen HH-AB 1234 liegen noch keine Belege vor"', hinweis.includes('Für Rück-Kennzeichen HH-AB 1234 liegen noch keine Belege vor.') && !hinweis.includes('Hin-Kennzeichen'), hinweis);
pr('Optionen „Trotzdem senden" und „Später senden"', await dlg.getByRole('button', { name: 'Trotzdem senden' }).isVisible() && await dlg.getByRole('button', { name: 'Später senden' }).isVisible());
await bild('hinweis_rueck_fehlt');
await dlg.getByRole('button', { name: 'Später senden' }).click();
await dlg.waitFor({ state: 'detached', timeout: 8000 });
pr('Später senden: kein Versand, Vermerk an der Tour', log.send.length === 0 && VERMERKE.has('q2') && log.vermerkPosts[0]?.hinweis?.includes('HH-AB 1234'), log.vermerkPosts);

// Badge in der Tourenliste + im Tour-Detail
await pg.goto(`${BASIS}/touren?tour=q2`);
await pg.getByTestId('tour-belege-offen').waitFor({ timeout: 15000 });
pr('Tour-Detail: Badge „Belege noch nicht versendet"', (await pg.getByTestId('tour-belege-offen').innerText()).toLowerCase().includes('belege noch nicht versendet'));
await pg.keyboard.press('Escape');
await pg.goto(`${BASIS}/touren`);
await pg.getByTestId('badge-belege-offen').first().waitFor({ timeout: 15000 });
pr('Tourenliste: Badge nur an der ABA-Tour', await pg.getByTestId('badge-belege-offen').count() === 1
  && (await pg.locator('li').filter({ has: pg.getByTestId('badge-belege-offen') }).first().innerText()).includes('T-2026-0302'));
await bild('tourenliste_badge');

// ---- 3) Mail 2 (Rück) → Zusatz; dann aus dem Tour-Detail senden
await zusatzAusMail('m2', 'Belege Rück T-2026-0302', 'T-2026-0302', 'Tankauslagen', 'rueck');
pr('Mail 2: Rück-Beleg an derselben Tour erfasst', QUELLEN.length === 2 && QUELLEN[1].slot === 'rueck' && QUELLEN[1].quelle === 'm2/r1', QUELLEN);
await pg.goto(`${BASIS}/touren?tour=q2`);
await pg.getByTestId('tour-belege-senden').click({ timeout: 15000 });
await dlg.getByLabel('Betreff').waitFor({ timeout: 15000 });
await dlg.locator('li[data-beleg="maut_rueck.pdf"]').waitFor({ timeout: 8000 });
const hin = dlg.locator('[data-gruppe="hin"]'); const rueck = dlg.locator('[data-gruppe="rueck"]');
pr('Tour-Detail: beide Kennzeichen vorausgewählt, gruppiert (Hin HB-XY 55 / Rück HH-AB 1234)',
  (await hin.innerText()).includes('HB-XY 55') && (await hin.innerText()).includes('tank_hin.png') && (await rueck.innerText()).includes('HH-AB 1234') && (await rueck.innerText()).includes('maut_rueck.pdf')
  && await dlg.locator('li[data-beleg="tank_hin.png"] input[type=checkbox]').isChecked() && await dlg.locator('li[data-beleg="maut_rueck.pdf"] input[type=checkbox]').isChecked());
pr('Herkunft je Beleg (Mail vom … / Absender)', (await dlg.locator('li[data-beleg="tank_hin.png"]').innerText()).includes('kemal@x.de') && (await dlg.locator('li[data-beleg="maut_rueck.pdf"]').innerText()).includes('jonas@x.de')
  && /Mail vom 1\d\.11\.2026/.test(await dlg.locator('li[data-beleg="maut_rueck.pdf"]').innerText()));
pr('Kein Unvollständig-Hinweis mehr', await dlg.getByTestId('belege-unvollstaendig').count() === 0);
const betreff = await dlg.getByLabel('Betreff').inputValue(); const text = await dlg.locator('#bs-text').inputValue();
pr('{kennzeichen_liste} → „HB-XY 55, HH-AB 1234"', betreff === 'Belege T-2026-0302 — HB-XY 55, HH-AB 1234' && text.includes('Kennzeichen: HB-XY 55, HH-AB 1234'), { betreff, text });
await bild('gesammelt');
await dlg.getByRole('button', { name: 'Belege senden' }).click();
for (let i = 0; i < 150 && log.versand.length === 0; i++) await pg.waitForTimeout(200);
const s = log.send[0]; const v = log.versand[0];
pr('Eine Mail mit einer PDF, an den Auftraggeber', log.send.length === 1 && s.attachments.length === 1 && s.to.includes('rechnung@arval.example'), s && { ...s, bodyHtml: undefined });
pr('Vermerk: beide Belege versendet (Quellen m1/h1 + m2/r1, beide Kennzeichen)', JSON.stringify(v?.quellen) === '["m1/h1","m2/r1"]' && v.kennzeichen.includes('HB-XY 55') && v.kennzeichen.includes('HH-AB 1234'), v);
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { createRequire } = await import('node:module'); const { dirname } = await import('node:path');
const fonts = `${dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))}/standard_fonts/`;
const pdf = await pdfjs.getDocument({ data: new Uint8Array(Buffer.concat(log.pdfTeile)), standardFontDataUrl: fonts, verbosity: 0 }).promise;
const seiten = []; for (let i = 1; i <= pdf.numPages; i++) seiten.push((await (await pdf.getPage(i)).getTextContent()).items.map((x) => x.str).join(' '));
pr('Belege-PDF: Einzelseiten, erst Hin (HB-XY 55), dann Rück (HH-AB 1234, Quittung als Text)', seiten.length === 2 && seiten[0].includes('HB-XY 55') && seiten[1].includes('HH-AB 1234') && seiten[1].includes('Mautquittung RUECK'), seiten);
await pg.getByText(/2 Belege an rechnung@arval\.example gesendet/).waitFor({ timeout: 10000 });
await pg.getByTestId('tour-belege-offen').waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
pr('Nach dem Senden: Badge im Tour-Detail weg', await pg.getByTestId('tour-belege-offen').count() === 0 && !VERMERKE.has('q2'));

// ---- 4) Erneut öffnen: versendete nicht vorausgewählt
await pg.getByTestId('tour-belege-senden').click();
await dlg.locator('li[data-beleg="tank_hin.png"]').waitFor({ timeout: 15000 });
pr('Erneut: versendete Belege angezeigt („versendet am … an …"), nicht vorausgewählt',
  !(await dlg.locator('li[data-beleg="tank_hin.png"] input[type=checkbox]').isChecked()) && !(await dlg.locator('li[data-beleg="maut_rueck.pdf"] input[type=checkbox]').isChecked())
  && (await dlg.locator('li[data-beleg="tank_hin.png"]').innerText()).includes('an rechnung@arval.example'));
await dlg.getByRole('button', { name: 'Abbrechen' }).click();
await pg.goto(`${BASIS}/touren`);
await pg.locator('li').filter({ hasText: 'T-2026-0302' }).first().waitFor({ timeout: 15000 });
pr('Tourenliste: Badge weg', await pg.getByTestId('badge-belege-offen').count() === 0);

// ---- 5) AB-Tour: wie bisher (keine Gruppen, kein Hinweis)
await zusatzAusMail('m3', 'Belege T-2026-0303', 'T-2026-0303', 'Tankauslagen', null);
await pg.getByRole('button', { name: 'Belege senden', exact: true }).click();
await dlg.locator('li[data-beleg="park_ab.png"]').waitFor({ timeout: 15000 });
pr('AB-Tour: ein Beleg vorausgewählt, keine Gruppen, kein Hinweis, Button „Belege senden"', await dlg.locator('li[data-beleg="park_ab.png"] input[type=checkbox]').isChecked()
  && await dlg.locator('h4').count() === 0 && await dlg.getByTestId('belege-unvollstaendig').count() === 0 && await dlg.getByRole('button', { name: 'Belege senden' }).isVisible());
await dlg.getByRole('button', { name: 'Abbrechen' }).click();

pr('Keine Fehler im Ablauf', fehler.length === 0, fehler);
await b.close();
console.log(f ? `${f} FEHLER` : 'alle ok');
process.exit(f ? 1 : 0);
