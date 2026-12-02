// Tests E-Mail-Vorlagen (Platzhalter, Standardtexte unverändert) und
// Anlagen-PDF zur Rechnung (Zusammenbau, Reihenfolge, Lesezeichen).
// Ausführen: npm run test:erechnung (Teil 1e)
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { AUFTRAGS_PLATZHALTER, DEFAULT_AUFTRAGS_EMAIL, parseAuftragsEmail, resolveAuftragsText } from '../../src/lib/auftragsEmail';
import { DEFAULT_BELEGE_EMAIL } from '../../src/lib/belegeSenden';
import { VORLAGEN, pruefeVorlage, standardWerte, unbekanntePlatzhalter, vorlageDef } from '../../src/lib/emailVorlagen';
import { DEFAULT_RECHNUNG_EMAIL, parseRechnungEmail, rechnungMailText } from '../../src/lib/rechnungEmail';
import { MAIL_HINWEIS_ERECHNUNG } from '../../src/lib/erechnung/texte';
import { formatDate, formatEuro } from '../../src/lib/touren';
import { AnlagenTeilFehler, anlagenDateiname, bauAnlagenPdf, sha256Hex, type AnlagenTeil } from '../../src/lib/anlagenPdf';

let ok = 0; let fail = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); ok++; console.log(`  ok    ${name}`); } catch (e) { fail++; console.log(`  FAIL  ${name}\n        ${e instanceof Error ? e.message : e}`); }
}
const md5 = (s: string) => createHash('md5').update(s).digest('hex');

// ------------------------------------------------------------------ Vorlagen
await test('Standardtexte Auftrags- und Belege-Mail unverändert (Prüfsumme wie vor der Umstellung)', () => {
  assert.equal(md5(JSON.stringify(DEFAULT_AUFTRAGS_EMAIL)), md5(JSON.stringify(standardWerte('auftrag'))));
  assert.equal(md5(JSON.stringify(DEFAULT_BELEGE_EMAIL)), md5(JSON.stringify(standardWerte('belege'))));
  // Prüfsummen der Standardtexte vor der Umstellung (Stand 3d4c3bc).
  assert.equal(md5(JSON.stringify(DEFAULT_AUFTRAGS_EMAIL)), '19df4462c33d036e7948999ba284f809');
  assert.equal(md5(JSON.stringify(DEFAULT_BELEGE_EMAIL)), 'e29f7b3e200a258c4e2e46232f20d0b9');
  assert.match(DEFAULT_AUFTRAGS_EMAIL.subject, /^Fahrauftrag \{tour_id\} — \{stadt_start\} nach \{stadt_ziel\} am \{startdatum\}$/);
});

await test('Gespeicherte Auftrags-Vorlage wird unverändert geladen und gleich aufgelöst', () => {
  const gespeichert = { from: 'mail_inbox_2', subject: 'Auftrag {tour_id}', body: 'Hallo {fahrer_name},\nKennzeichen: {kennzeichen}\nModell Rück: {fahrzeugmodell_rueck}\nHonorar: {fahrer_honorar}' };
  const v = parseAuftragsEmail(gespeichert);
  assert.deepEqual(v, gespeichert);
  const text = resolveAuftragsText(v.body, { fahrer_name: 'Max', kennzeichen: 'HB-AB 1', fahrzeugmodell_rueck: '', fahrer_honorar: '120,00 €' });
  assert.equal(text, 'Hallo Max,\nKennzeichen: HB-AB 1\nHonorar: 120,00 €');
});

await test('Rechnungs-Mail: Standard wortgleich mit dem bisherigen festen Text (mit/ohne E-Rechnung)', () => {
  const r = { rechnungsnummer: 'Re-2026/1234', datum: '2026-11-30', brutto_summe: 1190.5 };
  const alt = `Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie die Rechnung ${r.rechnungsnummer} vom ${formatDate(r.datum)}.\n\nRechnungsbetrag: ${formatEuro(r.brutto_summe)} (brutto)`;
  const ohne = rechnungMailText(DEFAULT_RECHNUNG_EMAIL, r, { anlagen: false, erechnungHinweis: null });
  assert.equal(ohne.subject, `Rechnung ${r.rechnungsnummer} — Maja-Logistik`);
  assert.equal(ohne.body, alt);
  const er = rechnungMailText(DEFAULT_RECHNUNG_EMAIL, r, { anlagen: false, erechnungHinweis: MAIL_HINWEIS_ERECHNUNG });
  assert.equal(er.body, `${alt}\n\n${MAIL_HINWEIS_ERECHNUNG}`);
  assert.deepEqual(parseRechnungEmail(null), DEFAULT_RECHNUNG_EMAIL);
});

