import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { berechneSummenProUst, type UstGroup } from '../../../lib/rechnungsformat';
import { sicheresPfadSegment } from '../../../lib/onedrivePaths';
import { FIRMENDATEN, firmaPlzOrt, firmaRegister, type Firmendaten } from '../../../lib/firmendaten';
import {
  LEISTUNGSDATUM_HINWEIS, LEISTUNGSDATUM_HINWEIS_LESEKOPIE, LESEKOPIE_HINWEIS, ZUGFERD_HINWEIS_PDF,
} from '../../../lib/erechnung/texte';
import { macheZugferd, type ZugferdSchriften } from '../../../lib/erechnung/zugferd';

// ============================================================
// Maja-Logistik Rechnungs-PDF
// Layout: A4 Hochformat, Navy-Header mit Logo + "Rechnung"-Titel,
// Empfänger links + Meta rechts, Positionstabelle mit Unterzeilen,
// USt-Block (1 oder mehrere Sätze), Fußzeile mit Bankdaten.
// ============================================================

// ----- Design-System (Maja Navy/Accent/Light) -----
const NAVY      = rgb(0x1B / 255, 0x3A / 255, 0x5C / 255);
const WHITE     = rgb(1, 1, 1);
export const INK = rgb(0.12, 0.16, 0.22);
const MUTED     = rgb(0.45, 0.50, 0.55);
const FAINT     = rgb(0.78, 0.81, 0.85);
const SEPARATOR = rgb(0.85, 0.87, 0.90);

// ----- Absender-Daten -----
// Kommen aus den Firmendaten (Einstellungen bzw. Snapshot am Beleg,
// src/lib/firmendaten.ts) über den Seiten-Kontext; ohne Angabe gelten
// die Vorgabewerte.
function absenderVon(ctx: PageCtx): Firmendaten {
  return ctx.absender ?? FIRMENDATEN;
}

// ----- Geometrie -----
export const A4_W = 595.28;
export const A4_H = 841.89;
export const MARGIN_X = 36;          // 12 mm
export const MARGIN_BOTTOM = 24;

export const HEADER_H = 56;
const FOOTER_H = 36;
const TBL_HEAD_H = 22;
const ROW_BASE_H = 18;        // pro Hauptzeile
const ROW_SUB_H  = 11;        // pro Unterzeile

// Spalten-Verteilung
const COL = {
  pos:     28,
  menge:   60,
  einzel:  80,
  gesamt:  90,
  ust:     46,
};
const TABLE_W = A4_W - 2 * MARGIN_X;
const COL_BEZ = TABLE_W - COL.pos - COL.menge - COL.einzel - COL.gesamt - COL.ust;

// Layout 2 (Migration 125): Netto UND Brutto je Position.
// Pos. · Bezeichnung · Menge · Einzelpreis (netto) · Netto · USt % · Brutto
const COL2 = { pos: 26, menge: 44, einzel: 66, netto: 72, ust: 38, brutto: 76 };
const COL2_BEZ = TABLE_W - COL2.pos - COL2.menge - COL2.einzel - COL2.netto - COL2.ust - COL2.brutto;
const ROW2_LINE_H = 12;
export const BRUTTO_HINWEIS = 'Brutto je Position zur Information; maßgeblich sind die Summen je Steuersatz.';

/** Brutto einer Position (Information) — Netto × (1 + Satz), auf Cent gerundet. */
export function positionsBrutto(netto: number, satz: number): number {
  return Math.round(Number(netto) * (1 + Number(satz) / 100) * 100 + Number.EPSILON) / 100;
}

/**
 * Hinweis nötig? Eine Abweichung zwischen Summe der Positions-Bruttos und
 * Gesamtbrutto ist nur möglich, wenn ein Steuersatz (> 0 %) mehr als eine
 * Position hat — bei genau einer Position je Satz ist sie ausgeschlossen.
 */
export function bruttoHinweisNoetig(positionen: Array<{ ust_satz: number | null }>, defaultUst: number): boolean {
  const n = new Map<number, number>();
  for (const p of positionen) {
    const satz = p.ust_satz != null ? Number(p.ust_satz) : defaultUst;
    if (satz > 0) n.set(satz, (n.get(satz) ?? 0) + 1);
  }
  return [...n.values()].some((x) => x > 1);
}

// ----- Eingabe-Datenmodelle -----
export interface RechnungPdfPosition {
  position_nr: number;
  bezeichnung: string;
  unterzeilen: string[];
  menge: number;
  einzelpreis: number;
  gesamtpreis: number;
  ust_satz: number | null;
  /** Leistungsdatum (YYYY-MM-DD) — nur in der E-Rechnungs-Lesekopie gedruckt. */
  leistungsdatum?: string | null;
}


