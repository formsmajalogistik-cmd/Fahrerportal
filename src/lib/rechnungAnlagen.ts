// Anlagen (Protokoll + Belege) als separate PDF zur Rechnung (Migration 123).
//
// Einstellung je Auftraggeber (Niederlassungen erben), Abweichung je
// Rechnung. Die Rechnungsdatei selbst (PDF, Lesekopie, XML, ZUGFeRD)
// bleibt unverändert — die Anlagen-PDF ist eine eigene Datei neben der
// Rechnung (gleicher Jahresordner) und steht NICHT im E-Rechnungs-Archiv.
//
// Woher die Dokumente kommen (je Tour der Rechnung, Positionsreihenfolge):
//   Protokoll  touren.eingang_id / eingang_id_bc → ausgefuellte_formulare.pdf_paths
//              (nur tatsächlich erzeugte PDFs; Zusammenführen-Modus: die Gesamt-PDF)
//   Belege     tour_belege_versand.pdf_pfad („Belege senden", ein Beleg je Seite);
//              mehrere Versände: neuester zuerst, ältere nur, wenn sie Belege
//              enthalten, die später nicht erneut gesendet wurden
//   Weitere    tour_dokumente (extern hochgeladene Dokumente; PDF und Bilder)
// Fehlt etwas, wird es gemeldet — nie still weggelassen.

import { anlagenModusAus, STANDARD_GRENZE_MB, type AnlagenModus } from './rechnungEinbetten';
import { supabase } from './supabase';
import { downloadFromOneDrive, holeDirektUrls, uploadToOneDrive } from './onedrive';
import { asPdfPathList } from './pdfGenerate';
import { ladeZusatzArten, zaehltAlsAuslage } from './zusatzArten';
import {
  AnlagenTeilFehler, anlagenDateiname, bauAnlagenPdf, mbText, sha256Hex, type AnlagenArt, type AnlagenTeil,
} from './anlagenPdf';
import type { Json } from '../types/supabase';

export interface AnlagenUmfang { protokoll: boolean; belege: boolean; weitere: boolean }
export const STANDARD_UMFANG: AnlagenUmfang = { protokoll: true, belege: true, weitere: false };

export function parseUmfang(v: unknown): AnlagenUmfang {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    protokoll: typeof o.protokoll === 'boolean' ? o.protokoll : STANDARD_UMFANG.protokoll,
    belege: typeof o.belege === 'boolean' ? o.belege : STANDARD_UMFANG.belege,
    weitere: typeof o.weitere === 'boolean' ? o.weitere : STANDARD_UMFANG.weitere,
  };
}

/** Fehler „Tabelle/Spalte gibt es nicht" (Migration fehlt) — alles andere ist ein echter Fehler. */
export function tabelleFehlt(e: { code?: string; message?: string } | null | undefined): boolean {
  if (!e) return false;
  return e.code === '42P01' || e.code === 'PGRST205' || e.code === '42703' || e.code === 'PGRST204'
    || /does not exist|Could not find the (table|.*column)|schema cache/i.test(e.message ?? '');
}

let schema: Promise<boolean> | null = null;
/** Ist Migration 123 eingespielt? (einmal je Sitzung) */
export function anlagenSchemaVorhanden(): Promise<boolean> {
  if (!schema) {
    schema = (async () => {
      const { error } = await supabase.from('rechnung_anlagen').select('id').limit(1);
      if (!error) return true;
      schema = null;
      // Nur „Tabelle fehlt" heißt: Funktion nicht eingerichtet. Jeder andere
      // Fehler (Netz, Rechte …) darf NICHT als „keine Anlagen" gelten.
      if (tabelleFehlt(error)) return false;
      throw new Error(`Anlagen-Einstellung nicht prüfbar: ${error.message}`);
    })();
  }
  return schema;
}

export interface AnlagenVersion {
  /** Migration 125: separat (eigene PDF) oder eingebettet (in der Rechnungsdatei). */
  art?: 'separat' | 'eingebettet';
  id: string; version: number; pdf_pfad: string; pdf_sha256: string; groesse_bytes: number;
  dokumente: number; seiten: number; quellen: AnlagenQuelleEintrag[]; ausgelassen: AnlagenFehlend[]; erzeugt_am: string;
}
export interface AnlagenQuelleEintrag { tour_id: string; tour_nr: string; art: AnlagenArt; pfad: string; name: string; sha256: string; bytes: number; seiten: number }

