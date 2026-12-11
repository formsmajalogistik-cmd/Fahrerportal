// Eingänge (Admin): Formular(e) „ohne Tour erledigt" markieren — mit
// optionaler Notiz — und den Verlauf einer Markierung anzeigen.

import { useState } from 'react';
import { XIcon } from '../../components/icons';
import { formatDateTime } from '../../lib/touren';
import {
  OHNE_TOUR_AKTION, ladeOhneTourProtokoll, ohneTourEntfernen, ohneTourSetzen,
  type OhneTourEintrag, type OhneTourInfo,
} from '../../lib/formularOhneTour';

export function OhneTourDialog({ ids, titel, onClose, onDone }: {
  ids: string[];
  /** z.B. Kennzeichen des Formulars, bei Mehrfachauswahl leer */
  titel?: string | null;
  onClose: () => void;
  onDone: (anzahl: number) => void;
}) {
  const [notiz, setNotiz] = useState('');
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  async function los() {
    setBusy(true); setFehler(null);
    try { onDone(await ohneTourSetzen(ids, notiz)); } catch (e) { setFehler(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-auto bg-maja-ink/40 px-4 py-8" role="dialog" aria-modal="true" aria-label="Ohne Tour erledigt">
      <div className="card w-full max-w-md space-y-3 p-5" data-testid="ohne-tour-dialog">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-maja-navy">
            {ids.length === 1 ? 'Ohne Tour erledigt' : `${ids.length} Formulare ohne Tour erledigen`}
          </h2>
          <button type="button" aria-label="Schließen" onClick={onClose}><XIcon className="h-5 w-5" /></button>
        </div>
        <p className="text-sm text-maja-muted">
          {titel ? <><span className="font-medium text-maja-ink">{titel}</span>: </> : null}
          verschwindet aus „nicht verknüpft" und aus dem Eingänge-Zähler. PDFs, Dateien und versendete Mails bleiben unverändert.
          Rückgängig jederzeit; beim späteren Verknüpfen wird die Markierung automatisch entfernt.
        </p>
        <div>
          <label htmlFor="ohne-tour-notiz" className="label">Notiz (optional)</label>
          <textarea id="ohne-tour-notiz" className="input min-h-[4rem]" maxLength={500} placeholder="z.B. Testformular, Sonderfahrt ohne Auftrag …"
                    value={notiz} onChange={(e) => setNotiz(e.target.value)} />
        </div>
        {fehler && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:!bg-red-900/40 dark:!text-red-100">{fehler}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Abbrechen</button>
          <button type="button" className="btn-primary" onClick={() => void los()} disabled={busy}>{busy ? 'Speichert …' : 'Ohne Tour erledigt'}</button>
        </div>
      </div>
    </div>
  );
}

/** Hinweis an der Karte: wer/wann/Notiz, Verlauf, „Markierung entfernen". */
export function OhneTourHinweis({ info, formularId, onEntfernt }: {
  info: OhneTourInfo;
  formularId: string;
  onEntfernt: () => void;
}) {
  const [verlauf, setVerlauf] = useState<OhneTourEintrag[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  async function entfernen() {
    setBusy(true); setFehler(null);
    try { await ohneTourEntfernen(formularId); onEntfernt(); } catch (e) { setFehler(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return (
    <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-maja-ink dark:border-slate-700 dark:bg-slate-800/60" data-testid="ohne-tour-hinweis">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <span className="font-semibold">Ohne Tour erledigt</span> · {formatDateTime(info.gesetzt_am)}{info.gesetzt_von_name ? ` · ${info.gesetzt_von_name}` : ''}
          {info.notiz && <span className="block text-maja-muted">Notiz: {info.notiz}</span>}
        </span>
        <button type="button" className="font-medium text-maja-accent hover:underline" disabled={busy} onClick={() => void entfernen()}>
          Markierung entfernen
        </button>
      </div>
      <details className="mt-1" onToggle={(e) => {
        if ((e.target as HTMLDetailsElement).open && verlauf === null) void ladeOhneTourProtokoll(formularId).then(setVerlauf).catch((x) => setFehler(String(x)));
      }}>
        <summary className="cursor-pointer text-maja-muted">Protokoll</summary>
        <ul className="mt-1 space-y-0.5" data-testid="ohne-tour-protokoll">
          {(verlauf ?? []).map((v) => (
            <li key={v.id}>{formatDateTime(v.wann)} · {OHNE_TOUR_AKTION[v.aktion]}{v.wer_name ? ` · ${v.wer_name}` : ''}{v.notiz ? ` — ${v.notiz}` : ''}</li>
          ))}
          {verlauf?.length === 0 && <li className="text-maja-muted">—</li>}
        </ul>
      </details>
      {fehler && <p role="alert" className="mt-1 text-red-700">{fehler}</p>}
    </div>
  );
}
