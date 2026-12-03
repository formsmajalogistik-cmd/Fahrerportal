// E-Mail-Vorlagen — zentrale Übersicht (Einstellungen → E-Mail-Vorlagen).
//
// Hier stehen ALLE Mail-Texte der App: wo sie liegen, wer sie wo bearbeitet.
// Bearbeitbar auf der Seite (ohne Umbau des jeweiligen Versandwegs):
//   * Auftrags-Mail an den Fahrer      app_settings.auftrags_email
//   * Belege-Mail (Zusätze → Belege senden)  app_settings.belege_email
//   * Rechnungs-Mail (inkl. Anlagen-Satz)    app_settings.rechnung_email
//   * Formular-Mails (je Formular-Vorlage)   formular_templates.email_config
// Die übrigen Texte sind fest im Code und werden nur angezeigt (mit dem
// Ort, an dem sie beim Versand noch geändert werden können).
//
// Gespeicherte Texte werden NIE umgeschrieben; die Standardtexte sind
// wortgleich mit dem bisherigen Verhalten.

import { supabase } from './supabase';
import { AUFTRAGS_PLATZHALTER, DEFAULT_AUFTRAGS_EMAIL } from './auftragsEmail';
import { DEFAULT_BELEGE_EMAIL } from './belegeSenden';
import { DEFAULT_RECHNUNG_EMAIL, RECHNUNG_PLATZHALTER } from './rechnungEmail';
import { MAIL_HINWEIS_ERECHNUNG, MAIL_HINWEIS_ZUGFERD } from './erechnung/texte';

export type VorlageId = 'auftrag' | 'belege' | 'rechnung';

export interface Platzhalter { token: string; label: string }

export interface VorlageDef {
  id: VorlageId;
  name: string;
  zweck: string;
  /** Wer die Mail bekommt. */
  empfaenger: string;
  /** app_settings-Key. */
  key: string;
  platzhalter: Platzhalter[];
  /** Zusätzliches Textfeld (nur Rechnung: Satz bei Anlagen). */
  zusatzFeld?: { feld: 'anlagen_satz'; label: string; hilfe: string };
  hinweis?: string;
}

/**
 * Belege-Mail geht an den Auftraggeber: das Fahrer-Honorar ist dort kein
 * zulässiger Platzhalter (sonst wie die Auftrags-Mail).
 */
const BELEGE_PLATZHALTER = [
  ...AUFTRAGS_PLATZHALTER.filter((p) => p.token !== '{fahrer_honorar}'),
  { token: '{kennzeichen_liste}', label: 'Alle Kennzeichen (ABA/ABC: Hin, Rück)' },
];

export const VORLAGEN: VorlageDef[] = [
  {
    id: 'auftrag', name: 'Auftrags-Mail an Fahrer', key: 'auftrags_email',
    zweck: 'Tour-Ansicht → „Auftrag per E-Mail versenden". Betreff und Text sind beim Versand noch änderbar.',
    empfaenger: 'Fahrer der Tour',
    platzhalter: AUFTRAGS_PLATZHALTER,
    hinweis: 'Die Vergütung des Auftraggebers ist bewusst kein Platzhalter. {fahrer_honorar} (Honorar des Fahrers) ist zulässig und steht im Standardtext.',
  },
  {
    id: 'belege', name: 'Belege-Mail', key: 'belege_email',
    zweck: 'Dialog „Zusätze hinzufügen" → „Belege senden" (mit Belege-PDF, ein Beleg je Seite).',
    empfaenger: 'Auftraggeber (vorbelegt, änderbar)',
    platzhalter: BELEGE_PLATZHALTER,
    hinweis: 'Geht an den Auftraggeber: Vergütung und Fahrer-Honorar sind keine Platzhalter.',
  },
  {
    id: 'rechnung', name: 'Rechnungs-Mail', key: 'rechnung_email',
    zweck: 'Rechnung → „Per E-Mail versenden" (auch Probeversand). Betreff und Text sind beim Versand noch änderbar.',
    empfaenger: 'Rechnungsadresse des Auftraggebers bzw. der Niederlassung',
    platzhalter: RECHNUNG_PLATZHALTER,
    zusatzFeld: {
      feld: 'anlagen_satz', label: 'Satz bei Anlagen-PDF',
      hilfe: 'Wird nur angefügt, wenn die Anlagen (Protokoll/Belege) als separate PDF mitgehen.',
    },
    hinweis: 'Der Hinweis zur E-Rechnung wird bei E-Rechnungen automatisch angefügt und ist hier nicht änderbar (siehe unten).',
  },
];

