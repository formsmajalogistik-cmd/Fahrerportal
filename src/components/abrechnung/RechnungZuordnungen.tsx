// Rechnungsansicht (nur Admin): manuelle Abrechnungszuordnungen
// (Migration 129). An einer manuellen Position „Mit Tour/Zusatz
// verknüpfen", Abschnitt „Manuell zugeordnet" mit Link zur Tour und
// „Zuordnung entfernen". Funktioniert auch bei gesperrten E-Rechnungen —
// am Beleg ändert sich nichts.

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { zuordnungGilt, type Zuordnung } from '../../lib/abrechnungZuordnung';
import type { useRechnungZuordnungen } from '../../lib/useRechnungZuordnungen';
import { formatDateTime } from '../../lib/touren';
import { TourPickerDialog } from '../../pages/admin/TourPickerDialog';
import { AlsBerechnetDialog, type AlsBerechnetDialogProps } from './AlsBerechnetDialog';
import { ZuordnungEntfernenDialog } from './TourAbrechnung';

export interface RechnungKopf {
  id: string; rechnungsnummer: string | null; status: string; datum: string; auftraggeber_id: string | null;
  niederlassung_id: string | null; rechnungsadresse_firma: string | null; storniert_am?: string | null;
}

type Daten = ReturnType<typeof useRechnungZuordnungen>;

function zielText(z: Zuordnung, tourNr: Map<string, string>): string {
  const tid = z.tour_id ?? z.zusatz?.tour_id ?? '';
  const nr = tourNr.get(tid) ?? 'Tour';
  return z.zusatz_id ? `${nr} · Zusatz ${z.zusatz?.kategorie ?? ''}` : nr;
}

/** Unter einer manuellen Position: verknüpfte Touren/Zusätze + Aktion. */
export function PositionZuordnung({ positionId, daten, onVerknuepfen }: { positionId: string; daten: Daten; onVerknuepfen: (positionId: string) => void }) {
  if (!daten.verfuegbar) return null;
  const hier = daten.liste.filter((z) => z.rechnungsposition_id === positionId);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5" data-testid="position-zuordnung">
      {hier.map((z) => (
        <span key={z.id} className="rounded-full border border-dashed border-indigo-400 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:!bg-indigo-950 dark:!text-indigo-200">
          ↔ {zielText(z, daten.tourNr)}
        </span>
      ))}
      <button type="button" className="text-xs font-medium text-maja-accent underline hover:no-underline dark:!text-sky-300"
              onClick={() => onVerknuepfen(positionId)} data-testid="position-verknuepfen">
        Mit Tour/Zusatz verknüpfen
      </button>
    </div>
  );
}

/**
 * Abschnitt „Manuell zugeordnet" + Ablauf „verknüpfen" (Tour suchen →
 * Dialog mit fester Rechnung). `verknuepfen` steuert der Aufrufer, damit
 * die Aktion auch aus der Positionstabelle startet.
 */
export function RechnungZuordnungenAbschnitt({ rechnung, daten, verknuepfen, setVerknuepfen, onChanged }: {
  rechnung: RechnungKopf; daten: Daten;
  verknuepfen: { positionId: string | null } | null;
  setVerknuepfen: (v: { positionId: string | null } | null) => void;
  onChanged?: () => void;
}) {
  const [tourId, setTourId] = useState<string | null>(null);
  const [entfernen, setEntfernen] = useState<Zuordnung | null>(null);
  if (!daten.verfuegbar) return null;
  const storniert = rechnung.status === 'storniert' || !!rechnung.storniert_am;
  const fest: AlsBerechnetDialogProps['festeRechnung'] = { ...rechnung, positionId: verknuepfen?.positionId ?? null };
  const fertig = () => { daten.neuLaden(); onChanged?.(); };

  return (
    <section className="card space-y-2 p-5" data-testid="rechnung-manuell-zugeordnet">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-maja-navy">Manuell zugeordnet</h2>
        {!storniert && (
          <button type="button" className="btn-secondary text-sm" onClick={() => setVerknuepfen({ positionId: null })} data-testid="rechnung-zuordnen">
            Tour/Zusatz zuordnen
          </button>
        )}
      </div>
      <p className="text-xs text-maja-muted">
        Touren und Auslagen, die als manuelle Position auf dieser Rechnung stehen. Sie gelten als berechnet;
        die Rechnung selbst bleibt unverändert.{storniert ? ' Rechnung storniert — die Zuordnungen gelten nicht mehr.' : ''}
      </p>
      {daten.liste.length === 0 ? (
        <p className="text-sm text-maja-muted">Keine.</p>
      ) : (
        <ul className="divide-y divide-maja-navy/10 text-sm dark:!divide-slate-600">
          {daten.liste.map((z) => {
            const tid = z.tour_id ?? z.zusatz?.tour_id ?? null;
            return (
              <li key={z.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" data-testid="rechnung-zuordnung">
                {tid ? (
                  <Link to={`/touren?tour=${encodeURIComponent(tid)}`} className="font-medium text-maja-accent underline hover:no-underline dark:!text-sky-300">
                    {zielText(z, daten.tourNr)}
                  </Link>
                ) : <span>{zielText(z, daten.tourNr)}</span>}
                {!zuordnungGilt(z) && <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:!bg-slate-600 dark:!text-slate-100">gilt nicht (storniert)</span>}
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

      {verknuepfen && !tourId && (
        <TourPickerDialog
          titel="Tour/Zusatz verknüpfen"
          beschreibung="Tour auswählen — im nächsten Schritt Tour und/oder Zusätze wählen."
          onClose={() => setVerknuepfen(null)}
          onPick={(id) => setTourId(id)}
        />
      )}
      {verknuepfen && tourId && (
        <AlsBerechnetDialog
          tourIds={[tourId]} festeRechnung={fest}
          onClose={() => { setTourId(null); setVerknuepfen(null); }}
          onSaved={() => { setTourId(null); setVerknuepfen(null); fertig(); }}
        />
      )}
      {entfernen && (
        <ZuordnungEntfernenDialog zuordnung={entfernen} beschreibung={entfernen.zusatz_id ? 'Der Zusatz' : 'Die Tour'}
                                  onClose={() => setEntfernen(null)} onEntfernt={() => { setEntfernen(null); fertig(); }} />
      )}
    </section>
  );
}
