// Fix 135 — Gesamtablauf am realen App-Weg (der Fehler war durch Einzeltests
// gerutscht): Eingänge „PDFs erzeugen" → Formular mit Tour verknüpfen →
// Auftraggeber auf „einbetten" → Neue Rechnung → „Rechnung erstellen" →
// erzeugte Datei abfangen und prüfen (Anlage-Seiten, BG-24, keine Fotos).
// Varianten: Entwurf VOR dem Umstellen angelegt · Niederlassung · ABA mit
// zwei Formularen · Einzel-PDF fehlt (angehalten) · Download-Fehler
// (angehalten mit Meldung, dann bewusst „ohne Anlagen" mit Vermerk).
// Danach veraPDF/KoSIT/Mustang auf alle abgefangenen Dateien (0/0).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { erechnungUmgebung, pruefer } from './erechnung-umgebung.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const DEBUG = !!process.env.E2E_DEBUG;
const { pr, ende } = pruefer();
const { b, ctx, pg, B, s, AG, rechnungen, positionen, P, dokumente, log, basisR } = await erechnungUmgebung({ OUT, THEME, MOBIL });
const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TAG = '2026-11-20';

async function pdf(text, seiten = 1, feld = false) {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < seiten; i++) d.addPage([595, 842]).drawText(`${text}${seiten > 1 ? ` Seite ${i + 1}` : ''}`, { x: 50, y: 780, size: 16, font: f });
  if (feld) d.getForm().createTextField('leer').addToPage(d.getPage(0), { x: 50, y: 50, width: 100, height: 20 });
  return Buffer.from(await d.save());
}
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
const { createRequire } = await import('node:module');
const SCHRIFTEN = `${dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))}/standard_fonts/`;
async function leseText(bytes) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, standardFontDataUrl: SCHRIFTEN, verbosity: 0 }).promise;
  const seiten = [];
  for (let i = 1; i <= doc.numPages; i++) seiten.push((await (await doc.getPage(i)).getTextContent()).items.map((it) => it.str ?? '').join(' '));
  const anh = await doc.getAttachments().catch(() => null);
  return { seiten, anz: doc.numPages, anh: Object.fromEntries(Object.entries(anh ?? {}).map(([k, v]) => [k, Buffer.from(v.content)])) };
}
function bg24(xml) {
  return [...xml.matchAll(/<ram:AdditionalReferencedDocument>([\s\S]*?)<\/ram:AdditionalReferencedDocument>/g)].map((m) => {
    const o = /<ram:AttachmentBinaryObject mimeCode="([^"]+)" filename="([^"]+)">([^<]*)</.exec(m[1]);
    return { typ: /<ram:TypeCode>([^<]*)</.exec(m[1])?.[1], datei: o?.[2], daten: o ? Buffer.from(o[3], 'base64') : null };
  });
}
const datei = (nr) => `${OUT}/xml/${nr.replace(/[^A-Za-z0-9]+/g, '_')}.pdf`;
/** Abgefangene ZUGFeRD-Datei: Text, BG-24-Bündel, Seiten */
async function pruefeDatei(nr) {
  const t = await leseText(readFileSync(datei(nr)));
  const xml = t.anh['factur-x.xml']?.toString('utf8') ?? '';
  const bg = bg24(xml);
  const bu = bg[0]?.daten ? await leseText(bg[0].daten) : null;
  return { t, xml, bg, bu };
}

// ---------------------------------------------------------------- Daten
const UMFANG = { protokoll: true, belege: true, weitere: false };
const alt = { ...AG }; for (const k of Object.keys(AG)) delete AG[k];
AG.agF = { ...alt.ag1, id: 'agF', name: 'Flow-Kunde GmbH', kundennummer: 'K-F', kunden_uid: 'DE777777777', erechnung_format: 'zugferd', erechnung_email: 'eingang@flow.example',
  kaeufer_referenz: 'BEST-F', strasse: 'Hauptstraße 1', plz: '28816', ort: 'Stuhr', hauptsitz_bezeichnung: 'Stuhr', anlagen_mit_rechnung: false, anlagen_umfang: UMFANG, anlagen_modus: 'keine', anlagen_grenze_mb: null, rechnungsformat: null };
