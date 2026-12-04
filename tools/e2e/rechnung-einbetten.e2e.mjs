// Browsertest Teil 2 (Migration 125): Anlagen IN die Rechnungsdatei einbetten.
//   A) ZUGFeRD, 2 Touren (eine ABA mit zwei Kennzeichen, Belege aus Mails +
//      Belege-Teil des Formulars; eine ohne Belege) → EINE Datei: sichtbare
//      Anlage-Seiten + Bündel als BG-24 (916) im XML; Ablage + Vermerk
//   B) XRechnung: Protokoll fehlt → Erstellen hält an (nichts archiviert);
//      „Ohne diese Anlage erstellen" → XML mit Bündel + Lesekopie mit Seiten
//   C) PDF-Empfänger: „PDF neu generieren" hängt die Anlage-Seiten an
//   D) Sehr große Anlagen: Warnung über der Grenze, Datei > 4,5 MB wird über
//      die Temp-Ablage archiviert (kein Base64 im Request)
//   E) Test-Export (_TEST) mit „Anlagen einbetten": nichts gespeichert,
//      echte Firmendaten
//   Danach: veraPDF/KoSIT/Mustang auf alle abgefangenen Dateien (0/0).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { erechnungUmgebung, pruefer } from './erechnung-umgebung.mjs';

const OUT = process.argv[2]; const THEME = process.argv[3] ?? 'light'; const MOBIL = process.argv[4] === 'mobil';
const { pr, ende } = pruefer();
const { b, ctx, pg, B, s, AG, rechnungen, positionen, P, dokumente, log, basisR } = await erechnungUmgebung({ OUT, THEME, MOBIL });
const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const sha = (x) => createHash('sha256').update(x).digest('hex');

async function pdf(text, seiten = 1) {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < seiten; i++) d.addPage([595, 842]).drawText(`${text} Seite ${i + 1}`, { x: 50, y: 780, size: 16, font: f });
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
/** BG-24-Anhänge aus einer CII-XML: [{id, typ, beschreibung, mime, datei, daten}] */
function bg24(xml) {
  return [...xml.matchAll(/<ram:AdditionalReferencedDocument>([\s\S]*?)<\/ram:AdditionalReferencedDocument>/g)].map((m) => {
    const t = m[1]; const o = /<ram:AttachmentBinaryObject mimeCode="([^"]+)" filename="([^"]+)">([^<]*)</.exec(t);
    return { id: /<ram:IssuerAssignedID>([^<]*)</.exec(t)?.[1], typ: /<ram:TypeCode>([^<]*)</.exec(t)?.[1], beschreibung: /<ram:Name>([^<]*)</.exec(t)?.[1],
      mime: o?.[1], datei: o?.[2], daten: o ? Buffer.from(o[3], 'base64') : null };
  });
}

// ---------------------------------------------------------------- Daten
const UMFANG = { protokoll: true, belege: true, weitere: false };
AG.ag4 = { ...AG.ag1, id: 'ag4', name: 'ZUGFeRD-Kunde GmbH', email1: 'r@zf.example', kundennummer: 'K-4', kunden_uid: 'DE444444444', erechnung_format: 'zugferd',
  erechnung_email: 'eingang@zf.example', kaeufer_referenz: 'BEST-77', anlagen_mit_rechnung: true, anlagen_umfang: UMFANG, anlagen_modus: 'einbetten', anlagen_grenze_mb: null };
