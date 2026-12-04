// Anlagen-PDF zur Rechnung — Zusammenbau (ohne Netz, testbar).
//
// Reihenfolge: je Tour in Positionsreihenfolge erst die Protokoll-PDF(s),
// dann die Belege (ein Beleg je Seite, wie beim Mail-Versand), dann
// weitere Dokumente. Vorne ein Deckblatt mit Inhaltsverzeichnis, dazu
// Lesezeichen je Dokument.
//
// PDF-Seiten werden unverändert übernommen (copyPages, kein Neurendern).
// Formularfelder werden entfernt (entferneFormularfelder — wie bei den
// Protokollen; die App zeichnet Werte direkt auf die Seite). Bilder
// bekommen eine eigene Seite (Layout „Einzeln").

import { PDFDocument, PDFHexString, PDFName, PDFNumber, StandardFonts, rgb, type PDFDict, type PDFFont, type PDFRef } from 'pdf-lib';
import { entferneFormularfelder } from './pdfFormularfelder';
import { belegeEinzelnAnhaengen } from '../pages/admin/belege/belegPdf';

export type AnlagenArt = 'protokoll' | 'belege' | 'weitere';

export const ART_LABEL: Record<AnlagenArt, string> = {
  protokoll: 'Protokoll', belege: 'Belege', weitere: 'Dokument',
};

export interface AnlagenTeil {
  tourNr: string;
  art: AnlagenArt;
  name: string;
  bytes: Uint8Array;
  contentType: string;
  /**
   * Nur Belege: Kennzeichen je Beleg (Einzelseiten-Layout wie beim Mail-
   * Versand, Prompt 131). Gesetzt → Kopf + Kennzeichen auf jeder Seite,
   * auch bei PDF-Belegen.
   */
  kennzeichen?: string | null;
}

export interface AnlagenErgebnis {
  bytes: Uint8Array;
  seiten: number;
  /** Seitenzahl je Teil (gleiche Reihenfolge wie die Eingabe). */
  seitenJeTeil: number[];
}

/** Text auf die Zeichen der Standardschrift beschränken (sonst wirft pdf-lib, z.B. bei „→" in Dateinamen). */
export function winAnsi(text: string, font: PDFFont): string {
  const erlaubt = new Set(font.getCharacterSet());
  return [...text.replace(/[\r\n\t]+/g, ' ')].map((c) => (erlaubt.has(c.codePointAt(0)!) ? c : '?')).join('');
}

export class AnlagenTeilFehler extends Error {
  index: number;
  constructor(index: number, message: string) {
    super(message);
    this.index = index;
  }
}

function istPdf(t: AnlagenTeil): boolean {
  return t.contentType === 'application/pdf' || /\.pdf$/i.test(t.name);
}