export interface RechnungPdfInput {
  rechnungsnummer: string;
  datum: string;            // YYYY-MM-DD
  /**
   * Überschrift im Navy-Header und Label der Nummern-Zeile im Meta-Block.
   * Default "Rechnung" — Gutschriften setzen hier die konfigurierte
   * Dokumentbezeichnung ein. Layout, Logo, Kopf-/Fußzeile, Positions-
   * tabelle und Summenblock bleiben identisch.
   */
  dokumentTitel?: string;
  /** Optionale Bezugszeile, z.B. "Bezug: Rechnung Re-2026/12 vom 03.03.2026". */
  bezugszeile?: string | null;
  /** Optionaler Fließtext unter der Anrede, vor der Positionstabelle. */
  einleitungstext?: string | null;
  /** Optionaler Fließtext unter dem Summenblock, vor dem Gruß. */
  schlusstext?: string | null;
  /**
   * Layout 2 (Migration 125): je Position Netto UND Brutto (+ Hinweis, falls
   * Rundungsabweichungen möglich). Ohne: bisheriges Layout, unverändert.
   */
  bruttoJePosition?: boolean;
  /** Beschriftung der Gesamtbetrags-Zeile. Default "Brutto". */
  summenLabel?: string;
  anrede: string | null;
  kundennummer: string | null;
  sachbearbeiter: string | null;
  /** ggf. fällig-Datum (YYYY-MM-DD) — nur wenn berechenbar. */
  faelligAm: string | null;
  /** Adress-Snapshot vom Rechnungs-Datensatz. */
  empfaenger: {
    firma: string | null;
    ansprechpartner: string | null;
    strasse: string | null;
    plz_ort: string | null;
    land: string | null;
  };
  /** Auftraggeber-UID — wird im Summen-Block angezeigt, falls vorhanden. */
  kundenUid: string | null;
  /** Optional aus den Auftraggeber-Stammdaten — fließt in den
   *  Footer-Hinweis "Zahlungsziel: N Tage" ein. */
  zahlungszielTage: number | null;
  ustSatzDefault: number;
  positionen: RechnungPdfPosition[];
  /** Firmendaten des Absenders (Snapshot der Rechnung bzw. Einstellung). */
  absender?: Firmendaten;
  /**
   * Fußzeile mit allen Pflichtangaben (Inhaber, Rechtsform, Register,
   * Steuernummer) — für Belege mit Absender-Snapshot (ab Migration 116)
   * und Entwürfe. Ohne: bisheriges Layout.
   */
  pflichtangaben?: boolean;
  /**
   * PDF-Lesekopie einer E-Rechnung: zusätzlich die Angaben, die im XML
   * stehen (Referenz, Leistungszeitraum, Leistungsdatum je Position,
   * Ansprechpartner) und der Hinweis auf das maßgebliche XML.
   */
  lesekopie?: {
    kaeuferReferenz: string | null;
    leistungVon: string | null;
    leistungBis: string | null;
    kontaktName: string | null;
    bezug?: string | null;
  } | null;
  /**
   * ZUGFeRD/Factur-X: Das PDF wird als PDF/A-3b mit eingebetteter
   * factur-x.xml erzeugt (eingebettete Schrift Liberation Sans statt
   * Helvetica, sRGB-OutputIntent, XMP). Inhaltlich wie die Lesekopie —
   * `lesekopie` muss gesetzt sein. Ohne diese Angabe: normales PDF.
   */
  zugferd?: {
    xml: string;
    schriften: ZugferdSchriften;
    /** @pdf-lib/fontkit (dynamisch geladen, nur für ZUGFeRD nötig). */
    fontkit: unknown;
    /** Erstellzeitpunkt für Info/XMP (Standard: jetzt). */
    erstellt?: Date;
  } | null;
  /** Data-URL der hinterlegten Absender-Unterschrift (Migration 092);
   *  null/undefined = wie bisher nur die Lücke über der Absenderzeile. */
  absenderUnterschrift?: string | null;
  /** Data-URL des hinterlegten Firmenstempels (Migration 092). */
  absenderStempel?: string | null;
}

// ============================================================
// Helpers
// ============================================================

function formatDateDe(iso: string | null): string {
  if (!iso) return '-';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return `${m[3]}.${m[2]}.${m[1]}`;
}

function formatEur(n: number): string {
  const v = (Math.round(n * 100) / 100).toFixed(2).replace('.', ',');
  return v.replace(/\B(?=(\d{3})+(?=,))/g, '.') + ' €';
}

function formatEurPlain(n: number): string {
  const v = (Math.round(n * 100) / 100).toFixed(2).replace('.', ',');
  return v.replace(/\B(?=(\d{3})+(?=,))/g, '.');
}

function formatMenge(n: number): string {
  // Ganzzahl: "3". Dezimal: "2,5" oder "2,55" — trailing 0 wird
  // abgeschnitten, damit halbe/viertel Einheiten ohne unnötige
  // Nullen erscheinen.
  const rounded = Math.round(n * 100) / 100;
  if (Number.isInteger(rounded)) return String(rounded);
  let s = rounded.toFixed(2);
  if (s.endsWith('0')) s = s.slice(0, -1);
  return s.replace('.', ',');
}

function formatPercent(n: number): string {
  return String(Math.round(n * 100) / 100).replace('.', ',');
}

/**
 * WinAnsi-sicherer Text — die Standard-Schriften (Helvetica) decken
 * nur einen kleinen Unicode-Bereich ab. Sonderzeichen wie → werden
 * gemappt; alles außerhalb 0x20..0xFF ersetzen wir mit "?".
 */
export function winAnsi(s: string): string {
  return s
    .replace(/→/g, '->')
    .replace(/←/g, '<-')
    .replace(/[—–]/g, '-')
    .replace(/[“”„]/g, '"')
    .replace(/[‘’‚]/g, "'")
    .replace(/[•·]/g, '*')
    .replace(/…/g, '...')
    .replace(/[^\x20-\xFF]/g, '?');
}

export async function fetchLogoBytes(): Promise<Uint8Array | null> {
  try {
    const resp = await fetch('/Firmenlogo.png');
    if (!resp.ok) return null;
    return new Uint8Array(await resp.arrayBuffer());
  } catch { return null; }
}

export interface Fonts { regular: PDFFont; bold: PDFFont }

export interface PageCtx {
  page: PDFPage;
  fonts: Fonts;
  logo: PDFImage | null;
  /** pdf-lib-y-Cursor (Ursprung unten links). */
  y: number;
  absender?: Firmendaten;
  pflichtangaben?: boolean;
}