Object.assign(AG, alt);
const NL = [{ id: 'nlB', auftraggeber_id: 'agF', bezeichnung: 'Bremen', strasse: 'Hafenstraße 5', plz: '28217', ort: 'Bremen', land_code: 'DE',
  rechnungs_email: null, erechnung_email: null, kaeufer_referenz: 'REF-HB', kundennummer: 'K-HB', ansprechpartner: 'Frau Hafen', aktiv: true, created_at: 'x', updated_at: 'x' }];

const VORLAGE = await pdf('', 1, true);
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');
const TEMPLATE = {
  id: 'tpl1', name: 'Übergabe Muster', pdfs_zusammenfuehren: true, email_config: null,
  schema: { sections: [{ id: 's1', title: 'Übergabe', fields: [
    { id: 'kennzeichen', type: 'text', label: 'Kennzeichen' },
    { id: 'foto_front', type: 'photo', label: 'Foto Front' },
    { id: 'belege', type: 'dynamic_photos', label: 'Belege' },
  ] }] },
  pdfs: [
    { id: 'protokoll', name: 'Protokoll', path: 'tpl1/protokoll.pdf', filename_pattern: 'Uebergabe_{kennzeichen}', field_mapping: { kennzeichen: { type: 'text', page: 0, x: 300, y: 700 } } },
    { id: 'fotos', name: 'Fahrzeugfotos', path: 'tpl1/fotos.pdf', field_mapping: { foto_front: { type: 'photo', page: 0, x: 300, y: 500, width: 200, height: 150 } } },
    { id: 'belege_pdf', name: 'Belege', path: 'tpl1/belege.pdf', field_mapping: { belege: { type: 'dynamic_photos', page: 0, x: 40, y: 780, width: 240, height: 180, columns: 2, perPage: 4 } } },
  ],
};
const drive = new Map();
const W = 'Maja-Logistik/Formulare/2026-11';
const teil = async (t, pfad, text) => { const x = await pdf(text); drive.set(pfad, x); return { teil: t, pdf_ids: [t], filename: pfad.split('/').pop(), onedrive_path: pfad, sha256: 'a'.repeat(64), bytes: x.length, erzeugt_am: '2026-11-20T10:00:00Z' }; };
const FEHLT_DOWNLOAD = `${W}/e/Uebergabe_HB-E5_Protokoll.pdf`;
const fRow = (id, kz, extra = {}) => ({
  id, template_id: 'tpl1', fahrer_id: 'f1', status: 'submitted', created_at: '2026-11-19T08:00:00Z', gesehen_am: '2026-11-19T09:00:00Z',
  daten: { kennzeichen: kz, foto_front: { storage_path: `${W}/${id}/front.jpg` }, belege: [{ storage_path: `${W}/${id}/b1.jpg` }] },
  pdf_paths: null, pdf_teile: null, pdf_status: null, pdf_fehler: null, email_send_log: [], email_versendet_am: null, uebertragen_von_id: null, uebertragen_auf_id: null,
  zwischenprotokoll_url: null, zwischenprotokoll_erstellt_am: null, zwischenprotokoll_status: null, zwischenprotokoll_fehler: null, zwischenprotokoll_versendet_am: null,
  fahrer: { user_id: 'uf', user: { email: 'k@x.de', vorname: 'Kemal', nachname: 'Y' } }, template: TEMPLATE, ...extra,
});
const FORM = {
  fA: fRow('fA', 'HB-A 1'),
  fB1: fRow('fB1', 'HB-B 2', { pdf_teile: [await teil('protokoll', `${W}/b1/Uebergabe_HB-B2_Protokoll.pdf`, 'PROTOKOLL HIN HB-B 2'), await teil('belege', `${W}/b1/Uebergabe_HB-B2_Belege.pdf`, 'BELEGE HIN HB-B 2')] }),
  fB2: fRow('fB2', 'HB-C 3', { pdf_teile: [await teil('protokoll', `${W}/b2/Uebergabe_HB-C3_Protokoll.pdf`, 'PROTOKOLL RUECK HB-C 3')] }),
  fC: fRow('fC', 'HB-N 4', { pdf_teile: [await teil('protokoll', `${W}/c/Uebergabe_HB-N4_Protokoll.pdf`, 'PROTOKOLL NIEDERLASSUNG HB-N 4')] }),
  fD: fRow('fD', 'HB-D 5'),   // ältere Form: keine Einzelteile
  fE: fRow('fE', 'HB-E 5', { pdf_teile: [{ teil: 'protokoll', pdf_ids: ['protokoll'], filename: 'Uebergabe_HB-E5_Protokoll.pdf', onedrive_path: FEHLT_DOWNLOAD, sha256: 'b'.repeat(64), bytes: 1000, erzeugt_am: 'x' }] }),
};
const T = (id, nr, end, extra = {}) => ({
  id, tour_id: nr, auftraggeber_id: 'agF', kontakt_id: null, start_stadt: 'Bremen', ziel_stadt: 'Hamburg', rueckfuehrung_stadt: null, startdatum: end, enddatum: end,
  tourenart: 'AB', kennzeichen: ['HB-X 1'], kundenname: null, fin: null, fin_rueck: null, fahrzeugmodell: null, fahrzeugmodell_rueck: null, km_hin: 100, km_rueck: null, km_gesamt: 100,
  sondervereinbarung: null, verguetung: 150, info: null, rechnungsdatum_abweichend: false, rechnungsdatum: null, status: 'abgeschlossen', niederlassung_id: null,
  eingang_id: null, eingang_id_bc: null, adresse_start: null, adresse_ziel: null, adresse_rueckfuehrung: null, strasse_start: null, plz_start: null, strasse_ziel: null, plz_ziel: null,
  strasse_rueckfuehrung: null, plz_rueckfuehrung: null, kontakt_start: null, kontakt_ziel: null, kontakt_rueckfuehrung: null, protokoll_daten_felder: null, protokoll_daten_felder_bc: null,
  fahrer_id: 'f1', created_at: 'x', ...extra,
});
const TOUREN = {
  TA: T('TA', 'T-A', '2026-11-19', { kennzeichen: ['HB-A 1'] }),
  TB: T('TB', 'T-B', TAG, { tourenart: 'ABA', rueckfuehrung_stadt: 'Bremen', kennzeichen: ['HB-B 2', 'HB-C 3'], eingang_id: 'fB1', eingang_id_bc: 'fB2' }),
  TC: T('TC', 'T-C', TAG, { kennzeichen: ['HB-N 4'], niederlassung_id: 'nlB', eingang_id: 'fC' }),
  TD: T('TD', 'T-D', '2026-11-21', { kennzeichen: ['HB-D 5'], eingang_id: 'fD' }),
  TE: T('TE', 'T-E', '2026-11-22', { kennzeichen: ['HB-E 5'], eingang_id: 'fE' }),
};
// Entwurf VOR dem Umstellen der Einstellung (Auftraggeber stand auf „keine")
rechnungen.rV = { ...basisR('rV', 'Re_26/3001', 'agF', 'entwurf', ['28816', 'Stuhr']), created_at: '2026-11-19T12:00:00Z' };
rechnungen.rN = { ...basisR('rN', 'Re_26/3002', 'agF', 'entwurf', ['28217', 'Bremen']), niederlassung_id: 'nlB', rechnungsadresse_strasse: 'Hafenstraße 5' };
rechnungen.rD = basisR('rD', 'Re_26/3003', 'agF', 'entwurf', ['28816', 'Stuhr']);
rechnungen.rE = basisR('rE', 'Re_26/3004', 'agF', 'entwurf', ['28816', 'Stuhr']);
positionen.push(P('pV', 'rV', 1, 'Überführung Bremen nach Hamburg', 150, 'TA', '2026-11-19'), P('pN', 'rN', 1, 'Überführung Niederlassung', 150, 'TC', TAG),
  P('pD', 'rD', 1, 'Überführung D', 150, 'TD', '2026-11-21'), P('pE', 'rE', 1, 'Überführung E', 150, 'TE', '2026-11-22'));

