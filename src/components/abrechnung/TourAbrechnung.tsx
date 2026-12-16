// Tour-Detail (nur Admin): manuelle Abrechnungszuordnungen der Tour und
// ihrer Zusätze (Migration 129) — Liste mit Link zur Rechnung, „Zuordnung
// entfernen" (jederzeit, auch bei gesperrten E-Rechnungen), Aktion „Als
// berechnet markieren" und Änderungsprotokoll. Dazu das Badge je Zusatz.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ladeZuordnungProtokoll, ladeZuordnungen, zuordnungBeleg, zuordnungEntfernen, zuordnungGilt,
  type Zuordnung, type ZuordnungProtokoll,
} from '../../lib/abrechnungZuordnung';
import type { RechnungRef } from '../../lib/auslagenStatus';
import { formatDateTime } from '../../lib/touren';
import { AlsBerechnetDialog } from './AlsBerechnetDialog';

/** Bestätigung „Zuordnung entfernen" — über Tour-Dialogen (z-50). */
export function ZuordnungEntfernenDialog({ zuordnung, beschreibung, onClose, onEntfernt }: {
  zuordnung: Zuordnung; beschreibung: string; onClose: () => void; onEntfernt: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  async function ok() {
    setBusy(true); setFehler(null);
    try { await zuordnungEntfernen(zuordnung.id); onEntfernt(); } catch (e) { setFehler(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-maja-ink/40 px-4 dark:bg-black/60" role="dialog" aria-modal="true">
      <div className="card w-full max-w-md space-y-3 p-5">
        <h2 className="text-lg font-semibold text-maja-navy">Zuordnung entfernen?</h2>
        <p className="text-sm text-maja-ink">
          {beschreibung} gilt danach wieder als <strong>nicht berechnet</strong>. Die Rechnung selbst
          ({zuordnungBeleg(zuordnung)}) bleibt unverändert.
        </p>
        {fehler && <p role="alert" className="text-sm text-red-700">{fehler}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Abbrechen</button>
          <button type="button" className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                  onClick={() => void ok()} disabled={busy} data-testid="zuordnung-entfernen-ok">
            {busy ? '…' : 'Zuordnung entfernen'}
          </button>
        </div>
      </div>
    </div>
  );
}

function BelegLink({ z }: { z: Zuordnung }) {
  if (!z.rechnung_id) return <span className="font-medium">{zuordnungBeleg(z)}</span>;
  return <Link to={`/rechnungen/${z.rechnung_id}`} className="font-medium text-maja-accent underline hover:no-underline">{zuordnungBeleg(z)}</Link>;
}

/**
 * Abschnitt „Manuell als berechnet markiert" im Tour-Detail.
 * `stand` lädt neu (z.B. nach Änderungen an Zusätzen); onChanged meldet
 * eigene Änderungen nach oben (Listen-Badges, Zusatz-Badges).
 */
export function TourAbrechnungZuordnungen({ tourId, zusatzNamen, stand, onChanged }: {
  tourId: string; zusatzNamen: Map<string, string>; stand: unknown; onChanged: () => void;
}) {
  const [liste, setListe] = useState<Zuordnung[] | null>(null);
  const [verfuegbar, setVerfuegbar] = useState(true);
  const [protokoll, setProtokoll] = useState<ZuordnungProtokoll[]>([]);
  const [neu, setNeu] = useState(0);
  const [dialog, setDialog] = useState(false);
  const [entfernen, setEntfernen] = useState<Zuordnung | null>(null);

  useEffect(() => {
    let weg = false;
    void (async () => {
      try {
        const r = await ladeZuordnungen({ tourIds: [tourId] });
        if (weg) return;
        setVerfuegbar(r.verfuegbar);
        setListe(r.liste);
        if (r.verfuegbar) { const p = await ladeZuordnungProtokoll(tourId); if (!weg) setProtokoll(p); }
      } catch (e) { console.warn('[TourAbrechnung]', e); if (!weg) setListe([]); }
    })();
    return () => { weg = true; };
  }, [tourId, stand, neu]);

  if (!verfuegbar || liste === null) return null;
  const beschreibung = (z: Zuordnung) => (z.zusatz_id ? `Zusatz „${zusatzNamen.get(z.zusatz_id) ?? z.zusatz?.kategorie ?? 'Zusatz'}"` : 'Die Tour');
  const fertig = () => { setNeu((n) => n + 1); onChanged(); };

  return (
    <div className="sm:col-span-2 rounded-lg border border-dashed border-indigo-300 px-3 py-2 dark:!border-indigo-400/50" data-testid="tour-abrechnung-zuordnungen">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-maja-muted">Manuell als berechnet markiert</span>
        <button type="button" className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setDialog(true)} data-testid="tour-als-berechnet">
          Als berechnet markieren
        </button>
      </div>
      {liste.length === 0 ? (
        <p className="mt-1 text-xs text-maja-muted">Keine manuelle Zuordnung.</p>
      ) : (
        <ul className="mt-2 space-y-1.5 text-sm">
          {liste.map((z) => {
            const gilt = zuordnungGilt(z);
            return (
              <li key={z.id} className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="tour-zuordnung">
                <span className="text-maja-ink">{z.zusatz_id ? `Zusatz ${zusatzNamen.get(z.zusatz_id) ?? z.zusatz?.kategorie ?? ''}` : 'Tour'}</span>
                <span className="text-maja-muted">→</span>
                <BelegLink z={z} />
                {!gilt && <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:!bg-slate-600 dark:!text-slate-100">storniert — gilt nicht</span>}
                {z.notiz && <span className="text-xs text-maja-muted">„{z.notiz}"</span>}
                <span className="text-xs text-maja-muted">{z.erstellt_von_name ?? ''} {formatDateTime(z.erstellt_am)}</span>
                <button type="button" className="ml-auto text-xs font-medium text-red-700 underline hover:no-underline dark:!text-red-300"
                        onClick={() => setEntfernen(z)} data-testid="zuordnung-entfernen">
                  Zuordnung entfernen
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {protokoll.length > 0 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-maja-muted">Protokoll ({protokoll.length})</summary>
          <ul className="mt-1 space-y-1">
            {protokoll.map((p) => (
              <li key={p.id} className="flex flex-wrap gap-x-2" data-testid="zuordnung-protokoll">
                <span className="text-maja-muted">{formatDateTime(p.wann)}</span>
                <span className="text-maja-ink">
                  {p.zusatz_id ? `Zusatz ${zusatzNamen.get(p.zusatz_id) ?? ''}` : 'Tour'}{' '}
                  {p.aktion === 'gesetzt' ? 'als berechnet markiert' : 'Zuordnung entfernt'}:{' '}
                  {p.rechnungsnummer ?? (p.extern_nummer ? `extern ${p.extern_nummer}` : 'Entwurf')}
                  {p.grund ? ` (${p.grund})` : ''}
                </span>
                <span className="text-maja-muted">{p.wer_name ?? ''}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {dialog && (
        <AlsBerechnetDialog tourIds={[tourId]} onClose={() => setDialog(false)} onSaved={() => { setDialog(false); fertig(); }} />
      )}
      {entfernen && (
        <ZuordnungEntfernenDialog zuordnung={entfernen} beschreibung={beschreibung(entfernen)}
                                  onClose={() => setEntfernen(null)} onEntfernt={() => { setEntfernen(null); fertig(); }} />
      )}
    </div>
  );
}

/**
 * Badge je Zusatz: „Abgerechnet Re-…" (echte Position) bzw.
 * „Abgerechnet Re-… (manuell)" (gestrichelt) — sonst die Aktion
 * „Als berechnet markieren".
 */
export function ZusatzAbrechnungBadge({ refs, onMarkieren }: { refs: RechnungRef[] | undefined; onMarkieren?: () => void }) {
  if (refs && refs.length > 0) {
    const manuell = refs.every((r) => r.manuell);
    return (
      <span data-testid={manuell ? 'zusatz-abgerechnet-manuell' : 'zusatz-abgerechnet'}
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${manuell
              ? 'border border-dashed border-indigo-400 bg-indigo-50 text-indigo-700 dark:!bg-indigo-950 dark:!text-indigo-200'
              : 'bg-indigo-100 text-indigo-700 dark:!bg-indigo-900/60 dark:!text-indigo-100'}`}>
        Abgerechnet {refs.map((r) => r.nr).join(', ')}
      </span>
    );
  }
  if (!onMarkieren) return null;
  return (
    <button type="button" onClick={onMarkieren} data-testid="zusatz-als-berechnet"
            className="rounded-full border border-dashed border-maja-navy/25 px-2 py-0.5 text-[10px] font-semibold text-maja-muted hover:bg-maja-light dark:!border-slate-500 dark:!text-slate-200">
      Als berechnet markieren
    </button>
  );
}
