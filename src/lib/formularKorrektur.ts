// Nachträgliche Korrektur abgeschickter Formulare (Migration 127):
// NUR Adressen und Kundenname — alles andere bleibt unveränderbar.
//
// Regel (identisch mit der Server-Funktion formular_feld_korrigierbar,
// die bei jeder Korrektur entscheidet — die Oberfläche ist nur Anzeige):
//   * nur Felder vom Typ text oder address
//   * nie: Kennzeichen, FIN, km, Datum/Uhrzeit, Unterschrift — auch wenn
//     im Template „nachträglich korrigierbar" gesetzt ist; Fotos,
//     Schadensdiagramm, Stempel, Checklisten haben ohnehin andere Typen
//   * ohne Angabe im Template: Adressfelder und Kundenname = ja (auch
//     Text-Felder, deren Name nach Adresse/Kunde aussieht), sonst nein
//
// Original und Verlauf: die Werte vor der ersten Korrektur liegen
// unveränderlich in ausgefuellte_formulare.daten_original, jede Korrektur
// als eigene Version in formular_korrekturen. Rückgängig = neue Korrektur.

import { supabase } from './supabase';
import { tabelleFehlt } from './dbFehler';
import { zuordnungenDerTour } from './abrechnungZuordnung';
import { composeAdresse } from './adresse';
import { summarizeEingang, type AdresseTeile } from './eingangData';
import type { AusgefuelltesFormular, FormField, FormSchema } from '../types/db';
import type { Json } from '../types/supabase';

const GESPERRT_NAME = /(kennzeichen|fahrgestell|kilometer|km-stand|kmstand|tacho|datum|uhrzeit|zeit|unterschrift|signatur)/;
const GESPERRT_WORT = /(^|[^a-zäöüß])(fin|vin|km)([^a-zäöüß]|$)/;
const VORGABE_JA = /(kunde|adresse|anschrift|abholort|zielort|strasse|straße|plz)/;

function feldText(f: Pick<FormField, 'id' | 'label'>): string {
  return `${f.id ?? ''} ${f.label ?? ''}`.toLowerCase();
}

/** Warum ein Feld NIE korrigierbar ist (null = grundsätzlich möglich). */
export function korrekturGesperrtGrund(f: FormField): string | null {
  if (f.type !== 'text' && f.type !== 'address') return 'Nur Text- und Adressfelder sind korrigierbar.';
  const t = feldText(f);
  if (GESPERRT_NAME.test(t) || GESPERRT_WORT.test(t)) return 'Kennzeichen, FIN, km, Datum/Uhrzeit und Unterschriften sind nie korrigierbar.';
  return null;
}

/** Vorgabe ohne Haken im Template. */
export function korrigierbarVorgabe(f: FormField): boolean {
  if (korrekturGesperrtGrund(f)) return false;
  return f.type === 'address' || VORGABE_JA.test(feldText(f));
}

export function feldKorrigierbar(f: FormField): boolean {
  if (korrekturGesperrtGrund(f)) return false;
  const k = (f as FormField & { korrigierbar?: boolean }).korrigierbar;
  if (typeof k === 'boolean') return k;
  return korrigierbarVorgabe(f);
}

export function korrigierbareFelder(schema: FormSchema | null | undefined): FormField[] {
  return (schema?.sections ?? []).flatMap((s) => s.fields ?? []).filter(feldKorrigierbar);
}

// ---------------------------------------------------------------- Werte

export function wertText(v: unknown): string {
  if (v == null || v === '') return '—';
  if (typeof v === 'string') return v;
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('strasse' in o || 'plz' in o || 'stadt' in o) {
      return composeAdresse({ strasse: o.strasse as string, plz: o.plz as string, stadt: o.stadt as string }) ?? '—';
    }
  }
  return String(v);
}

export function gleicherWert(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => {
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return JSON.stringify({ strasse: (o.strasse as string ?? '').trim(), plz: (o.plz as string ?? '').trim(), stadt: (o.stadt as string ?? '').trim() });
    }
    return JSON.stringify(typeof v === 'string' ? v.trim() : (v ?? ''));
  };
  return norm(a) === norm(b);
}

