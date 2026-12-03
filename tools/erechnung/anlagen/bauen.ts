// Bausteine für den Anlagen-Prototyp (nur Testdaten):
//   * Testrechnung mit Musterkäufer, Muster-Kennzeichen und Test-IBAN
//   * synthetisches Übergabeprotokoll (2 Seiten, Fotos, Kleingedrucktes)
//   * synthetische PDF-Belege (Maut-Quittung, Bahnfahrkarte)
//   * ZUGFeRD-Rechnung über denselben Weg wie die App
import { readFileSync } from 'node:fs';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { bildeERechnung } from '../../../src/lib/erechnung/ausRechnung';
import { erzeugeCii } from '../../../src/lib/erechnung/cii';
import { rechnungPdfInputAus } from '../../../src/lib/erechnung/belegPdf';
import { generateRechnungPdf } from '../../../src/pages/admin/rechnungen/rechnungPdf';
import { ciiMitAnlagen, leseCiiAnlagen, zugferdMitAnlagenSeiten, type AnlageSeite, type XmlAnlage } from '../../../src/lib/erechnung/anlagen';
import { leseZugferdXml } from '../../../src/lib/erechnung/zugferd';
import { TEST_FIRMA } from '../testrechnungen';
import { bauAnlagenPdf, type AnlagenTeil } from '../../../src/lib/anlagenPdf';
import type { ERechnungDaten } from '../../../src/lib/erechnung/typen';

export { ciiMitAnlagen, leseCiiAnlagen, zugferdMitAnlagenSeiten, leseZugferdXml };
export type { AnlageSeite, XmlAnlage };

export const KZ = 'HB-MU 1234';
export const TOUR = 'T-2026-TEST-01';
export const NUMMER = 'TEST-ANL-2026-001';
const TESTHINWEIS = 'TESTRECHNUNG zur Prüfung der Anlagen-Übermittlung – bitte nicht buchen und nicht zahlen.';
/** Test-IBAN (öffentliches Beispiel), damit niemand versehentlich zahlt. */
const FIRMA = { ...TEST_FIRMA, iban: 'DE02120300000000202051', bic: 'BYLADEM1001', bank: 'Testbank (Beispiel-IBAN)' };

export function testQuelle() {
  const rechnung = {
    mit_unterschrift: false, mit_stempel: false, id: 'r-test-anlagen', rechnungsnummer: NUMMER, auftraggeber_id: 'ag-muster', rechnungsadresse_id: null,
    datum: '2026-12-03', leistungszeitraum_von: '2026-12-02', leistungszeitraum_bis: '2026-12-03',
    anrede: `${TESTHINWEIS}\n\nSehr geehrte Damen und Herren,`,
    netto_summe: 0, ust_satz: 19, ust_betrag: 0, brutto_summe: 0, status: 'offen', bezahlt_am: null, pdf_url: null, belege_pdf_url: null, email_versendet_am: null,
    notizen: null, ist_auslagen_rechnung: false, ansprechpartner: 'Frau Erika Muster', sachbearbeiter: 'Herr Max Mustermann', kundennummer: 'K-MUSTER-1',
    rechnungsadresse_firma: 'Muster Autovermietung GmbH', rechnungsadresse_strasse: 'Musterstraße 1', rechnungsadresse_plz_ort: '12345 Musterstadt', rechnungsadresse_land: null,
    empfaenger_typ: 'auftraggeber', empfaenger_email: null, empfaenger_ust_id: null, rechnungsempfaenger_id: null, created_at: '2026-12-03T10:00:00Z', updated_at: '2026-12-03T10:00:00Z',
    faellig_am: '2026-12-17', zahlungsziel_tage: 14, rechnungsadresse_plz: '12345', rechnungsadresse_ort: 'Musterstadt', rechnungsadresse_land_code: 'DE',
    erechnung_format: 'xrechnung_cii', erechnung_email: 'rechnungseingang@example.com', kaeufer_referenz: 'MUSTER-BESTELLUNG-0001', storniert_am: null, absender_snapshot: null, niederlassung_id: null,
  };
  const pos = (nr: number, bezeichnung: string, unterzeilen: string[], preis: number, zusatz: string | null) => ({
    id: `p-anl-${nr}`, rechnung_id: rechnung.id, position_nr: nr, bezeichnung, unterzeilen, menge: 1, einzelpreis: preis, gesamtpreis: preis,
    tour_id: 't-muster', zusatz_id: zusatz, ist_manuell: false, ust_satz: null, created_at: '2026-12-03T10:00:00Z', einheit_code: null,
    steuerkategorie: null, befreiungsgrund_code: null, befreiungsgrund_text: null, leistungsdatum: '2026-12-03',
  });
  const positionen = [
    pos(1, 'Überführung Musterstadt nach Bremen', [KZ, `Tour ${TOUR}, Fahrauftrag vom 02.12.2026`], 192, null),
    pos(2, 'Tankauslagen', [KZ], 82.13, 'z1'),
    pos(3, 'Maut', [KZ], 9.8, 'z2'),
    pos(4, 'Parkgebühren', [KZ], 14, 'z3'),
    pos(5, 'Fahrzeugwäsche', [KZ], 12.9, 'z4'),
    pos(6, 'Bahnfahrt Rückreise Fahrer', [KZ], 29.9, 'z5'),
  ];
  const auftraggeber = { kunden_uid: 'DE000000000', zahlungsziel_tage: 14, erechnung_email: null, kaeufer_referenz: null, land_code: 'DE' };
  return { rechnung, positionen, auftraggeber } as unknown as Parameters<typeof bildeERechnung>[0];
}

