// Unterschriftsfelder: normale Unterschrift oder „Unterschrift verweigert".
//
// Wert eines Unterschriftsfelds in ausgefuellte_formulare.daten:
//   * Unterschrift:  PNG-Data-URL (wie bisher)
//   * verweigert:    { verweigert: true, zeitpunkt, anmerkung?, bild }
//                    bild = Stempel als PNG-Data-URL mit transparentem
//                    Hintergrund — das PDF zeichnet ihn über denselben Weg
//                    wie eine Unterschrift (Mapping, Position, Skalierung).
// Ein verweigertes Feld gilt als ausgefüllt (Pflichtfeld erfüllt).

export interface VerweigertWert {
  verweigert: true;
  /** ISO-Zeitpunkt der Markierung. */
  zeitpunkt: string;
  /** Optional, z.B. wer verweigert hat. */
  anmerkung?: string | null;
  /** Stempel-Bild (PNG-Data-URL, transparent). */
  bild: string;
}

export function istVerweigert(v: unknown): v is VerweigertWert {
  return !!v && typeof v === 'object' && (v as { verweigert?: unknown }).verweigert === true;
}

/** Bild für Anzeige und PDF: die Unterschrift bzw. der Stempel. */
export function unterschriftBild(v: unknown): string | null {
  if (typeof v === 'string') return v.startsWith('data:image') ? v : null;
  if (istVerweigert(v) && typeof v.bild === 'string' && v.bild.startsWith('data:image')) return v.bild;
  return null;
}

/** Datum + Uhrzeit wie im Stempel (Europe/Berlin). */
export function stempelZeit(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' })}, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' })} Uhr`;
}

/** Stempelfarbe: dunkelrot — kräftig genug für Schwarz-Weiß-Druck. */
export const STEMPEL_FARBE = '#8B1A1A';
export const STEMPEL_TEXT = 'Unterschrift verweigert';

/**
 * Zeichnet den Stempel: Rahmen, „Unterschrift verweigert", darunter klein
 * Datum/Uhrzeit (und die Anmerkung), leicht gedreht, transparenter
 * Hintergrund. Seitenverhältnis 3 : 1 wie ein typisches Unterschriftsfeld.
 */
export function erzeugeStempel(args: { zeitpunkt: string; anmerkung?: string | null }): string {
  const W = 720; const H = 240;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas nicht verfügbar');
  ctx.clearRect(0, 0, W, H);
  ctx.translate(W / 2, H / 2);
  ctx.rotate((-4 * Math.PI) / 180);
  const bw = W * 0.86; const bh = H * 0.74;
  ctx.strokeStyle = STEMPEL_FARBE; ctx.fillStyle = STEMPEL_FARBE;
  ctx.lineWidth = 7;
  rundesRechteck(ctx, -bw / 2, -bh / 2, bw, bh, 14); ctx.stroke();
  ctx.lineWidth = 2.5;
  rundesRechteck(ctx, -bw / 2 + 10, -bh / 2 + 10, bw - 20, bh - 20, 9); ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const anm = (args.anmerkung ?? '').trim();
  const titelY = anm ? -bh * 0.2 : -bh * 0.12;
  ctx.font = `bold ${passendeGroesse(ctx, STEMPEL_TEXT.toUpperCase(), bw - 60, 56, 'bold')}px Arial, Helvetica, sans-serif`;
  ctx.fillText(STEMPEL_TEXT.toUpperCase(), 0, titelY);
  ctx.font = '28px Arial, Helvetica, sans-serif';
  ctx.fillText(stempelZeit(args.zeitpunkt), 0, titelY + 52);
  if (anm) {
    const text = anm.length > 60 ? `${anm.slice(0, 59)}…` : anm;
    ctx.font = `italic ${passendeGroesse(ctx, text, bw - 60, 24, 'italic')}px Arial, Helvetica, sans-serif`;
    ctx.fillText(text, 0, titelY + 88);
  }
  return canvas.toDataURL('image/png');
}

function passendeGroesse(ctx: CanvasRenderingContext2D, text: string, max: number, start: number, stil: string): number {
  let g = start;
  for (; g > 12; g -= 2) {
    ctx.font = `${stil} ${g}px Arial, Helvetica, sans-serif`;
    if (ctx.measureText(text).width <= max) break;
  }
  return g;
}

function rundesRechteck(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function verweigertWert(anmerkung: string | null, jetzt = new Date()): VerweigertWert {
  const zeitpunkt = jetzt.toISOString();
  const a = anmerkung?.trim() || null;
  return { verweigert: true, zeitpunkt, anmerkung: a, bild: erzeugeStempel({ zeitpunkt, anmerkung: a }) };
}

/** Unterschriftsfelder eines Formulars, deren Unterschrift verweigert wurde (für Badges). */
export function verweigerteUnterschriften(
  schema: { sections?: Array<{ fields?: Array<{ id: string; type: string; label?: string }> }> } | null | undefined,
  daten: Record<string, unknown> | null | undefined,
): Array<{ id: string; label: string; wert: VerweigertWert }> {
  if (!daten) return [];
  const out: Array<{ id: string; label: string; wert: VerweigertWert }> = [];
  for (const s of schema?.sections ?? []) {
    for (const f of s.fields ?? []) {
      if (f.type !== 'signature') continue;
      const w = daten[f.id];
      if (istVerweigert(w)) out.push({ id: f.id, label: f.label ?? f.id, wert: w });
    }
  }
  return out;
}