const anlagen = []; const verzicht = []; const agPatches = []; const tourPatches = []; const unbekannt = new Set();
let job = null;
const evalOr = (t, or) => {
  const gruppen = [...or.matchAll(/and\(([^)]*)\)/g)].map((m) => m[1].split(','));
  if (gruppen.length) return gruppen.some((g) => g.every((c) => { const [col, op, ...rest] = c.split('.'); const v = rest.join('.'); const tv = t[col]; if (op === 'eq') return String(tv) === v; if (op === 'is') return tv == null; return false; }));
  return true;
};
await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url()); const m = req.method();
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const body = () => { try { return JSON.parse(req.postData() ?? 'null'); } catch { return null; } };
  if (u.hostname === 'direkt.example') {
    const pfad = decodeURIComponent(u.pathname.slice(1));
    if (pfad === FEHLT_DOWNLOAD) return r.fulfill({ status: 500, body: 'kaputt', headers: { 'access-control-allow-origin': '*' } });
    return drive.has(pfad) ? r.fulfill({ status: 200, contentType: 'application/pdf', body: drive.get(pfad), headers: { 'access-control-allow-origin': '*' } }) : r.fulfill({ status: 404 });
  }
  if (u.pathname.startsWith('/api/onedrive')) {
    const a = u.searchParams.get('action');
    if (a === 'direkt-urls') {
      const dateien = {};
      for (const p of body().paths) dateien[p] = p === FEHLT_DOWNLOAD ? { url: `https://direkt.example/${encodeURIComponent(p)}`, size: 1000 } : drive.has(p) ? { url: `https://direkt.example/${encodeURIComponent(p)}`, size: drive.get(p).length } : null;
      return json({ ok: true, dateien });
    }
    if (a === 'download') {
      const pfad = u.searchParams.get('path') ?? body()?.path ?? '';
      if (pfad === FEHLT_DOWNLOAD) return json({ error: 'Download fehlgeschlagen (Graph 503)' }, 502);
      if (drive.has(pfad)) return r.fulfill({ status: 200, contentType: 'application/pdf', body: drive.get(pfad) });
      return r.fulfill({ status: 200, contentType: 'image/jpeg', body: JPEG });   // Fotos des Formulars
    }
    if (a === 'upload') { const x = body(); drive.set(x.path, Buffer.from(x.content_base64, 'base64')); return r.fallback(); }
    return r.fallback();
  }
  if (u.pathname.startsWith('/api/')) return r.fallback();
  if (u.hostname !== 'stub.supabase.co') return r.fallback();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  const p = u.pathname; const sp = u.searchParams; const sel = sp.get('select') ?? '';
  const eqW = (k) => (sp.getAll(k).find((x) => x.startsWith('eq.')) ?? '').slice(3);
  const inW = (k) => (sp.get(k) ?? '').replace(/^in\.\(|\)$/g, '').split(',').map((x) => x.replace(/"/g, '')).filter(Boolean);
  const liste = (l) => (obj ? json(l[0] ?? null) : json(l));
  if (p.startsWith('/storage/v1/object')) return r.fulfill({ status: 200, contentType: 'application/pdf', body: VORLAGE });
  if (p === '/rest/v1/ausgefuellte_formulare') {
    const id = eqW('id'); const ids = sp.get('id')?.startsWith('in.') ? inW('id') : null;
    if (m === 'PATCH') { const x = body(); Object.assign(FORM[id], x); return json(obj ? FORM[id] : [FORM[id]]); }
    if (id) return liste(FORM[id] ? [sel === 'daten' ? { daten: FORM[id].daten } : FORM[id]] : []);
    if (ids) return json(ids.filter((x) => FORM[x]).map((x) => FORM[x]));
    return json([FORM.fA]);   // Eingänge-Liste: das neu eingereichte Formular
  }
  if (p === '/rest/v1/pdf_jobs') {
    if (m === 'POST') { job = { ...body(), id: 'job1', halter: null, lease_bis: null, gestartet_am: new Date().toISOString(), aktualisiert_am: null, fehler: null }; return json(obj ? job : [job], 201); }
    if (m === 'PATCH') { Object.assign(job, body()); return json([{ id: 'job1' }]); }
    if ((sp.get('status') ?? '').startsWith('in.')) return json(obj ? null : []);
    return job ? liste([job]) : liste([]);
  }
  if (p === '/rest/v1/rpc/pdf_job_beanspruchen' || p === '/rest/v1/rpc/pdf_job_puls') return json(true);
  if (p === '/rest/v1/rpc/next_rechnungsnummer') return json('Re_26/2099');
  if (p === '/rest/v1/touren') {
    const id = eqW('id');
    if (m === 'PATCH') { const x = body(); tourPatches.push({ id, ...x }); Object.assign(TOUREN[id], x); return json(obj ? TOUREN[id] : [], 200); }
    if (sel.startsWith('kontakt')) return json([]);
    let l = Object.values(TOUREN);
    const ids = sp.get('id')?.startsWith('in.') ? inW('id') : null; if (ids) l = l.filter((t) => ids.includes(t.id));
    if (id) l = l.filter((t) => t.id === id);
    const ag = eqW('auftraggeber_id'); if (ag) l = l.filter((t) => t.auftraggeber_id === ag);
    const nl = sp.get('niederlassung_id'); if (nl === 'is.null') l = l.filter((t) => !t.niederlassung_id); else if (nl?.startsWith('eq.')) l = l.filter((t) => t.niederlassung_id === nl.slice(3));
    const or = (sp.get('or') ?? '').replace(/^\(/, '').replace(/\)$/, '').replace(/"/g, '');
    if (or.startsWith('eingang_id.in.')) { const f = /eingang_id\.in\.\(([^)]*)\)/.exec(or)[1].split(','); l = l.filter((t) => f.includes(t.eingang_id) || f.includes(t.eingang_id_bc)); }
    else if (or.startsWith('eingang_id.is.null')) l = l.filter((t) => !t.eingang_id || (['ABA', 'ABC'].includes(t.tourenart) && !t.eingang_id_bc));
    else if (or) l = l.filter((t) => evalOr(t, or));
    const o = Number(sp.get('offset') ?? 0);
    if (sp.has('offset') || sp.has('limit')) l = l.slice(o, o + Number(sp.get('limit') ?? 1000));
    return liste(l.map((t) => ({ ...t, zusaetze: [], auftraggeber: { name: AG[t.auftraggeber_id]?.name }, fahrer: null })));
  }
  if (p === '/rest/v1/auftraggeber' && m === 'PATCH') { const id = eqW('id'); const x = body(); agPatches.push({ id, ...x }); Object.assign(AG[id], x); return json([], 200); }
  if (p === '/rest/v1/auftraggeber_niederlassungen') return liste(NL.filter((n) => !eqW('auftraggeber_id') || n.auftraggeber_id === eqW('auftraggeber_id')));
  if (p === '/rest/v1/rechnung_anlagen') {
    if (m === 'POST') { const x = body(); const row = { ...x, id: `ra${anlagen.length + 1}`, erzeugt_am: '2026-11-20T12:00:00Z', erzeugt_von: 'a1' }; anlagen.push(row); return obj ? json(row, 201) : json([row], 201); }
    const rid = eqW('rechnung_id'); const l = anlagen.filter((a) => !rid || a.rechnung_id === rid).sort((a, c) => c.version - a.version);
    return json(sp.get('limit') ? l.slice(0, Number(sp.get('limit'))) : l);
  }
  if (p === '/rest/v1/rechnung_anlagen_verzicht') {
    if (m === 'POST') { const x = body(); const row = { ...x, id: `v${verzicht.length + 1}`, erzeugt_am: '2026-11-20T12:00:00Z' }; verzicht.push(row); return json([row], 201); }
    return json(verzicht.filter((v) => v.rechnung_id === eqW('rechnung_id')));
  }
  if (p === '/rest/v1/rechnung_anlagen_wahl') return liste([]);
  if (['/rest/v1/tour_beleg_quellen', '/rest/v1/tour_belege_versand', '/rest/v1/tour_zusaetze', '/rest/v1/zusatz_arten', '/rest/v1/tour_dokumente', '/rest/v1/auftraggeber_kontakte'].includes(p)) return liste([]);
  if (DEBUG && m === 'GET' && !['/rest/v1/app_users', '/rest/v1/app_settings', '/rest/v1/rechnungen', '/rest/v1/rechnungspositionen', '/rest/v1/auftraggeber', '/rest/v1/erechnung_dokumente'].includes(p)) unbekannt.add(`${p}?${sel.slice(0, 40)}`);
  return r.fallback();
});
const fehlerSeite = []; pg.on('pageerror', (e) => fehlerSeite.push(e.message));

