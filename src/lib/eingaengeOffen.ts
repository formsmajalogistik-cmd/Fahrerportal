// Eingänge (Admin): ALLE abgeschlossenen, noch nicht verknüpften Formulare —
// unabhängig von Alter, Seite oder „Mehr laden".
//
// Vorher kam die Liste nur seitenweise nach Anlagezeitpunkt (created_at):
// ein vor Wochen begonnenes, erst heute abgeschlossenes Formular landete
// weit hinten (oder außerhalb des 90-Tage-Fensters) und war erst nach
// „Mehr laden" zu sehen.
//
// Serverseitig gefiltert (PostgREST-Anti-Join über die Fremdschlüssel der
// Tour, kein Filter im Browser):
//   status = submitted, nicht übertragen, keine Tour mit eingang_id bzw.
//   eingang_id_bc = Formular, nicht „ohne Tour erledigt" (Migration 127)
// Sortiert nach Abschluss: daten_geaendert_am (Serverzeit der letzten
// Änderung der Formularwerte, Migration 107 — beim Abschließen gesetzt),
// dann created_at. In Blöcken zu 1000 (PostgREST-Grenze).
//
// Datenmenge: die Template-Definition wird nur EINMAL je Template geladen
// (nicht je Formular wie in der Seitenliste).

import { supabase } from './supabase';
import { tabelleFehlt } from './dbFehler';

const BLOCK = 1000;
const ANTI_JOIN = 'ab:touren!touren_eingang_id_fkey(id), bc:touren!touren_eingang_id_bc_fkey(id)';
const OHNE_TOUR = 'ot:formular_ohne_tour(formular_id)';
const TEMPLATE_SPALTEN = 'id, name, pdfs, schema, email_config, pdfs_zusammenfuehren';

export interface OffeneGruppe<R> {
  rows: R[];
  /** false = Migration 127 fehlt, „ohne Tour erledigt" wurde nicht serverseitig ausgeschlossen. */
  ohneTourGefiltert: boolean;
}

/**
 * @param spalten Listen-Spalten OHNE Template-Join (wie in der Seitenliste)
 */
export async function ladeOffeneEingaenge<R extends { id: string; template_id: string }>(spalten: string): Promise<OffeneGruppe<R>> {
  async function versuch(mitOhneTour: boolean): Promise<R[]> {
    const alle: R[] = [];
    for (let von = 0; ; von += BLOCK) {
      let q = supabase.from('ausgefuellte_formulare')
        .select(`${spalten}, ${ANTI_JOIN}${mitOhneTour ? `, ${OHNE_TOUR}` : ''}`)
        .eq('status', 'submitted')
        .is('uebertragen_auf_id', null)
        .is('ab', null)
        .is('bc', null);
      if (mitOhneTour) q = q.is('ot', null);
      const { data, error } = await q
        .order('daten_geaendert_am', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .range(von, von + BLOCK - 1);
      if (error) throw error;
      const teil = (data ?? []) as unknown as Array<R & { ab?: unknown; bc?: unknown; ot?: unknown }>;
      for (const r of teil) { delete r.ab; delete r.bc; delete r.ot; alle.push(r); }
      if (teil.length < BLOCK) break;
    }
    return alle;
  }
  let rows: R[];
  let ohneTourGefiltert = true;
  try {
    rows = await versuch(true);
  } catch (e) {
    const err = e as { message?: string; code?: string };
    // Migration 127 fehlt → ohne den Ausschluss „ohne Tour erledigt"
    if (!(tabelleFehlt(err) || /formular_ohne_tour/.test(err.message ?? ''))) throw new Error(err.message ?? String(e));
    rows = await versuch(false);
    ohneTourGefiltert = false;
  }
  // Templates einmal je Template
  const ids = [...new Set(rows.map((r) => r.template_id))];
  if (ids.length) {
    const { data, error } = await supabase.from('formular_templates').select(TEMPLATE_SPALTEN).in('id', ids);
    if (error) throw new Error(error.message);
    const map = new Map(((data ?? []) as Array<{ id: string }>).map((t) => [t.id, t]));
    for (const r of rows) (r as unknown as { template: unknown }).template = map.get(r.template_id) ?? null;
  }
  return { rows, ohneTourGefiltert };
}

/** Abschlusszeitpunkt (Näherung): letzte Änderung der Formularwerte, sonst Anlage. */
export function abschlussZeit(r: { daten_geaendert_am?: string | null; created_at: string }): string {
  return r.daten_geaendert_am ?? r.created_at;
}
