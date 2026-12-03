#!/usr/bin/env node
// PROTOTYP „E-Rechnung mit Anlagen in EINER Datei" — erzeugt Testdateien mit
// synthetischen Daten, misst Rendern/Größe/Lesbarkeit und prüft alles mit
// veraPDF, KoSIT und Mustang. Nichts davon ist in der App angebunden.
//
//   node tools/erechnung/anlagen-prototyp.mjs
//
// Ergebnis: tools/erechnung/testdateien/ (Testdateien, Bericht-Bilder,
// messwerte.json). Voraussetzung: Validatoren eingerichtet, Chromium.
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pw, START } from '../e2e/basis.mjs';

const HIER = dirname(fileURLToPath(import.meta.url));
const WURZEL = resolve(HIER, '..', '..');
const ZIEL = join(HIER, 'testdateien');
const BILDER = join(ZIEL, 'bericht-bilder');
const TMP = join(HIER, '.ausgabe-anlagen');
const VAL = join(HIER, '.validator');
rmSync(TMP, { recursive: true, force: true }); mkdirSync(join(TMP, 'berichte'), { recursive: true });
mkdirSync(BILDER, { recursive: true });
const KB = (n) => Math.round(n / 1024);
const mess = { erzeugt: new Date().toISOString() };

// ---------------------------------------------------------------- Bausteine (TS) bündeln
await build({
  entryPoints: [join(HIER, 'anlagen', 'bauen.ts')], outfile: join(TMP, 'bauen.mjs'), bundle: true, platform: 'node', format: 'esm', logLevel: 'warning',
  external: ['pdfjs-dist'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  define: { 'import.meta.env': JSON.stringify({ VITE_SUPABASE_URL: 'https://stub.supabase.co', VITE_SUPABASE_ANON_KEY: 'stub' }) },
});
const B = await import(pathToFileURL(join(TMP, 'bauen.mjs')).href);

// ---------------------------------------------------------------- Browser (pdf.js) bereitstellen
const PDFJS = join(WURZEL, 'node_modules', 'pdfjs-dist');
const server = createServer((req, res) => {
  const u = decodeURIComponent((req.url ?? '/').split('?')[0]);
  let datei = null;
  if (u === '/' || u === '/harness.html') datei = join(HIER, 'anlagen', 'harness.html');
  else if (u.startsWith('/pdfjs-fonts/')) datei = join(PDFJS, 'standard_fonts', u.slice('/pdfjs-fonts/'.length));
  else if (u.startsWith('/pdfjs/')) datei = join(PDFJS, 'build', u.slice('/pdfjs/'.length));
  if (!datei || !existsSync(datei)) { res.writeHead(404); res.end(); return; }
  const typ = datei.endsWith('.html') ? 'text/html' : datei.endsWith('.mjs') || datei.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
  res.writeHead(200, { 'content-type': typ }); res.end(readFileSync(datei));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const URL_H = `http://127.0.0.1:${server.address().port}/harness.html`;
const browser = await pw.chromium.launch({ ...START, args: ['--enable-precise-memory-info'] });

async function seite({ mobil = false, drossel = 1 } = {}) {
  const ctx = await browser.newContext(mobil ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  if (drossel > 1) { const cdp = await ctx.newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: drossel }); }
  await p.goto(URL_H); await p.waitForFunction(() => window.bereit === true);
  return { ctx, p };
}
const b64 = (u8) => Buffer.from(u8).toString('base64');
const ub64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));

// ---------------------------------------------------------------- 1) Synthetische Anlagen
const { ctx: dctx, p: desk } = await seite();
const syn = await desk.evaluate((kz) => window.erzeugeSynthetisch(kz), B.KZ);
const fotos = [ub64(syn.foto1Jpg), ub64(syn.foto2Jpg), ub64(syn.foto1Jpg), ub64(syn.foto2Jpg)];
const protokoll = await B.protokollPdf(fotos);
const maut = await B.mautPdf();
const bahn = await B.bahnPdf();
const quellen = {
  protokoll: { name: 'Uebergabeprotokoll_T-2026-TEST-01.pdf', bytes: protokoll.length },
  tank: { name: 'Beleg_Tankquittung_Foto.jpg', bytes: Buffer.from(syn.tankJpg, 'base64').length },
  park: { name: 'Beleg_Parkhaus_Foto.jpg', bytes: Buffer.from(syn.parkJpg, 'base64').length },
  wasch: { name: 'Beleg_Waesche_Scan.png', bytes: Buffer.from(syn.waschPng, 'base64').length },
  maut: { name: 'Beleg_Maut.pdf', bytes: maut.length },
  bahn: { name: 'Beleg_Bahnfahrt.pdf', bytes: bahn.length },
};
mess.quellen = Object.fromEntries(Object.entries(quellen).map(([k, v]) => [k, { ...v, kb: KB(v.bytes) }]));
console.log('1) Synthetische Anlagen:', Object.values(quellen).map((q) => `${q.name} ${KB(q.bytes)} KB`).join(' · '));

