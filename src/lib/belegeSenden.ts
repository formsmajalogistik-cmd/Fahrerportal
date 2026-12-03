// „Belege senden" aus dem Dialog „Zusätze hinzufügen" (Protokollierung).
//
// Wiederverwendet wird, was der Versand in „Eingänge" nutzt:
//   * Empfänger-Vorschläge (Favoriten + Auftraggeber-Adressen, useEmailOptions)
//   * Absender-Postfach (Standard wie in Eingänge: mail_inbox_2/Protokollierung)
//   * Signatur des Profils (bodyWithSignatureHtml)
//   * Versand über sendEmail → api/emails eingang-send (seit dem neuen
//     Versandweg auch mit großen Anhängen)
// Betreff/Text kommen aus einer Vorlage mit den Tour-Platzhaltern der
// Auftrags-Mail ({tour_id}, {kennzeichen}, {stadt_ziel}, {enddatum} …).
// Das Belege-PDF baut derselbe Generator wie im Belege-Reiter
// (Kennzeichen je Beleg).

import { supabase } from './supabase';
import type { Json } from '../types/supabase';
import { fetchAttachmentBlob, findeVerschobenenAnhang, MailError, type MailDetail } from './emails';

export const BELEGE_EMAIL_KEY = 'belege_email';

export interface BelegeEmailVorlage { from: 'mail_inbox_1' | 'mail_inbox_2'; subject: string; body: string }

export const DEFAULT_BELEGE_EMAIL: BelegeEmailVorlage = {
  from: 'mail_inbox_2',
  subject: 'Belege {tour_id} — {kennzeichen} — {stadt_ziel}, {enddatum}',
  body: [
    'Sehr geehrte Damen und Herren,',
    '',
    'anbei die Belege zum Auftrag {tour_id}.',
    '',
    'Kennzeichen: {kennzeichen}',
    'Kennzeichen Rück: {kennzeichen_rueck}',
    'Zielort: {stadt_ziel}',
    'Datum: {enddatum}',
    'Kunde: {kundenname}',
    '',
    'Mit freundlichen Grüßen',
  ].join('\n'),
};

export async function ladeBelegeEmailVorlage(): Promise<BelegeEmailVorlage> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', BELEGE_EMAIL_KEY).maybeSingle();
  const v = (data as { value?: Partial<BelegeEmailVorlage> } | null)?.value;
  if (!v || typeof v !== 'object') return DEFAULT_BELEGE_EMAIL;
  return {
    from: v.from === 'mail_inbox_1' ? 'mail_inbox_1' : 'mail_inbox_2',
    subject: typeof v.subject === 'string' && v.subject.trim() ? v.subject : DEFAULT_BELEGE_EMAIL.subject,
    body: typeof v.body === 'string' && v.body.trim() ? v.body : DEFAULT_BELEGE_EMAIL.body,
  };
}

export async function speichereBelegeEmailVorlage(v: BelegeEmailVorlage): Promise<void> {
  const { error } = await supabase.from('app_settings')
    .upsert({ key: BELEGE_EMAIL_KEY, value: v as unknown as Json }, { onConflict: 'key' });
  if (error) throw new Error(error.message);
}

/** Kennung eines Belegs aus einer Mail (für „schon versendet"). */
export function belegQuelle(messageId: string, attachmentId: string): string {
  return `${messageId}/${attachmentId}`;
}

export interface BelegeVersand {
  id: string;
  gesendet_am: string;
  gesendet_von_name: string | null;
  an: string[];
  cc: string[];
  betreff: string;
  pdf_pfad: string | null;
  anzahl_belege: number;
  quellen: string[];
}

/** Bisherige „Belege senden"-Vorgänge der Tour (null = Migration 122 fehlt). */
export async function ladeBelegeVersand(tourId: string): Promise<BelegeVersand[] | null> {
  const { data, error } = await supabase.from('tour_belege_versand')
    .select('id, gesendet_am, gesendet_von_name, an, cc, betreff, pdf_pfad, anzahl_belege, quellen')
    .eq('tour_id', tourId).order('gesendet_am', { ascending: false });
  if (error) return null;
  return (data ?? []) as unknown as BelegeVersand[];
}

export async function belegeVersandEintragen(e: {
  tour_id: string; an: string[]; cc: string[]; betreff: string; pdf_pfad: string; anzahl_belege: number; quellen: string[]; kennzeichen: string[];
}): Promise<void> {
  const { error } = await supabase.from('tour_belege_versand').insert(e);
  if (error) throw new Error(error.message);
}