export function vorlageDef(id: string | undefined): VorlageDef | null {
  return VORLAGEN.find((v) => v.id === id) ?? null;
}

export interface VorlageWerte { from: 'mail_inbox_1' | 'mail_inbox_2'; subject: string; body: string; anlagen_satz?: string }

export function standardWerte(id: VorlageId): VorlageWerte {
  if (id === 'auftrag') return { ...DEFAULT_AUFTRAGS_EMAIL };
  if (id === 'belege') return { ...DEFAULT_BELEGE_EMAIL };
  return { ...DEFAULT_RECHNUNG_EMAIL };
}

/** Platzhalter im Text, die die Vorlage nicht kennt (für die Fehlermeldung beim Speichern). */
export function unbekanntePlatzhalter(text: string, erlaubt: Platzhalter[]): string[] {
  const ok = new Set(erlaubt.map((p) => p.token));
  const gefunden = text.match(/\{[^{}\s]*\}/g) ?? [];
  return [...new Set(gefunden.filter((t) => !ok.has(t)))];
}

export function pruefeVorlage(def: VorlageDef, w: VorlageWerte): string | null {
  const texte = [w.subject, w.body, def.zusatzFeld ? (w[def.zusatzFeld.feld] ?? '') : ''];
  const unbekannt = [...new Set(texte.flatMap((t) => unbekanntePlatzhalter(t, def.platzhalter)))];
  if (!w.subject.trim()) return 'Der Betreff darf nicht leer sein.';
  if (!w.body.trim()) return 'Der Text darf nicht leer sein.';
  if (unbekannt.length) {
    return `Unbekannte Platzhalter: ${unbekannt.join(', ')}. Bitte nur die angebotenen Platzhalter verwenden.`;
  }
  return null;
}

export interface Aenderung { am: string | null; von: string | null }

/** „Zuletzt geändert am/von" je Key (von nur mit Migration 123). */
export async function ladeAenderungen(keys: string[]): Promise<Record<string, Aenderung>> {
  const out: Record<string, Aenderung> = {};
  let zeilen: Array<{ key: string; updated_at: string; geaendert_von?: string | null }> = [];
  const mit = await supabase.from('app_settings').select('key, updated_at, geaendert_von').in('key', keys);
  if (!mit.error) zeilen = (mit.data ?? []) as typeof zeilen;
  else {
    const ohne = await supabase.from('app_settings').select('key, updated_at').in('key', keys);
    zeilen = (ohne.data ?? []) as typeof zeilen;
  }
  const namen = await benutzerNamen(zeilen.map((z) => z.geaendert_von).filter((x): x is string => !!x));
  for (const z of zeilen) out[z.key] = { am: z.updated_at ?? null, von: z.geaendert_von ? (namen[z.geaendert_von] ?? null) : null };
  return out;
}

export async function benutzerNamen(ids: string[]): Promise<Record<string, string>> {
  const eindeutig = [...new Set(ids)];
  if (eindeutig.length === 0) return {};
  const { data } = await supabase.from('app_users').select('id, vorname, nachname, email').in('id', eindeutig);
  const out: Record<string, string> = {};
  for (const u of (data ?? []) as Array<{ id: string; vorname: string | null; nachname: string | null; email: string | null }>) {
    out[u.id] = [u.vorname, u.nachname].filter(Boolean).join(' ').trim() || u.email || 'unbekannt';
  }
  return out;
}

export async function ladeVorlageRoh(key: string): Promise<unknown> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', key).maybeSingle();
  return (data as { value?: unknown } | null)?.value ?? null;
}