// ---------------------------------------------------------------- Server

export interface KorrekturAenderung { feld: string; label: string; alt: unknown; neu: unknown }
export interface FormularKorrektur {
  id: string; formular_id: string; version: number; aenderungen: KorrekturAenderung[]; felder: string[];
  grund: string; einverstaendnis_von: string; einverstaendnis_datum: string; rueckgaengig_von: number | null;
  erzeugt_am: string; erzeugt_von_name: string | null;
}

/** null = Migration 127 fehlt. */
export async function ladeKorrekturen(formularIds: string[]): Promise<FormularKorrektur[] | null> {
  if (formularIds.length === 0) return [];
  const { data, error } = await supabase.from('formular_korrekturen').select('*').in('formular_id', formularIds).order('version', { ascending: false });
  if (error) { if (tabelleFehlt(error)) return null; throw new Error(`Korrekturen nicht ladbar: ${error.message}`); }
  return (data ?? []) as unknown as FormularKorrektur[];
}

export async function ladeOriginal(formularId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase.from('ausgefuellte_formulare').select('daten_original').eq('id', formularId).maybeSingle();
  if (error) throw new Error(error.message);
  return ((data as { daten_original?: Record<string, unknown> | null } | null)?.daten_original) ?? null;
}

const FEHLER: Array<[RegExp, string]> = [
  [/FELD_NICHT_KORRIGIERBAR: (\S+)/, 'Feld „$1" ist nicht korrigierbar — abgelehnt.'],
  [/KORREKTUR_GRUND_FEHLT/, 'Bitte einen Grund angeben.'],
  [/KORREKTUR_EINVERSTAENDNIS_FEHLT/, 'Bitte angeben, wer einverstanden ist.'],
  [/KORREKTUR_DATUM/, 'Datum des Einverständnisses fehlt oder liegt in der Zukunft.'],
  [/KORREKTUR_KEINE_AENDERUNG/, 'Keine Angabe geändert.'],
  [/KORREKTUR_NUR_ABGESCHICKT/, 'Nur abgeschickte Formulare sind korrigierbar.'],
];
function fehlerText(msg: string): string {
  for (const [re, t] of FEHLER) { const m = re.exec(msg); if (m) return t.replace('$1', m[1] ?? ''); }
  return msg;
}

export async function korrigieren(args: {
  formularId: string; werte: Record<string, unknown>; grund: string; einverstaendnisVon: string; einverstaendnisDatum: string;
  rueckgaengigVon?: number | null;
}): Promise<{ version: number; aenderungen: KorrekturAenderung[] }> {
  const { data, error } = await supabase.rpc('formular_korrigieren', {
    p_formular_id: args.formularId, p_werte: args.werte as unknown as Json, p_grund: args.grund,
    p_einverstaendnis_von: args.einverstaendnisVon, p_einverstaendnis_datum: args.einverstaendnisDatum,
    p_rueckgaengig_von: args.rueckgaengigVon ?? null,
  });
  if (error) throw new Error(fehlerText(error.message));
  return data as unknown as { version: number; aenderungen: KorrekturAenderung[] };
}

// ---------------------------------------------------------------- Vermerk im PDF

export const STANDARD_VERMERK = 'Angaben nachträglich korrigiert am {datum} ({felder}) — im Einverständnis der Beteiligten.';
const EINSTELLUNG = 'formular_korrektur_einstellungen';

export async function ladeVermerkVorlage(): Promise<string> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', EINSTELLUNG).maybeSingle();
  const v = (data as { value?: { vermerk?: string } } | null)?.value?.vermerk;
  return typeof v === 'string' && v.trim() ? v : STANDARD_VERMERK;
}

export async function speichereVermerkVorlage(text: string): Promise<void> {
  const { error } = await supabase.from('app_settings').upsert({ key: EINSTELLUNG, value: { vermerk: text.trim() || STANDARD_VERMERK } as unknown as Json }, { onConflict: 'key' });
  if (error) throw new Error(error.message);
}