await test('Rechnungs-Mail: Anlagen-Satz nur bei aktiver Option, vor dem E-Rechnungs-Hinweis; Änderung wirkt', () => {
  const r = { rechnungsnummer: 'R-1', datum: '2026-11-30', brutto_summe: 10, auftraggeber: 'Arval', niederlassung: 'Bremen' };
  const mit = rechnungMailText(DEFAULT_RECHNUNG_EMAIL, r, { anlagen: true, erechnungHinweis: 'HINWEIS' });
  assert.ok(mit.body.endsWith('\n\nDie Anlagen zur Rechnung finden Sie in der separaten PDF-Datei.\n\nHINWEIS'));
  const eigen = parseRechnungEmail({ subject: 'RE {rechnungsnummer} · {niederlassung}', body: 'Hallo {auftraggeber}', anlagen_satz: 'Anlagen anbei.' });
  const t = rechnungMailText(eigen, r, { anlagen: true, erechnungHinweis: null });
  assert.equal(t.subject, 'RE R-1 · Bremen');
  assert.equal(t.body, 'Hallo Arval\n\nAnlagen anbei.');
});

await test('Unbekannter Platzhalter → Fehler beim Speichern', () => {
  const def = vorlageDef('auftrag')!;
  const f = pruefeVorlage(def, { ...DEFAULT_AUFTRAGS_EMAIL, body: `${DEFAULT_AUFTRAGS_EMAIL.body}\n{tourid} {verguetung}` });
  assert.match(f ?? '', /Unbekannte Platzhalter: \{tourid\}, \{verguetung\}/);
  assert.equal(pruefeVorlage(def, DEFAULT_AUFTRAGS_EMAIL), null);
  assert.deepEqual(unbekanntePlatzhalter('{niederlassung} {tour_id}', def.platzhalter), []);
});

await test('Vergütung nicht auswählbar; Fahrer-Honorar nur in der Auftrags-Mail; {niederlassung} überall', () => {
  for (const v of VORLAGEN) {
    const tokens = v.platzhalter.map((p) => p.token);
    assert.ok(!tokens.some((t) => /verguetung|preis|ag_|netto|auftraggeber_preis/i.test(t)), `${v.id}: ${tokens.join(' ')}`);
    assert.ok(tokens.includes('{niederlassung}'), `${v.id} ohne {niederlassung}`);
  }
  assert.ok(AUFTRAGS_PLATZHALTER.some((p) => p.token === '{fahrer_honorar}'));
  assert.ok(!vorlageDef('belege')!.platzhalter.some((p) => p.token === '{fahrer_honorar}'));
  assert.ok(!vorlageDef('rechnung')!.platzhalter.some((p) => p.token === '{fahrer_honorar}'));
  // Standardtexte bestehen die eigene Prüfung
  for (const v of VORLAGEN) assert.equal(pruefeVorlage(v, standardWerte(v.id)), null, v.id);
});

// ------------------------------------------------------------------ Anlagen-PDF
function png(w: number, h: number): Uint8Array {
  const crc = (b: Buffer) => zlib.crc32(b) >>> 0;
  const chunk = (typ: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const t = Buffer.from(typ); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, d]))); return Buffer.concat([l, t, d, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const roh = Buffer.alloc((w * 3 + 1) * h, 180);
  for (let y = 0; y < h; y++) roh[y * (w * 3 + 1)] = 0;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(roh)), chunk('IEND', Buffer.alloc(0))]));
}
async function pdf(text: string, seiten = 1, mitFeld = false): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < seiten; i++) d.addPage([595, 842]).drawText(`${text} S${i + 1}`, { x: 50, y: 780, size: 16, font: f });
  if (mitFeld) { const tf = d.getForm().createTextField('x'); tf.addToPage(d.getPage(0), { x: 50, y: 600, width: 100, height: 20 }); }
  return d.save();
}
async function texte(bytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const fonts = `${dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))}/standard_fonts/`;
  const doc = await pdfjs.getDocument({ data: bytes.slice(), standardFontDataUrl: fonts, verbosity: 0 }).promise;
  const out: Array<{ text: string; annots: number }> = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    out.push({ text: (await p.getTextContent()).items.map((x) => ('str' in x ? x.str : '')).join(' '), annots: (await p.getAnnotations()).length });
  }
  const outline = await doc.getOutline();
  return { seiten: out, outline: (outline ?? []).map((o) => o.title) };
}