export function drawHeader(ctx: PageCtx, titel: string) {
  const { page, fonts, logo } = ctx;
  // Navy-Streifen
  page.drawRectangle({
    x: 0, y: A4_H - HEADER_H,
    width: A4_W, height: HEADER_H,
    color: NAVY,
  });
  // Logo links — proportional einpassen
  if (logo) {
    const targetH = 32;
    const ratio = logo.width / logo.height;
    const w = targetH * ratio;
    page.drawImage(logo, {
      x: MARGIN_X,
      y: A4_H - HEADER_H + (HEADER_H - targetH) / 2,
      width: w, height: targetH,
    });
  }
  // Titel rechts
  const title = winAnsi(titel);
  const size = 20;
  const tw = fonts.bold.widthOfTextAtSize(title, size);
  page.drawText(title, {
    x: A4_W - MARGIN_X - tw,
    y: A4_H - HEADER_H / 2 - size / 3,
    size, font: fonts.bold, color: WHITE,
  });
  ctx.y = A4_H - HEADER_H - 8;
}

/** Fußzeilen-Text (4 Zeilen) — bisheriges Layout bzw. mit Pflichtangaben. */
export function fusszeilen(f: Firmendaten, pflichtangaben: boolean): string[] {
  if (!pflichtangaben) {
    return [
      f.kurzname,
      `${f.strasse} ${firmaPlzOrt(f)}`,
      `Tel.:${f.telefon} ${f.email}`,
      `UID: ${f.ustId}  IBAN: ${f.iban}  BIC: ${f.bic}`,
    ];
  }
  const teile = (xs: Array<string | null | undefined>) => xs.filter((x) => x && x.trim()).join('  |  ');
  return [
    teile([f.name, f.inhaber ? `Inhaber: ${f.inhaber}` : null, f.rechtsform]),
    teile([f.strasse, firmaPlzOrt(f), `Tel.: ${f.telefon}`, f.email]),
    teile([f.ustId ? `USt-IdNr.: ${f.ustId}` : null, f.steuernummer ? `Steuernummer: ${f.steuernummer}` : null, firmaRegister(f)]),
    teile([f.bank, `IBAN: ${f.iban}`, f.bic ? `BIC: ${f.bic}` : null]),
  ];
}

export function drawFooter(ctx: PageCtx) {
  const { page, fonts } = ctx;
  const lines = fusszeilen(absenderVon(ctx), !!ctx.pflichtangaben);
  let y = MARGIN_BOTTOM - 2;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const text = winAnsi(lines[i]);
    const w = fonts.regular.widthOfTextAtSize(text, 7);
    page.drawText(text, {
      x: (A4_W - w) / 2, y, size: 7, font: fonts.regular, color: MUTED,
    });
    y += 9;
  }
}

export function drawAbsenderRechts(ctx: PageCtx) {
  // Absender-Block oben rechts in 8 pt Navy.
  const { page, fonts } = ctx;
  const a = absenderVon(ctx);
  const lines = [
    a.name,
    a.strasse,
    firmaPlzOrt(a),
    `Tel.:${a.telefon}`,
    a.email,
    `UID:${a.ustId}`,
  ];
  const size = 8;
  // Beginnt unmittelbar unter dem Navy-Header.
  let y = ctx.y;
  for (const raw of lines) {
    const text = winAnsi(raw);
    const w = fonts.regular.widthOfTextAtSize(text, size);
    page.drawText(text, {
      x: A4_W - MARGIN_X - w, y,
      size, font: fonts.regular, color: NAVY,
    });
    y -= size + 2;
  }
  ctx.y = y - 4;
}

export function drawAbsenderzeile(ctx: PageCtx) {
  // Sehr kleine Abs.-Zeile über dem Empfängerblock.
  const { page, fonts } = ctx;
  const a = absenderVon(ctx);
  const text = winAnsi(
    `Abs.: ${a.name} | ${a.strasse} | ${firmaPlzOrt(a)}`,
  );
  page.drawText(text, {
    x: MARGIN_X, y: ctx.y,
    size: 6.5, font: fonts.regular, color: MUTED,
  });
  // Dünne Unterlinie unter dem Abs.-Block
  page.drawLine({
    start: { x: MARGIN_X, y: ctx.y - 2 },
    end:   { x: MARGIN_X + 260, y: ctx.y - 2 },
    thickness: 0.3, color: FAINT,
  });
  ctx.y -= 14;
}

function drawEmpfaengerUndMeta(ctx: PageCtx, input: RechnungPdfInput) {
  const { page, fonts } = ctx;
  // --- Empfänger links ---
  const startY = ctx.y;
  const empfLines: string[] = [];
  const a = input.empfaenger;
  if (a.firma) empfLines.push(a.firma);
  if (a.ansprechpartner) empfLines.push(a.ansprechpartner);
  if (a.strasse) empfLines.push(a.strasse);
  if (a.plz_ort) empfLines.push(a.plz_ort);
  if (a.land) empfLines.push(a.land);
  let yL = startY;
  for (let i = 0; i < empfLines.length; i += 1) {
    page.drawText(winAnsi(empfLines[i]), {
      x: MARGIN_X, y: yL,
      size: i === 0 ? 11 : 10,
      font: i === 0 ? fonts.bold : fonts.regular,
      color: INK,
    });
    yL -= i === 0 ? 14 : 13;
  }

  // --- Meta rechts ---
  const metaLines: Array<[string, string]> = [];
  metaLines.push([`${input.dokumentTitel ?? 'Rechnung'}:`, input.rechnungsnummer]);
  metaLines.push(['Datum:', formatDateDe(input.datum)]);
  if (input.sachbearbeiter) metaLines.push(['Sachbearbeiter:', input.sachbearbeiter]);
  if (input.faelligAm) metaLines.push(['fällig am:', formatDateDe(input.faelligAm)]);
  if (input.kundennummer) metaLines.push(['Kundennummer:', input.kundennummer]);
  const lk = input.lesekopie;
  if (lk) {
    if (lk.kaeuferReferenz) metaLines.push(['Ihre Referenz:', lk.kaeuferReferenz]);
    if (lk.leistungVon || lk.leistungBis) {
      const von = formatDateDe(lk.leistungVon ?? lk.leistungBis);
      const bis = formatDateDe(lk.leistungBis ?? lk.leistungVon);
      metaLines.push(['Leistungszeitraum:', von === bis ? von : `${von} – ${bis}`]);
    }
    if (lk.kontaktName) metaLines.push(['Ansprechpartner:', lk.kontaktName]);
  }

  let yR = startY;
  for (const [label, value] of metaLines) {
    const labelText = winAnsi(label);
    const valueText = winAnsi(value);
    const valSize = 10;
    const lblSize = 9.5;
    const valW = fonts.bold.widthOfTextAtSize(valueText, valSize);
    page.drawText(valueText, {
      x: A4_W - MARGIN_X - valW, y: yR,
      size: valSize, font: fonts.bold, color: INK,
    });
    const lblW = fonts.regular.widthOfTextAtSize(labelText, lblSize);
    page.drawText(labelText, {
      x: A4_W - MARGIN_X - valW - 6 - lblW, y: yR,
      size: lblSize, font: fonts.regular, color: MUTED,
    });
    yR -= 14;
  }
  ctx.y = Math.min(yL, yR) - 10;
}

