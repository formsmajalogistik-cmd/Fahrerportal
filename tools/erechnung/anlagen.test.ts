// Tests Prototyp „E-Rechnung mit Anlagen" (src/lib/erechnung/anlagen.ts).
// Ausführen: npm run test:erechnung (Teil 1g). Die Validator-Prüfung der
// Testdateien macht tools/erechnung/anlagen-prototyp.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument } from 'pdf-lib';
import { ciiMitAnlagen, leseCiiAnlagen, zugferdMitAnlagenSeiten, type XmlAnlage } from '../../src/lib/erechnung/anlagen';
import { macheZugferd, leseZugferdXml } from '../../src/lib/erechnung/zugferd';

// Läuft gebündelt aus tools/erechnung/.ausgabe — Wurzel = Arbeitsverzeichnis (npm-Skript).
const WURZEL = process.cwd();
let ok = 0; let fail = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); ok++; console.log(`  ok    ${name}`); } catch (e) { fail++; console.log(`  FAIL  ${name}\n        ${e instanceof Error ? e.message : e}`); }
}

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice>
  <rsm:SupplyChainTradeTransaction>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:BuyerReference>X</ram:BuyerReference>
      <ram:BuyerTradeParty><ram:Name>K</ram:Name></ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery/>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`;
const anlage = (p: Partial<XmlAnlage> = {}): XmlAnlage => ({ kennung: 'ANL-1', beschreibung: 'Protokoll & Belege <Tour>', mime: 'application/pdf', dateiname: 'Anlagen.pdf', daten: new Uint8Array([37, 80, 68, 70, 0, 255]), ...p });

await test('BG-24: AdditionalReferencedDocument am Ende von HeaderTradeAgreement, TypeCode 916, Base64, Sonderzeichen maskiert', () => {
  const x = ciiMitAnlagen(XML, [anlage()]);
  const teil = x.slice(x.indexOf('<ram:BuyerTradeParty>'), x.indexOf('</ram:ApplicableHeaderTradeAgreement>'));
  assert.match(teil, /<\/ram:BuyerTradeParty>\s*<ram:AdditionalReferencedDocument>\s*<ram:IssuerAssignedID>ANL-1<\/ram:IssuerAssignedID>\s*<ram:TypeCode>916<\/ram:TypeCode>\s*<ram:Name>Protokoll &amp; Belege &lt;Tour&gt;<\/ram:Name>\s*<ram:AttachmentBinaryObject mimeCode="application\/pdf" filename="Anlagen.pdf">JVBERgD\/<\/ram:AttachmentBinaryObject>\s*<\/ram:AdditionalReferencedDocument>\s*$/);
  assert.deepEqual(leseCiiAnlagen(x), [{ kennung: 'ANL-1', mime: 'application/pdf', dateiname: 'Anlagen.pdf', bytes: 6 }]);
  assert.equal(ciiMitAnlagen(XML, []), XML);
});

await test('Regeln: nur zulässige MIME-Codes (BR-CL-24), Dateiname eindeutig ohne Groß/Klein (BR-DE-22), Kennung Pflicht (BR-52)', () => {
  assert.throws(() => ciiMitAnlagen(XML, [anlage({ mime: 'image/gif' as never })]), /nicht zulässig/);
  assert.throws(() => ciiMitAnlagen(XML, [anlage(), anlage({ kennung: 'ANL-2', dateiname: 'ANLAGEN.PDF' })]), /doppelt/);
  assert.throws(() => ciiMitAnlagen(XML, [anlage({ kennung: ' ' })]), /BT-122/);
});

await test('Variante A: Anlage-Seiten angehängt — Rechnungsseite, eingebettetes XML, XMP und Dokument-ID unverändert', async () => {
  const schrift = new Uint8Array(readFileSync(`${WURZEL}/public/fonts/LiberationSans-Regular.ttf`));
  const doc = await PDFDocument.create(); doc.registerFontkit(fontkit);
  const f = await doc.embedFont(schrift, { subset: true });
  doc.addPage([595, 842]).drawText('Rechnung', { x: 50, y: 800, size: 12, font: f });
  await macheZugferd(doc, '<rsm:CrossIndustryInvoice/>', { titel: 'Test', autor: 'Muster', erstellt: new Date('2026-12-03T10:00:00Z') });
  const vorher = await doc.save({ useObjectStreams: false });
  // 2×1-Pixel-JPEG (baseline) als Anlage-Seite
  const jpeg = new Uint8Array(Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64'));
  const nachher = await zugferdMitAnlagenSeiten(vorher, [{ jpeg, titel: 'Anlage · Test' }, { jpeg, titel: 'Anlage · Test 2' }], { schrift, fontkit });
  const d = await PDFDocument.load(nachher, { updateMetadata: false });
  assert.equal(d.getPageCount(), 3);
  assert.equal(await leseZugferdXml(nachher), '<rsm:CrossIndustryInvoice/>');
  const txt = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
  const id = (b: Uint8Array) => /\/ID \[ <([0-9A-F]+)>/.exec(txt(b))?.[1];
  assert.ok(id(vorher) && id(vorher) === id(nachher), 'Dokument-ID');
  const xmp = (b: Uint8Array) => /<x:xmpmeta[\s\S]*?<\/x:xmpmeta>/.exec(txt(b))?.[0];
  assert.equal(xmp(nachher), xmp(vorher), 'XMP');
});

console.log(`Anlagen-Prototyp: ${ok}/${ok + fail} bestanden`);
if (fail) process.exitCode = 1;