// ---------------------------------------------------------------- 2) Auflösung/Qualität: Größe + Lesbarkeit
console.log('2) Rendern: Auflösung × Qualität');
mess.raster = [];
for (const [dpi, q] of [[150, 0.85], [200, 0.8], [200, 0.85], [300, 0.85]]) {
  for (const [name, pdf] of [['protokoll', protokoll], ['maut', maut], ['bahn', bahn]]) {
    const r = await desk.evaluate(([d, dd, qq]) => window.rendere(d, dd, qq), [b64(pdf), dpi, q]);
    mess.raster.push({ dpi, q, quelle: name, seiten: r.seiten.map((s) => ({ kb: KB(s.bytes), ms: s.ms, px: `${s.breite}×${s.hoehe}` })), ms: r.ms });
    // Lesbarkeit: Ausschnitte mit Kleingedrucktem (6 pt bzw. 5,5 pt)
    const auss = name === 'protokoll' ? { x: 0.05, y: 0.83, w: 0.55, h: 0.06 } : name === 'maut' ? { x: 0.05, y: 0.6, w: 0.9, h: 0.06 } : { x: 0.03, y: 0.77, w: 0.45, h: 0.06 };
    writeFileSync(join(BILDER, `lesbarkeit_${name}_${dpi}dpi_q${Math.round(q * 100)}.png`), ub64(await desk.evaluate(([j, a]) => window.ausschnitt(j, a), [r.seiten[0].jpeg, auss])));
  }
}
// Fotos der Kassenbons: Original vs. für PDF/A aufbereitet (JPEG, max. 2000 px)
for (const [name, typ, daten] of [['tank', 'image/jpeg', syn.tankJpg], ['park', 'image/jpeg', syn.parkJpg], ['wasch', 'image/png', syn.waschPng]]) {
  const j = await desk.evaluate(([d, t]) => window.alsJpeg(d, t, 2000, 0.85), [daten, typ]);
  mess.raster.push({ quelle: name, art: 'Bild → JPEG max. 2000 px, q 0,85', kb: KB(Buffer.from(j.jpeg, 'base64').length), px: `${j.breite}×${j.hoehe}` });
  if (name === 'tank') writeFileSync(join(BILDER, 'lesbarkeit_tankquittung_kleingedrucktes.png'), ub64(await desk.evaluate(([jj]) => window.ausschnitt(jj, { x: 0.19, y: 0.3, w: 0.62, h: 0.16 }), [j.jpeg])));
}