export async function speichereVorlage(key: string, w: VorlageWerte): Promise<void> {
  const wert: Record<string, string> = { from: w.from, subject: w.subject, body: w.body };
  if (w.anlagen_satz !== undefined) wert.anlagen_satz = w.anlagen_satz;
  const { error } = await supabase.from('app_settings').upsert({ key, value: wert }, { onConflict: 'key' });
  if (error) throw new Error(error.message);
}

/** Feste Texte (nur Anzeige) — wo sie stehen und wo sie beim Versand änderbar sind. */
export interface FesteVorlage { name: string; zweck: string; betreff: string; text: string; bearbeiten: string; link?: string }

export const FESTE_VORLAGEN: FesteVorlage[] = [
  {
    name: 'Gutschrift / Storno / Teilgutschrift', zweck: 'Gutschrift → „Per E-Mail versenden"',
    betreff: '{Bezeichnung} {Nummer} — Maja-Logistik',
    text: 'Sehr geehrte Damen und Herren,\n\nanbei erhalten Sie die {Bezeichnung} {Nummer} vom {Datum}.\n\nBetrag: {Betrag} (brutto)',
    bearbeiten: 'Text je Versand im Dialog; die Bezeichnung („Gutschrift") unter Einstellungen → Gutschriften.',
    link: '/einstellungen/gutschriften',
  },
  {
    name: 'Hinweis E-Rechnung (XML)', zweck: 'Wird an Rechnungs-/Gutschrift-Mails mit E-Rechnung angefügt',
    betreff: '—', text: MAIL_HINWEIS_ERECHNUNG,
    bearbeiten: 'Fest im Code (Wortlaut zur E-Rechnung, bewusst nicht über die Oberfläche änderbar).',
  },
  {
    name: 'Hinweis ZUGFeRD', zweck: 'Wird bei ZUGFeRD-Rechnungen angefügt',
    betreff: '—', text: MAIL_HINWEIS_ZUGFERD,
    bearbeiten: 'Fest im Code (wie oben).',
  },
  {
    name: 'Brief per E-Mail', zweck: 'Brief → „Per E-Mail senden"',
    betreff: '{Betreff des Briefs} — Maja-Logistik', text: 'Guten Tag,\n\nanbei erhalten Sie unser Schreiben {Nr}.\n\nMit freundlichen Grüßen',
    bearbeiten: 'Text je Versand im Dialog. Brief-Vorlagen betreffen den Brief selbst, nicht die Mail.',
    link: '/einstellungen/brief-vorlagen',
  },
  {
    name: 'Tour-Ablehnung', zweck: 'Tourenliste → Tour ablehnen (an den Einreicher)',
    betreff: 'Tour {Nr} abgelehnt', text: 'Guten Tag,\n\nIhre eingereichte Tour {Nr} wurde abgelehnt.\n\nGrund: {Grund (falls angegeben)}\n\nBei Fragen melden Sie sich gern.', bearbeiten: 'Fest im Code.',
  },
  {
    name: 'Tour-Änderungs-Info (an Maja)', zweck: 'Auftraggeber ändert eine bestätigte Tour',
    betreff: 'Tour geändert: Tour {Nr} ({Auftraggeber})', text: 'Tabelle der geänderten Felder (Server).', bearbeiten: 'Fest im Server-Code.',
  },
  {
    name: 'Zugang-Antwort (Greimel)', zweck: 'Antwort „Bitte Zugang {Nummer}" auf die Ursprungs-Mail',
    betreff: 'AW: …', text: 'Bitte Zugang {Nummer}', bearbeiten: 'Fest im Code.',
  },
  {
    name: 'Info bei Änderung der Login-Adresse', zweck: 'Konto → E-Mail-Adresse geändert',
    betreff: 'Ihre Anmeldeadresse für das Maja-Logistik Fahrerportal wurde geändert',
    text: 'Hallo {Name},\n\nIhre Anmeldeadresse … wurde geändert.\n\nNeue Adresse: {Adresse} …', bearbeiten: 'Fest im Server-Code.',
  },
];
