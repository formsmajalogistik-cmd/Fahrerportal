// Tests „Unterschrift verweigert": Wert-Form, Pflichtfeld, Anzeige, PDF
// (Stempel an der Position der Unterschrift, gleiche Skalierung).
// Ausführen: npm run test:erechnung (Teil 1f)
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { fillPdf } from '../../src/lib/pdfGenerate';
import { validateForm } from '../../src/lib/validateForm';
import { felderAnzahl } from '../../src/lib/entwurfStand';
import { wertAnzeige } from '../../src/lib/formularUebertragung';
import { istVerweigert, unterschriftBild, verweigerteUnterschriften, type VerweigertWert } from '../../src/lib/unterschrift';
import type { FieldMapping, FormSchema } from '../../src/types/db';

/** RGBA-PNG mit transparentem Hintergrund und einem roten Balken (Stempel-Ersatz, ohne Canvas). */
function pngRgba(w: number, h: number): string {
  const crc = (b: Buffer) => zlib.crc32(b) >>> 0;
  const chunk = (typ: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const t = Buffer.from(typ); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, d]))); return Buffer.concat([l, t, d, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const zeile = w * 4 + 1; const roh = Buffer.alloc(zeile * h, 0);
  for (let y = Math.floor(h / 3); y < Math.floor((2 * h) / 3); y++) for (let x = 10; x < w - 10; x++) roh.set([139, 26, 26, 255], y * zeile + 1 + x * 4);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(roh)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}
const STEMPEL = pngRgba(720, 240);
const UNTERSCHRIFT = pngRgba(400, 100);
const verweigert = (anm: string | null = null): VerweigertWert => ({ verweigert: true, zeitpunkt: '2026-12-03T13:32:00.000Z', anmerkung: anm, bild: STEMPEL });

const SCHEMA: FormSchema = { sections: [{ id: 's', title: 'Übergabe', fields: [
  { id: 'signatur_uebergebender', type: 'signature', label: 'Unterschrift Übergebender', required: true },
  { id: 'signatur_uebernehmender', type: 'signature', label: 'Unterschrift Übernehmender', required: true },
  { id: 'name_uebernehmender', type: 'text', label: 'Name Übernehmender' },
] }] } as unknown as FormSchema;
const MAPPING = {
  signatur_uebergebender: { type: 'signature', page: 0, x: 300, y: 300, width: 200, height: 60 },
  signatur_uebernehmender: { type: 'signature', page: 0, x: 560, y: 300, width: 200, height: 60 },
} as unknown as FieldMapping;

let ok = 0; let fail = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); ok++; console.log(`  ok    ${name}`); } catch (e) { fail++; console.log(`  FAIL  ${name}\n        ${e instanceof Error ? e.message : e}`); }
}

await test('Wert-Form: verweigert erkannt, Bild = Stempel; normale Unterschrift unverändert', () => {
  assert.ok(istVerweigert(verweigert()));
  assert.ok(!istVerweigert(UNTERSCHRIFT));
  assert.equal(unterschriftBild(verweigert()), STEMPEL);
  assert.equal(unterschriftBild(UNTERSCHRIFT), UNTERSCHRIFT);
  assert.equal(unterschriftBild(null), null);
  assert.equal(unterschriftBild('kaputt'), null);
});

await test('Pflichtfeld: verweigerte Unterschrift gilt als ausgefüllt; Namensfeld bleibt leer', () => {
  const leer = validateForm(SCHEMA, {});
  assert.equal(leer.missing.length, 2);
  const daten = { signatur_uebergebender: verweigert('Kunde nicht anwesend'), signatur_uebernehmender: UNTERSCHRIFT };
  assert.equal(validateForm(SCHEMA, daten).missing.length, 0);
  assert.equal((daten as Record<string, unknown>).name_uebernehmender, undefined);
});

await test('Zwei Unterschriftsfelder unabhängig: nur das verweigerte wird gemeldet (Badge)', () => {
  const v = verweigerteUnterschriften(SCHEMA, { signatur_uebergebender: UNTERSCHRIFT, signatur_uebernehmender: verweigert('Fahrer B') });
  assert.deepEqual(v.map((x) => [x.id, x.label, x.wert.anmerkung]), [['signatur_uebernehmender', 'Unterschrift Übernehmender', 'Fahrer B']]);
});

await test('Entwurf/Übertragung: zählt als ausgefülltes Feld; Anzeige „Unterschrift verweigert"', () => {
  assert.equal(felderAnzahl({ signatur_uebergebender: verweigert(), _touched: { x: true } }), 1);
  assert.equal(wertAnzeige('signature', verweigert()), 'Unterschrift verweigert');
  assert.equal(wertAnzeige('signature', UNTERSCHRIFT), 'Unterschrift');
  // Offline-Speicher/Entwurf: JSON-Rundreise verlustfrei
  assert.deepEqual(JSON.parse(JSON.stringify({ s: verweigert('x') })).s, verweigert('x'));
});

await test('PDF: Stempel an der Position der Unterschrift, gleiche Skalierung (rechts-/oben-bündig im Kasten), Originalfarbe', async () => {
  const tpl = await PDFDocument.create(); tpl.addPage([595, 842]);
  const bytes = await fillPdf((await tpl.save()).buffer as ArrayBuffer, SCHEMA, MAPPING, { signatur_uebergebender: verweigert(), signatur_uebernehmender: UNTERSCHRIFT });
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const ops = await (await doc.getPage(1)).getOperatorList();
  // pdf-lib: q, cm(x,y,…), cm(w,h,…), Do — Matrixprodukt je Bild
  const bilder: Array<{ x: number; y: number; w: number; h: number }> = [];
  let m = [1, 0, 0, 1, 0, 0]; const stapel: number[][] = [];
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    if (fn === pdfjs.OPS.save) stapel.push(m);
    else if (fn === pdfjs.OPS.restore) m = stapel.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (fn === pdfjs.OPS.transform) {
      const [a, b, c, d, e, f] = ops.argsArray[i] as number[];
      m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]];
    } else if (fn === pdfjs.OPS.paintImageXObject) bilder.push({ x: m[4], y: m[5], w: m[0], h: m[3] });
  }
  assert.equal(bilder.length, 2, JSON.stringify(bilder));
  const r = (n: number) => Math.round(n * 10) / 10;
  // Stempel 720×240 in Kasten 200×60 → 180×60, rechts/oben am Anker (300|300)
  assert.deepEqual([r(bilder[0].x), r(bilder[0].y), r(bilder[0].w), r(bilder[0].h)], [120, 240, 180, 60]);
  // normale Unterschrift 400×100 → 200×50 (unverändert wie bisher)
  assert.deepEqual([r(bilder[1].x), r(bilder[1].y), r(bilder[1].w), r(bilder[1].h)], [360, 250, 200, 50]);
  // Bild mit Alpha (SMask) → transparenter Hintergrund, Farbe unverändert
  const pdf = await PDFDocument.load(bytes);
  assert.ok(pdf.context.enumerateIndirectObjects().some(([, o]) => (o as { dict?: { get?: (k: unknown) => unknown } }).dict?.get?.(pdf.context.obj('SMask')) !== undefined));
});

console.log(`Unterschrift verweigert: ${ok}/${ok + fail} bestanden`);
if (fail) process.exitCode = 1;