// ---------------------------------------------------------------- 3) Variante A: Anlagen als Seiten
const DPI = 200; const QUAL = 0.85;
async function anlagenSeiten(p) {
  const seiten = []; const zeiten = []; let canvasMB = 0; let heapMB = 0;
  const pdfs = [['Übergabeprotokoll', protokoll], ['Beleg Maut', maut], ['Beleg Bahnfahrt', bahn]];
  for (const [titel, pdf] of pdfs.slice(0, 1)) {
    const r = await p.evaluate(([d, dd, qq]) => window.rendere(d, dd, qq), [b64(pdf), DPI, QUAL]);
    r.seiten.forEach((s) => seiten.push({ jpeg: ub64(s.jpeg), titel: `Anlage · ${titel} (Tour ${B.TOUR})` }));
    zeiten.push({ titel, ms: r.ms, seiten: r.seiten.length }); canvasMB = Math.max(canvasMB, r.canvasMB); heapMB = Math.max(heapMB, r.heapMB);
  }
  for (const [titel, typ, daten] of [['Beleg Tankquittung', 'image/jpeg', syn.tankJpg], ['Beleg Parkhaus', 'image/jpeg', syn.parkJpg], ['Beleg Fahrzeugwäsche', 'image/png', syn.waschPng]]) {
    const t0 = Date.now();
    const j = await p.evaluate(([d, t]) => window.alsJpeg(d, t, 2000, 0.85), [daten, typ]);
    seiten.push({ jpeg: ub64(j.jpeg), titel: `Anlage · ${titel} (Tour ${B.TOUR})` });
    zeiten.push({ titel, ms: Date.now() - t0, seiten: 1 });
  }
  for (const [titel, pdf] of pdfs.slice(1)) {
    const r = await p.evaluate(([d, dd, qq]) => window.rendere(d, dd, qq), [b64(pdf), DPI, QUAL]);
    r.seiten.forEach((s) => seiten.push({ jpeg: ub64(s.jpeg), titel: `Anlage · ${titel} (Tour ${B.TOUR})` }));
    zeiten.push({ titel, ms: r.ms, seiten: r.seiten.length }); canvasMB = Math.max(canvasMB, r.canvasMB); heapMB = Math.max(heapMB, r.heapMB);
  }
  return { seiten, zeiten, canvasMB, heapMB, gesamtMs: zeiten.reduce((s, z) => s + z.ms, 0) };
}
console.log('3) Variante A — Anlagen als Seiten');
const a = await anlagenSeiten(desk);
mess.desktop = { zeiten: a.zeiten, gesamtMs: a.gesamtMs, canvasMB: a.canvasMB, heapMB: a.heapMB };
mess.seitenKb = a.seiten.map((s) => ({ titel: s.titel, kb: KB(s.jpeg.length) }));
// Beispielseiten für den Bericht (so sieht eine Anlage-Seite in Variante A aus)
writeFileSync(join(BILDER, 'beispiel_seite_protokoll_200dpi.jpg'), a.seiten[0].jpeg);
writeFileSync(join(BILDER, 'beispiel_seite_tankquittung.jpg'), a.seiten[2].jpeg);
const xmlEn = B.testXml('en16931');
const rechnungPdf = await B.zugferdRechnung(WURZEL, xmlEn);
const varA = await B.mitSeiten(WURZEL, rechnungPdf, a.seiten);
mess.rechnungOhneAnlagenKb = KB(rechnungPdf.length);

// Handy: Moto-G-ähnlich, CPU 4× und 6× gedrosselt
mess.handy = [];
for (const drossel of [4, 6]) {
  const { ctx, p } = await seite({ mobil: true, drossel });
  const h = await anlagenSeiten(p);
  mess.handy.push({ drossel, gesamtMs: h.gesamtMs, zeiten: h.zeiten, canvasMB: h.canvasMB, heapMB: h.heapMB });
  await ctx.close();
}

