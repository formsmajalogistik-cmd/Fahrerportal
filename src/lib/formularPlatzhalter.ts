// Platzhalter der Formular-Mails (Template-Editor und E-Mail-Vorlagen).
// Schema-Felder inkl. Adress-Unterfelder plus die abgeleiteten Werte, die
// submissionEmails beim Versand auflöst.

import { ADDRESS_LABEL, ADDRESS_SUBFIELDS, type FormSchema } from '../types/db';

export interface PlaceholderToken {
  /** Der Platzhalter, der ins Pattern eingefügt wird, inkl. der geschweiften Klammern. */
  token: string;
  /** Optionale Beschriftung — z.B. „adresse.straße" mit Umlaut. */
  label?: string;
}

export function formularPlatzhalter(schema: FormSchema): PlaceholderToken[] {
  const out: PlaceholderToken[] = [];
  const seen = new Set<string>();
  const add = (token: string, label?: string) => {
    if (seen.has(token)) return;
    seen.add(token);
    out.push({ token, label });
  };
  // Schema-Felder
  for (const s of schema.sections ?? []) {
    for (const f of s.fields ?? []) {
      if (f.type === 'address') {
        for (const sub of ADDRESS_SUBFIELDS) {
          add(`{${f.id}.${sub}}`, `${f.id}.${ADDRESS_LABEL[sub].toLowerCase()}`);
        }
      } else {
        add(`{${f.id}}`);
      }
    }
  }
  // Abgeleitete Platzhalter — sind nicht im Schema, der submissionEmails
  // Helper befüllt sie aus dem Template / Profil. Schema-Felder mit
  // gleichem Namen überschreiben sie beim Auflösen.
  add('{template_name}', 'Template-Name');
  add('{datum}', 'Einreichungs-Datum');
  add('{fahrer_name}', 'Fahrer-Anzeigename');
  add('{kennzeichen}', 'KFZ-Kennzeichen (Feld kennzeichen)');
  add('{stadt_start}');
  add('{stadt_ziel}');
  add('{fin}');
  add('{kundenname}');
  add('{auftraggeber}');
  return out;
}