/**
 * Bricht einen Fließtext auf die Tabellenbreite um. Bestehende
 * Zeilenumbrüche bleiben erhalten; zu lange Zeilen werden an
 * Wortgrenzen getrennt.
 */
function wrapText(text: string, font: PDFFont, size: number, maxW: number): string[] {
  const out: string[] = [];
  for (const absatz of text.split(/\r?\n/)) {
    const woerter = absatz.split(/\s+/).filter(Boolean);
    if (woerter.length === 0) { out.push(''); continue; }
    let zeile = '';
    for (const wort of woerter) {
      const kandidat = zeile ? `${zeile} ${wort}` : wort;
      if (font.widthOfTextAtSize(winAnsi(kandidat), size) <= maxW) {
        zeile = kandidat;
      } else {
        if (zeile) out.push(zeile);
        zeile = wort;
      }
    }
    if (zeile) out.push(zeile);
  }
  return out;
}

/** Zeichnet einen umgebrochenen Fließtext ab dem aktuellen Cursor. */
export function drawFliesstext(ctx: PageCtx, text: string, size = 10) {
  const zeilen = wrapText(text, ctx.fonts.regular, size, TABLE_W);
  for (const zeile of zeilen) {
    if (zeile !== '') {
      ctx.page.drawText(winAnsi(zeile), {
        x: MARGIN_X, y: ctx.y, size, font: ctx.fonts.regular, color: INK,
      });
    }
    ctx.y -= size + 4;
  }
}

function drawTitelUndAnrede(ctx: PageCtx, input: RechnungPdfInput) {
  const { page, fonts } = ctx;
  // "Rechnungsnummer" als linker Titel-Unterzeile, fett+unterstrichen.
  const nrText = winAnsi(input.rechnungsnummer);
  const nrSize = 12;
  const nrW = fonts.bold.widthOfTextAtSize(nrText, nrSize);
  page.drawText(nrText, {
    x: MARGIN_X, y: ctx.y,
    size: nrSize, font: fonts.bold, color: NAVY,
  });
  page.drawLine({
    start: { x: MARGIN_X, y: ctx.y - 2 },
    end:   { x: MARGIN_X + nrW, y: ctx.y - 2 },
    thickness: 0.6, color: NAVY,
  });
  ctx.y -= 16;
  // Bezugszeile (Gutschrift → Rechnung). Bei Rechnungen nicht gesetzt,
  // dort bleibt der Abstand exakt wie bisher.
  if (input.bezugszeile && input.bezugszeile.trim()) {
    page.drawText(winAnsi(input.bezugszeile.trim()), {
      x: MARGIN_X, y: ctx.y,
      size: 9.5, font: fonts.regular, color: MUTED,
    });
    ctx.y -= 14;
  }
  ctx.y -= 6;
  if (input.anrede) {
    // Einzeilig und passend: genau wie bisher. Mit Zeilenumbruch oder zu
    // lang: umbrechen (vorher wurde „\n" zu „?" und langer Text lief aus der Seite).
    const einzeilig = !/[\r\n]/.test(input.anrede)
      && fonts.regular.widthOfTextAtSize(winAnsi(input.anrede), 10) <= TABLE_W;
    if (einzeilig) {
      page.drawText(winAnsi(input.anrede), {
        x: MARGIN_X, y: ctx.y,
        size: 10, font: fonts.regular, color: INK,
      });
      ctx.y -= 18;
    } else {
      drawFliesstext(ctx, input.anrede.trim());
      ctx.y -= 4;
    }
  }
  if (input.einleitungstext && input.einleitungstext.trim()) {
    drawFliesstext(ctx, input.einleitungstext.trim());
    ctx.y -= 6;
  }
}