export function datumDe(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

export interface KorrekturVermerk { text: string; felder: Set<string> }

/**
 * Vermerk für die PDF-Erzeugung: Felder, die heute vom Original abweichen,
 * mit dem Datum der letzten Korrektur. null = nie korrigiert / alles
 * zurückgenommen / keine Berechtigung (Fahrer). Fehlt Migration 127: null.
 */
export async function ladeKorrekturVermerk(formular: Pick<AusgefuelltesFormular, 'id' | 'daten'>, schema: FormSchema | null | undefined): Promise<KorrekturVermerk | null> {
  const k = await ladeKorrekturen([formular.id]);
  if (!k || k.length === 0) return null;
  const original = await ladeOriginal(formular.id).catch(() => null);
  if (!original) return null;
  const labels = new Map((schema?.sections ?? []).flatMap((s) => s.fields ?? []).map((f) => [f.id, f.label]));
  const felder = new Set<string>();
  for (const v of k) for (const f of v.felder) if (!gleicherWert(original[f], (formular.daten ?? {})[f])) felder.add(f);
  if (felder.size === 0) return null;
  const vorlage = await ladeVermerkVorlage();
  const text = vorlage
    .replace('{datum}', datumDe(k[0].erzeugt_am))
    .replace('{felder}', [...felder].map((f) => labels.get(f) ?? f).join(', '));
  return { text, felder };
}

// ---------------------------------------------------------------- Tour + Rechnung

export interface TourAbgleichZeile {
  key: string;
  label: string;
  tourAlt: string | null;
  neu: string | null;
  /** Patch für die Tour, falls übernommen */
  patch: Record<string, string | null>;
  protokoll: Array<{ feld: string; alt: string | null; neu: string | null }>;
}

type TourAdresse = Record<string, string | null | undefined>;
const teileGleich = (t: AdresseTeile, s: { strasse: string | null; plz: string | null; stadt: string | null }) =>
  (t.strasse ?? '') === (s.strasse ?? '') && (t.plz ?? '') === (s.plz ?? '') && (t.stadt ?? '') === (s.stadt ?? '');

/**
 * Vergleich nach einer Korrektur: Enthält die verknüpfte Tour noch die alten
 * Werte aus dem Formular, wird eine Übernahme angeboten (Standard: aus).
 * Abschnitt: AB-Formular → Übernahme=Start, Übergabe=Ziel; BC → Übergabe=Rückführung.
 */
export function tourAbgleich(args: {
  formularId: string;
  alt: Record<string, unknown>;
  neu: Record<string, unknown>;
  tour: TourAdresse & { id: string; eingang_id: string | null; eingang_id_bc: string | null; kundenname?: string | null };
}): TourAbgleichZeile[] {
  const sa = summarizeEingang({ daten: args.alt } as unknown as AusgefuelltesFormular);
  const sn = summarizeEingang({ daten: args.neu } as unknown as AusgefuelltesFormular);
  const out: TourAbgleichZeile[] = [];
  const bc = args.tour.eingang_id_bc === args.formularId && args.tour.eingang_id !== args.formularId;
  const stationen: Array<[string, string, AdresseTeile, AdresseTeile]> = bc
    ? [['rueckfuehrung', 'Rückführung', sa.adresseUebergabeTeile, sn.adresseUebergabeTeile]]
    : [['start', 'Übernahme (Start)', sa.adresseUebernahmeTeile, sn.adresseUebernahmeTeile], ['ziel', 'Übergabe (Ziel)', sa.adresseUebergabeTeile, sn.adresseUebergabeTeile]];
  for (const [st, label, a, n] of stationen) {
    if (teileGleich(a, n)) continue;
    const stadtSp = st === 'rueckfuehrung' ? 'rueckfuehrung_stadt' : `${st}_stadt`;
    const tourTeile = { strasse: args.tour[`strasse_${st}`] ?? null, plz: args.tour[`plz_${st}`] ?? null, stadt: args.tour[stadtSp] ?? null };
    if (!teileGleich(a, tourTeile)) continue;   // Tour hat nicht die alten Werte → nichts anbieten
    const patch: Record<string, string | null> = {
      [`strasse_${st}`]: n.strasse, [`plz_${st}`]: n.plz, [`adresse_${st}`]: composeAdresse(n),
    };
    if (n.stadt || st === 'rueckfuehrung') patch[stadtSp] = n.stadt;   // Start/Ziel-Stadt ist Pflicht
    out.push({
      key: st, label, tourAlt: composeAdresse(tourTeile), neu: composeAdresse(n), patch,
      protokoll: Object.entries(patch).map(([feld, neu]) => ({ feld, alt: (args.tour[feld] as string | null | undefined) ?? null, neu })),
    });
  }
  if ((sa.kundenname ?? '') !== (sn.kundenname ?? '') && (args.tour.kundenname ?? '') === (sa.kundenname ?? '') && sa.kundenname) {
    out.push({ key: 'kundenname', label: 'Kundenname', tourAlt: args.tour.kundenname ?? null, neu: sn.kundenname, patch: { kundenname: sn.kundenname },
      protokoll: [{ feld: 'kundenname', alt: args.tour.kundenname ?? null, neu: sn.kundenname }] });
  }
  return out;
}

export async function tourUebernehmen(tourId: string, zeilen: TourAbgleichZeile[]): Promise<void> {
  if (zeilen.length === 0) return;
  const patch = Object.assign({}, ...zeilen.map((z) => z.patch)) as Record<string, string | null>;
  const { error } = await supabase.from('touren').update(patch as never).eq('id', tourId);
  if (error) throw new Error(error.message);
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user.id ?? null; const jetzt = new Date().toISOString();
  const { error: e2 } = await supabase.from('tour_aenderungen').insert(zeilen.flatMap((z) => z.protokoll).map((p) => ({
    tour_id: tourId, geaendert_von: uid, feld: p.feld, wert_alt: p.alt, wert_neu: p.neu, quelle: 'formular_korrektur', gesehen_am: jetzt, gesehen_von: uid,
  })) as never);
  if (e2) throw new Error(`Tour geändert, Änderungsprotokoll nicht gespeichert: ${e2.message}`);
}

export interface RechnungHinweis { id: string; rechnungsnummer: string; status: string; eingebettet: boolean }

/** Erstellte Rechnungen der Tour (werden nie geändert) — mit Kennzeichen, ob das Protokoll eingebettet ist. */
export async function rechnungenDerTour(tourId: string): Promise<RechnungHinweis[]> {
  const { data, error } = await supabase.from('rechnungspositionen').select('rechnung:rechnung_id (id, rechnungsnummer, status)').eq('tour_id', tourId);
  if (error) throw new Error(error.message);
  const map = new Map<string, RechnungHinweis>();
  for (const r of (data ?? []) as unknown as Array<{ rechnung: { id: string; rechnungsnummer: string; status: string } | null }>) {
    if (r.rechnung && r.rechnung.status !== 'entwurf') map.set(r.rechnung.id, { ...r.rechnung, eingebettet: false });
  }
  // Manuell als berechnet markiert (Migration 129): Rechnung bleibt ebenso unverändert.
  for (const z of await zuordnungenDerTour(tourId).catch(() => [])) {
    if (z.rechnung && z.rechnung.status !== 'entwurf' && !map.has(z.rechnung.id)) {
      map.set(z.rechnung.id, { id: z.rechnung.id, rechnungsnummer: `${z.rechnung.rechnungsnummer ?? 'Entwurf'} (manuell)`, status: z.rechnung.status, eingebettet: false });
    }
  }
  if (map.size) {
    const { data: a } = await supabase.from('rechnung_anlagen').select('rechnung_id, art').in('rechnung_id', [...map.keys()]);
    for (const x of (a ?? []) as Array<{ rechnung_id: string; art?: string }>) if (x.art === 'eingebettet') map.get(x.rechnung_id)!.eingebettet = true;
  }
  return [...map.values()];
}
