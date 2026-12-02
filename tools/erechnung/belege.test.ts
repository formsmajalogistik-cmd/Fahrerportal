// Tests Belege-PDF „Einzeln" (ein Beleg je Seite) und Raster-Variante.
// Ausführen: npm run test:erechnung (Teil 1d)
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { generateBelegePdf, generateBelegePdfEinzeln, type EinzelBeleg } from '../../src/pages/admin/belege/belegPdf';

function png(w: number, h: number): Uint8Array {
  const crc = (b: Buffer) => zlib.crc32(b) >>> 0;
  const chunk = (typ: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const t = Buffer.from(typ); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, d]))); return Buffer.concat([l, t, d, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const roh = Buffer.alloc((w * 3 + 1) * h, 200);
  for (let y = 0; y < h; y++) roh[y * (w * 3 + 1)] = 0;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(roh)), chunk('IEND', Buffer.alloc(0))]));
}
const bild = (w: number, h: number, kz: string | null = 'HB-AB 1'): EinzelBeleg => ({ art: 'bild', blob: new Blob([png(w, h) as BlobPart], { type: 'image/png' }), kennzeichen: kz });

async function pdfBeleg(seiten: number, mitFeld = false, rotate = 0): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < seiten; i++) {
    const p = d.addPage([595, 842]);
    p.drawText(`Quittung Seite ${i + 1}`, { x: 50, y: 780, size: 18, font: f });
    if (rotate) p.setRotation(degrees(rotate));
  }
  if (mitFeld) {
    const tf = d.getForm().createTextField('betrag');
    tf.setText('54,20 EUR');
    tf.addToPage(d.getPage(0), { x: 50, y: 700, width: 200, height: 24 });
  }
  return d.save();
}

async function lies(blob: Blob) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const fonts = `${dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))}/standard_fonts/`;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), standardFontDataUrl: fonts, verbosity: 0 }).promise;
  const seiten: Array<{ text: string; w: number; h: number; annots: number }> = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const vp = p.getViewport({ scale: 1 });
    seiten.push({
      text: (await p.getTextContent()).items.map((x) => ('str' in x ? x.str : '')).join(' '),
      w: vp.width, h: vp.height, annots: (await p.getAnnotations()).length,
    });
  }
  return seiten;
}

let ok = 0; let fail = 0;
async function test(name: string, fn: () => Promise<void>) {
  try { await fn(); ok++; console.log(`  ok    ${name}`); } catch (e) { fail++; console.log(`  FAIL  ${name}\n        ${e instanceof Error ? e.message : e}`); }
}
const groessen: string[] = [];

for (const n of [1, 5, 12]) {
  await test(`Einzeln: ${n} ${n === 1 ? 'Beleg' : 'Belege'} → ${n} ${n === 1 ? 'Seite' : 'Seiten'}, Kopf „Beleg x von ${n}", Kennzeichen je Seite`, async () => {
    const pdf = await generateBelegePdfEinzeln(Array.from({ length: n }, (_, i) => bild(800, 1200, `HB-AB ${i + 1}`)), { titel: 'Belege T-2026-0302 — Hamburg' });
    const s = await lies(pdf);
    assert.equal(s.length, n);
    s.forEach((p, i) => {
      assert.match(p.text, new RegExp(`Beleg ${i + 1} von ${n}`));
      assert.match(p.text, new RegExp(`HB-AB ${i + 1}(\\D|$)`));
      assert.match(p.text, /Belege T-2026-0302/);
    });
  });
}

await test('Mehrseitiger PDF-Beleg: Seiten unverändert (Text bleibt Text), je Seite Kopf + Kennzeichen', async () => {
  const pdf = await generateBelegePdfEinzeln([bild(800, 1200), { art: 'pdf', bytes: await pdfBeleg(3), kennzeichen: 'HH-AB 1234', name: 'q.pdf' }], { titel: 'T' });
  const s = await lies(pdf);
  assert.equal(s.length, 4);
  for (let i = 1; i <= 3; i++) {
    assert.match(s[i].text, new RegExp(`Quittung Seite ${i}`), 'Vektor-Text erhalten (kein Bild)');
    assert.match(s[i].text, /HH-AB 1234/);
    assert.match(s[i].text, new RegExp(`Beleg ${i + 1} von 4`));
  }
});