export interface AnlagenStatus {
  /** Einstellung des Auftraggebers. */
  agAktiv: boolean;
  umfang: AnlagenUmfang;
  /** Abweichung je Rechnung (null = wie Auftraggeber). */
  wahl: boolean | null;
  /** Wirksam für diese Rechnung. */
  aktiv: boolean;
  versionen: AnlagenVersion[];
  /** Modus des Auftraggebers (Migration 125; ohne: aus anlagen_mit_rechnung). */
  modus: AnlagenModus;
  /** Für diese Rechnung wirksam (mit der Wahl je Rechnung). */
  wirksam: AnlagenModus;
  /** Warngrenze der Rechnungsdatei in MB (Standard 10). */
  grenzeMb: number;
  /** Bestätigte Erstellungen „ohne Anlagen" (Migration 126; ohne: leer). */
  verzicht: AnlagenVerzicht[];
}
export interface AnlagenVerzicht { id: string; grund: string; ausgelassen: AnlagenFehlend[]; erzeugt_am: string }

/**
 * null = Migration 123 fehlt (dann gibt es die Funktion nicht). Jeder andere
 * Fehler wird geworfen — nie still als „keine Anlagen" gewertet.
 * Gilt für Hauptsitz und Niederlassungen (die Einstellung hängt am
 * Auftraggeber, die Rechnung einer Niederlassung trägt dessen ID).
 */
export async function ladeAnlagenStatus(r: { id: string; auftraggeber_id: string | null }): Promise<AnlagenStatus | null> {
  if (!(await anlagenSchemaVorhanden())) return null;
  const agLaden = async () => {
    if (!r.auftraggeber_id) return null;
    const mit = await supabase.from('auftraggeber').select('anlagen_mit_rechnung, anlagen_umfang, anlagen_modus, anlagen_grenze_mb').eq('id', r.auftraggeber_id).maybeSingle();
    if (!mit.error) return mit.data;
    if (!tabelleFehlt(mit.error)) throw new Error(`Anlagen-Einstellung des Auftraggebers nicht ladbar: ${mit.error.message}`);
    const ohne = await supabase.from('auftraggeber').select('anlagen_mit_rechnung, anlagen_umfang').eq('id', r.auftraggeber_id).maybeSingle();
    if (ohne.error) throw new Error(`Anlagen-Einstellung des Auftraggebers nicht ladbar: ${ohne.error.message}`);
    return ohne.data;
  };
  const verzichtLaden = async (): Promise<AnlagenVerzicht[]> => {
    const v = await supabase.from('rechnung_anlagen_verzicht').select('id, grund, ausgelassen, erzeugt_am').eq('rechnung_id', r.id).order('erzeugt_am', { ascending: false });
    if (v.error) { if (tabelleFehlt(v.error)) return []; throw new Error(`Anlagen-Vermerke nicht ladbar: ${v.error.message}`); }
    return (v.data ?? []) as unknown as AnlagenVerzicht[];
  };
  const [ag, wahl, vers, verzicht] = await Promise.all([
    agLaden(),
    supabase.from('rechnung_anlagen_wahl').select('senden').eq('rechnung_id', r.id).maybeSingle(),
    supabase.from('rechnung_anlagen').select('*').eq('rechnung_id', r.id).order('version', { ascending: false }),
    verzichtLaden(),
  ]);
  if (wahl.error) throw new Error(`Anlagen-Wahl der Rechnung nicht ladbar: ${wahl.error.message}`);
  if (vers.error) throw new Error(`Anlagen der Rechnung nicht ladbar: ${vers.error.message}`);
  const a = (ag ?? null) as { anlagen_mit_rechnung?: boolean; anlagen_umfang?: unknown; anlagen_modus?: string | null; anlagen_grenze_mb?: number | null } | null;
  const modus = anlagenModusAus(a);
  const agAktiv = modus !== 'keine';
  const w = (wahl.data as { senden?: boolean } | null)?.senden;
  // Wahl je Rechnung: aus → keine Anlagen; an → Modus des Auftraggebers (bei „keine" → separate PDF wie 131).
  const wirksam: AnlagenModus = w === false ? 'keine' : w === true ? (modus === 'keine' ? 'separat' : modus) : modus;
  return {
    agAktiv, umfang: parseUmfang(a?.anlagen_umfang), wahl: typeof w === 'boolean' ? w : null,
    aktiv: wirksam !== 'keine', modus, wirksam,
    grenzeMb: Number(a?.anlagen_grenze_mb ?? 0) > 0 ? Number(a!.anlagen_grenze_mb) : STANDARD_GRENZE_MB,
    versionen: ((vers.data ?? []) as unknown as AnlagenVersion[]),
    verzicht,
  };
}

