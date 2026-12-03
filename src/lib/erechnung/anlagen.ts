// PROTOTYP (nicht angebunden, nichts produktiv freigeschaltet):
// E-Rechnung mit Anlagen (Protokoll, Belege) in EINER Datei.
//
// Variante A — ZUGFeRD-PDF mit Anlagen als zusätzliche Seiten:
//   zugferdMitAnlagenSeiten() hängt an eine fertige ZUGFeRD-Datei (PDF/A-3b)
//   Seiten an. Jede Anlage-Seite ist ein JPEG (sRGB, ohne Transparenz) —
//   so bleibt die Datei PDF/A-3b, egal wie die Original-Anlage aussieht
//   (Fotos, Scans, Formular-PDFs mit Transparenz oder fehlenden Schriften).
//   Die Rechnung (XML, Seiten 1–n) bleibt unverändert.
//
// Variante B — Anlagen im XML (EN 16931 BG-24 „Rechnungsbegründende
//   Unterlagen", BT-122 … BT-125): ciiMitAnlagen() fügt je Anlage ein
//   ram:AdditionalReferencedDocument (TypeCode 916) mit
//   ram:AttachmentBinaryObject (Base64, mimeCode, filename) ein — gültig
//   für reines XML (XRechnung/EN 16931) und für das XML im ZUGFeRD-PDF.

import { PDFDocument, rgb, type PDFFont } from 'pdf-lib';

// ---------------------------------------------------------------- Variante B

/** MIME-Codes, die EN 16931 für BT-125 zulässt (CEF-Codeliste MIME). */
export const BT125_MIME = [
  'application/pdf', 'image/png', 'image/jpeg', 'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.oasis.opendocument.spreadsheet',
] as const;
export type Bt125Mime = typeof BT125_MIME[number];

