// Zusätze folgen dem Kennzeichen der Tour (Migration 121).
//
// Ein Zusatz ist einem Kennzeichen-Platz der Tour zugeordnet:
//   'hin'   — Kennzeichen Hin (bei AB das einzige)
//   'rueck' — Kennzeichen Rück (ABA/ABC)
//   'frei'  — bewusst anderes Kennzeichen (freier Text, nie angepasst)
//   null    — Bestand vor 121, noch nicht zugeordnet
// Den Text (tour_zusaetze.kennzeichen) hält die Datenbank synchron; alle
// Stellen, die ihn lesen, bleiben unverändert.

import { supabase } from './supabase';

export type KzSlot = 'hin' | 'rueck' | 'frei';

let schema: Promise<boolean> | null = null;
/** Ist Migration 121 eingespielt? (einmal je Sitzung geprüft) */
export function zusatzSlotVorhanden(): Promise<boolean> {
  if (!schema) {
    schema = (async () => {
      const { error } = await supabase.from('tour_zusaetze').select('kennzeichen_slot').limit(1);
      if (!error) return true;
      console.warn('[zusatzKennzeichen] Migration 121 nicht erkannt:', error.message);
      schema = null;
      return false;
    })();
  }
  return schema;
}

export function istZweiKennzeichen(tourenart: string | null | undefined): boolean {
  return tourenart === 'ABA' || tourenart === 'ABC';
}

/** Kennzeichen der Tour in diesem Platz (getrimmt, sonst null). */
export function kennzeichenImSlot(tourKz: string[] | null | undefined, slot: 'hin' | 'rueck'): string | null {
  const v = (tourKz ?? [])[slot === 'hin' ? 0 : 1];
  return v && v.trim() ? v.trim() : null;
}

/** Text, der für einen Zusatz gespeichert wird (die Datenbank setzt ihn bei Slot hin/rueck ohnehin selbst). */
export function kennzeichenFuerSlot(tourKz: string[] | null | undefined, slot: KzSlot, freierText?: string | null): string | null {
  if (slot === 'frei') return freierText && freierText.trim() ? freierText.trim() : null;
  return kennzeichenImSlot(tourKz, slot);
}

/** Rolle aus der Auslagen-Prüfung (einzig/hin/rueck) → Slot. */
export function slotAusRolle(rolle: string | null | undefined): 'hin' | 'rueck' {
  return rolle === 'rueck' ? 'rueck' : 'hin';
}

/**
 * Ergänzt Zusatz-Zeilen um den Slot — nur wenn Migration 121 da ist
 * (sonst würde die Datenbank die unbekannte Spalte ablehnen).
 */
export async function mitSlot<T extends object>(zeilen: Array<T & { kennzeichen_slot?: KzSlot | null }>): Promise<T[]> {
  if (await zusatzSlotVorhanden()) return zeilen;
  return zeilen.map(({ kennzeichen_slot: _weg, ...rest }) => { void _weg; return rest as T; });
}

/** Normalisiert für Vergleiche (Leerzeichen, Bindestriche, Groß/Klein) — wie kz_norm() in der Datenbank. */
export function kzNorm(s: string | null | undefined): string {
  return (s ?? '').replace(/[\s\-‐‑–—]+/g, '').toUpperCase();
}

export interface KennzeichenVorschau {
  anpassen: number;
  abgerechnet: number;
  ohne_slot: number;
  rechnungen_mit_belege_pdf: string[];
}

/** Was passiert mit den Zusätzen, wenn das Kennzeichen so gespeichert wird? (null ohne Migration 121) */
export async function kennzeichenVorschau(tourId: string, neu: string[]): Promise<KennzeichenVorschau | null> {
  if (!(await zusatzSlotVorhanden())) return null;
  const { data, error } = await supabase.rpc('tour_kennzeichen_vorschau', { p_tour_id: tourId, p_kennzeichen: neu });
  if (error) { console.warn('[zusatzKennzeichen] Vorschau fehlgeschlagen', error.message); return null; }
  const v = data as Partial<KennzeichenVorschau> | null;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  return {
    anpassen: Number(v.anpassen ?? 0), abgerechnet: Number(v.abgerechnet ?? 0), ohne_slot: Number(v.ohne_slot ?? 0),
    rechnungen_mit_belege_pdf: Array.isArray(v.rechnungen_mit_belege_pdf) ? v.rechnungen_mit_belege_pdf : [],
  };
}

/** Hinweistext nach dem Speichern eines geänderten Kennzeichens. */
export function kennzeichenHinweis(v: KennzeichenVorschau | null): string {
  if (!v) return '';
  const teile: string[] = [];
  if (v.anpassen > 0) teile.push(`${v.anpassen} ${v.anpassen === 1 ? 'Zusatz' : 'Zusätze'} auf das neue Kennzeichen angepasst.`);
  if (v.abgerechnet > 0) {
    teile.push(`${v.abgerechnet} ${v.abgerechnet === 1 ? 'Zusatz ist' : 'Zusätze sind'} bereits abgerechnet und ${v.abgerechnet === 1 ? 'wird' : 'werden'} nicht angepasst.`);
  }
  if (v.rechnungen_mit_belege_pdf.length > 0) {
    teile.push(`Kennzeichen geändert — Belege-PDF ggf. neu erzeugen (${v.rechnungen_mit_belege_pdf.join(', ')}).`);
  }
  return teile.join(' ');
}

/** Zusätze ohne Slot (Bestand) einem Platz zuordnen. */
export async function zusatzSlotSetzen(zusatzId: string, slot: KzSlot, freierText?: string | null): Promise<void> {
  const daten: { kennzeichen_slot: KzSlot; kennzeichen?: string | null } = { kennzeichen_slot: slot };
  if (slot === 'frei') daten.kennzeichen = freierText?.trim() || null;
  const { error } = await supabase.from('tour_zusaetze').update(daten).eq('id', zusatzId);
  if (error) throw new Error(error.message);
}