await test('Anlagen-PDF: Deckblatt + je Tour Protokoll, dann Belege; Seiten unverändert; Lesezeichen je Dokument', async () => {
  const teile: AnlagenTeil[] = [
    { tourNr: 'T-1', art: 'protokoll', name: 'Protokoll_T1.pdf', bytes: await pdf('PROTOKOLL-T1', 2, true), contentType: 'application/pdf' },
    { tourNr: 'T-1', art: 'belege', name: 'Belege_T1.pdf', bytes: await pdf('BELEG-T1', 3), contentType: 'application/pdf' },
    { tourNr: 'T-2', art: 'protokoll', name: 'Protokoll_T2.pdf', bytes: await pdf('PROTOKOLL-T2'), contentType: 'application/pdf' },
    { tourNr: 'T-2', art: 'weitere', name: 'foto.png', bytes: png(600, 400), contentType: 'image/png' },
  ];
  const erg = await bauAnlagenPdf(teile, { titel: 'Anlagen zur Rechnung Re-2026/1', untertitel: 'x' });
  assert.equal(erg.seiten, 1 + 2 + 3 + 1 + 1);
  assert.deepEqual(erg.seitenJeTeil, [2, 3, 1, 1]);
  const { seiten, outline } = await texte(erg.bytes);
  assert.match(seiten[0].text, /Anlagen zur Rechnung Re-2026\/1/);
  assert.match(seiten[0].text, /Tour T-1 · Protokoll · Protokoll_T1\.pdf/);
  assert.deepEqual([...seiten[0].text.matchAll(/S\. (\d+)/g)].map((m) => m[1]), ['2', '4', '7', '8'], 'Seitenangaben im Inhaltsverzeichnis');
  assert.deepEqual(seiten.slice(1).map((s) => s.text.match(/(PROTOKOLL|BELEG)-T\d S\d/)?.[0] ?? (s.text.includes('Tour T-2') ? 'BILD' : '?')),
    ['PROTOKOLL-T1 S1', 'PROTOKOLL-T1 S2', 'BELEG-T1 S1', 'BELEG-T1 S2', 'BELEG-T1 S3', 'PROTOKOLL-T2 S1', 'BILD']);
  assert.equal(seiten[1].annots, 0, 'Formularfelder entfernt');
  assert.deepEqual(outline, ['Deckblatt', 'Tour T-1 — Protokoll: Protokoll_T1.pdf', 'Tour T-1 — Belege: Belege_T1.pdf', 'Tour T-2 — Protokoll: Protokoll_T2.pdf', 'Tour T-2 — Dokument: foto.png']);
  const doc = await PDFDocument.load(erg.bytes);
  assert.ok(!doc.catalog.has(PDFName.of('AcroForm')));
});

await test('Anlagen-PDF: nicht lesbare Datei → Fehler mit Index (nichts wird still ausgelassen)', async () => {
  const teile: AnlagenTeil[] = [
    { tourNr: 'T-1', art: 'protokoll', name: 'ok.pdf', bytes: await pdf('A'), contentType: 'application/pdf' },
    { tourNr: 'T-2', art: 'belege', name: 'kaputt.pdf', bytes: new Uint8Array([1, 2, 3]), contentType: 'application/pdf' },
  ];
  await assert.rejects(bauAnlagenPdf(teile, { titel: 'x' }), (e: unknown) => e instanceof AnlagenTeilFehler && e.index === 1 && /kaputt\.pdf/.test(e.message));
});

await test('Dateiname: Anlagen_<Rechnung>.pdf, neue Fassung _v2 (alte bleibt); SHA-256 hex', async () => {
  assert.equal(anlagenDateiname('Re-2026_1234.pdf', 1), 'Anlagen_Re-2026_1234.pdf');
  assert.equal(anlagenDateiname('Re-2026_1234_Bremen.pdf', 2), 'Anlagen_Re-2026_1234_Bremen_v2.pdf');
  assert.equal(await sha256Hex(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

await test('Größe: 40 Protokollseiten + 12 Belege bleiben ohne Neuberechnung klein (Laufzeit < 5 s)', async () => {
  const t0 = Date.now();
  const teile: AnlagenTeil[] = [];
  for (let i = 0; i < 10; i++) {
    teile.push({ tourNr: `T-${i}`, art: 'protokoll', name: `p${i}.pdf`, bytes: await pdf(`P${i}`, 4), contentType: 'application/pdf' });
    teile.push({ tourNr: `T-${i}`, art: 'weitere', name: `b${i}.png`, bytes: png(800, 1000), contentType: 'image/png' });
  }
  const erg = await bauAnlagenPdf(teile, { titel: 'x' });
  assert.equal(erg.seiten, 1 + 40 + 10);
  assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`);
  console.log(`  info  Anlagen-PDF 20 Dokumente/51 Seiten: ${(erg.bytes.length / 1024).toFixed(0)} KB in ${Date.now() - t0} ms`);
});

console.log(`Vorlagen/Anlagen: ${ok}/${ok + fail} bestanden`);
if (fail) process.exitCode = 1;