// ================================================================ 1) Eingänge: PDFs erzeugen
await pg.goto(`${B}/eingaenge`);
const knopf = pg.getByRole('button', { name: /PDFs (neu )?erzeugen/ }).first();
await knopf.waitFor({ timeout: 20000 });
await knopf.click();
for (let i = 0; i < 150 && !FORM.fA.pdf_teile; i++) await pg.waitForTimeout(200);
const teileA = FORM.fA.pdf_teile ?? [];
pr('1) PDFs erzeugen: Gesamt-PDF + _Protokoll.pdf + _Belege.pdf, Zuordnung am Formular', teileA.map((x) => x.teil).join('+') === 'protokoll+belege'
  && teileA.every((x) => drive.has(x.onedrive_path)) && [...drive.keys()].some((k) => k.endsWith('/Uebergabe_HB-A_1.pdf')), teileA.map((x) => x.onedrive_path));

// ================================================================ 2) Mit Tour verknüpfen
await pg.reload();
await pg.getByRole('button', { name: 'Mit Tour verknüpfen' }).first().click({ timeout: 20000 });
await pg.getByText('T-A').first().click({ timeout: 30000 });
for (let i = 0; i < 50 && !tourPatches.some((x) => x.id === 'TA' && x.eingang_id === 'fA'); i++) {
  const ok = pg.getByRole('button', { name: /Übernehmen|Verknüpfen|Weiter/ }).last();
  if (await ok.isVisible().catch(() => false)) await ok.click().catch(() => {});
  await pg.waitForTimeout(200);
}
pr('2) Formular mit Tour T-A verknüpft (eingang_id)', TOUREN.TA.eingang_id === 'fA', tourPatches);