/** Wahl je Rechnung setzen; null = wieder wie beim Auftraggeber. */
export async function setzeAnlagenWahl(rechnungId: string, senden: boolean | null): Promise<void> {
  const res = senden === null
    ? await supabase.from('rechnung_anlagen_wahl').delete().eq('rechnung_id', rechnungId)
    : await supabase.from('rechnung_anlagen_wahl').upsert({ rechnung_id: rechnungId, senden }, { onConflict: 'rechnung_id' });
  if (res.error) throw new Error(res.error.message);
}

// ---------------------------------------------------------------- Sammeln

export interface AnlagenQuelle {
  tourId: string; tourNr: string; art: AnlagenArt; pfad: string; name: string; contentType: string;
  formularId?: string; tourDokumentId?: string;
  /** Größe aus OneDrive (nach der Prüfung). */
  bytes?: number;
}
export interface AnlagenFehlend { tour_id: string; tour_nr: string; art: AnlagenArt; text: string; pfad?: string }

export interface AnlagenPruefung { quellen: AnlagenQuelle[]; fehlend: AnlagenFehlend[]; touren: number; gesamtBytes: number }

const PDF = 'application/pdf';

export async function sammleAnlagen(rechnungId: string, umfang: AnlagenUmfang): Promise<AnlagenPruefung> {
  const { data: pos, error } = await supabase.from('rechnungspositionen')
    .select('tour_id, zusatz_id, position_nr').eq('rechnung_id', rechnungId).order('position_nr');
  if (error) throw new Error(error.message);
  const positionen = (pos ?? []) as Array<{ tour_id: string | null; zusatz_id: string | null; position_nr: number }>;
  const tourIds: string[] = [];
  for (const p of positionen) if (p.tour_id && !tourIds.includes(p.tour_id)) tourIds.push(p.tour_id);
  if (tourIds.length === 0) return { quellen: [], fehlend: [], touren: 0, gesamtBytes: 0 };

  const [tRes, bRes, dRes, zRes, arten] = await Promise.all([
    supabase.from('touren').select('id, tour_id, eingang_id, eingang_id_bc').in('id', tourIds),
    umfang.belege ? supabase.from('tour_belege_versand').select('tour_id, gesendet_am, pdf_pfad, quellen').in('tour_id', tourIds) : Promise.resolve({ data: [] }),
    umfang.weitere ? supabase.from('tour_dokumente').select('id, tour_id, dateiname, onedrive_path, content_type, created_at').in('tour_id', tourIds).order('created_at') : Promise.resolve({ data: [] }),
    umfang.belege ? supabase.from('tour_zusaetze').select('id, tour_id, kategorie').in('id', positionen.map((p) => p.zusatz_id).filter((x): x is string => !!x)) : Promise.resolve({ data: [] }),
    umfang.belege ? ladeZusatzArten() : Promise.resolve(new Map<string, boolean>()),
  ]);
  type T = { id: string; tour_id: string | null; eingang_id: string | null; eingang_id_bc: string | null };
  const touren = new Map(((tRes.data ?? []) as T[]).map((t) => [t.id, t]));
  const formularIds = [...touren.values()].flatMap((t) => [t.eingang_id, t.eingang_id_bc]).filter((x): x is string => !!x);
  const fRes = umfang.protokoll && formularIds.length
    ? await supabase.from('ausgefuellte_formulare').select('id, pdf_paths').in('id', formularIds)
    : { data: [] };
  const formulare = new Map(((fRes.data ?? []) as Array<{ id: string; pdf_paths: unknown }>).map((f) => [f.id, asPdfPathList(f.pdf_paths)]));
  const belege = (bRes.data ?? []) as Array<{ tour_id: string; gesendet_am: string; pdf_pfad: string | null; quellen: string[] | null }>;
  const dokumente = (dRes.data ?? []) as Array<{ id: string; tour_id: string; dateiname: string; onedrive_path: string; content_type: string | null }>;
  const zusaetze = new Map(((zRes.data ?? []) as Array<{ id: string; tour_id: string; kategorie: string }>).map((z) => [z.id, z]));

  const quellen: AnlagenQuelle[] = [];
  const fehlend: AnlagenFehlend[] = [];
  for (const id of tourIds) {
    const t = touren.get(id);
    const nr = t?.tour_id ?? id.slice(0, 8);
    if (umfang.protokoll) {
      const eintraege = [t?.eingang_id, t?.eingang_id_bc].filter((x): x is string => !!x)
        .flatMap((fid) => (formulare.get(fid) ?? []).map((e) => ({ fid, e })));
      if (eintraege.length === 0) {
        fehlend.push({ tour_id: id, tour_nr: nr, art: 'protokoll', text: `Tour ${nr} hat keine verknüpfte Protokoll-PDF.` });
      }
      for (const { fid, e } of eintraege) {
        quellen.push({ tourId: id, tourNr: nr, art: 'protokoll', pfad: e.onedrive_path, name: e.filename || e.pdf_name, contentType: PDF, formularId: fid });
      }
    }
    if (umfang.belege) {
      const versaende = belege.filter((b) => b.tour_id === id && b.pdf_pfad).sort((a, b) => b.gesendet_am.localeCompare(a.gesendet_am));
      const gedeckt = new Set<string>();
      const gewaehlt: typeof versaende = [];
      for (const v of versaende) {
        const q = v.quellen ?? [];
        if (gewaehlt.length === 0 || q.some((x) => !gedeckt.has(x))) { gewaehlt.push(v); q.forEach((x) => gedeckt.add(x)); }
      }
      gewaehlt.sort((a, b) => a.gesendet_am.localeCompare(b.gesendet_am));
      for (const v of gewaehlt) {
        quellen.push({ tourId: id, tourNr: nr, art: 'belege', pfad: v.pdf_pfad!, name: v.pdf_pfad!.split('/').pop() ?? 'Belege.pdf', contentType: PDF });
      }
      const braucht = positionen.some((p) => p.tour_id === id && p.zusatz_id && zusaetze.has(p.zusatz_id)
        && zaehltAlsAuslage(zusaetze.get(p.zusatz_id)!.kategorie, arten));
      if (gewaehlt.length === 0 && braucht) {
        fehlend.push({ tour_id: id, tour_nr: nr, art: 'belege', text: `Tour ${nr} hat Auslagen auf der Rechnung, aber keine Belege-PDF („Belege senden").` });
      }
    }
    if (umfang.weitere) {
      for (const d of dokumente.filter((x) => x.tour_id === id)) {
        const ct = d.content_type || (/\.pdf$/i.test(d.dateiname) ? PDF : '');
        if (ct !== PDF && !ct.startsWith('image/')) continue;
        quellen.push({ tourId: id, tourNr: nr, art: 'weitere', pfad: d.onedrive_path, name: d.dateiname, contentType: ct, tourDokumentId: d.id });
      }
    }
  }
  // Reihenfolge je Tour: Protokoll, Belege, Weitere
  const rang: Record<AnlagenArt, number> = { protokoll: 0, belege: 1, weitere: 2 };
  quellen.sort((a, b) => tourIds.indexOf(a.tourId) - tourIds.indexOf(b.tourId) || rang[a.art] - rang[b.art]);
  return { quellen, fehlend, touren: tourIds.length, gesamtBytes: 0 };
}

