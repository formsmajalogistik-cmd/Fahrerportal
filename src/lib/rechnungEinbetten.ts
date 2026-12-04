// Anlagen IN die Rechnungsdatei einbetten (Auftraggeber-Option „einbetten",
// Migration 125; Entscheidung nach Bericht 133: Variante A + B).
//
//   ZUGFeRD            A + B: Anlagen als sichtbare Seiten nach der Rechnung
//                      (JPEG, sRGB, 200 dpi, q 0,85 — bleibt PDF/A-3b) UND die
//                      gebündelte Anlagen-PDF im XML (BG-24)
//   XRechnung/EN 16931 B: gebündelte Anlagen-PDF im XML (BG-24); die PDF-
//                      Lesekopie bekommt die Anlagen-Seiten angehängt
//   PDF (wie bisher)   Anlagen-Seiten an die Rechnungs-PDF anhängen
//
// Genau EINE gebündelte Anlagen-PDF je Rechnung (mehrere BG-24-Anhänge →
// Factur-X-Warnungen CII-SR-475/476, Bericht 133): je Tour in Positions-
// reihenfolge Protokoll (NUR die Einzel-PDF aus pdf_teile, nie die Gesamt-
// PDF mit Fahrzeugfotos), dann Belege (Einzelseiten, Kennzeichen je Beleg);
// Deckblatt mit Liste, Lesezeichen.
//
// Strenger als die separate Anlagen-PDF (131): Eine E-Rechnung ist nach dem
// Erstellen gesperrt. Fehlt etwas, hält das Erstellen an, bis „Ohne diese
// Anlage erstellen" bestätigt ist. Nie still weglassen.

import { supabase } from './supabase';
import { downloadFromOneDrive, holeDirektUrls, uploadToOneDrive } from './onedrive';
import { ladeZusatzArten, zaehltAlsAuslage } from './zusatzArten';
import { kennzeichenImSlot } from './zusatzKennzeichen';
import { belegAnhangLaden, belegQuellenVorhanden } from './belegeSenden';
import { parsePdfTeile } from './pdfTeile';
import { bauAnlagenPdf, mbText, sha256Hex, AnlagenTeilFehler, type AnlagenTeil } from './anlagenPdf';
import { ciiMitAnlagen, zugferdMitAnlagenSeiten } from './erechnung/anlagen';
import type { AnlagenFehlend, AnlagenUmfang } from './rechnungAnlagen';
import { PDFDocument } from 'pdf-lib';
import type { Json } from '../types/supabase';

export type AnlagenModus = 'keine' | 'separat' | 'einbetten';
export const STANDARD_GRENZE_MB = 10;

export function anlagenModusAus(ag: { anlagen_modus?: string | null; anlagen_mit_rechnung?: boolean | null } | null | undefined): AnlagenModus {
  const m = ag?.anlagen_modus;
  if (m === 'keine' || m === 'separat' || m === 'einbetten') return m;
  return ag?.anlagen_mit_rechnung ? 'separat' : 'keine';
}

// ---------------------------------------------------------------- Quellen + Prüfung

export interface EinbettQuelle {
  tourId: string;
  tourNr: string;
  art: 'protokoll' | 'belege';
  name: string;
  contentType: string;
  /** Datei in OneDrive (Protokoll/Belege-Teil eines Formulars, Belege-Versand-PDF). */
  pfad?: string;
  formularId?: string;
  /** Mail-Anhang (tour_beleg_quellen, Migration 124). */
  mail?: { id: string; mailbox: string; message_id: string; attachment_id: string; internet_message_id: string | null; groesse: number };
  /** Belege aus Mails: Kennzeichen je Beleg (Einzelseiten-Layout). undefined = Seiten unverändert. */
  kennzeichen?: string | null;
  bytes?: number;
}

export interface EinbettPruefung { quellen: EinbettQuelle[]; fehlend: AnlagenFehlend[]; touren: number; urls: Record<string, string> }