AG.ag5 = { ...AG.ag4, id: 'ag5', name: 'Großkunde AG', kundennummer: 'K-5', kunden_uid: 'DE555555555', anlagen_grenze_mb: 3 };
Object.assign(AG.ag2, { kaeufer_referenz: '04011000-12345-34', anlagen_mit_rechnung: true, anlagen_umfang: UMFANG, anlagen_modus: 'einbetten' });
Object.assign(AG.ag3, { anlagen_mit_rechnung: true, anlagen_umfang: UMFANG, anlagen_modus: 'einbetten' });
AG.ag1.anlagen_modus = 'keine';   // EN-Kunde: unverändert ohne Anlagen
rechnungen.rz = basisR('rz', 'Re_26/2010', 'ag4', 'entwurf', ['28195', 'Bremen']);
rechnungen.rg = basisR('rg', 'Re_26/2011', 'ag5', 'entwurf', ['28195', 'Bremen']);
rechnungen.r2.kaeufer_referenz = '04011000-12345-34';
positionen.push(
  P('pz1', 'rz', 1, 'Überführung Bremen nach München (ABA)', 480, 'tz1', '2026-10-15'),
  { ...P('pz2', 'rz', 2, 'Tanken', 54.2, 'tz1', null), zusatz_id: 'z1', ist_manuell: false },
  P('pz3', 'rz', 3, 'Überführung Bremen nach Hamburg', 150, 'tz2', '2026-10-20'),
  P('pg1', 'rg', 1, 'Überführung mit vielen Belegen', 300, 'tg', '2026-10-24'),
);
const W = 'Maja-Logistik/Formulare/2026-10';
const teil = (t, pfad, bytes) => ({ teil: t, pdf_ids: [t], filename: pfad.split('/').pop(), onedrive_path: pfad, sha256: sha(bytes), bytes: bytes.length, erzeugt_am: '2026-10-16T10:00:00Z' });
const drive = new Map();
const lege = async (pfad, text, seiten) => { const x = await pdf(text, seiten); drive.set(pfad, x); return x; };
const F = {
  f1: [teil('protokoll', `${W}/a/Uebergabe_HB-A1_Protokoll.pdf`, await lege(`${W}/a/Uebergabe_HB-A1_Protokoll.pdf`, 'PROTOKOLL TZ1', 2)),
    teil('belege', `${W}/a/Uebergabe_HB-A1_Belege.pdf`, await lege(`${W}/a/Uebergabe_HB-A1_Belege.pdf`, 'FORMULAR-BELEGE TZ1', 1))],
  f2: [teil('protokoll', `${W}/b/Uebergabe_HB-C3_Protokoll.pdf`, await lege(`${W}/b/Uebergabe_HB-C3_Protokoll.pdf`, 'PROTOKOLL TZ2', 1))],
  f3: null,   // älteres Formular: keine Einzelteile → Protokoll fehlt
  f4: [teil('protokoll', `${W}/d/Uebergabe_HB-XY1_Protokoll.pdf`, await lege(`${W}/d/Uebergabe_HB-XY1_Protokoll.pdf`, 'PROTOKOLL T4', 1))],
  fg: [teil('protokoll', `${W}/g/Uebergabe_HB-G1_Protokoll.pdf`, await lege(`${W}/g/Uebergabe_HB-G1_Protokoll.pdf`, 'PROTOKOLL TG', 1))],
};
const BELEG3 = 'Maja-Logistik/Tour-Dokumente/t3/1_Belege_T-3.pdf';
await lege(BELEG3, 'BELEGE T-3', 2);
const TOUREN = {
  tz1: { id: 'tz1', tour_id: 'T-Z1', eingang_id: 'f1', eingang_id_bc: null, kennzeichen: ['HB-A 1', 'HB-B 2'] },
  tz2: { id: 'tz2', tour_id: 'T-Z2', eingang_id: 'f2', eingang_id_bc: null, kennzeichen: ['HB-C 3'] },
  t3: { id: 't3', tour_id: 'T-3', eingang_id: 'f3', eingang_id_bc: null, kennzeichen: ['HH-X 3'] },
  t4: { id: 't4', tour_id: 'T-4', eingang_id: 'f4', eingang_id_bc: null, kennzeichen: ['HB-XY 1'] },
  tg: { id: 'tg', tour_id: 'T-G', eingang_id: 'fg', eingang_id_bc: null, kennzeichen: ['HB-G 1'] },
};
// Belege aus Mails (Migration 124): ABA Hin = Foto (JPEG), Rück = PDF; Großkunde: 3 große Fotos
// (erzeugt im Browser per Canvas, sobald die App geladen ist)
await pg.goto(`${B}/rechnungen/rz`);
const rausch = async (w, h, q) => Buffer.from(await pg.evaluate(([w, h, q]) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); const img = g.createImageData(w, h);
  let x = 12345; for (let i = 0; i < img.data.length; i += 4) { x = (x * 1103515245 + 12345) & 0x7fffffff; img.data[i] = x & 255; img.data[i + 1] = (x >> 8) & 255; img.data[i + 2] = (x >> 16) & 255; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0); g.fillStyle = '#fff'; g.fillRect(40, 40, 600, 90); g.fillStyle = '#000'; g.font = 'bold 60px sans-serif'; g.fillText('TANKQUITTUNG', 60, 110);
  return c.toDataURL('image/jpeg', q).split(',')[1];
}, [w, h, q]), 'base64');
const ANH = {
  a1: { bytes: await rausch(900, 1200, 0.8), contentType: 'image/jpeg', name: 'Tankquittung.jpg' },
  a2: { bytes: await pdf('MAUTBELEG RUECK', 1), contentType: 'application/pdf', name: 'Maut.pdf' },
  g1: { bytes: await rausch(2000, 1500, 0.95), contentType: 'image/jpeg', name: 'Gross1.jpg' },
  g2: { bytes: await rausch(2000, 1500, 0.95), contentType: 'image/jpeg', name: 'Gross2.jpg' },
  g3: { bytes: await rausch(2000, 1500, 0.95), contentType: 'image/jpeg', name: 'Gross3.jpg' },
};
const mq = (id, tour, a, slot, datum) => ({ id, tour_id: tour, mailbox: 'belege@maja.example', message_id: `msg-${a}`, attachment_id: a, internet_message_id: `<${a}@x>`, name: ANH[a].name, content_type: ANH[a].contentType, groesse: ANH[a].bytes.length, slot, mail_datum: datum });
let QUELLEN = [];
const QUELLEN_NEU = () => [mq('q1', 'tz1', 'a1', 'hin', '2026-10-14'), mq('q2', 'tz1', 'a2', 'rueck', '2026-10-15'),
  mq('q3', 'tg', 'g1', 'hin', '2026-10-24'), mq('q4', 'tg', 'g2', 'hin', '2026-10-24'), mq('q5', 'tg', 'g3', 'hin', '2026-10-24')];
