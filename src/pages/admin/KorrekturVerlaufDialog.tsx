// Eingänge (Admin): Korrektur-Verlauf eines Formulars — jede Version mit
// alt → neu, Grund, Einverständnis, wer/wann; Original einsehbar;
// „Rückgängig" legt eine NEUE Korrektur auf die alten Werte an.

import { useEffect, useState } from 'react';
import { XIcon } from '../../components/icons';
import { formatDateTime } from '../../lib/touren';
import { datumDe, korrigierbareFelder, ladeKorrekturen, ladeOriginal, wertText, type FormularKorrektur } from '../../lib/formularKorrektur';
import type { FormSchema } from '../../types/db';

export function KorrekturVerlaufDialog({ formularId, titel, schema, onClose, onRueckgaengig }: {
  formularId: string;
  titel: string;
  schema: FormSchema;
  onClose: () => void;
  onRueckgaengig: (werte: Record<string, unknown>, version: number) => void;
}) {
  const [liste, setListe] = useState<FormularKorrektur[] | null>(null);
  const [original, setOriginal] = useState<Record<string, unknown> | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    void ladeKorrekturen([formularId]).then((l) => setListe(l ?? [])).catch((e) => setFehler(String(e)));
  }, [formularId]);
  const felder = korrigierbareFelder(schema);
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-auto bg-maja-ink/40 px-4 py-8" role="dialog" aria-modal="true" aria-label="Korrektur-Verlauf">
      <div className="card w-full max-w-2xl space-y-3 p-5" data-testid="korrektur-verlauf">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-maja-navy">Korrektur-Verlauf — {titel}</h2>
          <button type="button" aria-label="Schließen" onClick={onClose}><XIcon className="h-5 w-5" /></button>
        </div>
        {fehler && <p role="alert" className="text-sm text-red-700">{fehler}</p>}
        <ol className="space-y-2">
          {(liste ?? []).map((k) => (
            <li key={k.id} className="rounded-md border border-maja-navy/10 p-3 text-sm dark:border-slate-700" data-version={k.version}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">Version {k.version}{k.rueckgaengig_von ? ` (macht Version ${k.rueckgaengig_von} rückgängig)` : ''}</span>
                <span className="text-xs text-maja-muted">{formatDateTime(k.erzeugt_am)}{k.erzeugt_von_name ? ` · ${k.erzeugt_von_name}` : ''}</span>
              </div>
              <ul className="mt-1 space-y-0.5">
                {k.aenderungen.map((a) => (
                  <li key={a.feld}>{a.label}: <span className="text-red-700 line-through dark:text-red-300">{wertText(a.alt)}</span> → <span className="text-emerald-700 dark:text-emerald-300">{wertText(a.neu)}</span></li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-maja-muted">Grund: {k.grund} · Einverständnis: {k.einverstaendnis_von} am {datumDe(k.einverstaendnis_datum)}</p>
              <button type="button" className="mt-1 text-xs font-medium text-maja-accent hover:underline"
                      onClick={() => onRueckgaengig(Object.fromEntries(k.aenderungen.map((a) => [a.feld, a.alt])), k.version)}>
                Rückgängig (neue Korrektur auf die vorherigen Werte)
              </button>
            </li>
          ))}
          {liste?.length === 0 && <li className="text-sm text-maja-muted">Noch keine Korrektur.</li>}
        </ol>
        <details onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !original) void ladeOriginal(formularId).then(setOriginal).catch((x) => setFehler(String(x))); }}>
          <summary className="cursor-pointer text-sm font-medium text-maja-navy">Original anzeigen (Stand vor der ersten Korrektur)</summary>
          <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2" data-testid="korrektur-original">
            {original ? felder.map((f) => (
              <div key={f.id}><dt className="text-xs text-maja-muted">{f.label}</dt><dd>{wertText(original[f.id])}</dd></div>
            )) : <span className="text-maja-muted">—</span>}
          </dl>
        </details>
      </div>
    </div>
  );
}