function drawTableHeader2(ctx: PageCtx) {
  const { page, fonts, y } = ctx;
  page.drawRectangle({ x: MARGIN_X, y: y - TBL_HEAD_H, width: TABLE_W, height: TBL_HEAD_H, color: NAVY });
  const cellY = y - TBL_HEAD_H / 2 - 4;
  let x = MARGIN_X;
  page.drawText('Pos.', { x: x + (COL2.pos - fonts.bold.widthOfTextAtSize('Pos.', 9)) / 2, y: cellY, size: 9, font: fonts.bold, color: WHITE });
  x += COL2.pos;
  page.drawText('Bezeichnung', { x: x + 4, y: cellY, size: 9, font: fonts.bold, color: WHITE });
  x += COL2_BEZ;
  const rechts = (label: string, w: number, zweite?: string) => {
    if (zweite) {
      page.drawText(label, { x: x + w - 5 - fonts.bold.widthOfTextAtSize(label, 8), y: cellY + 4.5, size: 8, font: fonts.bold, color: WHITE });
      page.drawText(zweite, { x: x + w - 5 - fonts.regular.widthOfTextAtSize(zweite, 7.5), y: cellY - 4, size: 7.5, font: fonts.regular, color: WHITE });
    } else {
      page.drawText(label, { x: x + w - 5 - fonts.bold.widthOfTextAtSize(label, 9), y: cellY, size: 9, font: fonts.bold, color: WHITE });
    }
    x += w;
  };
  rechts('Menge', COL2.menge);
  rechts('Einzelpreis', COL2.einzel, 'netto');
  rechts('Netto', COL2.netto);
  rechts('USt %', COL2.ust);
  rechts('Brutto', COL2.brutto);
  ctx.y = y - TBL_HEAD_H;
}

function bezeichnungZeilen2(p: RechnungPdfPosition, font: PDFFont): string[] {
  const z = wrapText(p.bezeichnung, font, 10, COL2_BEZ - 8);
  return z.length ? z : [''];
}

function positionHeight2(p: RechnungPdfPosition, font: PDFFont): number {
  return ROW_BASE_H + (bezeichnungZeilen2(p, font).length - 1) * ROW2_LINE_H + p.unterzeilen.length * ROW_SUB_H;
}

function drawPosition2(ctx: PageCtx, p: RechnungPdfPosition, defaultUst: number) {
  const { page, fonts } = ctx;
  const totalH = positionHeight2(p, fonts.regular);
  const topY = ctx.y;
  const baseY = topY - 12;
  const posText = String(p.position_nr);
  page.drawText(posText, { x: MARGIN_X + (COL2.pos - fonts.regular.widthOfTextAtSize(posText, 9.5)) / 2, y: baseY, size: 9.5, font: fonts.regular, color: NAVY });
  const xBez = MARGIN_X + COL2.pos + 4;
  let zy = baseY;
  for (const z of bezeichnungZeilen2(p, fonts.regular)) {
    if (z) page.drawText(winAnsi(z), { x: xBez, y: zy, size: 10, font: fonts.regular, color: INK });
    zy -= ROW2_LINE_H;
  }
  let subY = zy + ROW2_LINE_H - ROW_SUB_H;
  for (const u of p.unterzeilen) {
    if (u !== '') {
      // Unterzeilen ebenfalls auf die Spaltenbreite begrenzt (kein Überlauf in die Beträge).
      let t = winAnsi(u);
      if (fonts.regular.widthOfTextAtSize(t, 8.5) > COL2_BEZ - 16) {
        while (t.length > 1 && fonts.regular.widthOfTextAtSize(`${t}...`, 8.5) > COL2_BEZ - 16) t = t.slice(0, -1);
        t = `${t}...`;
      }
      page.drawText(t, { x: xBez + 8, y: subY, size: 8.5, font: fonts.regular, color: MUTED });
    }
    subY -= ROW_SUB_H;
  }
  let xR = MARGIN_X + COL2.pos + COL2_BEZ;
  const rechts = (text: string, w: number, opts?: { color?: ReturnType<typeof rgb>; bold?: boolean; size?: number }) => {
    const sz = opts?.size ?? 9.5;
    const font = opts?.bold ? fonts.bold : fonts.regular;
    page.drawText(text, { x: xR + w - 5 - font.widthOfTextAtSize(text, sz), y: baseY, size: sz, font, color: opts?.color ?? INK });
    xR += w;
  };
  const eff = p.ust_satz != null ? Number(p.ust_satz) : defaultUst;
  const isOverride = p.ust_satz != null && Number(p.ust_satz) !== defaultUst;
  rechts(formatMenge(p.menge), COL2.menge);
  rechts(formatEurPlain(p.einzelpreis), COL2.einzel);
  rechts(formatEur(p.gesamtpreis), COL2.netto, { bold: true });
  rechts(`${formatPercent(eff)} %`, COL2.ust, { color: isOverride ? NAVY : MUTED, bold: isOverride, size: 9 });
  rechts(formatEur(positionsBrutto(p.gesamtpreis, eff)), COL2.brutto);
  const bottomY = topY - totalH;
  page.drawLine({ start: { x: MARGIN_X, y: bottomY }, end: { x: MARGIN_X + TABLE_W, y: bottomY }, thickness: 0.3, color: SEPARATOR });
  ctx.y = bottomY;
}

function drawTableHeader(ctx: PageCtx) {
  const { page, fonts, y } = ctx;
  page.drawRectangle({
    x: MARGIN_X, y: y - TBL_HEAD_H,
    width: TABLE_W, height: TBL_HEAD_H,
    color: NAVY,
  });
  const cellY = y - TBL_HEAD_H / 2 - 4;
  let x = MARGIN_X;
  // Pos.
  page.drawText('Pos.', {
    x: x + (COL.pos - fonts.bold.widthOfTextAtSize('Pos.', 9.5)) / 2,
    y: cellY, size: 9.5, font: fonts.bold, color: WHITE,
  });
  x += COL.pos;
  // Bezeichnung
  page.drawText('Bezeichnung', {
    x: x + 4, y: cellY, size: 9.5, font: fonts.bold, color: WHITE,
  });
  x += COL_BEZ;
  // Menge / Einzelpreis / Gesamtpreis / USt rechtsbündig
  const headRight = (label: string, w: number) => {
    const lw = fonts.bold.widthOfTextAtSize(label, 9.5);
    page.drawText(label, {
      x: x + w - 6 - lw, y: cellY, size: 9.5, font: fonts.bold, color: WHITE,
    });
    x += w;
  };
  headRight('Menge', COL.menge);
  headRight('Einzelpreis', COL.einzel);
  headRight('Gesamtpreis', COL.gesamt);
  headRight('USt', COL.ust);
  ctx.y = y - TBL_HEAD_H;
}