export async function pruefeEinbettung(rechnungId: string, umfang: AnlagenUmfang): Promise<EinbettPruefung> {
  const { data: pos, error } = await supabase.from('rechnungspositionen')
    .select('tour_id, zusatz_id, position_nr').eq('rechnung_id', rechnungId).order('position_nr');
  if (error) throw new Error(error.message);
  const positionen = (pos ?? []) as Array<{ tour_id: string | null; zusatz_id: string | null }>;
  const tourIds: string[] = [];
  for (const p of positionen) if (p.tour_id && !tourIds.includes(p.tour_id)) tourIds.push(p.tour_id);
  if (tourIds.length === 0) return { quellen: [], fehlend: [], touren: 0, urls: {} };

  const mitQuellen = umfang.belege && await belegQuellenVorhanden();
  const [tRes, zRes, arten, bqRes, bvRes] = await Promise.all([
    supabase.from('touren').select('id, tour_id, eingang_id, eingang_id_bc, kennzeichen').in('id', tourIds),
    umfang.belege ? supabase.from('tour_zusaetze').select('id, kategorie').in('id', positionen.map((p) => p.zusatz_id).filter((x): x is string => !!x)) : Promise.resolve({ data: [] }),
    umfang.belege ? ladeZusatzArten() : Promise.resolve(new Map<string, boolean>()),
    mitQuellen ? supabase.from('tour_beleg_quellen').select('*').in('tour_id', tourIds).order('mail_datum') : Promise.resolve({ data: [] }),
    umfang.belege ? supabase.from('tour_belege_versand').select('tour_id, gesendet_am, pdf_pfad').in('tour_id', tourIds) : Promise.resolve({ data: [] }),
  ]);
  type T = { id: string; tour_id: string | null; eingang_id: string | null; eingang_id_bc: string | null; kennzeichen: string[] | null };
  const touren = new Map(((tRes.data ?? []) as T[]).map((t) => [t.id, t]));
  const formularIds = [...touren.values()].flatMap((t) => [t.eingang_id, t.eingang_id_bc]).filter((x): x is string => !!x);
  const fRes = formularIds.length
    ? await supabase.from('ausgefuellte_formulare').select('id, pdf_teile').in('id', formularIds)
    : { data: [], error: null };
  if (fRes.error && /pdf_teile/.test(fRes.error.message)) throw new Error('Migration 125 fehlt (Einzel-PDFs) — Einbetten ist erst danach möglich.');
  const teileJeFormular = new Map(((fRes.data ?? []) as Array<{ id: string; pdf_teile: unknown }>).map((f) => [f.id, parsePdfTeile(f.pdf_teile)]));
  const zusaetze = new Map(((zRes.data ?? []) as Array<{ id: string; kategorie: string }>).map((z) => [z.id, z.kategorie]));
  const mailBelege = (bqRes.data ?? []) as Array<{ id: string; tour_id: string; mailbox: string; message_id: string; attachment_id: string; internet_message_id: string | null; name: string; content_type: string; groesse: number; slot: 'hin' | 'rueck' | null }>;
  const versandPdfs = (bvRes.data ?? []) as Array<{ tour_id: string; gesendet_am: string; pdf_pfad: string | null }>;

  const quellen: EinbettQuelle[] = [];
  const fehlend: AnlagenFehlend[] = [];
  for (const id of tourIds) {
    const t = touren.get(id);
    const nr = t?.tour_id ?? id.slice(0, 8);
    const formulare = [t?.eingang_id, t?.eingang_id_bc].filter((x): x is string => !!x);
    if (umfang.protokoll) {
      if (formulare.length === 0) {
        fehlend.push({ tour_id: id, tour_nr: nr, art: 'protokoll', text: `Tour ${nr}: kein Protokoll mit der Tour verknüpft.` });
      }
      for (const fid of formulare) {
        const prot = (teileJeFormular.get(fid) ?? []).filter((x) => x.teil === 'protokoll');
        if (prot.length === 0) {
          fehlend.push({ tour_id: id, tour_nr: nr, art: 'protokoll', text: `Tour ${nr}: Protokoll fehlt — PDFs des Formulars neu erzeugen (Eingänge → „PDFs erzeugen").` });
        }
        for (const p of prot) quellen.push({ tourId: id, tourNr: nr, art: 'protokoll', name: p.filename, contentType: 'application/pdf', pfad: p.onedrive_path, formularId: fid });
      }
    }
    if (umfang.belege) {
      const vorher = quellen.length;
      // a) Belege aus dem Formular (Belege-Teil, Teil 1)
      for (const fid of formulare) {
        for (const b of (teileJeFormular.get(fid) ?? []).filter((x) => x.teil === 'belege')) {
          quellen.push({ tourId: id, tourNr: nr, art: 'belege', name: b.filename, contentType: 'application/pdf', pfad: b.onedrive_path, formularId: fid });
        }
      }
      // b) Belege der Tour aus Mails (Migration 124), Kennzeichen je Beleg; erst Hin, dann Rück
      const mails = mailBelege.filter((m) => m.tour_id === id);
      const sortiert = [...mails.filter((m) => (m.slot ?? 'hin') === 'hin'), ...mails.filter((m) => m.slot === 'rueck')];
      for (const m of sortiert) {
        quellen.push({
          tourId: id, tourNr: nr, art: 'belege', name: m.name, contentType: m.content_type,
          mail: { id: m.id, mailbox: m.mailbox, message_id: m.message_id, attachment_id: m.attachment_id, internet_message_id: m.internet_message_id, groesse: Number(m.groesse ?? 0) },
          kennzeichen: kennzeichenImSlot(t?.kennzeichen, m.slot ?? 'hin'), bytes: Number(m.groesse ?? 0),
        });
      }
      // c) ohne erfasste Mail-Belege: die zuletzt versendeten Belege-PDFs („Belege senden")
      if (mails.length === 0) {
        const v = versandPdfs.filter((x) => x.tour_id === id && x.pdf_pfad).sort((a, b) => b.gesendet_am.localeCompare(a.gesendet_am))[0];
        if (v?.pdf_pfad) quellen.push({ tourId: id, tourNr: nr, art: 'belege', name: v.pdf_pfad.split('/').pop() ?? 'Belege.pdf', contentType: 'application/pdf', pfad: v.pdf_pfad });
      }
      const angekuendigt = positionen.some((p) => p.tour_id === id && p.zusatz_id && zusaetze.has(p.zusatz_id) && zaehltAlsAuslage(zusaetze.get(p.zusatz_id)!, arten));
      if (angekuendigt && quellen.length === vorher) {
        fehlend.push({ tour_id: id, tour_nr: nr, art: 'belege', text: `Tour ${nr}: Belege angekündigt (Auslagen auf der Rechnung), aber keine Belege vorhanden.` });
      }
    }
  }
  // Dateien in OneDrive vorhanden?
  const urls: Record<string, string> = {};
  const pfade = [...new Set(quellen.map((q) => q.pfad).filter((x): x is string => !!x))];
  const da: EinbettQuelle[] = [];
  const info = pfade.length ? await holeDirektUrls(pfade) : {};
  for (const q of quellen) {
    if (!q.pfad) { da.push(q); continue; }
    const i = info[q.pfad];
    if (!i) { fehlend.push({ tour_id: q.tourId, tour_nr: q.tourNr, art: q.art, pfad: q.pfad, text: `Tour ${q.tourNr}: Datei in OneDrive nicht gefunden (${q.name}).` }); continue; }
    urls[q.pfad] = i.url;
    da.push({ ...q, bytes: i.size });
  }
  return { quellen: da, fehlend, touren: tourIds.length, urls };
}