/** Prüft, ob die Dateien in OneDrive liegen (und wie groß sie sind). */
export async function pruefeAnlagen(rechnungId: string, umfang: AnlagenUmfang): Promise<AnlagenPruefung & { urls: Record<string, string> }> {
  const p = await sammleAnlagen(rechnungId, umfang);
  const urls: Record<string, string> = {};
  if (p.quellen.length === 0) return { ...p, urls };
  const info = await holeDirektUrls([...new Set(p.quellen.map((q) => q.pfad))]);
  const da: AnlagenQuelle[] = [];
  for (const q of p.quellen) {
    const i = info[q.pfad];
    if (!i) {
      p.fehlend.push({ tour_id: q.tourId, tour_nr: q.tourNr, art: q.art, pfad: q.pfad, text: `Tour ${q.tourNr}: Datei in OneDrive nicht gefunden (${q.name}).` });
      continue;
    }
    urls[q.pfad] = i.url;
    da.push({ ...q, bytes: i.size });
  }
  return { ...p, quellen: da, gesamtBytes: da.reduce((s, q) => s + (q.bytes ?? 0), 0), urls };
}

// ---------------------------------------------------------------- Erzeugen

async function lade(q: AnlagenQuelle, url: string | undefined): Promise<Uint8Array> {
  if (url) {
    try {
      const r = await fetch(url);
      if (r.ok) return new Uint8Array(await r.arrayBuffer());
    } catch { /* Rückfall unten */ }
  }
  const b = await downloadFromOneDrive(q.pfad, { formularId: q.formularId ?? null, tourDokumentId: q.tourDokumentId ?? null });
  return new Uint8Array(await b.arrayBuffer());
}

export interface ErzeugenErgebnis { version: AnlagenVersion | null; fehler: AnlagenFehlend[] }

/**
 * Erzeugt eine neue Version der Anlagen-PDF (alte bleiben liegen) und
 * hält Quellen (Pfad + SHA-256) fest. Kann eine Quelle nicht gelesen
 * werden, wird NICHTS abgelegt — die Fehler kommen zurück, damit der
 * Benutzer entscheidet („ohne diese Anlage" oder abbrechen).
 */