// ---------------------------------------------------------------- 4) Variante B: Anlagen im XML
console.log('4) Variante B — Anlagen im XML (BG-24)');
const tankKomp = await desk.evaluate(([d]) => window.alsJpeg(d, 'image/jpeg', 2000, 0.85), [syn.tankJpg]);
const parkKomp = await desk.evaluate(([d]) => window.alsJpeg(d, 'image/jpeg', 2000, 0.85), [syn.parkJpg]);
const xmlAnlagen = [
  { kennung: `PROT-${B.TOUR}`, beschreibung: `Übergabeprotokoll Tour ${B.TOUR} (${B.KZ})`, mime: 'application/pdf', dateiname: quellen.protokoll.name, daten: protokoll },
  { kennung: 'BELEG-1-TANK', beschreibung: `Tankquittung 03.12.2026 (${B.KZ})`, mime: 'image/jpeg', dateiname: quellen.tank.name, daten: ub64(tankKomp.jpeg) },
  { kennung: 'BELEG-2-MAUT', beschreibung: `Maut-Quittung 03.12.2026 (${B.KZ})`, mime: 'application/pdf', dateiname: quellen.maut.name, daten: maut },
  { kennung: 'BELEG-3-PARK', beschreibung: `Parkhaus 02./03.12.2026 (${B.KZ})`, mime: 'image/jpeg', dateiname: quellen.park.name, daten: ub64(parkKomp.jpeg) },
  { kennung: 'BELEG-4-WAESCHE', beschreibung: `Fahrzeugwäsche 03.12.2026 (${B.KZ})`, mime: 'image/png', dateiname: quellen.wasch.name, daten: ub64(syn.waschPng) },
  { kennung: 'BELEG-5-BAHN', beschreibung: 'Bahnfahrt Rückreise Fahrer 03.12.2026', mime: 'application/pdf', dateiname: quellen.bahn.name, daten: bahn },
];
mess.xmlAnlagen = xmlAnlagen.map((x) => ({ datei: x.dateiname, mime: x.mime, kb: KB(x.daten.length), base64Kb: KB(Math.ceil(x.daten.length / 3) * 4) }));
// Eine gebündelte Anlagen-PDF als einzige BG-24-Anlage (siehe Bericht: CII-SR-475/476)
const buendel = await B.anlagenBuendel([
  { tourNr: B.TOUR, art: 'protokoll', name: quellen.protokoll.name, bytes: protokoll, contentType: 'application/pdf' },
  { tourNr: B.TOUR, art: 'belege', name: quellen.tank.name, bytes: ub64(tankKomp.jpeg), contentType: 'image/jpeg' },
  { tourNr: B.TOUR, art: 'belege', name: quellen.maut.name, bytes: maut, contentType: 'application/pdf' },
  { tourNr: B.TOUR, art: 'belege', name: quellen.park.name, bytes: ub64(parkKomp.jpeg), contentType: 'image/jpeg' },
  { tourNr: B.TOUR, art: 'belege', name: quellen.wasch.name, bytes: ub64(syn.waschPng), contentType: 'image/png' },
  { tourNr: B.TOUR, art: 'belege', name: quellen.bahn.name, bytes: bahn, contentType: 'application/pdf' },
]);
mess.buendel = { kb: KB(buendel.bytes.length), seiten: buendel.seiten, base64Kb: KB(Math.ceil(buendel.bytes.length / 3) * 4) };
const eineAnlage = [{ kennung: `ANLAGEN-${B.NUMMER}`, beschreibung: `Anlagen zur Rechnung ${B.NUMMER}: Übergabeprotokoll Tour ${B.TOUR} und 5 Belege (${B.KZ})`,
  mime: 'application/pdf', dateiname: `Anlagen_${B.NUMMER}.pdf`, daten: buendel.bytes }];
writeFileSync(join(TMP, `Anlagen_${B.NUMMER}.pdf`), buendel.bytes);
const xrXml = B.ciiMitAnlagen(B.testXml('xrechnung'), eineAnlage);
const enXmlMit = B.ciiMitAnlagen(xmlEn, eineAnlage);
// Gegenprobe (nicht zum Versand): sechs Einzelanlagen — KoSIT gültig, Factur-X-Regeln warnen
writeFileSync(join(TMP, 'Gegenprobe_XRechnung_6_Einzelanlagen.xml'), B.ciiMitAnlagen(B.testXml('xrechnung'), xmlAnlagen));
const varB = await B.zugferdRechnung(WURZEL, enXmlMit);
// Kombination A + B
const varAB = await B.mitSeiten(WURZEL, varB, a.seiten);
await browser.close(); server.close();

// ---------------------------------------------------------------- 5) Dateien ablegen
const dateien = {
  'Test_ZUGFeRD_mit_Anlagen_Seiten.pdf': varA,
  'Test_XRechnung_mit_Anlagen.xml': new TextEncoder().encode(xrXml),
  'Test_ZUGFeRD_mit_Anlagen_im_XML.pdf': varB,
  'Test_ZUGFeRD_mit_Anlagen_Seiten_und_XML.pdf': varAB,
  'Referenz_ZUGFeRD_ohne_Anlagen.pdf': rechnungPdf,
};
for (const [n, d] of Object.entries(dateien)) writeFileSync(join(ZIEL, n), d);
mess.dateien = Object.fromEntries(await Promise.all(Object.entries(dateien).map(async ([n, d]) => [n, {
  kb: KB(d.length), seiten: n.endsWith('.pdf') ? await B.seitenzahl(d) : null,
  anlagenImXml: n.endsWith('.xml') ? B.leseCiiAnlagen(xrXml).length : n.endsWith('.pdf') ? B.leseCiiAnlagen((await B.leseZugferdXml(d)) ?? '').length : null,
}])));
console.log('5) Dateien:', Object.entries(mess.dateien).map(([n, v]) => `${n} ${v.kb} KB${v.seiten ? `, ${v.seiten} S.` : ''}`).join(' · '));