export function testDaten(): ERechnungDaten {
  const { daten } = bildeERechnung(testQuelle(), { firma: FIRMA });
  daten.notizen = [TESTHINWEIS, ...daten.notizen];
  return daten;
}

export function testXml(profil: 'xrechnung' | 'en16931'): string {
  return erzeugeCii(testDaten(), profil);
}

/** ZUGFeRD-Rechnung (PDF/A-3b, Profil EN 16931) mit dem übergebenen XML — Weg wie in der App. */
export async function zugferdRechnung(wurzel: string, xml: string): Promise<Uint8Array> {
  const logo = readFileSync(`${wurzel}/public/Firmenlogo.png`);
  (globalThis as { fetch?: unknown }).fetch = async (u: string) => ({
    ok: String(u).includes('Firmenlogo'),
    arrayBuffer: async () => logo.buffer.slice(logo.byteOffset, logo.byteOffset + logo.byteLength),
  });
  const schriften = liberation(wurzel);
  const q = testQuelle() as unknown as { rechnung: never; positionen: never; auftraggeber: never };
  const blob = await generateRechnungPdf(rechnungPdfInputAus({
    rechnung: q.rechnung, positionen: q.positionen, auftraggeber: q.auftraggeber,
    firma: FIRMA, ausSnapshot: true, erechnung: testDaten(),
    zugferd: { xml, schriften, fontkit, erstellt: new Date('2026-12-03T10:00:00Z') },
  }));
  return new Uint8Array(await blob.arrayBuffer());
}

export function liberation(wurzel: string) {
  return {
    regular: new Uint8Array(readFileSync(`${wurzel}/public/fonts/LiberationSans-Regular.ttf`)),
    bold: new Uint8Array(readFileSync(`${wurzel}/public/fonts/LiberationSans-Bold.ttf`)),
  };
}

export async function mitSeiten(wurzel: string, pdf: Uint8Array, seiten: AnlageSeite[]): Promise<Uint8Array> {
  return zugferdMitAnlagenSeiten(pdf, seiten, { schrift: liberation(wurzel).regular, fontkit });
}

// ---------------------------------------------------------------- synthetische Anlagen

function text(p: PDFPage, t: string, x: number, y: number, size: number, font: PDFFont, farbe = rgb(0.1, 0.1, 0.12)) {
  p.drawText(t, { x, y, size, font, color: farbe });
}
function kasten(p: PDFPage, x: number, y: number, an: boolean, font: PDFFont) {
  p.drawRectangle({ x, y, width: 9, height: 9, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 0.8 });
  if (an) text(p, 'X', x + 1.6, y + 1.4, 8, font);
}

/**
 * Übergabeprotokoll (2 Seiten) wie aus der App: Formularwerte, Ankreuzfelder,
 * Schadensskizze, Unterschriften, 6-pt-Kleingedrucktes, Fotos. Bewusst mit
 * NICHT eingebetteten Standardschriften und halbtransparenten Flächen —
 * wie viele echte Vorlagen, also kein PDF/A.
 */
