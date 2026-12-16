// Leerfahrt reaktivieren (Migration 130, nur Admin): neue Tour mit Bezug
// zur Leerfahrt. Die Leerfahrt bleibt unverändert; den Bezug liefern
// touren.reaktiviert_von_id und der Nachweis tour_reaktivierungen.
// Fehlt die Migration, ist alles wie bisher (keine Aktion, keine Hinweise).

import { supabase } from './supabase';
import { tabelleFehlt } from './dbFehler';
import { inStuecken } from './ladeInBloecken';
import { formatDate } from './touren';

export interface Reaktivierung {
  id: string;
  leerfahrt_id: string | null;
  neue_tour_id: string | null;
  leerfahrt_nr: string | null;
  neue_tour_nr: string | null;
  leerfahrt_datum: string | null;
  grund: string | null;
  reaktiviert_am: string;
  reaktiviert_von_name: string | null;
}

export interface KettenGlied {
  tour_id: string; tour_nr: string | null; startdatum: string | null; enddatum: string | null;
  ist_leerfahrt: boolean; vorgaenger_id: string | null; reaktivierung_id: string | null; tiefe: number;
}

const SPALTEN = 'id, leerfahrt_id, neue_tour_id, leerfahrt_nr, neue_tour_nr, leerfahrt_datum, grund, reaktiviert_am, reaktiviert_von_name';

let verfuegbar: boolean | null = null;
/** Migration 130 eingespielt? (einmal je Sitzung) */
export async function reaktivierungVerfuegbar(): Promise<boolean> {
  if (verfuegbar !== null) return verfuegbar;
  const { error } = await supabase.from('tour_reaktivierungen').select('id').limit(1);
  verfuegbar = !error || !tabelleFehlt(error);
  return verfuegbar;
}

export interface ReaktivierungsBezug {
  /** Diese Tour ist eine Leerfahrt und wurde reaktiviert als … */
  als: Reaktivierung[];
  /** Diese Tour ist die Reaktivierung von … */
  von: Reaktivierung | null;
}

/** Bezüge je Tour (nicht zurückgenommene Reaktivierungen). */
export async function ladeReaktivierungen(tourIds: string[]): Promise<Map<string, ReaktivierungsBezug>> {
  const map = new Map<string, ReaktivierungsBezug>();
  const ids = [...new Set(tourIds.filter(Boolean))];
  if (ids.length === 0 || !(await reaktivierungVerfuegbar())) return map;
  const eintrag = (id: string) => { const e = map.get(id) ?? { als: [], von: null }; map.set(id, e); return e; };
  for (const stueck of inStuecken(ids, 100)) {
    const liste = stueck.join(',');
    const { data, error } = await supabase.from('tour_reaktivierungen').select(SPALTEN)
      .is('rueckgaengig_am', null).or(`leerfahrt_id.in.(${liste}),neue_tour_id.in.(${liste})`).order('reaktiviert_am');
    if (error) { if (tabelleFehlt(error)) return map; throw new Error(error.message); }
    for (const r of (data ?? []) as Reaktivierung[]) {
      if (r.leerfahrt_id && stueck.includes(r.leerfahrt_id) && !eintrag(r.leerfahrt_id).als.some((x) => x.id === r.id)) eintrag(r.leerfahrt_id).als.push(r);
      if (r.neue_tour_id && stueck.includes(r.neue_tour_id)) eintrag(r.neue_tour_id).von = r;
    }
  }
  return map;
}

/** Touren, deren Nummer zur Suche passt — samt der jeweils verbundenen Tour. */
export async function reaktivierungsTreffer(suche: string): Promise<string[]> {
  const s = suche.trim().replace(/[,()*%\\]/g, ' ').trim();
  if (s.length < 2 || !(await reaktivierungVerfuegbar())) return [];
  const { data, error } = await supabase.from('tour_reaktivierungen').select('leerfahrt_id, neue_tour_id, leerfahrt_nr, neue_tour_nr')
    .is('rueckgaengig_am', null).or(`leerfahrt_nr.ilike.*${s}*,neue_tour_nr.ilike.*${s}*`).limit(100);
  if (error) return [];
  const out = new Set<string>();
  for (const r of (data ?? []) as Array<Pick<Reaktivierung, 'leerfahrt_id' | 'neue_tour_id'>>) {
    if (r.leerfahrt_id) out.add(r.leerfahrt_id);
    if (r.neue_tour_id) out.add(r.neue_tour_id);
  }
  return [...out];
}