// ---------------------------------------------------------------- Vorbereitung

export type RechnungsFormat = 'zugferd' | 'xrechnung_cii' | 'en16931_cii' | 'pdf';

export interface EinbettVorbereitung {
  format: RechnungsFormat;
  dateiname: string;
  buendel: Uint8Array;
  buendelSha256: string;
  seiten: number;
  dokumente: number;
  /** ZUGFeRD: gerenderte Anlage-Seiten (JPEG). */
  jpegSeiten: Uint8Array[] | null;
  quellen: Array<{ tour_id: string; tour_nr: string; art: string; pfad: string; name: string; sha256: string; bytes: number; seiten: number }>;
  ausgelassen: AnlagenFehlend[];
  /** Geschätzte Größe der Rechnungsdatei (ZUGFeRD-PDF bzw. XML/Lesekopie, größere). */
  geschaetztBytes: number;
}

async function ladeQuelle(q: EinbettQuelle, url: string | undefined): Promise<Uint8Array> {
  if (q.mail) {
    const blob = await belegAnhangLaden({
      id: q.mail.id, gespeichert: true, mailbox: q.mail.mailbox, message_id: q.mail.message_id, attachment_id: q.mail.attachment_id,
      internet_message_id: q.mail.internet_message_id, name: q.name, groesse: q.mail.groesse,
    });
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (url) {
    try { const r = await fetch(url); if (r.ok) return new Uint8Array(await r.arrayBuffer()); } catch { /* Rückfall */ }
  }
  const b = await downloadFromOneDrive(q.pfad!, { formularId: q.formularId ?? null });
  return new Uint8Array(await b.arrayBuffer());
}

export function anlagenDateinameFuer(rechnungsnummer: string): string {
  return `Anlagen_${rechnungsnummer.replace(/[^A-Za-z0-9._-]+/g, '_')}.pdf`;
}

/**
 * Lädt die Quellen, baut die gebündelte Anlagen-PDF und — für ZUGFeRD — die
 * Anlage-Seiten als JPEG. Liefert die geschätzte Größe der Rechnungsdatei
 * (für die Warnung vor dem Erstellen). Speichert nichts.
 */
export async function bereiteEinbettungVor(args: {
  rechnungsnummer: string; format: RechnungsFormat; pruefung: EinbettPruefung; ausgelassen: AnlagenFehlend[];
  onSchritt?: (text: string) => void;
}): Promise<EinbettVorbereitung> {
  const { pruefung } = args;
  const { bildFuerAnlage, pdfSeitenJpeg } = await import('./pdfSeiten');
  const teile: AnlagenTeil[] = [];
  const shas: string[] = [];
  for (const [i, q] of pruefung.quellen.entries()) {
    args.onSchritt?.(`Lade Anlage ${i + 1} von ${pruefung.quellen.length}: ${q.name}`);
    let bytes: Uint8Array;
    try {
      bytes = await ladeQuelle(q, q.pfad ? pruefung.urls[q.pfad] : undefined);
    } catch (e) {
      throw new Error(`Tour ${q.tourNr}: ${q.name} konnte nicht geladen werden (${e instanceof Error ? e.message : e}).`);
    }
    shas.push(await sha256Hex(bytes));
    let typ = q.contentType;
    if (typ.startsWith('image/')) { bytes = await bildFuerAnlage(bytes, typ); typ = 'image/jpeg'; }
    teile.push({ tourNr: q.tourNr, art: q.art, name: q.name, bytes, contentType: typ, ...(q.kennzeichen !== undefined ? { kennzeichen: q.kennzeichen } : {}) });
  }
  args.onSchritt?.('Anlagen-PDF wird zusammengestellt …');
  let erg;
  try {
    erg = await bauAnlagenPdf(teile, { titel: `Anlagen zur Rechnung ${args.rechnungsnummer}`, untertitel: `${pruefung.touren} ${pruefung.touren === 1 ? 'Tour' : 'Touren'} · Protokoll und Belege` });
  } catch (e) {
    if (e instanceof AnlagenTeilFehler) { const q = pruefung.quellen[e.index]; throw new Error(`Tour ${q.tourNr}: ${e.message}`); }
    throw e;
  }
  let jpegSeiten: Uint8Array[] | null = null;
  if (args.format === 'zugferd') {
    jpegSeiten = await pdfSeitenJpeg(erg.bytes, { dpi: 200, qualitaet: 0.85, onSeite: (n, von) => args.onSchritt?.(`Anlage-Seiten für ZUGFeRD: ${n} von ${von}`) });
  }
  const b = erg.bytes.length;
  const basis = 450_000; // Rechnungsseite(n) mit eingebetteter Schrift/Logo
  const xmlAnteil = Math.ceil(b / 3) * 4 + 40_000;
  const geschaetztBytes = args.format === 'zugferd'
    ? basis + xmlAnteil + (jpegSeiten ?? []).reduce((s, j) => s + j.length, 0)
    : args.format === 'pdf' ? basis + b : Math.max(xmlAnteil, basis + b);
  return {
    format: args.format, dateiname: anlagenDateinameFuer(args.rechnungsnummer), buendel: erg.bytes, buendelSha256: await sha256Hex(erg.bytes),
    seiten: erg.seiten, dokumente: teile.length, jpegSeiten, ausgelassen: args.ausgelassen, geschaetztBytes,
    quellen: pruefung.quellen.map((q, i) => ({
      tour_id: q.tourId, tour_nr: q.tourNr, art: q.art, pfad: q.pfad ?? `mail:${q.mail?.mailbox}/${q.mail?.message_id}/${q.mail?.attachment_id}`,
      name: q.name, sha256: shas[i], bytes: q.bytes ?? 0, seiten: erg.seitenJeTeil[i] ?? 0,
    })),
  };
}

// ---------------------------------------------------------------- Anwenden

export function xmlMitBuendel(xml: string, v: EinbettVorbereitung, rechnungsnummer: string): string {
  return ciiMitAnlagen(xml, [{
    kennung: `ANLAGEN-${rechnungsnummer}`,
    beschreibung: `Übergabeprotokoll und Belege zu Rechnung ${rechnungsnummer}`,
    mime: 'application/pdf', dateiname: v.dateiname, daten: v.buendel,
  }]);
}

/** ZUGFeRD: Anlage-Seiten (JPEG) anhängen — bleibt PDF/A-3b, XML/XMP unverändert. */
export async function zugferdMitBuendelSeiten(pdf: Blob, v: EinbettVorbereitung): Promise<Blob> {
  if (!v.jpegSeiten?.length) return pdf;
  const [{ default: fontkit }, { ladeZugferdSchriften }] = await Promise.all([import('@pdf-lib/fontkit'), import('./erechnung/zugferd')]);
  const schriften = await ladeZugferdSchriften();
  const bytes = await zugferdMitAnlagenSeiten(new Uint8Array(await pdf.arrayBuffer()), v.jpegSeiten.map((jpeg, i) => ({
    jpeg, titel: i === 0 ? 'Anlagen zur Rechnung (Übersicht)' : 'Anlage',
  })), { schrift: schriften.regular, fontkit });
  return new Blob([bytes as BlobPart], { type: 'application/pdf' });
}

/** Lesekopie / PDF-Rechnung (kein PDF/A): Seiten der Anlagen-PDF unverändert anhängen. */
export async function pdfMitBuendelSeiten(pdf: Blob, v: EinbettVorbereitung): Promise<Blob> {
  const doc = await PDFDocument.load(new Uint8Array(await pdf.arrayBuffer()), { updateMetadata: false });
  const anl = await PDFDocument.load(v.buendel, { updateMetadata: false });
  for (const s of await doc.copyPages(anl, anl.getPageIndices())) doc.addPage(s);
  const bytes = await doc.save();
  return new Blob([bytes as BlobPart], { type: 'application/pdf' });
}

/**
 * Hält fest, welche Quellen in welcher Fassung eingebettet wurden: die
 * Anlagen-PDF liegt zusätzlich neben der Rechnung (OneDrive, nie
 * überschrieben), der Eintrag in rechnung_anlagen (art „eingebettet") ist
 * unveränderlich. Fehler hier stoppen die bereits archivierte Rechnung nicht.
 */
export async function einbettungFesthalten(rechnung: { id: string; datum: string }, v: EinbettVorbereitung): Promise<string | null> {
  try {
    const { data: alt } = await supabase.from('rechnung_anlagen').select('version').eq('rechnung_id', rechnung.id).order('version', { ascending: false }).limit(1);
    const version = (((alt ?? []) as Array<{ version: number }>)[0]?.version ?? 0) + 1;
    const jahr = rechnung.datum.slice(0, 4);
    const name = version <= 1 ? v.dateiname : v.dateiname.replace(/\.pdf$/i, `_v${version}.pdf`);
    const pfad = `Maja-Logistik/Rechnungen/${jahr}/${name}`;
    await uploadToOneDrive(pfad, new Blob([v.buendel as BlobPart], { type: 'application/pdf' }), { versionieren: true });
    const { error } = await supabase.from('rechnung_anlagen').insert({
      rechnung_id: rechnung.id, version, pdf_pfad: pfad, pdf_sha256: v.buendelSha256, groesse_bytes: v.buendel.length,
      dokumente: v.dokumente, seiten: v.seiten, quellen: v.quellen as unknown as Json, ausgelassen: v.ausgelassen as unknown as Json, art: 'eingebettet',
    });
    if (error) return `Anlagen eingebettet, Vermerk nicht gespeichert: ${error.message}`;
    return null;
  } catch (e) {
    return `Anlagen eingebettet, Ablage der Anlagen-PDF fehlgeschlagen: ${e instanceof Error ? e.message : e}`;
  }
}

export function groessenText(bytes: number): string { return mbText(bytes); }
