// Formular „ohne Tour erledigt" (Migration 127).
//
// Manche Formulare gehören zu keiner Tour (Tests, Sonderfälle). Die
// Markierung nimmt sie aus der Ansicht „nicht verknüpft" und aus dem
// Eingänge-Zähler — ohne Schein-Tour, ohne Änderung an PDFs, Dateien oder
// Mails. Rückgängig jederzeit; beim späteren Verknüpfen entfernt die
// Datenbank die Markierung selbst (mit Protokoll). Nur Admin (RLS/RPC).

import { supabase } from './supabase';
import { tabelleFehlt } from './rechnungAnlagen';

export interface OhneTourInfo {
  formular_id: string;
  notiz: string | null;
  gesetzt_am: string;
  gesetzt_von_name: string | null;
}

export interface OhneTourEintrag {
  id: string;
  aktion: 'erledigt' | 'entfernt' | 'verknuepft';
  notiz: string | null;
  tour_id: string | null;
  wer_name: string | null;
  wann: string;
}

/** Markierungen der übergebenen Formulare. verfuegbar=false: Migration 127 fehlt. */
export async function ladeOhneTour(ids: string[]): Promise<{ verfuegbar: boolean; map: Map<string, OhneTourInfo> }> {
  const map = new Map<string, OhneTourInfo>();
  if (ids.length === 0) {
    const { error } = await supabase.from('formular_ohne_tour').select('formular_id').limit(1);
    if (error) { if (tabelleFehlt(error)) return { verfuegbar: false, map }; throw new Error(error.message); }
    return { verfuegbar: true, map };
  }
  const { data, error } = await supabase.from('formular_ohne_tour')
    .select('formular_id, notiz, gesetzt_am, gesetzt_von_name').in('formular_id', ids);
  if (error) {
    if (tabelleFehlt(error)) return { verfuegbar: false, map };
    throw new Error(`Markierungen „ohne Tour" nicht ladbar: ${error.message}`);
  }
  for (const r of (data ?? []) as OhneTourInfo[]) map.set(r.formular_id, r);
  return { verfuegbar: true, map };
}

/** Markieren (nur eingereichte, nicht verknüpfte). Liefert die Anzahl tatsächlich markierter. */
export async function ohneTourSetzen(ids: string[], notiz: string | null): Promise<number> {
  const { data, error } = await supabase.rpc('formular_ohne_tour_setzen', { p_ids: ids, p_notiz: notiz?.trim() || null });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

export async function ohneTourEntfernen(id: string): Promise<void> {
  const { error } = await supabase.rpc('formular_ohne_tour_entfernen', { p_id: id });
  if (error) throw new Error(error.message);
}

export async function ladeOhneTourProtokoll(id: string): Promise<OhneTourEintrag[]> {
  const { data, error } = await supabase.from('formular_ohne_tour_protokoll')
    .select('id, aktion, notiz, tour_id, wer_name, wann').eq('formular_id', id).order('wann', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as OhneTourEintrag[];
}

export const OHNE_TOUR_AKTION: Record<OhneTourEintrag['aktion'], string> = {
  erledigt: 'Ohne Tour erledigt',
  entfernt: 'Markierung entfernt',
  verknuepft: 'Mit Tour verknüpft — Markierung automatisch entfernt',
};

/** Suche in Eingänge: alle sichtbaren Angaben einer Zeile als ein Text. */
export function suchText(teile: Array<string | null | undefined>): string {
  return teile.filter(Boolean).join(' ').toLowerCase();
}