/** Mail-Anhänge, die als Beleg taugen (wie beim Belege-Import: Bilder/PDF, ohne Signatur-Logos). */
export function istBelegAnhang(a: { contentType: string; isInline?: boolean; size: number }): boolean {
  const bild = a.contentType.startsWith('image/');
  const pdf = a.contentType === 'application/pdf';
  if (!bild && !pdf) return false;
  if (bild && a.isInline && a.size > 0 && a.size < 50 * 1024) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Belege je Tour (Migration 124) — gesammelt senden bei ABA/ABC
// ---------------------------------------------------------------------------
// Die Anhänge bleiben in der Mail; gespeichert wird nur der Verweis
// (Postfach, Nachricht, Anhang, Herkunft, Kennzeichen-Platz). So findet
// „Belege senden" aus jeder Stelle (Zusätze-Dialog, Tour-Detail, Eingänge)
// alle Belege der Tour — auch aus einer zweiten Mail.


export interface BelegQuelle {
  id: string;
  tour_id: string;
  quelle: string;
  mailbox: string;
  message_id: string;
  attachment_id: string;
  internet_message_id: string | null;
  name: string;
  content_type: string;
  groesse: number;
  mail_datum: string | null;
  absender: string | null;
  betreff: string | null;
  slot: 'hin' | 'rueck' | null;
  erfasst_am: string;
}

let quellenSchema: Promise<boolean> | null = null;
/** Ist Migration 124 eingespielt? */
export function belegQuellenVorhanden(): Promise<boolean> {
  if (!quellenSchema) {
    quellenSchema = (async () => {
      const { error } = await supabase.from('tour_beleg_quellen').select('id').limit(1);
      if (!error) return true;
      quellenSchema = null;
      return false;
    })();
  }
  return quellenSchema;
}

/** Alle erfassten Belege der Tour (leer ohne Migration 124). */
export async function ladeBelegQuellen(tourId: string): Promise<BelegQuelle[]> {
  if (!(await belegQuellenVorhanden())) return [];
  const { data, error } = await supabase.from('tour_beleg_quellen').select('*').eq('tour_id', tourId).order('mail_datum', { ascending: true }).order('erfasst_am');
  if (error) return [];
  return (data ?? []) as unknown as BelegQuelle[];
}

/**
 * Merkt sich die Beleg-Anhänge einer Mail-Konversation für die Tour.
 * Schon erfasste bleiben unverändert (auch ihr Kennzeichen-Platz).
 */
export async function belegeErfassen(tourId: string, mailbox: string, thread: MailDetail[], slot: 'hin' | 'rueck' | null): Promise<number> {
  if (!(await belegQuellenVorhanden())) return 0;
  const zeilen = thread.flatMap((m) => m.attachments.filter(istBelegAnhang).map((a) => ({
    tour_id: tourId, quelle: belegQuelle(m.id, a.id), mailbox, message_id: m.id, attachment_id: a.id,
    internet_message_id: m.internetMessageId ?? null, name: a.name, content_type: a.contentType, groesse: a.size ?? 0,
    mail_datum: m.receivedDateTime || null, absender: m.from?.address ?? m.from?.name ?? null, betreff: m.subject || null, slot,
  })));
  if (zeilen.length === 0) return 0;
  const { error } = await supabase.from('tour_beleg_quellen').upsert(zeilen, { onConflict: 'tour_id,quelle', ignoreDuplicates: true });
  if (error) throw new Error(error.message);
  return zeilen.length;
}

export async function belegSlotSetzen(id: string, slot: 'hin' | 'rueck'): Promise<void> {
  const { error } = await supabase.from('tour_beleg_quellen').update({ slot }).eq('id', id);
  if (error) throw new Error(error.message);
}

/**
 * Lädt den Anhang. Wurde die Mail inzwischen verschoben (Graph-id ändert
 * sich), wird sie über die internetMessageId wiedergefunden und der
 * Verweis aktualisiert.
 */
export async function belegAnhangLaden(q: Pick<BelegQuelle, 'id' | 'mailbox' | 'message_id' | 'attachment_id' | 'internet_message_id' | 'name' | 'groesse'> & { gespeichert: boolean }): Promise<Blob> {
  try {
    return await fetchAttachmentBlob({ mailbox: q.mailbox, messageId: q.message_id, attachmentId: q.attachment_id, disposition: 'attachment' });
  } catch (e) {
    const status = e instanceof MailError ? e.status : 0;
    if (!q.internet_message_id || (status !== 404 && status !== 400 && status !== 500)) throw e;
    const neu = await findeVerschobenenAnhang({ mailbox: q.mailbox, internetMessageId: q.internet_message_id, name: q.name, size: q.groesse });
    if (!neu) throw new Error(`Beleg „${q.name}" nicht mehr im Postfach gefunden (Mail gelöscht?).`);
    if (q.gespeichert) {
      await supabase.from('tour_beleg_quellen').update({ message_id: neu.messageId, attachment_id: neu.attachmentId }).eq('id', q.id);
    }
    return fetchAttachmentBlob({ mailbox: q.mailbox, messageId: neu.messageId, attachmentId: neu.attachmentId, disposition: 'attachment' });
  }
}

// ---- Vermerk „Belege noch nicht versendet" -------------------------------

export interface BelegeVermerk { tour_id: string; gesetzt_am: string; hinweis: string | null }

/** Vermerke (nur Admin; leer ohne Migration 124). */
export async function ladeBelegeVermerke(tourIds?: string[]): Promise<Map<string, BelegeVermerk>> {
  const out = new Map<string, BelegeVermerk>();
  if (!(await belegQuellenVorhanden())) return out;
  let q = supabase.from('tour_belege_vermerk').select('tour_id, gesetzt_am, hinweis');
  if (tourIds) {
    if (tourIds.length === 0) return out;
    q = q.in('tour_id', tourIds);
  }
  const { data, error } = await q;
  if (error) return out;
  for (const v of (data ?? []) as BelegeVermerk[]) out.set(v.tour_id, v);
  return out;
}

export async function belegeVermerkSetzen(tourId: string, hinweis: string | null): Promise<void> {
  const { error } = await supabase.from('tour_belege_vermerk').upsert({ tour_id: tourId, hinweis }, { onConflict: 'tour_id' });
  if (error) throw new Error(error.message);
}