// ================================================================ 3) Auftraggeber auf „einbetten"
await pg.goto(`${B}/einstellungen/auftraggeber`);
await pg.getByText('Flow-Kunde GmbH').first().locator('xpath=ancestor::*[.//button[normalize-space()="Bearbeiten"]][1]').getByRole('button', { name: 'Bearbeiten' }).first().click({ timeout: 20000 });
const agBox = pg.getByTestId('ag-anlagen');
await agBox.waitFor({ timeout: 30000 });
await agBox.getByLabel(/^In die Rechnungsdatei einbetten/).check();
await pg.getByRole('button', { name: 'Speichern', exact: true }).click();
for (let i = 0; i < 50 && !agPatches.length; i++) await pg.waitForTimeout(200);
pr('3) Auftraggeber gespeichert: anlagen_modus = einbetten (Umfang Protokoll + Belege)', AG.agF.anlagen_modus === 'einbetten' && AG.agF.anlagen_umfang?.protokoll && AG.agF.anlagen_umfang?.belege, agPatches.at(-1));

// ================================================================ 4) Neue Rechnung → Rechnung erstellen (ABA, zwei Formulare)
await pg.goto(`${B}/rechnungen/neu`);
{
  const feld = pg.locator('#ag'); await feld.waitFor({ timeout: 30000 }); await feld.click(); await feld.fill('Flow-Kunde');
  const opts = pg.locator(`#${await feld.getAttribute('aria-controls')}`).getByRole('option');
  await opts.first().waitFor({ timeout: 10000 });
  if (DEBUG) console.log('  dbg optionen', await opts.allInnerTexts());
  await opts.filter({ hasText: 'Stuhr' }).first().dispatchEvent('mousedown');
}
await pg.locator('#rdat').fill(TAG);
await pg.getByRole('button', { name: 'Touren laden' }).click();
await pg.getByText(/1 Tour mit Rechnungsdatum 20\.11\.2026/).waitFor({ timeout: 30000 });
pr('4) Neue Rechnung: Hauptsitz lädt nur die ABA-Tour T-B (Niederlassung nicht)', (await pg.locator('input[value="ABA HB-B 2/HB-C 3"]').count()) === 1);
await pg.getByRole('button', { name: 'Rechnung erstellen' }).click();
await pg.getByTestId('einbetten-vorschau').waitFor({ timeout: 120000 });
const neuId = Object.keys(rechnungen).find((k) => !['r1', 'r2', 'r3', 'rV', 'rN', 'rD', 'rE'].includes(k));
const vorschau4 = await pg.getByTestId('einbetten-dialog').innerText();
pr('4) Neue Rechnung: NICHT still erstellt — Entwurf, Prüfdialog mit Vorschau (ABA: 2 Protokolle + Belege)',
  !!neuId && rechnungen[neuId].status === 'entwurf' && !log.archiv.some((x) => x.id === neuId) && /Tour T-B:\s*Protokoll ✓ \(2\)\s*Belege ✓ \(1\)/.test(vorschau4), { neuId, vorschau4 });
