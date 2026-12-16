// Manuelle Abrechnungszuordnung (Migration 129): Tour oder Zusatz als
// „berechnet" markieren und mit einer Rechnung (oder extern) verknüpfen —
// für Touren/Auslagen, die als MANUELLE Position auf einer Rechnung stehen.
//
// Eigene Tabelle `abrechnung_zuordnungen`: am Beleg (Positionen, Beträge,
// PDF, E-Rechnung) ändert sich nichts; Setzen/Entfernen geht auch bei
// gesperrten E-Rechnungen. Storno → gilt nicht mehr (wie Positionen).
//
// „Ist berechnet" = echte Rechnungsposition (tour_id/zusatz_id) ODER
// Zuordnung — beides zusammen liefert ladeBerechnet() bzw. fließt über
// zuordnungenInStand() in den Abrechnungsstand (lib/auslagenStatus).
// Fehlt die Migration, ist alles wie bisher (nur Positionen).

import { supabase } from './supabase';
import { tabelleFehlt } from './dbFehler';
import { inStuecken, ladeInBloecken } from './ladeInBloecken';

export interface ZuordnungRechnung {
  id: string; rechnungsnummer: string | null; status: string; storniert_am?: string | null;
  ist_auslagen_rechnung: boolean; datum: string; auftraggeber_id: string | null; niederlassung_id?: string | null;
}
export interface Zuordnung {
  id: string;
  tour_id: string | null;
  zusatz_id: string | null;
  rechnung_id: string | null;
  rechnungsposition_id: string | null;
  extern_nummer: string | null;
  notiz: string | null;
  erstellt_am: string;
  erstellt_von_name: string | null;
  rechnung: ZuordnungRechnung | null;
  /** nur bei Zusätzen: Tour des Zusatzes */
  zusatz?: { tour_id: string; kategorie: string } | null;
}

const SPALTEN = 'id, tour_id, zusatz_id, rechnung_id, rechnungsposition_id, extern_nummer, notiz, erstellt_am, erstellt_von_name, '
  + 'rechnung:rechnung_id (id, rechnungsnummer, status, storniert_am, ist_auslagen_rechnung, datum, auftraggeber_id, niederlassung_id)';

/** Gilt die Zuordnung (Rechnung nicht storniert, oder extern)? */
export function zuordnungGilt(z: Pick<Zuordnung, 'rechnung_id' | 'rechnung'>): boolean {
  if (!z.rechnung_id) return true;
  if (!z.rechnung) return false;
  return z.rechnung.status !== 'storniert' && !z.rechnung.storniert_am;
}

/** Anzeige der Rechnung einer Zuordnung: Nummer, „Entwurf" oder extern. */
export function zuordnungBeleg(z: Pick<Zuordnung, 'rechnung' | 'extern_nummer' | 'rechnung_id'>): string {
  if (!z.rechnung_id) return `extern ${z.extern_nummer ?? ''}`.trim();
  return z.rechnung?.rechnungsnummer || 'Entwurf';
}

let verfuegbarCache: boolean | null = null;

/**
 * Zuordnungen laden — für Touren (direkt) und die Zusätze dieser Touren.
 * verfuegbar=false: Migration 129 fehlt (dann leer, nie ein Fehler).
 */
export async function ladeZuordnungen(args: { tourIds?: string[]; zusatzIds?: string[]; rechnungId?: string }): Promise<{ verfuegbar: boolean; liste: Zuordnung[] }> {
  if (verfuegbarCache === false) return { verfuegbar: false, liste: [] };
  const liste: Zuordnung[] = [];
  const aufnehmen = (r: { data: unknown; error: string | null }) => {
    if (r.error) throw new Error(r.error);
    for (const z of (r.data ?? []) as Zuordnung[]) if (!liste.some((x) => x.id === z.id)) liste.push(z);
  };
  try {
    if (args.rechnungId) {
      const r = await supabase.from('abrechnung_zuordnungen').select(`${SPALTEN}, zusatz:zusatz_id (tour_id, kategorie)`).eq('rechnung_id', args.rechnungId).order('erstellt_am');
      if (r.error) throw r.error;
      aufnehmen({ data: r.data, error: null });
    }
    for (const stueck of inStuecken([...new Set(args.tourIds ?? [])], 150)) {
      aufnehmen(await ladeInBloecken((v, b) => supabase.from('abrechnung_zuordnungen').select(SPALTEN).in('tour_id', stueck).order('id').range(v, b)));
      // Zusätze dieser Touren
      aufnehmen(await ladeInBloecken((v, b) => supabase.from('abrechnung_zuordnungen')
        .select(`${SPALTEN}, zusatz:tour_zusaetze!inner (tour_id, kategorie)`).in('zusatz.tour_id', stueck).order('id').range(v, b)));
    }
    for (const stueck of inStuecken([...new Set(args.zusatzIds ?? [])], 150)) {
      aufnehmen(await ladeInBloecken((v, b) => supabase.from('abrechnung_zuordnungen').select(`${SPALTEN}, zusatz:zusatz_id (tour_id, kategorie)`).in('zusatz_id', stueck).order('id').range(v, b)));
    }
  } catch (e) {
    const err = e as { message?: string; code?: string };
    if (tabelleFehlt(err) || /abrechnung_zuordnungen/.test(err.message ?? '')) { verfuegbarCache = false; return { verfuegbar: false, liste: [] }; }
    throw new Error(`Abrechnungs-Zuordnungen nicht ladbar: ${err.message ?? String(e)}`);
  }
  verfuegbarCache = true;
  return { verfuegbar: true, liste };
}