QUELLEN = QUELLEN_NEU();

const anlagen = []; const uploads = []; const sessions = new Map(); const schreib = []; const archivTemp = [];
await ctx.route('**/*', async (r) => {
  const req = r.request(); const u = new URL(req.url()); const m = req.method();
  const json = (x, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(x) });
  const body = () => JSON.parse(req.postData() ?? 'null');
  if (u.hostname === 'direkt.example') {
    const pfad = decodeURIComponent(u.pathname.slice(1));
    return drive.has(pfad) ? r.fulfill({ status: 200, contentType: 'application/pdf', body: drive.get(pfad), headers: { 'access-control-allow-origin': '*' } }) : r.fulfill({ status: 404 });
  }
  if (u.hostname === 'upload.example') {
    const sess = sessions.get(u.pathname.slice(1));
    const [, von, , gesamt] = /bytes (\d+)-(\d+)\/(\d+)/.exec(req.headers()['content-range']).map(Number);
    if (!sess.buf) sess.buf = Buffer.alloc(gesamt);
    req.postDataBuffer().copy(sess.buf, von);
    sess.bis = von + req.postDataBuffer().length;
    if (sess.bis >= gesamt) { drive.set(sess.path, sess.buf); uploads.push({ path: sess.path, bytes: gesamt, session: true }); return json({ id: 'x', webUrl: 'https://x' }, 201); }
    return json({ nextExpectedRanges: [`${sess.bis}-`] }, 202);
  }
  if (u.pathname.startsWith('/api/emails') && u.searchParams.get('action') === 'attachment') {
    const a = ANH[u.searchParams.get('attachmentId')];
    return a ? r.fulfill({ status: 200, contentType: a.contentType, body: a.bytes }) : r.fulfill({ status: 404 });
  }
  if (u.pathname.startsWith('/api/onedrive')) {
    const a = u.searchParams.get('action');
    if (a === 'direkt-urls') {
      const dateien = {};
      for (const p of body().paths) dateien[p] = drive.has(p) ? { url: `https://direkt.example/${encodeURIComponent(p)}`, size: drive.get(p).length } : null;
      return json({ ok: true, dateien });
    }
    if (a === 'upload-session') { const x = body(); const id = `s${sessions.size + 1}`; sessions.set(id, { path: x.path }); schreib.push(`session ${x.path}`); return json({ ok: true, uploadUrl: `https://upload.example/${id}` }); }
    if (a === 'upload') {
      const x = body(); schreib.push(`upload ${x.path}`); drive.set(x.path, Buffer.from(x.content_base64, 'base64')); uploads.push({ path: x.path, bytes: drive.get(x.path).length, versionieren: x.versionieren });
      if (x.path.includes('/Anlagen_')) return json({ ok: true, path: x.path, alteVersion: null });
      return r.fallback();
    }
    if (a === 'erechnung-archivieren') {
      const x = body(); schreib.push(`archiv ${x.id}`);
      if (x.pdf_temp_pfad) {
        // Server-Weg nachgebildet: Temp-Dateien laden, wie gewohnt ablegen.
        const bad = [x.pdf_temp_pfad, x.xml_temp_pfad].filter(Boolean).some((p) => !p.startsWith('Maja-Logistik/_Versand/') || !drive.has(p));
        archivTemp.push({ id: x.id, pdf: x.pdf_temp_pfad, xml: x.xml_temp_pfad ?? null, requestBytes: req.postData().length, bad });
        if (bad) return json({ error: 'Temp-Datei fehlt' }, 400);
        const neu = { beleg: x.beleg, id: x.id, pdf_base64: drive.get(x.pdf_temp_pfad).toString('base64'), ...(x.xml_temp_pfad ? { xml_base64: drive.get(x.xml_temp_pfad).toString('base64') } : {}) };
        return r.fallback({ postData: JSON.stringify(neu) });
      }
      return r.fallback();
    }
    return r.fallback();
  }
  if (u.hostname !== 'stub.supabase.co') return r.fallback();
  const obj = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
  const p = u.pathname; const sp = u.searchParams;
  if (m !== 'GET' && m !== 'HEAD' && !p.startsWith('/rest/v1/rpc/')) schreib.push(`${m} ${p}`);
  const eqW = (k) => (sp.get(k) ?? '').replace(/^eq\./, '');
  const inW = (k) => (sp.get(k) ?? '').replace(/^in\.\(|\)$/g, '').split(',').map((x) => x.replace(/"/g, '')).filter(Boolean);
  if (p === '/rest/v1/rechnung_anlagen') {
    if (m === 'POST') { const x = body(); const row = { ...x, id: `ra${anlagen.length + 1}`, erzeugt_am: '2026-11-12T10:00:00Z', erzeugt_von: 'a1' }; anlagen.push(row); return obj ? json(row, 201) : json([row], 201); }
    const rid = eqW('rechnung_id');
    const l = anlagen.filter((a) => !rid || a.rechnung_id === rid).sort((a, c) => c.version - a.version);
    return json(sp.get('limit') ? l.slice(0, Number(sp.get('limit'))) : l);
  }
  if (p === '/rest/v1/rechnung_anlagen_wahl') return obj ? json(null) : json([]);
  if (p === '/rest/v1/touren') return json(inW('id').map((id) => TOUREN[id]).filter(Boolean));
  if (p === '/rest/v1/ausgefuellte_formulare') return json(inW('id').filter((id) => id in F).map((id) => ({ id, pdf_teile: F[id], pdf_paths: [] })));
  if (p === '/rest/v1/tour_beleg_quellen') { const ids = inW('tour_id'); return json(ids.length ? QUELLEN.filter((q) => ids.includes(q.tour_id)) : QUELLEN.slice(0, 1)); }
  if (p === '/rest/v1/tour_belege_versand') return json([{ tour_id: 't3', gesendet_am: '2026-10-25T10:00:00Z', pdf_pfad: BELEG3 }].filter((x) => inW('tour_id').includes(x.tour_id)));
  if (p === '/rest/v1/tour_zusaetze') return json(inW('id').includes('z1') ? [{ id: 'z1', tour_id: 'tz1', kategorie: 'Tanken' }] : []);
  if (p === '/rest/v1/zusatz_arten') return json([]);
  return r.fallback();
});
const datei = (nr, end) => `${OUT}/xml/${nr.replace(/[^A-Za-z0-9]+/g, '_')}.${end}`;

// ================================================================ A) ZUGFeRD, 2 Touren
await pg.reload();
await pg.getByTestId('anlagen-eingebettet').waitFor({ timeout: 30000 });
const abschnitt = await pg.getByTestId('anlagen-eingebettet').innerText();
pr('A: Rechnung zeigt Modus „In die Rechnungsdatei einbetten"', /eingebettet/.test(abschnitt) && /BG-24/.test(abschnitt), abschnitt);
await s('einbetten_entwurf');
await pg.getByRole('button', { name: 'Rechnung erstellen' }).click();
await pg.getByTestId('einbetten-vorschau').waitFor({ timeout: 120000 });
const vorschauA = await pg.getByTestId('einbetten-dialog').innerText();
pr('A: Vorschau vor dem Erstellen: je Tour Protokoll/Belege, Einstellung übernommen vom Auftraggeber',
  /Tour T-Z1:\s*Protokoll ✓ \(1\)\s*Belege ✓ \(3\)/.test(vorschauA) && /Tour T-Z2:\s*Protokoll ✓ \(1\)\s*Belege —/.test(vorschauA) && vorschauA.includes('übernommen vom Auftraggeber'), vorschauA);
await s('einbetten_vorschau');
pr('A: vor der Bestätigung nichts erstellt', rechnungen.rz.status === 'entwurf' && !log.archiv.some((x) => x.id === 'rz'));
await pg.getByRole('button', { name: 'Mit diesen Anlagen erstellen' }).click();
await pg.getByText('E-Rechnung erzeugt und archiviert').waitFor({ timeout: 180000 });
const hinweisA = await pg.locator('body').innerText();
pr('A: Hinweis nennt eingebettete Anlagen (Dateien, Größe)', /Anlagen eingebettet: 5 Dateien \(\d/.test(hinweisA), hinweisA.match(/E-Rechnung erzeugt[^\n]*/)?.[0]);
await pg.getByTestId('anlagen-ergebnis').waitFor({ timeout: 30000 });
const ergA = await pg.getByTestId('anlagen-ergebnis').innerText();
pr('A: Rechnung zeigt „Anlagen eingebettet: Protokoll ✓, Belege ✓ (5 Dateien, … MB)"', /Anlagen eingebettet: Protokoll ✓, Belege ✓ \(5 Dateien, [\d,]+ (MB|KB)\)/.test(ergA), ergA);
const zA = readFileSync(datei('Re_26/2010', 'pdf'));
const tA = await leseText(zA);
const xmlA = tA.anh['factur-x.xml']?.toString('utf8') ?? '';
const bgA = bg24(xmlA);
pr('A: EINE Datei (ZUGFeRD-PDF, kein separates XML)', !existsSync(datei('Re_26/2010', 'xml')) && !!xmlA && Object.keys(tA.anh).length === 1, Object.keys(tA.anh));
pr('A: genau EIN BG-24-Anhang: TypeCode 916, application/pdf, eindeutiger Dateiname, Beschreibung',
  bgA.length === 1 && bgA[0].typ === '916' && bgA[0].mime === 'application/pdf' && bgA[0].datei === 'Anlagen_Re_26_2010.pdf'
  && bgA[0].beschreibung === 'Übergabeprotokoll und Belege zu Rechnung Re_26/2010' && bgA[0].id === 'ANLAGEN-Re_26/2010', bgA.map(({ daten: _d, ...x }) => x));
const bA = await leseText(bgA[0].daten);
const bundleText = bA.seiten.join(' | ');
pr('A: Bündel: Deckblatt + je Tour Protokoll, dann Belege (Positions-Reihenfolge)', (() => {
  const i = (t) => bundleText.indexOf(t);
  return bA.seiten[0].includes('Anlagen zur Rechnung Re_26/2010') && i('PROTOKOLL TZ1') > 0 && i('PROTOKOLL TZ1') < i('FORMULAR-BELEGE TZ1') && i('FORMULAR-BELEGE TZ1') < i('MAUTBELEG RUECK') && i('MAUTBELEG RUECK') < i('PROTOKOLL TZ2');
})(), bundleText.slice(0, 900));
pr('A: ABA: Belege mit Kennzeichen (Hin HB-A 1, Rück HB-B 2)', bundleText.includes('HB-A 1') && bundleText.includes('HB-B 2'), bundleText.slice(0, 900));
pr('A: keine Fahrzeugfotos im Bündel (nur Protokoll/Belege-Teile)', !/Fahrzeugfotos/i.test(bundleText));
const rechnungsSeiten = tA.seiten.findIndex((x) => /Anlagen zur Rechnung \(Übersicht\)|^Anlage/.test(x)) ;
pr('A: sichtbare Anlage-Seiten im PDF = Seiten des Bündels', tA.anz - bA.anz >= 1 && tA.anz - (rechnungsSeiten > 0 ? rechnungsSeiten : tA.anz - bA.anz) === bA.anz, { gesamt: tA.anz, buendel: bA.anz, ab: rechnungsSeiten });
const vA = anlagen.find((a) => a.rechnung_id === 'rz');
const quellShaOk = vA?.quellen?.length === 5 && vA.quellen.every((q) => /^[0-9a-f]{64}$/.test(q.sha256))
  && vA.quellen.find((q) => q.name === 'Uebergabe_HB-A1_Protokoll.pdf')?.sha256 === F.f1[0].sha256
  && vA.quellen.find((q) => q.name === 'Tankquittung.jpg')?.sha256 === sha(ANH.a1.bytes);
pr('A: Vermerk rechnung_anlagen (art eingebettet, Quellen mit Pfad + SHA-256, Bündel-Hash)', vA?.art === 'eingebettet' && vA.pdf_sha256 === sha(bgA[0].daten) && quellShaOk && vA.pdf_pfad === 'Maja-Logistik/Rechnungen/2026/Anlagen_Re_26_2010.pdf', vA && { ...vA, quellen: vA.quellen?.map((q) => q.name) });
pr('A: Status offen, Layout 2 gesetzt', rechnungen.rz.status === 'offen' && rechnungen.rz.pdf_layout === 2, [rechnungen.rz.status, rechnungen.rz.pdf_layout]);
await s('einbetten_erstellt');

// ================================================================ B) XRechnung, Protokoll fehlt
await pg.goto(`${B}/rechnungen/r2`);
await pg.getByTestId('anlagen-eingebettet').waitFor({ timeout: 30000 });
await pg.getByRole('button', { name: 'Rechnung erstellen' }).click();
await pg.getByTestId('einbetten-fehlt').waitFor({ timeout: 20000 });
const fehltB = await pg.getByTestId('einbetten-dialog').innerText();
pr('B: Erstellen angehalten — „Protokoll fehlt — PDFs des Formulars neu erzeugen" + Sperr-Hinweis',
  fehltB.includes('Tour T-3: Protokoll fehlt — PDFs des Formulars neu erzeugen') && fehltB.includes('nur über Storno und Neuausstellung'), fehltB);
await s('einbetten_fehlt');
await pg.getByRole('button', { name: 'Abbrechen' }).click();
await pg.waitForTimeout(500);
pr('B: Abbrechen → nichts archiviert, Rechnung bleibt Entwurf', rechnungen.r2.status === 'entwurf' && !dokumente.some((d) => d.rechnung_id === 'r2'));
await pg.getByRole('button', { name: 'Rechnung erstellen' }).click();
await pg.getByTestId('einbetten-fehlt').waitFor({ timeout: 20000 });
await pg.getByRole('button', { name: 'Ohne diese Anlage erstellen' }).click();
await pg.getByTestId('einbetten-vorschau').waitFor({ timeout: 60000 });
await pg.getByRole('button', { name: 'Mit diesen Anlagen erstellen' }).click();
await pg.getByText('E-Rechnung erzeugt und archiviert').waitFor({ timeout: 120000 });
const xmlB = readFileSync(datei('Re_26/2002', 'xml'), 'utf8');
const bgB = bg24(xmlB);
const lB = await leseText(readFileSync(datei('Re_26/2002', 'pdf')));
const bB = bgB[0]?.daten ? await leseText(bgB[0].daten) : null;
pr('B: XRechnung-XML mit EINEM BG-24-Bündel (nur Belege)', bgB.length === 1 && bgB[0].typ === '916' && bB?.seiten.join(' ').includes('BELEGE T-3') && !bB.seiten.join(' ').includes('PROTOKOLL'), bgB.map(({ daten: _d, ...x }) => x));
pr('B: Lesekopie enthält die Anlage-Seiten', !!bB && lB.anz >= bB.anz + 1 && lB.seiten.slice(-bB.anz).join(' ').includes('BELEGE T-3'), { lese: lB.anz, buendel: bB?.anz });
const vB = anlagen.find((a) => a.rechnung_id === 'r2');
pr('B: ausgelassenes Protokoll an der Rechnung vermerkt', vB?.art === 'eingebettet' && vB.ausgelassen?.some((x) => x.art === 'protokoll' && x.tour_nr === 'T-3'), vB?.ausgelassen);

// ================================================================ C) PDF-Empfänger
await pg.goto(`${B}/rechnungen/r3`);
await pg.getByRole('button', { name: 'PDF neu generieren' }).waitFor({ timeout: 30000 });
const vorC = uploads.length;
await pg.getByRole('button', { name: 'PDF neu generieren' }).click();
await pg.getByTestId('einbetten-vorschau').waitFor({ timeout: 60000 });
await pg.getByRole('button', { name: 'Mit diesen Anlagen erzeugen' }).click();
for (let i = 0; i < 300 && !uploads.slice(vorC).some((x) => /Rechnungen\/2026\/Re_26_2003/.test(x.path)); i++) await pg.waitForTimeout(200);
const upC = uploads.slice(vorC).find((x) => /Rechnungen\/2026\/Re_26_2003/.test(x.path));
const anlC = uploads.slice(vorC).find((x) => x.path.includes('/Anlagen_Re_26_2003'));
const lC = upC ? await leseText(drive.get(upC.path)) : null;
const bC = anlC ? await leseText(drive.get(anlC.path)) : null;
pr('C: Rechnungs-PDF = Rechnung + Anlage-Seiten (Protokoll T-4), Anlagen-PDF abgelegt', !!lC && !!bC && lC.anz === 1 + bC.anz && lC.seiten.join(' ').includes('PROTOKOLL T4'), { pdf: lC?.anz, buendel: bC?.anz, pfade: uploads.slice(vorC).map((x) => x.path) });
pr('C: Bestandsrechnung (ohne Layout 2) behält das alte Spaltenlayout', !!lC && lC.seiten[0].includes('Einzelpreis') && !lC.seiten[0].includes('USt %'), lC?.seiten[0].slice(0, 400));

// ================================================================ D) Sehr große Anlagen (> Grenze, > 4,5 MB)
await pg.goto(`${B}/rechnungen/rg`);
await pg.getByTestId('anlagen-eingebettet').waitFor({ timeout: 30000 });
await pg.getByRole('button', { name: 'Rechnung erstellen' }).click();
await pg.getByTestId('einbetten-gross').waitFor({ timeout: 180000 });
const grossD = await pg.getByTestId('einbetten-gross').innerText();
pr('D: Warnung vor dem Erstellen: Datei größer als Grenze (3 MB)', /mehr als die Grenze von 3 MB/.test(grossD), grossD);
await s('einbetten_gross');
await pg.getByRole('button', { name: 'Trotzdem erstellen' }).click();
await pg.getByText('E-Rechnung erzeugt und archiviert').waitFor({ timeout: 240000 });
const zD = readFileSync(datei('Re_26/2011', 'pdf'));
const tD = archivTemp.find((x) => x.id === 'rg');
pr('D: Datei > 4,5 MB über Temp-Ablage archiviert (Request ohne Base64, klein)', zD.length > 4.5 * 1048576 && !!tD && !tD.bad && tD.requestBytes < 2000 && tD.pdf.startsWith('Maja-Logistik/_Versand/erechnung-rg-'), { mb: (zD.length / 1048576).toFixed(1), tD });
pr('D: Upload der großen Datei in Teilen (Upload-Session)', uploads.some((x) => x.session && x.path === tD?.pdf));
const mess = { zugferd_2_touren_kb: Math.round(zA.length / 1024), xrechnung_xml_kb: Math.round(xmlB.length / 1024), gross_mb: +(zD.length / 1048576).toFixed(2), buendel_gross_kb: Math.round((anlagen.find((a) => a.rechnung_id === 'rg')?.groesse_bytes ?? 0) / 1024) };
writeFileSync(`${OUT}/messung-einbetten.json`, JSON.stringify(mess, null, 2));
console.log(`  info  Größen: ${JSON.stringify(mess)}`);

// ================================================================ E) Test-Export mit „Anlagen einbetten"
const vorE = schreib.length;
await pg.goto(`${B}/einstellungen/erechnung-test`);
await pg.getByRole('button', { name: /Re_26\/2010/ }).click();
await pg.getByTestId('ert-ergebnis').waitFor({ timeout: 30000 });
await pg.locator('#ert-profil').selectOption('zugferd');
await pg.getByText('Pflichtfeld-Prüfung (ZUGFeRD (EN 16931))').waitFor({ timeout: 30000 });
await pg.getByTestId('ert-einbetten').check();
const dlE = pg.waitForEvent('download', { timeout: 180000 });
await pg.getByRole('button', { name: 'ZUGFeRD-PDF herunterladen (_TEST)' }).click();
await pg.getByTestId('einbetten-vorschau').waitFor({ timeout: 120000 });
await pg.getByRole('button', { name: 'Mit diesen Anlagen erzeugen' }).click();
const dE = await dlE;
const zE = readFileSync(await dE.path());
mkdirSync(`${OUT}/test-export`, { recursive: true });
writeFileSync(`${OUT}/test-export/${dE.suggestedFilename()}`, zE);
const tE = await leseText(zE);
const bgE = bg24(tE.anh['factur-x.xml']?.toString('utf8') ?? '');
pr('E: Test-Export Re_26_2010_TEST.pdf mit Bündel (BG-24) und Anlage-Seiten', dE.suggestedFilename() === 'Re_26_2010_TEST.pdf' && bgE.length === 1 && tE.anz > 2, { name: dE.suggestedFilename(), bg: bgE.length, seiten: tE.anz });
pr('E: Test-Export nutzt die echten Firmendaten (kein Prototyp-Absender)', tE.seiten[0].includes('Heiligenroder') && !/Test Inhaber|Stuhr-Heiligenrode/.test(tE.seiten.join(' ')), tE.seiten[0].slice(0, 300));
pr('E: Test-Export speichert/sperrt/sendet nichts', schreib.length === vorE, schreib.slice(vorE));

// ================================================================ Validatoren
const VAL = join(WURZEL, 'tools', 'erechnung', '.validator');
if (!existsSync(join(VAL, 'mustang.jar'))) {
  pr('Validatoren eingerichtet (npm run erechnung:validator-einrichten)', false);
} else {
  const zf = [datei('Re_26/2010', 'pdf'), datei('Re_26/2011', 'pdf'), `${OUT}/test-export/Re_26_2010_TEST.pdf`];
  let ausZ = ''; let okZ = true;
  try { ausZ = execFileSync('node', [join(WURZEL, 'tools', 'erechnung', 'pruefe-zugferd.mjs'), ...zf], { cwd: WURZEL, maxBuffer: 64 << 20 }).toString(); } catch (e) { okZ = false; ausZ = String(e.stdout ?? e); }
  pr('Validatoren ZUGFeRD (2 Touren, sehr groß, Test-Export): veraPDF/KoSIT/Mustang 0 Fehler/0 Warnungen', okZ, ausZ.split('\n').filter((z) => /FAIL|Fehler|Warn|bestanden|✗|✓/.test(z)).slice(0, 12));
  // XRechnung-XML: KoSIT + Mustang
  const offiziell = join(WURZEL, 'tools', 'erechnung', 'offiziell');
  const szen = existsSync(join(offiziell, 'scenarios.xml')) ? join(offiziell, 'scenarios.xml') : join(VAL, 'repo', 'scenarios.xml');
  const repo = existsSync(join(offiziell, 'scenarios.xml')) ? offiziell : join(VAL, 'repo');
  const ber = `${OUT}/kosit`; mkdirSync(ber, { recursive: true });
  const java = (a) => { try { return execFileSync('java', a, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 }).toString(); } catch (e) { return String(e.stdout ?? ''); } };
  java(['-jar', join(VAL, 'validator.jar'), '-s', szen, '-r', repo, '-o', ber, datei('Re_26/2002', 'xml')]);
  const rep = readdirSync(ber).find((d) => d.endsWith('-report.xml'));
  const repXml = rep ? readFileSync(join(ber, rep), 'utf8') : '';
  const kMeld = [...repXml.matchAll(/<rep:message level="([^"]+)" id="([^"]*)"/g)].filter((x) => x[1] !== 'information').map((x) => `${x[1]}:${x[2]}`);
  pr('Validator KoSIT XRechnung 3.0 mit Bündel: gültig, 0 Fehler/0 Warnungen', /<rep:report[^>]*valid="true"/.test(repXml) && kMeld.length === 0, kMeld);
  const mAus = java(['-jar', join(VAL, 'mustang.jar'), '--disable-file-logging', '--action', 'validate', '--source', datei('Re_26/2002', 'xml')]);
  const mMeld = [...new Set([...mAus.matchAll(/<(warning|error)[^>]*>[\s\S]*?\[ID ([^\]]+)\]/g)].map((x) => `${x[1]}:${x[2]}`))];
  pr('Validator Mustang XRechnung mit Bündel: valid, 0 Fehler/0 Warnungen', /<summary status="valid"\/>/.test(mAus) && mMeld.length === 0, mMeld);
}
await ende(b);