function positionHeight(p: RechnungPdfPosition): number {
  return ROW_BASE_H + p.unterzeilen.length * ROW_SUB_H;
}

function drawPosition(
  ctx: PageCtx,
  p: RechnungPdfPosition,
  defaultUst: number,
) {
  const { page, fonts } = ctx;
  const totalH = positionHeight(p);
  const topY = ctx.y;
  const baseY = topY - 12;

  // Pos-Nummer (zentriert, Navy)
  const posText = String(p.position_nr);
  const posW = fonts.regular.widthOfTextAtSize(posText, 9.5);
  page.drawText(posText, {
    x: MARGIN_X + (COL.pos - posW) / 2, y: baseY,
    size: 9.5, font: fonts.regular, color: NAVY,
  });

  // Bezeichnung links
  const xBez = MARGIN_X + COL.pos + 4;
  page.drawText(winAnsi(p.bezeichnung), {
    x: xBez, y: baseY, size: 10, font: fonts.regular, color: INK,
  });
  // Unterzeilen — eingerückt, kleiner, grauer
  let subY = baseY - ROW_SUB_H;
  for (const u of p.unterzeilen) {
    if (u !== '') {
      page.drawText(winAnsi(u), {
        x: xBez + 8, y: subY,
        size: 8.5, font: fonts.regular, color: MUTED,
      });
    }
    subY -= ROW_SUB_H;
  }

  // Rechte Spalten: Menge / Einzel / Gesamt / USt
  let xR = MARGIN_X + COL.pos + COL_BEZ;
  const drawRight = (text: string, w: number, opts?: { color?: ReturnType<typeof rgb>; bold?: boolean; size?: number }) => {
    const sz = opts?.size ?? 10;
    const font = opts?.bold ? fonts.bold : fonts.regular;
    const tw = font.widthOfTextAtSize(text, sz);
    page.drawText(text, {
      x: xR + w - 6 - tw, y: baseY, size: sz, font, color: opts?.color ?? INK,
    });
    xR += w;
  };
  drawRight(formatMenge(p.menge), COL.menge);
  drawRight(formatEurPlain(p.einzelpreis), COL.einzel);
  drawRight(formatEur(p.gesamtpreis), COL.gesamt, { bold: true });

  // USt-Anzeige: Standard-Satz grau, abweichender Satz fett-Accent.
  const eff = p.ust_satz != null ? Number(p.ust_satz) : defaultUst;
  const isOverride = p.ust_satz != null && Number(p.ust_satz) !== defaultUst;
  drawRight(`${formatPercent(eff)} %`, COL.ust, {
    color: isOverride ? NAVY : MUTED,
    bold: isOverride,
    size: 9,
  });

  // Untere Trennlinie
  const bottomY = topY - totalH;
  page.drawLine({
    start: { x: MARGIN_X,           y: bottomY },
    end:   { x: MARGIN_X + TABLE_W, y: bottomY },
    thickness: 0.3, color: SEPARATOR,
  });
  ctx.y = bottomY;
}

function drawSummenBlock(ctx: PageCtx, groups: UstGroup[], summen: { netto: number; ust: number; brutto: number }, input: RechnungPdfInput) {
  const { page, fonts } = ctx;
  // Dicke Trennlinie
  page.drawLine({
    start: { x: MARGIN_X,           y: ctx.y - 4 },
    end:   { x: MARGIN_X + TABLE_W, y: ctx.y - 4 },
    thickness: 1, color: NAVY,
  });
  ctx.y -= 14;

  // Links: Meta-Hinweise (UID, Leistungsdatum, Zahlungsziel)
  let leftY = ctx.y;
  const drawLeft = (label: string) => {
    page.drawText(winAnsi(label), {
      x: MARGIN_X, y: leftY,
      size: 8.5, font: fonts.regular, color: MUTED,
    });
    leftY -= 11;
  };
  if (input.kundenUid) drawLeft(`Ihre UID: ${input.kundenUid}`);
  drawLeft(input.lesekopie ? LEISTUNGSDATUM_HINWEIS_LESEKOPIE : LEISTUNGSDATUM_HINWEIS);
  if (input.zahlungszielTage != null) drawLeft(`Zahlungsziel: ${input.zahlungszielTage} Tage`);
  if (input.lesekopie) drawLeft(input.zugferd ? ZUGFERD_HINWEIS_PDF : LESEKOPIE_HINWEIS);

  // Rechts: Summen — pro USt-Satz eine Zeile bei multi-VAT, sonst eine.
  let rightY = ctx.y;
  const lineRight = (label: string, value: string, opts?: { bold?: boolean; underline?: boolean; size?: number }) => {
    const sz = opts?.size ?? 10;
    const fnt = opts?.bold ? fonts.bold : fonts.regular;
    const valueW = fnt.widthOfTextAtSize(value, sz);
    const xVal = A4_W - MARGIN_X - valueW;
    page.drawText(value, {
      x: xVal, y: rightY,
      size: sz, font: fnt, color: INK,
    });
    const lblW = fonts.regular.widthOfTextAtSize(label, sz);
    page.drawText(label, {
      x: xVal - 12 - lblW, y: rightY,
      size: sz, font: fonts.regular, color: opts?.bold ? NAVY : MUTED,
    });
    if (opts?.underline) {
      page.drawLine({
        start: { x: xVal, y: rightY - 2 },
        end:   { x: xVal + valueW, y: rightY - 2 },
        thickness: 0.7, color: NAVY,
      });
    }
    rightY -= sz + 4;
  };

  lineRight('Netto:', formatEur(summen.netto));
  if (groups.length <= 1) {
    const g = groups[0];
    if (g) lineRight(`${formatPercent(g.satz)}% USt.:`, formatEur(g.ust));
  } else {
    for (const g of groups) {
      lineRight(
        `${formatPercent(g.satz)}% USt. auf ${formatEurPlain(g.netto)}:`,
        formatEur(g.ust),
      );
    }
  }
  lineRight(
    `${input.summenLabel ?? 'Brutto'}:`,
    formatEur(summen.brutto),
    { bold: true, underline: true, size: 11 },
  );

  ctx.y = Math.min(leftY, rightY) - 6;
}