export interface XmlAnlage {
  /** BT-122 Kennung der Unterlage (Pflicht in BG-24), z.B. „PROT-T-2026-0001". */
  kennung: string;
  /** BT-123 Beschreibung, z.B. „Übergabeprotokoll Tour T-2026-0001". */
  beschreibung: string;
  /** BT-125-1 MIME-Code. */
  mime: Bt125Mime;
  /** BT-125-2 Dateiname — je Rechnung eindeutig. */
  dateiname: string;
  daten: Uint8Array;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function base64(daten: Uint8Array): string {
  let s = '';
  for (let i = 0; i < daten.length; i += 0x8000) s += String.fromCharCode(...daten.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Fügt die Anlagen als BG-24 in ein von erzeugeCii() erzeugtes CII-XML ein.
 * Position: letztes Element in ram:ApplicableHeaderTradeAgreement (Schema-
 * Reihenfolge: … BuyerTradeParty, …, AdditionalReferencedDocument, …,
 * SpecifiedProcuringProject — unser Generator erzeugt nichts dahinter).
 */
export function ciiMitAnlagen(xml: string, anlagen: XmlAnlage[]): string {
  if (anlagen.length === 0) return xml;
  const namen = new Set<string>();
  for (const a of anlagen) {
    if (!BT125_MIME.includes(a.mime)) throw new Error(`MIME-Code ${a.mime} ist für BT-125 nicht zulässig.`);
    // BR-DE-22: eindeutig, nicht case-sensitiv (inkl. Endung)
    const n = a.dateiname.toLowerCase();
    if (namen.has(n)) throw new Error(`Dateiname ${a.dateiname} doppelt (muss je Rechnung eindeutig sein, ohne Groß-/Kleinschreibung).`);
    namen.add(n);
    if (!a.kennung.trim()) throw new Error('BT-122 (Kennung der Unterlage) fehlt.');
  }
  const ende = '</ram:ApplicableHeaderTradeAgreement>';
  const pos = xml.indexOf(ende);
  if (pos < 0) throw new Error('ApplicableHeaderTradeAgreement nicht gefunden.');
  const einzug = /\n(\s*)<\/ram:ApplicableHeaderTradeAgreement>/.exec(xml)?.[1] ?? '';
  const innen = `${einzug}  `;
  const bloecke = anlagen.map((a) => [
    `${innen}<ram:AdditionalReferencedDocument>`,
    `${innen}  <ram:IssuerAssignedID>${esc(a.kennung)}</ram:IssuerAssignedID>`,
    `${innen}  <ram:TypeCode>916</ram:TypeCode>`,
    `${innen}  <ram:Name>${esc(a.beschreibung)}</ram:Name>`,
    `${innen}  <ram:AttachmentBinaryObject mimeCode="${esc(a.mime)}" filename="${esc(a.dateiname)}">${base64(a.daten)}</ram:AttachmentBinaryObject>`,
    `${innen}</ram:AdditionalReferencedDocument>`,
  ].join('\n')).join('\n');
  // vor dem schließenden Tag (inkl. dessen Einzug) einfügen
  const zeilenStart = xml.lastIndexOf('\n', pos) + 1;
  return `${xml.slice(0, zeilenStart)}${bloecke}\n${xml.slice(zeilenStart)}`;
}

/** Liest BG-24-Anlagen wieder aus einem CII-XML (für Tests/Gegenprobe). */
export function leseCiiAnlagen(xml: string): Array<{ kennung: string; mime: string; dateiname: string; bytes: number }> {
  const out: Array<{ kennung: string; mime: string; dateiname: string; bytes: number }> = [];
  for (const m of xml.matchAll(/<ram:AdditionalReferencedDocument>([\s\S]*?)<\/ram:AdditionalReferencedDocument>/g)) {
    const teil = m[1];
    const obj = /<ram:AttachmentBinaryObject mimeCode="([^"]+)" filename="([^"]+)">([^<]*)</.exec(teil);
    if (!obj) continue;
    out.push({
      kennung: /<ram:IssuerAssignedID>([^<]*)</.exec(teil)?.[1] ?? '',
      mime: obj[1], dateiname: obj[2], bytes: atob(obj[3]).length,
    });
  }
  return out;
}

// ---------------------------------------------------------------- Variante A

export interface AnlageSeite {
  /** JPEG (sRGB, baseline, ohne Alpha). */
  jpeg: Uint8Array;
  /** Kopfzeile, z.B. „Anlage 2 · Beleg Tankquittung (Tour T-2026-0001)". */
  titel: string;
}

/**
 * Hängt Anlage-Seiten an eine fertige ZUGFeRD-Datei an. Die Rechnungsseiten,
 * das eingebettete XML, XMP, OutputIntent und Dokument-ID bleiben unverändert
 * (Laden ohne Metadaten-Aktualisierung). Schrift für die Kopfzeile: dieselbe
 * eingebettete Liberation Sans wie die Rechnung (PDF/A: alle Schriften eingebettet).
 */
export async function zugferdMitAnlagenSeiten(
  zugferdPdf: Uint8Array,
  seiten: AnlageSeite[],
  opt: { schrift: Uint8Array; fontkit: unknown },
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(zugferdPdf, { updateMetadata: false });
  doc.registerFontkit(opt.fontkit as Parameters<PDFDocument['registerFontkit']>[0]);
  const font: PDFFont = await doc.embedFont(opt.schrift, { subset: true });
  const RAND = 28; const KOPF = 22;
  for (const [i, s] of seiten.entries()) {
    const bild = await doc.embedJpg(s.jpeg);
    const quer = bild.width > bild.height;
    const [w, h] = quer ? [841.89, 595.28] : [595.28, 841.89];
    const page = doc.addPage([w, h]);
    const titel = `${s.titel} — Seite ${i + 1} von ${seiten.length} der Anlagen`;
    let groesse = 9;
    while (groesse > 6 && font.widthOfTextAtSize(titel, groesse) > w - 2 * RAND) groesse -= 0.5;
    page.drawText(titel, { x: RAND, y: h - RAND - groesse, size: groesse, font, color: rgb(0.25, 0.25, 0.3) });
    const fw = w - 2 * RAND; const fh = h - 2 * RAND - KOPF;
    const scale = Math.min(fw / bild.width, fh / bild.height);
    const dw = bild.width * scale; const dh = bild.height * scale;
    page.drawImage(bild, { x: RAND + (fw - dw) / 2, y: RAND + (fh - dh), width: dw, height: dh });
  }
  return doc.save({ useObjectStreams: false });
}
