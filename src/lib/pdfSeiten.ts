// PDF-Seiten als Bilder rendern.
//
// Ursprünglich im Belege-Reiter (BelegeUploadTab) — jetzt geteilt, weil
// auch das nachträgliche Ergänzen von Belegen zu einem Eingang jede
// PDF-Seite als eigenen Beleg übernimmt.

import { ladePdfjs } from './pdfjs';

/** Render-Auflösung. 150 dpi ist der Kompromiss aus Lesbarkeit und Größe. */
export const PDF_RENDER_DPI = 150;

/**
 * Rendert jede Seite einer PDF als JPEG-Datei. Nutzt das global
 * konfigurierte pdfjs-dist (siehe src/lib/pdfjs.ts).
 *
 * `onProgress` wird VOR dem Rendern jeder Seite aufgerufen, damit der
 * Aufrufer „Seite x von y" anzeigen kann — bei vielen Seiten dauert das
 * spürbar.
 */
export async function pdfToJpegPages(
  file: File,
  onProgress?: (current: number, total: number) => void,
): Promise<File[]> {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await (await ladePdfjs()).getDocument({ data: arrayBuffer }).promise;
  const total = pdf.numPages;
  const out: File[] = [];
  const baseName = file.name.replace(/\.pdf$/i, '') || 'pdf';
  const scale = PDF_RENDER_DPI / 72;
  for (let i = 1; i <= total; i += 1) {
    onProgress?.(i, total);
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      page.cleanup();
      throw new Error('Canvas-Kontext nicht verfügbar');
    }
    await page.render({ canvasContext: ctx, viewport }).promise;
    const blob: Blob | null = await new Promise((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    );
    page.cleanup();
    if (!blob) throw new Error(`Seite ${i} konnte nicht gerendert werden`);
    out.push(new File([blob], `${baseName} - Seite ${i}.jpg`, { type: 'image/jpeg' }));
  }
  return out;
}

/**
 * Brennt ein Kennzeichen als Overlay in ein Bild.
 *
 * Bewusst FEST ins Bild statt als separate Zeichenanweisung: die
 * ergänzten Belege laufen später durch dieselbe dynamic_photos-Logik
 * wie die Fahrer-Belege, und die zeichnet ausschließlich das Bild. Ein
 * getrenntes Overlay würde dort schlicht verschwinden.
 *
 * Optik wie im Belege-PDF: schwarzer Text auf halbtransparentem weißem
 * Kasten, oben links.
 */
export async function brenneKennzeichenEin(
  datei: File,
  kennzeichen: string,
): Promise<File> {
  const text = kennzeichen.trim();
  if (!text) return datei;
  const bitmap = await createImageBitmap(datei);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return datei;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();

  const fontSize = Math.max(14, Math.round(canvas.width * 0.045));
  ctx.font = `bold ${fontSize}px sans-serif`;
  ctx.textBaseline = 'top';
  const padX = Math.round(fontSize * 0.45);
  const padY = Math.round(fontSize * 0.3);
  const breite = ctx.measureText(text).width + 2 * padX;
  const hoehe = fontSize + 2 * padY;
  const x = Math.round(canvas.width * 0.03);
  const y = Math.round(canvas.height * 0.03);

  ctx.fillStyle = 'rgba(255,255,255,0.78)';
  ctx.fillRect(x, y, breite, hoehe);
  ctx.fillStyle = '#000000';
  ctx.fillText(text, x + padX, y + padY);

  const blob: Blob | null = await new Promise((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.88),
  );
  if (!blob) return datei;
  return new File([blob], datei.name.replace(/\.[^.]+$/, '') + '.jpg', {
    type: 'image/jpeg',
  });
}

/**
 * Alle Seiten einer PDF als JPEG (weißer Grund, sRGB, ohne Transparenz) —
 * für PDF/A-taugliche Anlage-Seiten im ZUGFeRD-PDF (Prototyp 133: 200 dpi,
 * Qualität 0,85; Kleingedrucktes ab ~5,5 pt gut lesbar).
 */
export async function pdfSeitenJpeg(
  bytes: Uint8Array, opt: { dpi?: number; qualitaet?: number; onSeite?: (nr: number, von: number) => void } = {},
): Promise<Uint8Array[]> {
  const dpi = opt.dpi ?? 200; const q = opt.qualitaet ?? 0.85;
  const pdf = await (await ladePdfjs()).getDocument({ data: bytes.slice() }).promise;
  const out: Uint8Array[] = [];
  try {
    for (let i = 1; i <= pdf.numPages; i += 1) {
      opt.onSeite?.(i, pdf.numPages);
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: dpi / 72 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas-Kontext nicht verfügbar');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp, background: 'rgb(255,255,255)' }).promise;
      const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));
      page.cleanup(); canvas.width = 0; canvas.height = 0;
      if (!blob) throw new Error(`Seite ${i} konnte nicht gerendert werden`);
      out.push(new Uint8Array(await blob.arrayBuffer()));
    }
  } finally {
    await pdf.destroy();
  }
  return out;
}

/**
 * Foto/Scan für eine Anlage aufbereiten: JPEG ohne Transparenz, längste
 * Seite höchstens `maxSeite` px (Lesbarkeit von Kassenbons hat Vorrang —
 * daher 2000 px statt der 1200 px der Belege-Fotos).
 */
export async function bildFuerAnlage(bytes: Uint8Array, typ: string, maxSeite = 2000, q = 0.85): Promise<Uint8Array> {
  const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: typ }));
  const f = Math.min(1, maxSeite / Math.max(bmp.width, bmp.height));
  if (f === 1 && typ === 'image/jpeg' && bytes.length < 1_500_000) { bmp.close?.(); return bytes; }
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * f); c.height = Math.round(bmp.height * f);
  const x = c.getContext('2d');
  if (!x) throw new Error('Canvas-Kontext nicht verfügbar');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  const blob: Blob | null = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', q));
  if (!blob) throw new Error('Bild konnte nicht aufbereitet werden');
  return new Uint8Array(await blob.arrayBuffer());
}