export async function bauAnlagenPdf(teile: AnlagenTeil[], opt: { titel: string; untertitel?: string; deckblatt?: boolean }): Promise<AnlagenErgebnis> {
  const doc = await PDFDocument.create();
  doc.setTitle(opt.titel);
  doc.setCreator('Maja-Logistik Fahrerportal');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mitDeckblatt = opt.deckblatt !== false;
  if (mitDeckblatt) doc.addPage([595.28, 841.89]);

  const startSeite: number[] = [];
  const seitenJeTeil: number[] = [];
  for (let i = 0; i < teile.length; i++) {
    const t = teile[i];
    startSeite.push(doc.getPageCount());
    const vorher = doc.getPageCount();
    if (t.art === 'belege' && t.kennzeichen !== undefined) {
      try {
        await belegeEinzelnAnhaengen(doc, [istPdf(t)
          ? { art: 'pdf', bytes: t.bytes, kennzeichen: t.kennzeichen, name: t.name }
          : { art: 'bild', blob: new Blob([t.bytes as BlobPart], { type: t.contentType }), kennzeichen: t.kennzeichen, name: t.name }], {
          titel: winAnsi(`Belege · Tour ${t.tourNr}`, font),
        });
      } catch (e) {
        throw new AnlagenTeilFehler(i, `${t.name}: Beleg nicht lesbar (${e instanceof Error ? e.message : e})`);
      }
    } else if (istPdf(t)) {
      let quelle: PDFDocument;
      try {
        quelle = await PDFDocument.load(t.bytes, { updateMetadata: false });
      } catch (e) {
        throw new AnlagenTeilFehler(i, `${t.name}: PDF nicht lesbar (${e instanceof Error ? e.message : e})`);
      }
      entferneFormularfelder(quelle);
      const seiten = await doc.copyPages(quelle, quelle.getPageIndices());
      for (const s of seiten) doc.addPage(s);
    } else if (t.contentType.startsWith('image/')) {
      try {
        await belegeEinzelnAnhaengen(doc, [{ art: 'bild', blob: new Blob([t.bytes as BlobPart], { type: t.contentType }), name: t.name }], {
          titel: winAnsi(`${ART_LABEL[t.art]} · Tour ${t.tourNr}`, font),
        });
      } catch (e) {
        throw new AnlagenTeilFehler(i, `${t.name}: Bild nicht lesbar (${e instanceof Error ? e.message : e})`);
      }
    } else {
      throw new AnlagenTeilFehler(i, `${t.name}: Dateityp ${t.contentType || 'unbekannt'} wird nicht unterstützt`);
    }
    seitenJeTeil.push(doc.getPageCount() - vorher);
  }

  if (mitDeckblatt) {
    const p = doc.getPage(0);
    const { height } = p.getSize();
    let y = height - 70;
    p.drawText(winAnsi(opt.titel, fontBold), { x: 56, y, size: 18, font: fontBold, color: rgb(0.1, 0.16, 0.3) });
    y -= 22;
    if (opt.untertitel) { p.drawText(winAnsi(opt.untertitel, font), { x: 56, y, size: 10, font, color: rgb(0.35, 0.35, 0.4) }); y -= 18; }
    y -= 14;
    p.drawText('Inhalt', { x: 56, y, size: 11, font: fontBold }); y -= 18;
    for (let i = 0; i < teile.length; i++) {
      if (y < 60) break;
      const t = teile[i];
      const links = winAnsi(`Tour ${t.tourNr} · ${ART_LABEL[t.art]} · ${t.name}`.slice(0, 95), font);
      p.drawText(links, { x: 56, y, size: 9, font });
      const s = `S. ${startSeite[i] + 1}`;
      p.drawText(s, { x: 539 - font.widthOfTextAtSize(s, 9), y, size: 9, font });
      y -= 14;
    }
    if (teile.length === 0) p.drawText('Keine Dokumente.', { x: 56, y, size: 9, font });
  }

  lesezeichen(doc, [
    ...(mitDeckblatt ? [{ titel: 'Deckblatt', seite: 0 }] : []),
    ...teile.map((t, i) => ({ titel: `Tour ${t.tourNr} — ${ART_LABEL[t.art]}: ${t.name}`, seite: startSeite[i] })),
  ].filter((l) => l.seite < doc.getPageCount()));

  const bytes = await doc.save();
  return { bytes, seiten: doc.getPageCount(), seitenJeTeil };
}

/** Einfache, flache Lesezeichen-Liste (je Dokument ein Eintrag). */
function lesezeichen(doc: PDFDocument, eintraege: Array<{ titel: string; seite: number }>) {
  if (eintraege.length === 0) return;
  const ctx = doc.context;
  const outlinesRef = ctx.nextRef();
  const refs = eintraege.map(() => ctx.nextRef());
  eintraege.forEach((e, i) => {
    const dict: PDFDict = ctx.obj({}) as PDFDict;
    // UTF-16 (Hex), damit Umlaute und Gedankenstriche richtig erscheinen.
    dict.set(PDFName.of('Title'), PDFHexString.fromText(e.titel));
    dict.set(PDFName.of('Parent'), outlinesRef);
    dict.set(PDFName.of('Dest'), ctx.obj([doc.getPage(e.seite).ref, PDFName.of('Fit')]));
    if (i > 0) dict.set(PDFName.of('Prev'), refs[i - 1]);
    if (i < refs.length - 1) dict.set(PDFName.of('Next'), refs[i + 1]);
    ctx.assign(refs[i], dict);
  });
  const outlines = ctx.obj({}) as PDFDict;
  outlines.set(PDFName.of('Type'), PDFName.of('Outlines'));
  outlines.set(PDFName.of('First'), refs[0] as PDFRef);
  outlines.set(PDFName.of('Last'), refs[refs.length - 1] as PDFRef);
  outlines.set(PDFName.of('Count'), PDFNumber.of(refs.length));
  ctx.assign(outlinesRef, outlines);
  doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
  doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Dateiname der Anlagen-PDF: Anlagen_<Rechnungs-PDF-Name>, ab Version 2 mit _vN. */
export function anlagenDateiname(rechnungPdfName: string, version: number): string {
  const basis = `Anlagen_${rechnungPdfName.replace(/\.pdf$/i, '')}`;
  return version <= 1 ? `${basis}.pdf` : `${basis}_v${version}.pdf`;
}

export function mbText(bytes: number): string {
  if (bytes < 1_048_576) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1_048_576).toFixed(1).replace('.', ',')} MB`;
}