/** Migration 129 eingespielt? (einmal je Sitzung) */
export async function zuordnungenVerfuegbar(): Promise<boolean> {
  if (verfuegbarCache !== null) return verfuegbarCache;
  const { error } = await supabase.from('abrechnung_zuordnungen').select('id').limit(1);
  verfuegbarCache = !error || !tabelleFehlt(error);
  return verfuegbarCache;
}

/** Gültige direkte Zuordnungen einer Tour (ohne Zusätze). Fehlt die Migration: leer. */
export async function zuordnungenDerTour(tourId: string): Promise<Zuordnung[]> {
  if (!(await zuordnungenVerfuegbar())) return [];
  const r = await supabase.from('abrechnung_zuordnungen').select(SPALTEN).eq('tour_id', tourId);
  if (r.error) { if (tabelleFehlt(r.error)) return []; throw new Error(r.error.message); }
  return ((r.data ?? []) as unknown as Zuordnung[]).filter(zuordnungGilt);
}

/** „Re-… (manuell)" je gültiger Tour-Zuordnung — für Hinweise neben echten Positionen. */
export async function manuelleRechnungsnummern(tourId: string): Promise<string[]> {
  return (await zuordnungenDerTour(tourId).catch(() => [])).map((z) => `${zuordnungBeleg(z)} (manuell)`);
}

// ---------------------------------------------------------------- Doppelt-Prüfung

export interface BestehendeBerechnung { quelle: 'position' | 'manuell' | 'extern'; rechnungId: string | null; nummer: string }

/**
 * Bereits berechnet? Echte Positionen und Zuordnungen (nicht storniert) je
 * Tour bzw. Zusatz — für die Warnung „doppelt berechnet".
 */
export async function bestehendeBerechnungen(art: 'tour' | 'zusatz', ids: string[]): Promise<Map<string, BestehendeBerechnung[]>> {
  const out = new Map<string, BestehendeBerechnung[]>();
  const add = (id: string, b: BestehendeBerechnung) => {
    const l = out.get(id) ?? [];
    if (!l.some((x) => x.quelle === b.quelle && x.rechnungId === b.rechnungId && x.nummer === b.nummer)) l.push(b);
    out.set(id, l);
  };
  const spalte = art === 'tour' ? 'tour_id' : 'zusatz_id';
  for (const stueck of inStuecken([...new Set(ids)], 150)) {
    const p = await supabase.from('rechnungspositionen').select(`${spalte}, rechnung:rechnung_id (id, rechnungsnummer, status, storniert_am)`).in(spalte, stueck);
    if (p.error) throw new Error(p.error.message);
    for (const r of (p.data ?? []) as unknown as Array<Record<string, string> & { rechnung: ZuordnungRechnung | null }>) {
      if (!r.rechnung || r.rechnung.status === 'storniert' || r.rechnung.storniert_am) continue;
      add(r[spalte], { quelle: 'position', rechnungId: r.rechnung.id, nummer: r.rechnung.rechnungsnummer || 'Entwurf' });
    }
  }
  const zt = art === 'tour' ? await ladeZuordnungenDirekt(ids) : (await ladeZuordnungen({ zusatzIds: ids })).liste;
  for (const x of zt) {
    const id = art === 'tour' ? x.tour_id : x.zusatz_id;
    if (!id || !zuordnungGilt(x)) continue;
    add(id, { quelle: x.rechnung_id ? 'manuell' : 'extern', rechnungId: x.rechnung_id, nummer: zuordnungBeleg(x) });
  }
  return out;
}

/** Nur die direkten Tour-Zuordnungen (ohne Zusätze). */
async function ladeZuordnungenDirekt(tourIds: string[]): Promise<Zuordnung[]> {
  if (!(await zuordnungenVerfuegbar())) return [];
  const out: Zuordnung[] = [];
  for (const stueck of inStuecken([...new Set(tourIds)], 150)) {
    const r = await supabase.from('abrechnung_zuordnungen').select(SPALTEN).in('tour_id', stueck);
    if (r.error) throw new Error(r.error.message);
    out.push(...((r.data ?? []) as unknown as Zuordnung[]));
  }
  return out;
}

