// Tour-Detail (nur Admin, Migration 130): Bezug zwischen Leerfahrt und
// Reaktivierung — mit Links, ganzer Kette, Aktion „Leerfahrt reaktivieren"
// und „Reaktivierung zurücknehmen" (nur solange die neue Tour unberührt ist).

import { useEffect, useState } from 'react';
import { ladeLeerfahrten } from '../../lib/leerfahrt';
import { ladeKette, sperrgrund, zuruecknehmen, type KettenGlied } from '../../lib/leerfahrtReaktivierung';
import { formatDate } from '../../lib/touren';
import { ReaktivierenDialog } from './ReaktivierenDialog';

export function ReaktivierungLeiste({ tourId, stand, onOpenTour, onChanged, onGeloescht }: {
  tourId: string;
  /** Neu laden, wenn sich der Zähler ändert (z.B. Leerfahrt gesetzt/entfernt). */
  stand?: unknown;
  onOpenTour?: (id: string) => void;
  onChanged: () => void;
  /** Diese Tour wurde durch „zurücknehmen" gelöscht. */
  onGeloescht: (leerfahrtId: string | null) => void;
}) {
  const [kette, setKette] = useState<KettenGlied[]>([]);
  const [istLeerfahrt, setIstLeerfahrt] = useState(false);
  const [neu, setNeu] = useState(0);
  const [dialog, setDialog] = useState(false);
  const [frage, setFrage] = useState<{ grund: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  useEffect(() => {
    let weg = false;
    void Promise.all([ladeKette(tourId).catch(() => []), ladeLeerfahrten([tourId])]).then(([k, l]) => {
      if (weg) return;
      setKette(k); setIstLeerfahrt(!l.fehlt && l.map.has(tourId));
    });
    return () => { weg = true; };
  }, [tourId, stand, neu]);

  const ich = kette.find((g) => g.tour_id === tourId) ?? null;
  const vorgaenger = ich?.vorgaenger_id ? kette.find((g) => g.tour_id === ich.vorgaenger_id) ?? null : null;
  const nachfolger = kette.filter((g) => g.vorgaenger_id === tourId);
  const link = (g: KettenGlied) => (onOpenTour && g.tour_id !== tourId
    ? <button type="button" className="font-semibold underline hover:no-underline" onClick={() => onOpenTour(g.tour_id)}>{g.tour_nr ?? 'Tour'}</button>
    : <strong>{g.tour_nr ?? 'Tour'}</strong>);

  async function rueckFrage() {
    if (!ich?.reaktivierung_id) return;
    setFehler(null);
    try { setFrage({ grund: await sperrgrund(ich.reaktivierung_id) }); } catch (e) { setFehler(e instanceof Error ? e.message : String(e)); }
  }
  async function zuruck() {
    if (!ich?.reaktivierung_id) return;
    setBusy(true); setFehler(null);
    try {
      const r = await zuruecknehmen(ich.reaktivierung_id);
      setFrage(null);
      onGeloescht(r.leerfahrt_id);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }

  const hatBezug = !!vorgaenger || nachfolger.length > 0;
  if (!hatBezug && !istLeerfahrt) return null;
  return (
    <div className="mb-4 space-y-2 rounded-lg border border-violet-300 bg-violet-50/70 px-3 py-2 text-sm text-violet-950 dark:!border-violet-400/40 dark:!bg-violet-950/40 dark:!text-violet-100"
         data-testid="reaktivierung-leiste">
      {vorgaenger && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span data-testid="reaktivierung-von">
            Reaktivierung der Leerfahrt {link(vorgaenger)}{vorgaenger.startdatum ? ` vom ${formatDate(vorgaenger.startdatum)}` : ''}.
          </span>
          {ich?.reaktivierung_id && (
            <button type="button" className="btn-secondary px-2.5 py-1 text-xs" onClick={() => void rueckFrage()} data-testid="reaktivierung-zuruecknehmen">
              Reaktivierung zurücknehmen
            </button>
          )}
        </div>
      )}
      {nachfolger.length > 0 && (
        <div data-testid="reaktivierung-als">
          Reaktiviert als{' '}
          {nachfolger.map((g, i) => (
            <span key={g.tour_id}>{i > 0 && ', '}{link(g)}{g.startdatum ? ` am ${formatDate(g.startdatum)}` : ''}</span>
          ))}.
        </div>
      )}
      {kette.length > 2 && (
        <div className="text-xs" data-testid="reaktivierung-kette">
          Kette:{' '}
          {kette.map((g, i) => (
            <span key={g.tour_id}>
              {i > 0 && <span aria-hidden="true">{g.tiefe === kette[i - 1].tiefe ? ' · ' : ' → '}</span>}
              {g.tour_id === tourId ? <strong className="underline decoration-dotted">{g.tour_nr}</strong> : link(g)}
              {g.ist_leerfahrt && <span className="ml-1 rounded bg-slate-200 px-1 text-[10px] font-semibold uppercase text-slate-700 dark:!bg-slate-600 dark:!text-slate-100">Leerfahrt</span>}
            </span>
          ))}
        </div>
      )}
      {istLeerfahrt && (
        <div className="flex justify-end">
          <button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={() => setDialog(true)} data-testid="leerfahrt-reaktivieren">
            Leerfahrt reaktivieren
          </button>
        </div>
      )}
      {fehler && <p role="alert" className="text-xs text-red-700 dark:!text-red-300">{fehler}</p>}

      {dialog && (
        <ReaktivierenDialog tourId={tourId} onClose={() => setDialog(false)}
                            onFertig={() => { setNeu((n) => n + 1); onChanged(); }}
                            onOpenTour={onOpenTour ? (id) => { setDialog(false); onOpenTour(id); } : undefined} />
      )}
      {frage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-maja-ink/40 px-4 dark:bg-black/60" role="dialog" aria-modal="true">
          <div className="card w-full max-w-md space-y-3 p-5 text-maja-ink">
            <h2 className="text-lg font-semibold text-maja-navy">Reaktivierung zurücknehmen?</h2>
            {frage.grund ? (
              <p className="text-sm" data-testid="reaktivierung-gesperrt">{frage.grund} Bitte die Tour stattdessen bearbeiten.</p>
            ) : (
              <p className="text-sm">Diese Tour ({ich?.tour_nr}) wird gelöscht. Die Leerfahrt {vorgaenger?.tour_nr} bleibt unverändert und verweist nicht mehr auf sie.</p>
            )}
            {fehler && <p role="alert" className="text-sm text-red-700">{fehler}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setFrage(null)} disabled={busy} data-testid="reaktivierung-frage-schliessen">{frage.grund ? 'Schließen' : 'Abbrechen'}</button>
              {!frage.grund && (
                <button type="button" className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                        onClick={() => void zuruck()} disabled={busy} data-testid="reaktivierung-zuruecknehmen-ok">
                  {busy ? '…' : 'Zurücknehmen (Tour löschen)'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