// ---------------------------------------------------------------- 6) Validieren
console.log('6) Validatoren');
const java = (args) => { try { return execFileSync('java', args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }).toString(); } catch (e) { return String(e.stdout ?? ''); } };
const szen = join(VAL, 'repo', 'scenarios.xml'); const repo = join(VAL, 'repo');
writeFileSync(join(TMP, 'Test_XRechnung_mit_Anlagen.xml'), xrXml);
java(['-jar', join(VAL, 'validator.jar'), '-s', szen, '-r', repo, '-o', join(TMP, 'berichte'), join(TMP, 'Test_XRechnung_mit_Anlagen.xml'), join(TMP, 'Gegenprobe_XRechnung_6_Einzelanlagen.xml')]);
const rep = readdirSync(join(TMP, 'berichte')).find((f) => f.startsWith('Test_XRechnung') && f.endsWith('.xml'));
const repG = readdirSync(join(TMP, 'berichte')).find((f) => f.startsWith('Gegenprobe') && f.endsWith('.xml'));
const repGXml = repG ? readFileSync(join(TMP, 'berichte', repG), 'utf8') : '';
const mustangXml = (datei) => { const aus = java(['-jar', join(VAL, 'mustang.jar'), '--disable-file-logging', '--action', 'validate', '--source', datei]);
  return { gueltig: /<summary status="valid"\/>\s*<\/validation>/.test(aus), meldungen: [...new Set([...aus.matchAll(/<(warning|error)[^>]*>[\s\S]*?\[ID ([^\]]+)\]/g)].map((m) => `${m[1]}:${m[2]}`))] }; };
mess.gegenprobe6 = { kosit: { gueltig: /<rep:report[^>]*valid="true"/.test(repGXml), meldungen: [...repGXml.matchAll(/<rep:message level="([^"]+)" id="([^"]*)"/g)].map((m) => `${m[1]}:${m[2]}`) }, mustang: mustangXml(join(TMP, 'Gegenprobe_XRechnung_6_Einzelanlagen.xml')) };
mess.mustangXml = mustangXml(join(TMP, 'Test_XRechnung_mit_Anlagen.xml'));
console.log(`   Gegenprobe 6 Einzelanlagen: KoSIT ${mess.gegenprobe6.kosit.gueltig ? 'gültig' : 'UNGÜLTIG'} (${mess.gegenprobe6.kosit.meldungen.join(', ') || 'keine Meldungen'}) · Mustang ${mess.gegenprobe6.mustang.meldungen.join(', ') || 'keine Meldungen'}`);
console.log(`   Test_XRechnung_mit_Anlagen.xml: Mustang ${mess.mustangXml.gueltig ? 'gültig' : 'UNGÜLTIG'} · ${mess.mustangXml.meldungen.join(', ') || '0 Warnungen'}`);
const repXml = rep ? readFileSync(join(TMP, 'berichte', rep), 'utf8') : '';
mess.kositXml = {
  gueltig: /<rep:report[^>]*valid="true"/.test(repXml), szenario: /<rep:scenario>([^<]*)</.exec(repXml)?.[1] ?? '?',
  meldungen: [...repXml.matchAll(/<rep:message level="([^"]+)" id="([^"]*)"/g)].map((m) => `${m[1]}:${m[2]}`),
};
console.log(`   Test_XRechnung_mit_Anlagen.xml: KoSIT ${mess.kositXml.gueltig ? 'gültig' : 'UNGÜLTIG'} (${mess.kositXml.szenario}) · Meldungen: ${mess.kositXml.meldungen.join(', ') || 'keine'}`);
const pdfs = Object.keys(dateien).filter((n) => n.endsWith('.pdf')).map((n) => join(ZIEL, n));
let pruef = '';
try { pruef = execFileSync(process.execPath, [join(HIER, 'pruefe-zugferd.mjs'), ...pdfs], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).toString(); } catch (e) { pruef = String(e.stdout ?? ''); }
console.log(pruef.split('\n').map((z) => `   ${z}`).join('\n'));
mess.zugferdPruefung = JSON.parse(readFileSync(join(HIER, '.ausgabe-pruefung', 'ergebnis.json'), 'utf8'));
writeFileSync(join(ZIEL, 'messwerte.json'), JSON.stringify(mess, null, 2));
console.log('Fertig: tools/erechnung/testdateien/');