export async function protokollPdf(fotos: Uint8Array[]): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  d.setTitle('Übergabeprotokoll (Muster)');
  const f = await d.embedFont(StandardFonts.Helvetica); const fb = await d.embedFont(StandardFonts.HelveticaBold);
  const p = d.addPage([595.28, 841.89]);
  text(p, 'Übergabeprotokoll Fahrzeugüberführung', 40, 790, 16, fb);
  text(p, `Tour ${TOUR}  ·  Muster Autovermietung GmbH  ·  Musterdaten`, 40, 772, 9, f, rgb(0.35, 0.35, 0.4));
  const felder: Array<[string, string]> = [
    ['Kennzeichen', KZ], ['FIN', 'WVWZZZ1KZMU000001'], ['Modell', 'Musterwagen Kombi 2.0'], ['Kilometerstand Übernahme', '48 197 km'],
    ['Kilometerstand Übergabe', '48 211 km'], ['Tankfüllung', '3/4'], ['Übernahme', '02.12.2026, 21:35 Uhr, Musterstadt'], ['Übergabe', '03.12.2026, 08:40 Uhr, Bremen'],
  ];
  felder.forEach(([k, v], i) => {
    const y = 730 - i * 22;
    text(p, k, 40, y, 9, f, rgb(0.35, 0.35, 0.4)); text(p, v, 220, y, 11, fb);
    p.drawLine({ start: { x: 220, y: y - 3 }, end: { x: 550, y: y - 3 }, thickness: 0.4, color: rgb(0.7, 0.7, 0.7) });
  });
  const pruef = ['Warndreieck', 'Verbandskasten', 'Warnweste', 'Ersatzrad', 'Bordmappe', '2 Schlüssel', 'Ladekabel', 'Fußmatten'];
  pruef.forEach((t, i) => { const x = 40 + (i % 4) * 130; const y = 520 - Math.floor(i / 4) * 20; kasten(p, x, y, i !== 6, fb); text(p, t, x + 14, y + 1, 9, f); });
  // Schadensskizze mit halbtransparenter Markierung (Transparenz → nicht PDF/A-1, für A-3 erlaubt, aber oft problematisch)
  p.drawRectangle({ x: 40, y: 290, width: 300, height: 170, borderColor: rgb(0.3, 0.3, 0.3), borderWidth: 0.8 });
  p.drawEllipse({ x: 190, y: 375, xScale: 120, yScale: 55, borderColor: rgb(0.2, 0.2, 0.4), borderWidth: 1.2 });
  p.drawCircle({ x: 280, y: 355, size: 14, color: rgb(0.9, 0.1, 0.1), opacity: 0.45 });
  text(p, '1', 276, 351, 10, fb, rgb(0.6, 0, 0));
  text(p, 'Schäden: (1) Kratzer Tür hinten rechts,', 360, 440, 8, f);
  text(p, 'ca. 6 cm, bereits vorhanden', 360, 430, 8, f);
  text(p, 'Bemerkung: Fahrzeug außen verschmutzt.', 360, 412, 8, f);
  for (const [i, wer] of ['Übergebender', 'Übernehmender'].entries()) {
    const x = 40 + i * 270;
    p.drawLine({ start: { x, y: 200 }, end: { x: x + 230, y: 200 }, thickness: 0.6, color: rgb(0.2, 0.2, 0.2) });
    p.drawSvgPath('M0,0 C20,-25 40,25 60,0 S100,-20 120,5', { x: x + 20, y: 215, borderColor: rgb(0.06, 0.14, 0.22), borderWidth: 1.6 });
    text(p, `Unterschrift ${wer}`, x, 188, 8, f);
  }
  const klein = [
    'Hinweise (Kleingedrucktes, 6 pt): Der Übernehmende bestätigt mit seiner Unterschrift den oben dokumentierten Zustand des Fahrzeugs. Nicht dokumentierte Schäden gelten als',
    'nach der Übergabe entstanden. Reklamationen sind innerhalb von 24 Stunden schriftlich anzuzeigen. Datenschutz: Die Daten werden ausschließlich zur Auftragsabwicklung verarbeitet.',
    'Musterdaten — dieses Protokoll ist synthetisch erzeugt und enthält keine echten Personen- oder Fahrzeugdaten. Seite 1 von 2.',
  ];
  klein.forEach((z, i) => text(p, z, 40, 120 - i * 8, 6, f, rgb(0.3, 0.3, 0.3)));
  const p2 = d.addPage([595.28, 841.89]);
  text(p2, 'Fotos', 40, 790, 14, fb);
  for (const [i, foto] of fotos.entries()) {
    const bild = await d.embedJpg(foto);
    const x = 40 + (i % 2) * 262; const y = 560 - Math.floor(i / 2) * 230;
    p2.drawImage(bild, { x, y, width: 250, height: 187.5 });
    text(p2, `Foto ${i + 1}`, x, y - 12, 8, f);
  }
  text(p2, 'Seite 2 von 2 · Musterdaten', 40, 40, 6, f);
  return d.save();
}