/**
 * Grußformel + Absenderzeile. Zwischen beiden lag schon immer eine
 * Lücke zum Unterschreiben von Hand — genau dort landen jetzt, sofern
 * hinterlegt und am Dokument angehakt, Unterschrift und Firmenstempel
 * (Migration 092). Ohne Bilder bleibt das Layout unverändert.
 */
async function drawAbschluss(
  ctx: PageCtx, doc: PDFDocument, schlusstext?: string | null,
  absender?: { unterschrift?: string | null; stempel?: string | null },
) {
  const { page, fonts } = ctx;
  if (schlusstext && schlusstext.trim()) {
    ctx.y -= 14;
    drawFliesstext(ctx, schlusstext.trim());
  }
  ctx.y -= 18;
  page.drawText(winAnsi('mit freundlichen Grüßen'), {
    x: MARGIN_X, y: ctx.y, size: 10, font: fonts.regular, color: INK,
  });

  const hatBild = !!(absender?.unterschrift || absender?.stempel);
  // Mit Bild deutlich mehr Luft: Unterschrift und Stempel brauchen die
  // Höhe zwischen Grußformel und Absenderzeile, ohne in eine von beiden
  // zu laufen.
  ctx.y -= hatBild ? 62 : 30;

  if (absender?.unterschrift) {
    await drawBildProportional(doc, page, absender.unterschrift, {
      x: MARGIN_X, unten: ctx.y + 12, maxB: 150, maxH: 36,
    });
  }
  if (absender?.stempel) {
    // Rechts daneben, leicht überlappend — wie auf einem Papierdokument.
    // x = 36 + 120 hält ihn rechts der Absenderzeile, sodass der Name
    // lesbar bleibt.
    await drawBildProportional(doc, page, absender.stempel, {
      x: MARGIN_X + 120, unten: ctx.y - 14, maxB: 70, maxH: 70,
    });
  }

  page.drawText(winAnsi('M.Janßen, Maja-Logistik'), {
    x: MARGIN_X, y: ctx.y, size: 10, font: fonts.regular, color: INK,
  });
  // Der Stempel darf unter die Namenszeile ragen.
  ctx.y -= absender?.stempel ? 26 : 14;
}

/**
 * Bettet eine Data-URL ein und zeichnet sie proportional skaliert in
 * den gegebenen Rahmen. Wird für Unterschrift und Firmenstempel des
 * Absenders benutzt (Migration 092) und deshalb hier geteilt, damit
 * Brief-, Rechnungs- und Gutschrifts-PDF dieselbe Skalierung verwenden.
 *
 * `unten` ist die Grundlinie, `x` die linke Kante. Vergrößert wird nie
 * (Skala max. 1). Ein nicht lesbares Bild wird stillschweigend
 * übersprungen — lieber ein Dokument ohne Unterschrift als gar keins.
 */
export async function drawBildProportional(
  doc: PDFDocument, page: PDFPage, dataUrl: string,
  opts: { x: number; unten: number; maxB: number; maxH: number },
): Promise<{ breite: number; hoehe: number } | null> {
  try {
    const base64 = dataUrl.split(',')[1] ?? '';
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bild: PDFImage = dataUrl.startsWith('data:image/png')
      ? await doc.embedPng(bytes)
      : await doc.embedJpg(bytes);
    const skala = Math.min(opts.maxB / bild.width, opts.maxH / bild.height, 1);
    const breite = bild.width * skala;
    const hoehe = bild.height * skala;
    page.drawImage(bild, { x: opts.x, y: opts.unten, width: breite, height: hoehe });
    return { breite, hoehe };
  } catch {
    return null;
  }
}

export function newPage(
  doc: PDFDocument, fonts: Fonts, logo: PDFImage | null, titel: string,
  opts?: { absender?: Firmendaten; pflichtangaben?: boolean },
): PageCtx {
  const page = doc.addPage([A4_W, A4_H]);
  const ctx: PageCtx = { page, fonts, logo, y: A4_H - HEADER_H - 8, absender: opts?.absender, pflichtangaben: opts?.pflichtangaben };
  drawHeader(ctx, titel);
  drawFooter(ctx);
  return ctx;
}

// ============================================================
// Öffentliche API
// ============================================================

