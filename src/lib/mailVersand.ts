// Zentraler Mailversand mit großen Anhängen (Client-Seite).
//
// Der Server (api/emails) sendet über Entwurf → Anhänge (Upload-Session
// ab 3 MB) → Senden. Der Browser
//   * schickt Anhänge, die schon in OneDrive liegen, nur als Pfad,
//   * lädt eigene Dateien vorher in Teilstücken nach
//     Maja-Logistik/_Versand/<Versand-ID>/ (nach dem Versand gelöscht),
//   * vergibt je Mail eine Versand-ID (kein Doppelversand bei Wiederholung),
//   * fragt ab einer einstellbaren Gesamtgröße nach (trotzdem senden /
//     Bilder verkleinern / auf mehrere Mails aufteilen).
// Öffentliche Freigabe-Links werden NICHT erzeugt.

import { supabase } from './supabase';

export const MAIL_GROESSE_KEY = 'mail_groesse';
/** Ab dieser Gesamtgröße wird nachgefragt (viele Empfänger-Server lehnen größere Mails ab). */
export const STANDARD_WARN_MB = 20;
/** Grenze des Postfachs (Exchange Online Standard: 35 MB, im Admin Center bis 150 MB). */
export const STANDARD_MAX_MB = 35;
/** Eigene Dateien ab dieser Größe gehen über den Upload statt eingebettet (Vercel-Grenze ~4,5 MB inkl. Base64). */
export const EINGEBETTET_MAX = 2 * 1024 * 1024;
export const VERSAND_TEMP_ORDNER = 'Maja-Logistik/_Versand';

export interface MailGrenzen { warnMb: number; maxMb: number }

let grenzenCache: Promise<MailGrenzen> | null = null;
export function ladeMailGrenzen(): Promise<MailGrenzen> {
  if (!grenzenCache) {
    grenzenCache = (async () => {
      const { data } = await supabase.from('app_settings').select('value').eq('key', MAIL_GROESSE_KEY).maybeSingle();
      const v = (data as { value?: { warn_mb?: number; max_mb?: number } } | null)?.value ?? {};
      const warnMb = Number(v.warn_mb) > 0 ? Number(v.warn_mb) : STANDARD_WARN_MB;
      const maxMb = Number(v.max_mb) > 0 ? Number(v.max_mb) : STANDARD_MAX_MB;
      return { warnMb: Math.min(warnMb, maxMb), maxMb };
    })().catch(() => ({ warnMb: STANDARD_WARN_MB, maxMb: STANDARD_MAX_MB }));
  }
  return grenzenCache;
}
export async function speichereMailGrenzen(g: MailGrenzen): Promise<void> {
  const { error } = await supabase.from('app_settings')
    .upsert({ key: MAIL_GROESSE_KEY, value: { warn_mb: g.warnMb, max_mb: g.maxMb } }, { onConflict: 'key' });
  if (error) throw new Error(error.message);
  grenzenCache = null;
}

export function neueVersandId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

export function mbText(bytes: number): string {
  return `${(bytes / 1048576).toLocaleString('de-DE', { maximumFractionDigits: 1, minimumFractionDigits: bytes < 10 * 1048576 ? 1 : 0 })} MB`;
}

/** Bytes einer Base64-Zeichenkette (ohne sie zu dekodieren). */
export function base64Bytes(b64: string): number {
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

/**
 * Teilt Anhänge (in Reihenfolge) in Gruppen, die jeweils unter `grenze`
 * bleiben. Ein einzelner Anhang über der Grenze bildet eine eigene Gruppe.
 */
export function aufteilenNachGroesse<T extends { groesse: number }>(liste: T[], grenze: number): T[][] {
  const gruppen: T[][] = [];
  let akt: T[] = []; let summe = 0;
  for (const a of liste) {
    if (akt.length > 0 && summe + a.groesse > grenze) { gruppen.push(akt); akt = []; summe = 0; }
    akt.push(a); summe += a.groesse;
  }
  if (akt.length > 0) gruppen.push(akt);
  return gruppen.length > 0 ? gruppen : [[]];
}

export function teilBetreff(betreff: string, i: number, n: number): string {
  return n > 1 ? `${betreff} (Teil ${i} von ${n})` : betreff;
}

// ---------------------------------------------------------------- Rückfrage

export type VersandEntscheidung = 'senden' | 'verkleinern' | 'aufteilen' | 'abbrechen';
export interface VersandAnfrage {
  gesamtBytes: number;
  grenzen: MailGrenzen;
  /** Anzahl Mails beim Aufteilen (null = Aufteilen nicht möglich, z.B. Antwort). */
  teile: number | null;
  /** Gibt es Bilder, die sich verkleinern lassen? */
  verkleinerbar: boolean;
}
type Frager = (a: VersandAnfrage) => Promise<VersandEntscheidung>;
let frager: Frager | null = null;
/** Die Oberfläche (VersandGroesseProvider) meldet sich hier an. */
export function registriereVersandFrager(f: Frager | null): void { frager = f; }
/** Ist eine Oberfläche für die Rückfrage angemeldet (Admin)? */
export function versandFragerAktiv(): boolean { return frager !== null; }

/**
 * Ab der Hinweis-Schwelle nachfragen. Ohne angemeldete Oberfläche (z.B.
 * Fahrer-App) wird wie bisher gesendet — die Postfach-Grenze meldet dann
 * der Server verständlich.
 */
export async function versandEntscheidung(a: Omit<VersandAnfrage, 'grenzen'>): Promise<VersandEntscheidung> {
  const grenzen = await ladeMailGrenzen();
  if (a.gesamtBytes <= grenzen.warnMb * 1048576 || !frager) return 'senden';
  return frager({ ...a, grenzen });
}

// ---------------------------------------------------------------- Fortschritt

type Melder = (text: string | null) => void;
let melder: Melder | null = null;
export function registriereVersandMelder(m: Melder | null): void { melder = m; }
export function versandStatus(text: string | null): void { melder?.(text); }
