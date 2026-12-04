// Einzel-PDFs eines Formulars neben der Gesamt-PDF (Migration 125).
//
// Ein Template besteht aus mehreren PDF-Vorlagen (z.B. Protokoll,
// Fahrzeugfotos, Belege). Im Zusammenführen-Modus entstand bisher nur die
// Gesamt-PDF; die Teile lagen kurz im Gerätespeicher und wurden verworfen.
// Für die Rechnung (Anlagen) braucht es aber das reine Protokoll und die
// Belege — ohne Fahrzeugfotos. Deshalb:
//   * jede PDF-Vorlage hat eine Teil-Art (protokoll | fotos | belege |
//     sonstiges): ausdrücklich im Template-Editor gesetzt oder erkannt
//   * bei jeder Erzeugung werden Protokoll- und Belege-Teile zusätzlich zur
//     Gesamt-PDF im selben Ordner abgelegt (…_Protokoll.pdf, …_Belege.pdf)
//   * am Formular steht in pdf_teile, welche Datei welcher Teil ist
//     (Pfad, Teil-Art, SHA-256, Größe) — die Rechnung greift NUR darüber zu
//     und nimmt nie ersatzweise die Gesamt-PDF mit Fotos.

import type { FieldMapping, FormSchema, TemplatePdf } from '../types/db';
import { belegFeldArt } from './bildFeldArt';
import { baseFieldId } from './fieldMapping';

export type PdfTeilArt = 'protokoll' | 'fotos' | 'belege' | 'sonstiges';

export const PDF_TEIL_ART_LABEL: Record<PdfTeilArt, string> = {
  protokoll: 'Protokoll', fotos: 'Fahrzeugfotos', belege: 'Belege', sonstiges: 'Sonstiges',
};

/** Teil-Arten, deren Datei zusätzlich zur Gesamt-PDF abgelegt wird. */
export const ABGELEGTE_TEIL_ARTEN: PdfTeilArt[] = ['protokoll', 'belege'];

export interface PdfTeilEintrag {
  teil: PdfTeilArt;
  /** Vorlagen-IDs, aus denen die Datei besteht (Reihenfolge der Vorlagen). */
  pdf_ids: string[];
  filename: string;
  onedrive_path: string;
  sha256: string;
  bytes: number;
  erzeugt_am: string;
}

const BILD_TYPEN = new Set(['photo', 'stamp', 'damage_diagram', 'dynamic_photos']);

/**
 * Teil-Art einer PDF-Vorlage. Reihenfolge:
 *   1. ausdrücklich gesetzt (TemplatePdf.teil_art)
 *   2. enthält ein Beleg-Bildfeld (Feld-ID/Label wie „Belege", „Quittung") → belege
 *   3. nur Bildfelder (Fotos, Stempel, Schadensskizze) → fotos
 *   4. sonst → protokoll
 */
export function pdfTeilArt(tplPdf: TemplatePdf, schema: FormSchema | null | undefined): PdfTeilArt {
  const gesetzt = (tplPdf as TemplatePdf & { teil_art?: PdfTeilArt | null }).teil_art;
  if (gesetzt) return gesetzt;
  return erkannteTeilArt(tplPdf.field_mapping ?? {}, schema);
}

export function erkannteTeilArt(mapping: FieldMapping, schema: FormSchema | null | undefined): PdfTeilArt {
  const felder = new Map<string, { type: string; label: string }>();
  for (const s of schema?.sections ?? []) for (const f of s.fields ?? []) felder.set(f.id, { type: f.type, label: f.label ?? f.id });
  const ids = Object.keys(mapping).map((k) => baseFieldId(k).split('.')[0]);
  if (ids.length === 0) return 'sonstiges';
  let bild = 0; let sonst = 0; let beleg = false;
  for (const id of ids) {
    const f = felder.get(id);
    const typ = f?.type ?? (mapping[id] as { type?: string } | undefined)?.type ?? '';
    if (BILD_TYPEN.has(typ)) {
      bild += 1;
      if (typ === 'dynamic_photos' && belegFeldArt(id, f?.label ?? id) === 'beleg') beleg = true;
    } else {
      sonst += 1;
    }
  }
  if (beleg) return 'belege';
  if (sonst === 0 && bild > 0) return 'fotos';
  return 'protokoll';
}

/** Dateiname eines abgelegten Teils neben der Gesamt-PDF: <Gesamt-Name>_Protokoll.pdf */
export function teilDateiname(gesamtDateiname: string, teil: PdfTeilArt): string {
  const basis = gesamtDateiname.replace(/\.pdf$/i, '');
  const suffix = teil === 'protokoll' ? 'Protokoll' : teil === 'belege' ? 'Belege' : teil === 'fotos' ? 'Fotos' : 'Teil';
  return `${basis}_${suffix}.pdf`;
}

export function parsePdfTeile(v: unknown): PdfTeilEintrag[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is PdfTeilEintrag => !!x && typeof x === 'object'
    && typeof (x as PdfTeilEintrag).onedrive_path === 'string' && typeof (x as PdfTeilEintrag).teil === 'string');
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