export async function generateRechnungPdf(input: RechnungPdfInput): Promise<Blob> {
  const doc = await PDFDocument.create();
  let regular: PDFFont;
  let bold: PDFFont;
  if (input.zugferd) {
    // PDF/A verlangt eingebettete Schriften — Liberation Sans ist metrisch
    // kompatibel zu Helvetica, das Layout bleibt gleich.
    doc.registerFontkit(input.zugferd.fontkit as Parameters<PDFDocument['registerFontkit']>[0]);
    regular = await doc.embedFont(input.zugferd.schriften.regular, { subset: true });
    bold = await doc.embedFont(input.zugferd.schriften.bold, { subset: true });
  } else {
    regular = await doc.embedFont(StandardFonts.Helvetica);
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  }
  const fonts: Fonts = { regular, bold };

  const logoBytes = await fetchLogoBytes();
  let logo: PDFImage | null = null;
  if (logoBytes) {
    try { logo = await doc.embedPng(logoBytes); } catch { logo = null; }
  }

  const titel = input.dokumentTitel ?? 'Rechnung';
  const seite = { absender: input.absender, pflichtangaben: input.pflichtangaben };
  // Lesekopie: Leistungsdatum je Position als zusätzliche Unterzeile
  // (dasselbe Datum steht im XML je Position).
  const positionen: RechnungPdfPosition[] = input.lesekopie
    ? input.positionen.map((p) => (p.leistungsdatum
      ? { ...p, unterzeilen: [...p.unterzeilen, `Leistungsdatum: ${formatDateDe(p.leistungsdatum)}`] }
      : p))
    : input.positionen;

  // Seite 1 mit komplettem Kopf + Tabellen-Header + erste Positionen.
  let ctx = newPage(doc, fonts, logo, titel, seite);
  drawAbsenderRechts(ctx);
  // Nach dem Absender-Block den Cursor wieder nach oben links versetzen,
  // damit Empfänger + Meta auf gleicher Höhe stehen.
  ctx.y = A4_H - HEADER_H - 10 - 6 * 10 - 12;
  drawAbsenderzeile(ctx);
  drawEmpfaengerUndMeta(ctx, input);
  drawTitelUndAnrede(ctx, input);
  const brutto = !!input.bruttoJePosition;
  const kopfZeichnen = (c: PageCtx) => (brutto ? drawTableHeader2(c) : drawTableHeader(c));
  kopfZeichnen(ctx);

  // Positionen — bei Bedarf Seitenumbruch, Header auf jeder Folgeseite wiederholen.
  for (let i = 0; i < positionen.length; i += 1) {
    const p = positionen[i];
    const needed = brutto ? positionHeight2(p, fonts.regular) : positionHeight(p);
    // Auf der letzten Position reservieren wir zusätzlich Platz für den
    // Summen-Block (~ 90 pt) plus Abschluss (~ 60 pt).
    const tail = (i === positionen.length - 1) ? 150 : 0;
    if (ctx.y - needed - FOOTER_H - tail < MARGIN_BOTTOM) {
      ctx = newPage(doc, fonts, logo, titel, seite);
      kopfZeichnen(ctx);
    }
    if (brutto) drawPosition2(ctx, p, input.ustSatzDefault); else drawPosition(ctx, p, input.ustSatzDefault);
  }
  // Layout 2: Hinweis, wenn sich die gerundeten Positions-Bruttos von den
  // Summen je Steuersatz unterscheiden können.
  const bruttoHinweis = brutto && bruttoHinweisNoetig(input.positionen, input.ustSatzDefault);

  // Summen + Abschluss — bei knappem Platz neue Seite.
  const sum = berechneSummenProUst(
    input.positionen.map((p) => ({ gesamtpreis: p.gesamtpreis, ust_satz: p.ust_satz })),
    input.ustSatzDefault,
  );
  // Schlusstext braucht zusätzlichen Platz — grob über die Zeilenzahl
  // geschätzt, damit er nicht in die Fußzeile läuft.
  const schlussZeilen = input.schlusstext?.trim()
    ? wrapText(input.schlusstext.trim(), fonts.regular, 10, TABLE_W).length
    : 0;
  // Unterschrift/Stempel brauchen zusätzliche Höhe im Abschluss —
  // sonst rutschen sie in die Fußzeile.
  const absender = {
    unterschrift: input.absenderUnterschrift ?? null,
    stempel: input.absenderStempel ?? null,
  };
  const abschlussH = (absender.unterschrift || absender.stempel) ? 115 : 60;
  const summenH = 30 + Math.max(sum.groups.length, 1) * 16 + abschlussH + schlussZeilen * 14
    + (input.lesekopie ? 11 : 0);
  if (ctx.y - summenH - (bruttoHinweis ? 12 : 0) - FOOTER_H < MARGIN_BOTTOM) {
    ctx = newPage(doc, fonts, logo, titel, seite);
  }
  if (bruttoHinweis) {
    const t = winAnsi(BRUTTO_HINWEIS);
    ctx.page.drawText(t, { x: MARGIN_X + TABLE_W - fonts.regular.widthOfTextAtSize(t, 7.5), y: ctx.y - 9, size: 7.5, font: fonts.regular, color: MUTED });
    ctx.y -= 12;
  }
  drawSummenBlock(ctx, sum.groups, sum, input);
  await drawAbschluss(ctx, doc, input.schlusstext, absender);

  if (input.zugferd) {
    await macheZugferd(doc, input.zugferd.xml, {
      titel: `${titel} ${input.rechnungsnummer}`,
      autor: (input.absender ?? FIRMENDATEN).name,
      erstellt: input.zugferd.erstellt ?? new Date(),
    });
    const zBytes = await doc.save({ useObjectStreams: false });
    return new Blob([zBytes as unknown as ArrayBuffer], { type: 'application/pdf' });
  }
  const bytes = await doc.save();
  return new Blob([bytes as unknown as ArrayBuffer], { type: 'application/pdf' });
}

/**
 * Erzeugt einen sauberen Dateinamen aus der Rechnungsnummer ("Re-2026/349" → "Re-2026_349.pdf").
 * Mit Standort (Niederlassung, Migration 118): "Re-2026_349_Bremen.pdf" — beide Teile über die
 * zentrale Bereinigung. Ohne Niederlassungen unverändert.
 */
export function rechnungPdfFilename(rechnungsnummer: string, standort?: string | null): string {
  const safe = sicheresPfadSegment(rechnungsnummer, 'Rechnung');
  const teil = standort?.trim() ? `_${sicheresPfadSegment(standort.trim(), '')}` : '';
  return `${safe}${teil === '_' ? '' : teil}.pdf`;
}
