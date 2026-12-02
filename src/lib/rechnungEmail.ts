// Vorlage der Rechnungs-Mail (Einstellungen → E-Mail-Vorlagen).
//
// Der Standard ist wortgleich mit dem bisher fest eingebauten Text
// (RechnungEmailDialog): ohne gespeicherte Vorlage ändert sich nichts.
// Der E-Rechnungs-Hinweis bleibt fest im Code (erechnung/texte.ts).

import { formatDate, formatEuro } from './touren';
import type { Platzhalter, VorlageWerte } from './emailVorlagen';

export const RECHNUNG_EMAIL_KEY = 'rechnung_email';

export const DEFAULT_RECHNUNG_EMAIL: VorlageWerte & { anlagen_satz: string } = {
  from: 'mail_inbox_1',
  subject: 'Rechnung {rechnungsnummer} — Maja-Logistik',
  body: 'Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie die Rechnung {rechnungsnummer} vom {datum}.\n\nRechnungsbetrag: {brutto} (brutto)',
  anlagen_satz: 'Die Anlagen zur Rechnung finden Sie in der separaten PDF-Datei.',
};

export const RECHNUNG_PLATZHALTER: Platzhalter[] = [
  { token: '{rechnungsnummer}', label: 'Rechnungsnummer' },
  { token: '{datum}', label: 'Rechnungsdatum' },
  { token: '{brutto}', label: 'Rechnungsbetrag brutto' },
  { token: '{auftraggeber}', label: 'Auftraggeber' },
  { token: '{niederlassung}', label: 'Niederlassung' },
];

export function parseRechnungEmail(raw: unknown): typeof DEFAULT_RECHNUNG_EMAIL {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_RECHNUNG_EMAIL };
  const o = raw as Record<string, unknown>;
  const text = (k: 'subject' | 'body' | 'anlagen_satz') =>
    (typeof o[k] === 'string' && (o[k] as string).trim() ? (o[k] as string) : DEFAULT_RECHNUNG_EMAIL[k]);
  return {
    from: o.from === 'mail_inbox_2' ? 'mail_inbox_2' : 'mail_inbox_1',
    subject: text('subject'), body: text('body'), anlagen_satz: text('anlagen_satz'),
  };
}

export interface RechnungMailDaten {
  rechnungsnummer: string; datum: string; brutto_summe: number;
  auftraggeber?: string | null; niederlassung?: string | null;
}

export function rechnungPlatzhalterWerte(r: RechnungMailDaten): Record<string, string> {
  return {
    rechnungsnummer: r.rechnungsnummer,
    datum: formatDate(r.datum),
    brutto: formatEuro(Number(r.brutto_summe)),
    auftraggeber: r.auftraggeber ?? '',
    niederlassung: r.niederlassung ?? '',
  };
}

/** Einfaches Ersetzen (keine Zeilen-Logik) — damit der Standard exakt dem bisherigen Text entspricht. */
export function ersetze(text: string, werte: Record<string, string>): string {
  return text.replace(/\{([a-z_]+)\}/g, (m, k: string) => (k in werte ? werte[k] : m));
}

export function rechnungMailText(
  v: typeof DEFAULT_RECHNUNG_EMAIL, r: RechnungMailDaten, opt: { anlagen: boolean; erechnungHinweis: string | null },
): { subject: string; body: string } {
  const w = rechnungPlatzhalterWerte(r);
  let body = ersetze(v.body, w);
  if (opt.anlagen) body += `\n\n${ersetze(v.anlagen_satz, w)}`;
  if (opt.erechnungHinweis) body += `\n\n${opt.erechnungHinweis}`;
  return { subject: ersetze(v.subject, w), body };
}
