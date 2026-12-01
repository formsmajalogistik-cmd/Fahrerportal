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