/** Maut-Quittung (A6, Vektor, 5,5-pt-Kleingedrucktes). */
export async function mautPdf(): Promise<Uint8Array> {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica); const fb = await d.embedFont(StandardFonts.HelveticaBold);
  const p = d.addPage([297.64, 419.53]);
  text(p, 'Muster-Maut GmbH', 20, 390, 12, fb);
  text(p, 'Quittung Streckenmaut', 20, 374, 9, f);
  const z: Array<[string, string]> = [['Datum', '03.12.2026 06:52'], ['Strecke', 'A 1 Muster-Nord – Bremen'], ['Kennzeichen', KZ], ['Fahrzeugklasse', 'Pkw'], ['Betrag', '9,80 EUR'], ['darin MwSt 19 %', '1,56 EUR']];
  z.forEach(([k, v], i) => { text(p, k, 20, 340 - i * 16, 8, f, rgb(0.35, 0.35, 0.4)); text(p, v, 120, 340 - i * 16, 9, fb); });
  const klein = ['Leistender Unternehmer: Muster-Maut GmbH, Musterallee 1, 12345 Musterstadt, USt-IdNr. DE000000000.', 'Quittungs-Nr. MM-2026-12-0004711 · Transaktions-ID 9f3a-7c1e-0b2d-4f6a', 'Diese Quittung ist maschinell erstellt und ohne Unterschrift gültig. Musterdaten.'];
  klein.forEach((t, i) => text(p, t, 20, 150 - i * 7.5, 5.5, f, rgb(0.25, 0.25, 0.25)));
  return d.save();
}

/** Bahnfahrkarte Rückreise Fahrer (A4 quer, Vektor + Code-Fläche, 6-pt-Bedingungen). */
export async function bahnPdf(): Promise<Uint8Array> {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica); const fb = await d.embedFont(StandardFonts.HelveticaBold);
  const p = d.addPage([841.89, 595.28]);
  text(p, 'Online-Ticket (Muster)', 40, 545, 18, fb);
  text(p, 'Bremen Hbf - Musterstadt Hbf · Fahrt am 03.12.2026 · 2. Klasse · 1 Erwachsener', 40, 520, 11, f);
  for (let r = 0; r < 26; r++) for (let c = 0; c < 26; c++) if ((r * 7 + c * 13 + r * c) % 3 === 0) p.drawRectangle({ x: 620 + c * 7, y: 330 + r * 7, width: 7, height: 7, color: rgb(0, 0, 0) });
  const z: Array<[string, string]> = [['Auftragsnummer', 'MU1234'], ['Reisender', 'Max Muster (Fahrer)'], ['Preis', '29,90 EUR'], ['MwSt 7 %', '1,96 EUR'], ['Zahlungsart', 'Kreditkarte']];
  z.forEach(([k, v], i) => { text(p, k, 40, 470 - i * 20, 9, f, rgb(0.35, 0.35, 0.4)); text(p, v, 200, 470 - i * 20, 11, fb); });
  const bed = 'Es gelten die Beförderungsbedingungen (Muster). Das Ticket ist nur zusammen mit einem amtlichen Lichtbildausweis gültig. Erstattung und Umtausch nach den Tarifbestimmungen. Musterdaten — synthetisch erzeugt.';
  for (let i = 0; i < 6; i++) text(p, `${i + 1}. ${bed}`, 40, 120 - i * 8, 6, f, rgb(0.3, 0.3, 0.3));
  return d.save();
}

export async function seitenzahl(pdf: Uint8Array): Promise<number> {
  return (await PDFDocument.load(pdf, { updateMetadata: false })).getPageCount();
}

/**
 * EINE Anlagen-PDF (Protokoll + alle Belege, Deckblatt, Lesezeichen) — derselbe
 * Baustein wie die Anlagen-PDF zur Rechnung (Prompt 131). Für BG-24 genügt
 * eine Anlage; mehrere 916-Dokumente melden die Factur-X-Regeln als Warnung.
 */
export async function anlagenBuendel(teile: AnlagenTeil[]): Promise<{ bytes: Uint8Array; seiten: number }> {
  const erg = await bauAnlagenPdf(teile, { titel: `Anlagen zur Rechnung ${NUMMER}`, untertitel: `Tour ${TOUR} · Kennzeichen ${KZ} · Musterdaten` });
  return { bytes: erg.bytes, seiten: erg.seiten };
}