await test('ABA: zwei Kennzeichen je Beleg korrekt zugeordnet', async () => {
  const s = await lies(await generateBelegePdfEinzeln([bild(800, 1200, 'HB-HIN 1'), bild(800, 1200, 'HH-RUECK 2')], { titel: 'T' }));
  assert.match(s[0].text, /HB-HIN 1/); assert.doesNotMatch(s[0].text, /HH-RUECK 2/);
  assert.match(s[1].text, /HH-RUECK 2/); assert.doesNotMatch(s[1].text, /HB-HIN 1/);
});

await test('Querformat-Beleg → Seite quer, Hochformat → Seite hoch', async () => {
  const s = await lies(await generateBelegePdfEinzeln([bild(1600, 900), bild(900, 1600)], { titel: 'T' }));
  assert.ok(s[0].w > s[0].h, 'quer'); assert.ok(s[1].h > s[1].w, 'hoch');
});

await test('Gedrehte PDF-Seite (/Rotate 90) wird lesbar übernommen (Seite quer)', async () => {
  const s = await lies(await generateBelegePdfEinzeln([{ art: 'pdf', bytes: await pdfBeleg(1, false, 90), kennzeichen: null }], { titel: 'T' }));
  assert.ok(s[0].w > s[0].h); assert.match(s[0].text, /Quittung Seite 1/);
});

await test('Formularfelder werden entfernt (kein Feld/keine Annotation), Wert bleibt sichtbar', async () => {
  const s = await lies(await generateBelegePdfEinzeln([{ art: 'pdf', bytes: await pdfBeleg(1, true), kennzeichen: 'HB-X 1' }], { titel: 'T' }));
  assert.equal(s[0].annots, 0);
  assert.match(s[0].text, /54,20 EUR/);
});

await test('Kleines Bild wird nicht über die Originalgröße vergrößert', async () => {
  const pdf = await generateBelegePdfEinzeln([bild(200, 300)], { titel: 'T' });
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await pdf.arrayBuffer()), verbosity: 0 }).promise;
  const ops = await (await doc.getPage(1)).getOperatorList();
  // Letzte Transformation vor dem Bild-Zeichnen: Breite/Höhe in pt
  const idx = ops.fnArray.findIndex((f) => f === pdfjs.OPS.paintImageXObject);
  // pdf-lib schreibt translate/rotate/scale als einzelne cm — Produkt der Skalierungen prüfen.
  let sx = 1; let sy = 1;
  for (let k = 0; k < idx; k++) if (ops.fnArray[k] === pdfjs.OPS.transform) { const m = ops.argsArray[k] as number[]; sx *= m[0] || 1; sy *= m[3] || 1; }
  assert.ok(Math.abs(sx - 200) < 0.01 && Math.abs(sy - 300) < 0.01, `gezeichnet ${sx}×${sy}`);
});

await test('Nicht lesbares PDF → Rückfall auf Bilder (wenn angegeben), sonst klare Meldung', async () => {
  const kaputt = new Uint8Array([1, 2, 3, 4]);
  const mit = await lies(await generateBelegePdfEinzeln([{ art: 'pdf', bytes: kaputt, kennzeichen: 'K 1', name: 'x.pdf' }],
    { titel: 'T', pdfAlsBilder: async () => [new Blob([png(400, 600) as BlobPart])] }));
  assert.equal(mit.length, 1);
  await assert.rejects(generateBelegePdfEinzeln([{ art: 'pdf', bytes: kaputt, kennzeichen: null, name: 'x.pdf' }], { titel: 'T' }), /x\.pdf/);
});

await test('Raster-Variante unverändert: 12 je Seite, 13 Belege → 2 Seiten; Größenvergleich gleicher Bilder', async () => {
  const bilder = Array.from({ length: 13 }, () => ({ blob: new Blob([png(800, 1200) as BlobPart], { type: 'image/png' }), kennzeichen: 'HB-1' }));
  const raster = await generateBelegePdf({ images: bilder, layout: 12 });
  assert.equal((await lies(raster)).length, 2);
  const einzeln = await generateBelegePdfEinzeln(bilder.map((b) => ({ art: 'bild' as const, ...b })), { titel: 'T' });
  groessen.push(`Raster ${(raster.size / 1024).toFixed(0)} KB · Einzeln ${(einzeln.size / 1024).toFixed(0)} KB (13 gleiche Bilder)`);
});

console.log(`  info  Dateigröße: ${groessen.join('; ')}`);
console.log(`Belege-PDF: ${ok}/${ok + fail} bestanden`);
if (fail) process.exitCode = 1;