export async function erzeugeAnlagenPdf(args: {
  rechnung: { id: string; rechnungsnummer: string; datum: string; rechnungPdfName: string };
  pruefung: AnlagenPruefung & { urls: Record<string, string> };
  /** Vom Benutzer bestätigt ausgelassen (fehlende Dateien/Protokolle). */
  ausgelassen: AnlagenFehlend[];
  /** Quellen, die bewusst übersprungen werden (Pfad). */
  ohne?: string[];
  onSchritt?: (text: string) => void;
}): Promise<ErzeugenErgebnis> {
  const { rechnung, pruefung } = args;
  const ohne = new Set(args.ohne ?? []);
  const quellen = pruefung.quellen.filter((q) => !ohne.has(q.pfad));
  const teile: AnlagenTeil[] = [];
  const hashes: string[] = [];
  const fehler: AnlagenFehlend[] = [];
  for (let i = 0; i < quellen.length; i++) {
    const q = quellen[i];
    args.onSchritt?.(`Lade ${i + 1} von ${quellen.length}: ${q.name}`);
    try {
      const bytes = await lade(q, pruefung.urls[q.pfad]);
      teile.push({ tourNr: q.tourNr, art: q.art, name: q.name, bytes, contentType: q.contentType });
      hashes.push(await sha256Hex(bytes));
    } catch (e) {
      fehler.push({ tour_id: q.tourId, tour_nr: q.tourNr, art: q.art, pfad: q.pfad, text: `Tour ${q.tourNr}: ${q.name} konnte nicht geladen werden (${e instanceof Error ? e.message : e}).` });
    }
  }
  if (fehler.length) return { version: null, fehler };

  args.onSchritt?.('Anlagen-PDF wird zusammengestellt …');
  let erg;
  try {
    erg = await bauAnlagenPdf(teile, { titel: `Anlagen zur Rechnung ${rechnung.rechnungsnummer}`, untertitel: `Rechnungsdatum ${rechnung.datum.split('-').reverse().join('.')} · ${teile.length} Dokumente` });
  } catch (e) {
    if (e instanceof AnlagenTeilFehler) {
      const q = quellen[e.index];
      return { version: null, fehler: [{ tour_id: q.tourId, tour_nr: q.tourNr, art: q.art, pfad: q.pfad, text: `Tour ${q.tourNr}: ${e.message}` }] };
    }
    throw e;
  }
  const sha = await sha256Hex(erg.bytes);

  const { data: alt } = await supabase.from('rechnung_anlagen').select('version').eq('rechnung_id', rechnung.id).order('version', { ascending: false }).limit(1);
  const version = (((alt ?? []) as Array<{ version: number }>)[0]?.version ?? 0) + 1;
  const jahr = (rechnung.datum ?? '').slice(0, 4) || String(new Date().getFullYear());
  const pfad = `Maja-Logistik/Rechnungen/${jahr}/${anlagenDateiname(rechnung.rechnungPdfName, version)}`;
  args.onSchritt?.(`Ablage in OneDrive (${mbText(erg.bytes.length)}) …`);
  // versionieren: liegt unter dem Namen schon etwas, wird es umbenannt statt überschrieben.
  await uploadToOneDrive(pfad, new Blob([erg.bytes as BlobPart], { type: PDF }), { versionieren: true });

  const quellenEintrag: AnlagenQuelleEintrag[] = quellen.map((q, i) => ({
    tour_id: q.tourId, tour_nr: q.tourNr, art: q.art, pfad: q.pfad, name: q.name, sha256: hashes[i], bytes: teile[i].bytes.length, seiten: erg.seitenJeTeil[i],
  }));
  const { data, error } = await supabase.from('rechnung_anlagen').insert({
    rechnung_id: rechnung.id, version, pdf_pfad: pfad, pdf_sha256: sha, groesse_bytes: erg.bytes.length,
    dokumente: teile.length, seiten: erg.seiten,
    quellen: quellenEintrag as unknown as Json, ausgelassen: args.ausgelassen as unknown as Json,
  }).select('*').single();
  if (error) throw new Error(`Anlagen-PDF abgelegt (${pfad}), Eintrag fehlgeschlagen: ${error.message}`);
  return { version: data as unknown as AnlagenVersion, fehler: [] };
}

export function anlagenKurztext(v: AnlagenVersion): string {
  return `${v.dokumente} ${v.dokumente === 1 ? 'Dokument' : 'Dokumente'}, ${mbText(v.groesse_bytes)}`;
}