await s('gesamt_vorschau');
await pg.getByRole('button', { name: 'Mit diesen Anlagen erstellen' }).click();
await pg.getByText('E-Rechnung erzeugt und archiviert').waitFor({ timeout: 180000 });
const nr4 = rechnungen[neuId].rechnungsnummer;
const d4 = await pruefeDatei(nr4);
const bt4 = d4.bu?.seiten.join(' | ') ?? '';
pr('4) Datei: Anlage-Seiten im PDF + BG-24 (916) im XML, beide Protokolle der ABA + Belege',
  d4.bg.length === 1 && d4.bg[0].typ === '916' && d4.t.anz === 1 + d4.bu.anz && bt4.includes('PROTOKOLL HIN HB-B 2') && bt4.includes('PROTOKOLL RUECK HB-C 3') && bt4.includes('BELEGE HIN HB-B 2'), { seiten: d4.t.anz, buendel: d4.bu?.anz, bt4: bt4.slice(0, 400) });
pr('4) Rechnung zeigt „Anlagen eingebettet: Protokoll ✓, Belege ✓ (3 Dateien …)"', /Anlagen eingebettet: Protokoll ✓, Belege ✓ \(3 Dateien/.test(await pg.getByTestId('anlagen-ergebnis').innerText()));

// ================================================================ 5) Entwurf VOR dem Umstellen angelegt
await pg.goto(`${B}/rechnungen/rV`);
await pg.getByTestId('anlagen-eingebettet').waitFor({ timeout: 30000 });
await pg.getByRole('button', { name: 'Rechnung erstellen' }).click();
await pg.getByTestId('einbetten-vorschau').waitFor({ timeout: 120000 });
const vorschau5 = await pg.getByTestId('einbetten-dialog').innerText();
pr('5) Alter Entwurf: aktuelle Einstellung angezeigt + übernommen (Protokoll aus Schritt 1)', vorschau5.includes('übernommen vom Auftraggeber') && /Tour T-A:\s*Protokoll ✓ \(1\)\s*Belege ✓ \(1\)/.test(vorschau5), vorschau5);
await pg.getByRole('button', { name: 'Mit diesen Anlagen erstellen' }).click();
await pg.getByText('E-Rechnung erzeugt und archiviert').waitFor({ timeout: 180000 });
const d5 = await pruefeDatei('Re_26/3001');
const vA = anlagen.find((a) => a.rechnung_id === 'rV');
pr('5) Keine Fahrzeugfotos: nur _Protokoll/_Belege eingebettet, nie die Gesamt-PDF', !!vA && vA.quellen.every((q) => /_(Protokoll|Belege)\.pdf$/.test(q.name)) && d5.bu?.anz === 3 && d5.t.anz === 1 + 3, { quellen: vA?.quellen?.map((q) => q.name), seiten: d5.bu?.anz });

// ================================================================ 6) Niederlassung
await pg.goto(`${B}/rechnungen/rN`);
await pg.getByTestId('anlagen-eingebettet').waitFor({ timeout: 30000 });
await pg.getByRole('button', { name: 'Rechnung erstellen' }).click();
await pg.getByTestId('einbetten-vorschau').waitFor({ timeout: 120000 });
await pg.getByRole('button', { name: 'Mit diesen Anlagen erstellen' }).click();
await pg.getByText('E-Rechnung erzeugt und archiviert').waitFor({ timeout: 180000 });
const d6 = await pruefeDatei('Re_26/3002');
pr('6) Niederlassung erbt „einbetten": Protokoll im Bündel', d6.bg.length === 1 && (d6.bu?.seiten.join(' ') ?? '').includes('PROTOKOLL NIEDERLASSUNG HB-N 4'));

// ================================================================ 7) Einzel-PDF fehlt → angehalten
await pg.goto(`${B}/rechnungen/rD`);
await pg.getByTestId('anlagen-eingebettet').waitFor({ timeout: 30000 });
await pg.getByRole('button', { name: 'Rechnung erstellen' }).click();
await pg.getByTestId('einbetten-fehlt').waitFor({ timeout: 60000 });
const fehlt7 = await pg.getByTestId('einbetten-fehlt').innerText();
await s('gesamt_fehlt');
await pg.getByRole('button', { name: 'Abbrechen' }).click();
await pg.waitForTimeout(500);
pr('7) Einzel-PDF fehlt: angehalten mit „Protokoll fehlt — PDFs des Formulars neu erzeugen", nichts erstellt',
  fehlt7.includes('Tour T-D: Protokoll fehlt — PDFs des Formulars neu erzeugen') && rechnungen.rD.status === 'entwurf' && !log.archiv.some((x) => x.id === 'rD'), fehlt7);

// ================================================================ 8) Download-Fehler → angehalten, dann bewusst ohne
await pg.goto(`${B}/rechnungen/rE`);
await pg.getByTestId('anlagen-eingebettet').waitFor({ timeout: 30000 });
await pg.getByRole('button', { name: 'Rechnung erstellen' }).click();
await pg.getByTestId('einbetten-fehler').waitFor({ timeout: 60000 });
const fehler8 = await pg.getByTestId('einbetten-fehler').innerText();
pr('8) Download-Fehler: angehalten mit Meldung (Datei, Schritt), nichts erstellt',
  fehler8.includes('Tour T-E') && fehler8.includes('Download fehlgeschlagen') && rechnungen.rE.status === 'entwurf' && !log.archiv.some((x) => x.id === 'rE'), fehler8);
await s('gesamt_downloadfehler');
await pg.getByRole('button', { name: 'Ohne Anlagen erstellen' }).click();
await pg.getByText('E-Rechnung erzeugt und archiviert').waitFor({ timeout: 120000 });
await pg.getByTestId('anlagen-ergebnis').waitFor({ timeout: 30000 });
const erg8 = await pg.getByTestId('anlagen-ergebnis').innerText();
const d8 = await pruefeDatei('Re_26/3004');
pr('8) Bewusst ohne: Vermerk mit Grund gespeichert und an der Rechnung sichtbar, Datei ohne BG-24',
  verzicht.length === 1 && verzicht[0].rechnung_id === 'rE' && /Download fehlgeschlagen/.test(verzicht[0].grund) && /Anlagen: keine — Grund: Anlagen nicht verfügbar/.test(erg8) && d8.bg.length === 0, { erg8, verzicht });

// ================================================================ Validatoren
const VAL = join(WURZEL, 'tools', 'erechnung', '.validator');
if (!existsSync(join(VAL, 'mustang.jar'))) pr('Validatoren eingerichtet', false);
else {
  const zf = [datei(nr4), datei('Re_26/3001'), datei('Re_26/3002'), datei('Re_26/3004')];
  let aus = ''; let ok = true;
  try { aus = execFileSync('node', [join(WURZEL, 'tools', 'erechnung', 'pruefe-zugferd.mjs'), ...zf], { cwd: WURZEL, maxBuffer: 64 << 20 }).toString(); } catch (e) { ok = false; aus = String(e.stdout ?? e); }
  pr('Validatoren auf die abgefangenen Dateien: veraPDF/KoSIT/Mustang 0 Fehler/0 Warnungen', ok, aus.split('\n').filter((z) => /FAIL|Fehler|Warn|bestanden/.test(z)).slice(0, 12));
}
pr('Keine Seitenfehler im Ablauf', fehlerSeite.length === 0, fehlerSeite);
if (DEBUG) console.log('  info  unbekannte Abfragen:', [...unbekannt].join(' · '));
await ende(b);