export async function ladeKette(tourId: string): Promise<KettenGlied[]> {
  if (!(await reaktivierungVerfuegbar())) return [];
  const { data, error } = await supabase.rpc('tour_reaktivierung_kette', { p_tour_id: tourId });
  if (error) { if (tabelleFehlt(error) || /tour_reaktivierung_kette/.test(error.message)) return []; throw new Error(error.message); }
  return (data ?? []) as KettenGlied[];
}

/** „Reaktivierung der Leerfahrt T-… vom 03.12.2026 (Grund: …)" — einzeilig. */
export function infoZeile(leerfahrtNr: string | null, datum: string | null, grund: string | null): string {
  const teil = [`Reaktivierung der Leerfahrt ${leerfahrtNr ?? '—'}`, datum ? `vom ${formatDate(datum)}` : null].filter(Boolean).join(' ');
  return `${teil}${grund ? ` (Grund: ${grund})` : ''}`.replace(/\s*[\r\n]+\s*/g, ' ');
}

export interface ReaktivierungsOptionen {
  startdatum: string; enddatum: string;
  zeit_start?: string | null; zeit_ziel?: string | null; zeit_rueckfuehrung?: string | null;
  fahrer_id: string | null; verguetung: number | null;
  info_zeile: string; grund: string | null; trotzdem?: boolean;
}

export class BereitsReaktiviertFehler extends Error {}

export async function reaktivieren(tourId: string, o: ReaktivierungsOptionen): Promise<{ neue_tour_id: string; neue_tour_nr: string | null }> {
  const { data, error } = await supabase.rpc('tour_leerfahrt_reaktivieren', {
    p_tour_id: tourId,
    p_optionen: { ...o, fahrer_id: o.fahrer_id ?? '' } as never,
  });
  if (error) {
    const text = error.message.replace(/^[A-Z_]+: /, '');
    if (/BEREITS_REAKTIVIERT/.test(error.message)) throw new BereitsReaktiviertFehler(text);
    throw new Error(text);
  }
  return data as unknown as { neue_tour_id: string; neue_tour_nr: string | null };
}

export async function sperrgrund(reaktivierungId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('tour_reaktivierung_sperrgrund', { p_reaktivierung_id: reaktivierungId });
  if (error) throw new Error(error.message);
  return (data as string | null) ?? null;
}

export async function zuruecknehmen(reaktivierungId: string): Promise<{ leerfahrt_id: string | null; geloeschte_tour_nr: string | null }> {
  const { data, error } = await supabase.rpc('tour_reaktivierung_zuruecknehmen', { p_reaktivierung_id: reaktivierungId });
  if (error) throw new Error(error.message.replace(/^GESPERRT: /, ''));
  return data as unknown as { leerfahrt_id: string | null; geloeschte_tour_nr: string | null };
}

/** Übersicht im Dialog: was die neue Tour übernimmt und was nicht. */
export const UEBERNOMMEN: readonly string[] = [
  'Auftraggeber, Niederlassung, Kundenname, Ansprechpartner',
  'Tourenart, alle Stationen/Adressen mit Ansprechpartnern',
  'Kennzeichen, FIN, Fahrzeugmodell (auch Rück bei ABA/ABC), E-Fahrzeug',
  'km, Info, Sondervereinbarung, Fahrzeug-Zeiten (anpassbar)',
  'Protokoll-Vorgabe (welches Formular auszufüllen ist)',
];
export const NICHT_UEBERNOMMEN: readonly string[] = [
  'Leerfahrt-Markierung und -Grund, „Keine Auslagen" der Leerfahrt',
  'Zusätze und Belege, ausgefüllte Formulare/Protokolle, Formular-Entwürfe',
  'Rechnungsbezug, Versand- und Bestätigungsvermerke, Auftrags-Mail',
  'Fahrer-Honorar, Barauslagen, Greimel-Zugang, Status (neu: geplant)',
  'Interne Info — stattdessen ein Hinweis auf die Leerfahrt',
];