// ---------------------------------------------------------------- Schreiben

export type ZuordnungZiel = { rechnungId: string; rechnungspositionId?: string | null } | { externNummer: string };

export async function zuordnungenSetzen(
  eintraege: Array<{ tourId?: string; zusatzId?: string }>, ziel: ZuordnungZiel, notiz?: string | null,
): Promise<number> {
  if (eintraege.length === 0) return 0;
  const basis = 'rechnungId' in ziel
    ? { rechnung_id: ziel.rechnungId, rechnungsposition_id: ziel.rechnungspositionId ?? null, extern_nummer: null }
    : { rechnung_id: null, rechnungsposition_id: null, extern_nummer: ziel.externNummer.trim() };
  // Die Position nur an EINER Zuordnung (der ersten) — sie steht für genau diese Tour/diesen Zusatz.
  const rows = eintraege.map((e, i) => ({
    tour_id: e.tourId ?? null, zusatz_id: e.zusatzId ?? null, ...basis,
    rechnungsposition_id: i === 0 ? basis.rechnungsposition_id : null, notiz: notiz?.trim() || null,
  }));
  const { data, error } = await supabase.from('abrechnung_zuordnungen').insert(rows as never).select('id');
  if (error) {
    if (/duplicate key|uq_az_/.test(error.message)) throw new Error('Mindestens eine Tour/ein Zusatz ist dieser Rechnung bereits zugeordnet.');
    if (/ZUORDNUNG_POSITION_FREMD/.test(error.message)) throw new Error('Die gewählte Position gehört nicht zu dieser Rechnung.');
    throw new Error(error.message);
  }
  return (data ?? []).length;
}

export async function zuordnungEntfernen(id: string): Promise<void> {
  const { error } = await supabase.from('abrechnung_zuordnungen').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export interface ZuordnungProtokoll {
  id: string; aktion: 'gesetzt' | 'entfernt'; zusatz_id: string | null; rechnungsnummer: string | null; extern_nummer: string | null;
  notiz: string | null; grund: string | null; wer_name: string | null; wann: string;
}

export async function ladeZuordnungProtokoll(tourId: string): Promise<ZuordnungProtokoll[]> {
  const { data, error } = await supabase.from('abrechnung_zuordnungen_protokoll')
    .select('id, aktion, zusatz_id, rechnungsnummer, extern_nummer, notiz, grund, wer_name, wann').eq('tour_id', tourId).order('wann', { ascending: false });
  if (error) { if (tabelleFehlt(error)) return []; throw new Error(error.message); }
  return (data ?? []) as ZuordnungProtokoll[];
}

// ---------------------------------------------------------------- Rechnungssuche (Dialog)

export interface RechnungsTreffer {
  id: string; rechnungsnummer: string | null; datum: string; status: string; auftraggeber_id: string | null;
  niederlassung_id: string | null; rechnungsadresse_firma: string | null; brutto_summe: number | null; storniert_am?: string | null;
}

/** Rechnungen für die Zuordnung: neueste zuerst; Suche nach Nummer/Empfänger/Datum; Storno nie. */
export async function sucheRechnungen(args: { suche?: string; auftraggeberId?: string | null; limit?: number }): Promise<RechnungsTreffer[]> {
  let q = supabase.from('rechnungen')
    .select('id, rechnungsnummer, datum, status, auftraggeber_id, niederlassung_id, rechnungsadresse_firma, brutto_summe, storniert_am')
    .neq('status', 'storniert');
  const s = (args.suche ?? '').trim().replace(/[,()*%\\]/g, ' ').trim();
  if (s) {
    const datum = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s);
    q = datum
      ? q.eq('datum', `${datum[3]}-${datum[2].padStart(2, '0')}-${datum[1].padStart(2, '0')}`)
      : q.or(`rechnungsnummer.ilike.*${s}*,rechnungsadresse_firma.ilike.*${s}*`);
  } else if (args.auftraggeberId) {
    q = q.eq('auftraggeber_id', args.auftraggeberId);
  }
  const { data, error } = await q.order('datum', { ascending: false }).order('rechnungsnummer', { ascending: false, nullsFirst: false }).limit(args.limit ?? 50);
  if (error) throw new Error(error.message);
  return (data ?? []) as RechnungsTreffer[];
}

export interface ManuellePosition { id: string; position_nr: number; bezeichnung: string; gesamtpreis: number | null; ist_manuell: boolean; tour_id: string | null; zusatz_id: string | null }

export async function ladePositionen(rechnungId: string): Promise<ManuellePosition[]> {
  const { data, error } = await supabase.from('rechnungspositionen')
    .select('id, position_nr, bezeichnung, gesamtpreis, ist_manuell, tour_id, zusatz_id').eq('rechnung_id', rechnungId).order('position_nr');
  if (error) throw new Error(error.message);
  return (data ?? []) as ManuellePosition[];
}
