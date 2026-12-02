import { PDFDocument, PDFName, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { entferneFormularfelder } from '../../../lib/pdfFormularfelder';

export type Layout = 12 | 16;

/** Pro Beleg-Bild ein optionaler Kennzeichen-Overlay (Text + Position
 *  in Prozent relativ zum gezeichneten Bild, Top-Left-Ursprung). */
export interface BelegImage {
  blob: Blob;
  kennzeichen?: string | null;
  kennzeichenPosition?: { x: number; y: number } | null;
}

interface PdfOptions {
  /** Beleg-Bilder in Reihenfolge der PDF-Slots. */
  images: BelegImage[];
  /** 12 = 3×4-Raster, 16 = 4×4-Raster. */
  layout: Layout;
}

// A4 Hochformat in pt (pdf-lib default unit).
const A4_W = 595.28;
const A4_H = 841.89;
const MARGIN = 28.35; // 10 mm

const LAYOUTS: Record<Layout, { cols: number; rows: number }> = {
  12: { cols: 3, rows: 4 },
  16: { cols: 4, rows: 4 },
};

async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Erzeugt ein A4-PDF (Hochformat), das die übergebenen Bilder
 * in einem 3×4- (12) oder 4×4- (16) Raster anzeigt. Jedes Bild
 * wird aspect-fit in seine Zelle eingepasst, dünne hellgraue
 * Trennlinien zwischen den Zellen.
 */
export async function generateBelegePdf({ images, layout }: PdfOptions): Promise<Blob> {
  const { cols, rows } = LAYOUTS[layout];
  const perPage = cols * rows;
  const usableW = A4_W - 2 * MARGIN;
  const usableH = A4_H - 2 * MARGIN;
  const cellW = usableW / cols;
  const cellH = usableH / rows;
  const innerPad = 2; // pt — kleiner Abstand zwischen Bild und Zellenrand
  const grid = rgb(0.85, 0.85, 0.85);

  const doc = await PDFDocument.create();
  // Helvetica-Bold nur bei Bedarf einbetten — wenn KEIN Beleg ein
  // Kennzeichen trägt, sparen wir den Font im PDF.
  const needsFont = images.some((it) => (it.kennzeichen ?? '').trim() !== '');
  const helvetica = needsFont ? await doc.embedFont(StandardFonts.HelveticaBold) : null;
  const totalPages = Math.max(1, Math.ceil(images.length / perPage));

  for (let p = 0; p < totalPages; p++) {
    const page = doc.addPage([A4_W, A4_H]);

    // Raster-Linien zeichnen — über die volle Seite, auch in leeren Zellen.
    for (let c = 0; c <= cols; c++) {
      const x = MARGIN + c * cellW;
      page.drawLine({
        start: { x, y: MARGIN },
        end:   { x, y: MARGIN + usableH },
        thickness: 0.5,
        color: grid,
      });
    }
    for (let r = 0; r <= rows; r++) {
      const y = MARGIN + r * cellH;
      page.drawLine({
        start: { x: MARGIN, y },
        end:   { x: MARGIN + usableW, y },
        thickness: 0.5,
        color: grid,
      });
    }

    // Bilder einbetten und zentriert in ihre Zelle einpassen.
    const slice = images.slice(p * perPage, (p + 1) * perPage);
    for (let i = 0; i < slice.length; i++) {
      const item = slice[i];
      const bytes = await blobToBytes(item.blob);
      let embedded;
      // pdf-lib unterscheidet zwischen JPG und PNG — versuche JPG zuerst.
      try {
        embedded = await doc.embedJpg(bytes);
      } catch {
        embedded = await doc.embedPng(bytes);
      }
      const imgW = embedded.width;
      const imgH = embedded.height;

      const slot = i;
      const slotRow = Math.floor(slot / cols);          // 0 oben in unserer Lese-Reihenfolge
      const slotCol = slot % cols;
      const cellLeft = MARGIN + slotCol * cellW;
      // PDF y wächst nach oben — wir zeichnen aus Lese-Reihenfolge oben.
      const cellBottom = MARGIN + usableH - (slotRow + 1) * cellH;

      const innerW = cellW - 2 * innerPad;
      const innerH = cellH - 2 * innerPad;
      const scale = Math.min(innerW / imgW, innerH / imgH);
      const drawW = imgW * scale;
      const drawH = imgH * scale;
      const x = cellLeft + (cellW - drawW) / 2;
      const y = cellBottom + (cellH - drawH) / 2;

      page.drawImage(embedded, { x, y, width: drawW, height: drawH });

      // Kennzeichen-Overlay pro Beleg — Position in Prozent relativ zum
      // gezeichneten Bild (oben-links-Ursprung), Text in schwarz auf
      // halbtransparentem weißem Kasten. Belege ohne Kennzeichen
      // bekommen schlicht kein Overlay auf ihrer Seite/in ihrer Zelle.
      const overlayText = (item.kennzeichen ?? '').trim();
      if (overlayText && helvetica) {
        const overlayPos = item.kennzeichenPosition ?? { x: 4, y: 3 };
        const fontSize = Math.max(7, Math.min(16, drawW * 0.07));
        const padX = fontSize * 0.45;
        const padY = fontSize * 0.25;
        const textWidth = helvetica.widthOfTextAtSize(overlayText, fontSize);
        const textHeight = helvetica.heightAtSize(fontSize);
        const offsetX = (Math.max(0, Math.min(100, overlayPos.x)) / 100) * drawW;
        const offsetY = (Math.max(0, Math.min(100, overlayPos.y)) / 100) * drawH;
        // PDF-Koordinaten wachsen nach oben — Bild-Top entspricht y + drawH.
        const imageTop = y + drawH;
        const boxLeft = x + offsetX;
        const boxTop = imageTop - offsetY;
        const boxW = textWidth + 2 * padX;
        const boxH = textHeight + 2 * padY;
        page.drawRectangle({
          x: boxLeft,
          y: boxTop - boxH,
          width: boxW,
          height: boxH,
          color: rgb(1, 1, 1),
          opacity: 0.75,
          borderWidth: 0,
        });
        page.drawText(overlayText, {
          x: boxLeft + padX,
          y: boxTop - boxH + padY,
          size: fontSize,
          font: helvetica,
          color: rgb(0, 0, 0),
        });
      }
    }
  }

  const out = await doc.save();
  return new Blob([out as unknown as ArrayBuffer], { type: 'application/pdf' });
}

// ============================================================
// Variante „Einzeln" (für den Mail-Versand und die Anlagen-PDF):
// jeder Beleg auf einer eigenen Seite, so groß wie möglich, Seite im
// passenden Format (hoch/quer), nie über die Originalgröße hinaus
// vergrößert (1 Pixel = 1 pt). Schlichter Kopf (Titel + „Beleg x von n"),
// Kennzeichen je Beleg wie im Raster. PDF-Belege werden Seite für Seite
// als Vektor übernommen (kein Neuberechnen der Inhalte), Formularfelder
// vorher entfernt (flatten). Die Raster-Variante oben bleibt unverändert.
// ============================================================

export type EinzelBeleg =
  | { art: 'bild'; blob: Blob; kennzeichen?: string | null; name?: string }
  | { art: 'pdf'; bytes: Uint8Array; kennzeichen?: string | null; name?: string };

export interface EinzelOptionen {
  /** Kopfzeile links, z.B. „Belege T-2026-0302 — Hamburg, 09.11.2026". */
  titel: string;
  /** Nicht lesbares PDF (z.B. verschlüsselt) → als Bilder (Rückfall). */
  pdfAlsBilder?: (bytes: Uint8Array, name: string) => Promise<Blob[]>;
}

const KOPF_H = 22;          // pt
const EINZEL_RAND = 22.68;  // 8 mm

function kennzeichenOverlay(page: PDFPage, font: PDFFont, text: string, x: number, y: number, drawW: number, drawH: number) {
  const fontSize = Math.max(9, Math.min(16, drawW * 0.03));
  const padX = fontSize * 0.45;
  const padY = fontSize * 0.25;
  const boxW = font.widthOfTextAtSize(text, fontSize) + 2 * padX;
  const boxH = font.heightAtSize(fontSize) + 2 * padY;
  const boxLeft = x + 0.02 * drawW;
  const boxTop = y + drawH - 0.02 * drawH;
  page.drawRectangle({ x: boxLeft, y: boxTop - boxH, width: boxW, height: boxH, color: rgb(1, 1, 1), opacity: 0.8, borderWidth: 0 });
  page.drawText(text, { x: boxLeft + padX, y: boxTop - boxH + padY, size: fontSize, font, color: rgb(0, 0, 0) });
}

function einzelSeite(doc: PDFDocument, quer: boolean): { page: PDFPage; flaeche: { x: number; y: number; w: number; h: number } } {
  const [w, h] = quer ? [A4_H, A4_W] : [A4_W, A4_H];
  const page = doc.addPage([w, h]);
  return { page, flaeche: { x: EINZEL_RAND, y: EINZEL_RAND, w: w - 2 * EINZEL_RAND, h: h - 2 * EINZEL_RAND - KOPF_H } };
}

function kopf(page: PDFPage, font: PDFFont, fontBold: PDFFont, titel: string, nr: number, gesamt: number) {
  const { width, height } = page.getSize();
  const y = height - EINZEL_RAND - 12;
  const grau = rgb(0.35, 0.35, 0.35);
  const rechts = `Beleg ${nr} von ${gesamt}`;
  const rw = font.widthOfTextAtSize(rechts, 9);
  let t = titel;
  while (t.length > 4 && fontBold.widthOfTextAtSize(t, 9) > width - 2 * EINZEL_RAND - rw - 20) t = `${t.slice(0, -2)}…`;
  page.drawText(t, { x: EINZEL_RAND, y, size: 9, font: fontBold, color: grau });
  page.drawText(rechts, { x: width - EINZEL_RAND - rw, y, size: 9, font, color: grau });
  page.drawLine({ start: { x: EINZEL_RAND, y: y - 5 }, end: { x: width - EINZEL_RAND, y: y - 5 }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
}

/**
 * Hängt Belege im Einzelseiten-Layout an `doc` an. Liefert die Zahl der
 * erzeugten Seiten (mehrseitige PDF-Belege = mehrere Seiten).
 */
export async function belegeEinzelnAnhaengen(doc: PDFDocument, belege: EinzelBeleg[], opt: EinzelOptionen): Promise<number> {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  // Erst alles in Seiten-Bausteine zerlegen, damit „Beleg x von n" stimmt.
  type Baustein =
    | { typ: 'bild'; bytes: Uint8Array; kennzeichen: string }
    | { typ: 'seite'; quelle: PDFDocument; index: number; kennzeichen: string };
  const bausteine: Baustein[] = [];
  for (const b of belege) {
    const kz = (b.kennzeichen ?? '').trim();
    if (b.art === 'bild') { bausteine.push({ typ: 'bild', bytes: await blobToBytes(b.blob), kennzeichen: kz }); continue; }
    let quelle: PDFDocument | null = null;
    try {
      quelle = await PDFDocument.load(b.bytes, { ignoreEncryption: false });
      // Eingebettet wird nur der Seiteninhalt (Annotationen fallen weg). Damit
      // ausgefüllte Werte externer Belege nicht verschwinden, werden vorhandene
      // Formularfelder eingebrannt (flatten). getForm() nur bei vorhandener
      // AcroForm (legt sonst eine an); scheitert flatten, nur die Felder
      // entfernen wie bei den Protokollen (entferneFormularfelder).
      if (quelle.catalog.has(PDFName.of('AcroForm'))) {
        try { quelle.getForm().flatten(); } catch { entferneFormularfelder(quelle); }
      }
    } catch {
      quelle = null;
    }
    if (quelle) {
      for (let i = 0; i < quelle.getPageCount(); i++) bausteine.push({ typ: 'seite', quelle, index: i, kennzeichen: kz });
    } else if (opt.pdfAlsBilder) {
      for (const bild of await opt.pdfAlsBilder(b.bytes, b.name ?? 'beleg.pdf')) bausteine.push({ typ: 'bild', bytes: await blobToBytes(bild), kennzeichen: kz });
    } else {
      throw new Error(`PDF-Beleg „${b.name ?? 'ohne Namen'}" kann nicht gelesen werden.`);
    }
  }

  const gesamt = bausteine.length;
  for (const [n, bs] of bausteine.entries()) {
    if (bs.typ === 'bild') {
      let img;
      try { img = await doc.embedJpg(bs.bytes); } catch { img = await doc.embedPng(bs.bytes); }
      const quer = img.width > img.height;
      const { page, flaeche } = einzelSeite(doc, quer);
      kopf(page, font, fontBold, opt.titel, n + 1, gesamt);
      const s = Math.min(flaeche.w / img.width, flaeche.h / img.height, 1);
      const w = img.width * s; const h = img.height * s;
      const x = flaeche.x + (flaeche.w - w) / 2; const y = flaeche.y + (flaeche.h - h);   // oben bündig unter dem Kopf
      page.drawImage(img, { x, y, width: w, height: h });
      if (bs.kennzeichen) kennzeichenOverlay(page, fontBold, bs.kennzeichen, x, y, w, h);
    } else {
      const src = bs.quelle.getPage(bs.index);
      const [eingebettet] = await doc.embedPages([src]);
      const winkel = ((src.getRotation().angle % 360) + 360) % 360;
      const gedreht = winkel === 90 || winkel === 270;
      const bw = gedreht ? eingebettet.height : eingebettet.width;   // sichtbare Breite
      const bh = gedreht ? eingebettet.width : eingebettet.height;
      const quer = bw > bh;
      const { page, flaeche } = einzelSeite(doc, quer);
      kopf(page, font, fontBold, opt.titel, n + 1, gesamt);
      const s = Math.min(flaeche.w / bw, flaeche.h / bh, 1);
      const w = bw * s; const h = bh * s;
      const x = flaeche.x + (flaeche.w - w) / 2; const y = flaeche.y + (flaeche.h - h);
      // /Rotate der Quelle nachbilden (drawPage dreht um die linke untere Ecke).
      const ew = eingebettet.width * s; const eh = eingebettet.height * s;
      if (winkel === 90) page.drawPage(eingebettet, { x, y: y + h, width: ew, height: eh, rotate: degrees(-90) });
      else if (winkel === 180) page.drawPage(eingebettet, { x: x + w, y: y + h, width: ew, height: eh, rotate: degrees(180) });
      else if (winkel === 270) page.drawPage(eingebettet, { x: x + w, y, width: ew, height: eh, rotate: degrees(90) });
      else page.drawPage(eingebettet, { x, y, width: ew, height: eh });
      if (bs.kennzeichen) kennzeichenOverlay(page, fontBold, bs.kennzeichen, x, y, w, h);
    }
  }
  return gesamt;
}

/** Eigene Belege-PDF im Einzelseiten-Layout (Mail-Versand). */
export async function generateBelegePdfEinzeln(belege: EinzelBeleg[], opt: EinzelOptionen): Promise<Blob> {
  const doc = await PDFDocument.create();
  await belegeEinzelnAnhaengen(doc, belege, opt);
  const out = await doc.save();
  return new Blob([out as unknown as ArrayBuffer], { type: 'application/pdf' });
}

/** Schickt einen Blob als Download an den Browser. */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
