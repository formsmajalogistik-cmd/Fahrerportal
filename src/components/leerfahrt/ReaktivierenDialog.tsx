// „Leerfahrt reaktivieren" (Migration 130, nur Admin): Vorschau-Dialog.
// Nichts wird gespeichert, bevor „Neue Tour anlegen" bestätigt ist; die
// Datenbankfunktion legt die Tour dann atomar an. Die Leerfahrt bleibt
// unverändert.

import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { berechneTourPreis } from '../../lib/tourPreis';
import { formatDate, formatEuro } from '../../lib/touren';
import { ladeAdminInfos } from '../../lib/interneInfo';
import { leerfahrtGrundText } from '../../lib/leerfahrtGruende';
import {
  BereitsReaktiviertFehler, NICHT_UEBERNOMMEN, UEBERNOMMEN, infoZeile, ladeReaktivierungen, reaktivieren, type Reaktivierung,
} from '../../lib/leerfahrtReaktivierung';
import { FahrerSelect, type FahrerOptionRaw } from '../../pages/touren/FahrerSelect';
import { XIcon } from '../icons';

interface TourBasis {
  id: string; tour_id: string | null; auftraggeber_id: string | null; tourenart: string | null;
  km_hin: number | null; km_rueck: number | null; rueckfuehrung_stadt: string | null; aba_gesamt_km_berechnen: boolean | null;
  ist_e_fahrzeug: boolean | null; ist_sondervereinbarung: boolean | null; verguetung: number | null;
  startdatum: string | null; enddatum: string | null; zeit_start: string | null; zeit_ziel: string | null; zeit_rueckfuehrung: string | null;
  fahrer_id: string | null; start_stadt: string; ziel_stadt: string; kennzeichen: string[] | null;
}

function zahl(t: string): number | null {
  const s = t.trim().replace(/\./g, '').replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}
const zahlText = (n: number | null) => (n == null ? '' : n.toFixed(2).replace('.', ','));

export function ReaktivierenDialog({ tourId, onClose, onFertig, onOpenTour }: {
  tourId: string;
  onClose: () => void;
  /** Nach dem Anlegen (Listen neu laden). */
  onFertig: (neu: { id: string; nr: string | null }) => void;
  onOpenTour?: (id: string) => void;
}) {
  const [tour, setTour] = useState<TourBasis | null>(null);
  const [grund, setGrund] = useState<string | null>(null);
  const [bisher, setBisher] = useState<Reaktivierung[]>([]);
  const [fahrer, setFahrer] = useState<FahrerOptionRaw[]>([]);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);

  const [start, setStart] = useState('');
  const [ende, setEnde] = useState('');
  const [zeiten, setZeiten] = useState({ zeit_start: '', zeit_ziel: '', zeit_rueckfuehrung: '' });
  const [fahrerId, setFahrerId] = useState('');
  const [preis, setPreis] = useState('');
  const [preisQuelle, setPreisQuelle] = useState<string>('');
  const [trotzdem, setTrotzdem] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [erfolg, setErfolg] = useState<{ id: string; nr: string | null } | null>(null);

  useEffect(() => {
    let weg = false;
    void (async () => {
      try {
        const [t, f, infos, bez] = await Promise.all([
          supabase.from('touren').select('id, tour_id, auftraggeber_id, tourenart, km_hin, km_rueck, rueckfuehrung_stadt, aba_gesamt_km_berechnen, '
            + 'ist_e_fahrzeug, ist_sondervereinbarung, verguetung, startdatum, enddatum, zeit_start, zeit_ziel, zeit_rueckfuehrung, fahrer_id, start_stadt, ziel_stadt, kennzeichen')
            .eq('id', tourId).single(),
          supabase.from('fahrer').select('*, user:user_id (email, vorname, nachname)').eq('aktiv', true),
          ladeAdminInfos([tourId]),
          ladeReaktivierungen([tourId]),
        ]);
        if (weg) return;
        if (t.error || !t.data) { setLadeFehler(t.error?.message ?? 'Tour nicht gefunden'); return; }
        const tb = t.data as unknown as TourBasis;
        setTour(tb);
        setFahrer((f.data ?? []) as FahrerOptionRaw[]);
        setFahrerId(tb.fahrer_id ?? '');
        setZeiten({ zeit_start: tb.zeit_start ?? '', zeit_ziel: tb.zeit_ziel ?? '', zeit_rueckfuehrung: tb.zeit_rueckfuehrung ?? '' });
        const info = infos.get(tourId);
        setGrund(leerfahrtGrundText(info?.leerfahrt_grund, info?.leerfahrt_text));
        setBisher(bez.get(tourId)?.als ?? []);
        // Preis: bei Sondervereinbarung der bisherige, sonst nach Preisliste wie bei einer neuen Tour
        if (tb.ist_sondervereinbarung) {
          setPreis(zahlText(tb.verguetung)); setPreisQuelle('Sondervereinbarung — Preis der Leerfahrt vorgeschlagen');
        } else {
          const p = await berechneTourPreis({
            auftraggeberId: tb.auftraggeber_id, tourenart: tb.tourenart, kmHin: tb.km_hin, kmRueck: tb.km_rueck,
            hatRueckfuehrung: !!tb.rueckfuehrung_stadt, abaGesamtKmBerechnen: tb.aba_gesamt_km_berechnen, istEFahrzeug: tb.ist_e_fahrzeug,
          });
          if (weg) return;
          if (p.breakdown) { setPreis(zahlText(p.breakdown.total)); setPreisQuelle('nach Preisliste berechnet'); }
          else setPreisQuelle('keine passende Preisstufe — bitte eintragen');
        }
      } catch (e) {
        if (!weg) setLadeFehler(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { weg = true; };
  }, [tourId]);

  const preisWert = zahl(preis);
  const datumOk = !!start && !!ende && ende >= start;
  const kann = !!tour && datumOk && !Number.isNaN(preisWert) && (preisWert == null || preisWert >= 0) && (bisher.length === 0 || trotzdem) && !busy;

  async function anlegen() {
    if (!tour || !kann) return;
    setBusy(true); setFehler(null);
    try {
      const r = await reaktivieren(tour.id, {
        startdatum: start, enddatum: ende,
        zeit_start: zeiten.zeit_start, zeit_ziel: zeiten.zeit_ziel, zeit_rueckfuehrung: tour.rueckfuehrung_stadt ? zeiten.zeit_rueckfuehrung : null,
        fahrer_id: fahrerId || null, verguetung: preisWert,
        info_zeile: infoZeile(tour.tour_id, tour.startdatum ?? tour.enddatum, grund), grund,
        trotzdem: bisher.length > 0 && trotzdem,
      });
      const neu = { id: r.neue_tour_id, nr: r.neue_tour_nr };
      setErfolg(neu);
      onFertig(neu);
    } catch (e) {
      setFehler(e instanceof BereitsReaktiviertFehler || e instanceof Error ? e.message : 'Anlegen fehlgeschlagen');
    } finally {
      setBusy(false);
    }
  }

  const istRueck = !!tour?.rueckfuehrung_stadt;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-maja-ink/40 px-4 py-8 dark:bg-black/60"
         role="dialog" aria-modal="true" aria-labelledby="reakt-titel">
      <div className="card w-full max-w-2xl space-y-4 p-5 sm:p-6" data-testid="reaktivieren-dialog">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="reakt-titel" className="text-lg font-semibold text-maja-navy">Leerfahrt reaktivieren</h2>
            {tour && (
              <p className="mt-1 text-xs text-maja-muted">
                {tour.tour_id} · {tour.start_stadt} → {tour.ziel_stadt}{tour.rueckfuehrung_stadt ? ` → ${tour.rueckfuehrung_stadt}` : ''}
                {tour.startdatum ? ` · ${formatDate(tour.startdatum)}` : ''}{grund ? ` · Grund: ${grund}` : ''}
              </p>
            )}
            <p className="mt-1 text-xs text-maja-muted">Es entsteht eine neue Tour. Die Leerfahrt bleibt unverändert (Rechnung, Zusätze, Protokolle).</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Schließen" className="rounded-md p-1 text-maja-muted hover:bg-maja-light">
            <XIcon className="h-5 w-5" />
          </button>
        </div>

        {ladeFehler && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:!bg-red-950/50 dark:!text-red-200">{ladeFehler}</p>}
        {!tour && !ladeFehler && <p className="text-sm text-maja-muted">Lade …</p>}

        {erfolg ? (
          <div role="status" data-testid="reaktivieren-erfolg" className="space-y-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:!bg-emerald-950/40 dark:!text-emerald-100">
            <p><strong>Neue Tour {erfolg.nr ?? ''} angelegt.</strong> Die Leerfahrt {tour?.tour_id} bleibt unverändert und verweist auf die neue Tour.</p>
            <p className="text-xs">Die Auftrags-Mail an den Fahrer wird nicht automatisch gesendet — wie bei neuen Touren über den normalen Weg.</p>
            <div className="flex flex-wrap gap-2">
              {onOpenTour && <button type="button" className="btn-primary" onClick={() => onOpenTour(erfolg.id)} data-testid="reaktivieren-oeffnen">Neue Tour öffnen</button>}
              <button type="button" className="btn-secondary" onClick={onClose}>Schließen</button>
            </div>
          </div>
        ) : tour && (
          <>
            {bisher.length > 0 && (
              <div role="alert" data-testid="reaktivieren-bereits" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:!border-amber-500/50 dark:!bg-amber-950/40 dark:!text-amber-100">
                <p className="font-semibold">Bereits reaktiviert als {bisher.map((b) => b.neue_tour_nr ?? '—').join(', ')} — trotzdem eine weitere Tour anlegen?</p>
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="h-4 w-4" checked={trotzdem} onChange={(e) => setTrotzdem(e.target.checked)} data-testid="reaktivieren-trotzdem" />
                  Ja, eine weitere Tour anlegen
                </label>
              </div>
            )}

            <fieldset className="grid gap-3 sm:grid-cols-2">
              <legend className="label sm:col-span-2">Neuer Termin (Pflicht)</legend>
              <div>
                <label htmlFor="rk-start" className="label">Startdatum</label>
                <input id="rk-start" type="date" className="input" value={start} required
                       onChange={(e) => { setStart(e.target.value); if (!ende || ende < e.target.value) setEnde(e.target.value); }} />
              </div>
              <div>
                <label htmlFor="rk-ende" className="label">Enddatum</label>
                <input id="rk-ende" type="date" className="input" value={ende} required min={start || undefined} onChange={(e) => setEnde(e.target.value)} />
              </div>
              <div>
                <label htmlFor="rk-zs" className="label">Zeit Abholung</label>
                <input id="rk-zs" className="input" value={zeiten.zeit_start} onChange={(e) => setZeiten((z) => ({ ...z, zeit_start: e.target.value }))} placeholder="z.B. 08:00" />
              </div>
              <div>
                <label htmlFor="rk-zz" className="label">Zeit Zustellung</label>
                <input id="rk-zz" className="input" value={zeiten.zeit_ziel} onChange={(e) => setZeiten((z) => ({ ...z, zeit_ziel: e.target.value }))} placeholder="z.B. 14:00" />
              </div>
              {istRueck && (
                <div>
                  <label htmlFor="rk-zr" className="label">Zeit Rückführung</label>
                  <input id="rk-zr" className="input" value={zeiten.zeit_rueckfuehrung} onChange={(e) => setZeiten((z) => ({ ...z, zeit_rueckfuehrung: e.target.value }))} />
                </div>
              )}
              {start && ende && ende < start && <p role="alert" className="text-sm text-red-700 sm:col-span-2">Das Enddatum liegt vor dem Startdatum.</p>}
            </fieldset>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="rk-fahrer" className="label">Fahrer</label>
                <FahrerSelect id="rk-fahrer" value={fahrerId} onChange={setFahrerId} fahrer={fahrer} />
              </div>
              <div>
                <label htmlFor="rk-preis" className="label">Preis netto (€)</label>
                <input id="rk-preis" className="input" inputMode="decimal" value={preis} onChange={(e) => setPreis(e.target.value)} data-testid="reaktivieren-preis" />
                <p className="mt-1 text-xs text-maja-muted" data-testid="reaktivieren-preisquelle">
                  {preisQuelle}{tour.verguetung != null ? ` · Leerfahrt: ${formatEuro(tour.verguetung)} (bleibt unverändert)` : ''}
                </p>
                {Number.isNaN(preisWert) && <p role="alert" className="text-xs text-red-700">Bitte eine gültige Zahl eintragen.</p>}
              </div>
            </div>

            <div className="grid gap-3 text-xs sm:grid-cols-2">
              <div className="rounded-lg border border-emerald-200 p-3 dark:!border-emerald-500/40" data-testid="reaktivieren-uebernommen">
                <p className="mb-1 font-semibold text-emerald-800 dark:!text-emerald-200">Wird übernommen</p>
                <ul className="list-disc space-y-0.5 pl-4 text-maja-ink">
                  {UEBERNOMMEN.map((x) => <li key={x}>{x}</li>)}
                  {(tour.kennzeichen ?? []).length > 0 && <li>Kennzeichen: {(tour.kennzeichen ?? []).join(', ')}</li>}
                </ul>
              </div>
              <div className="rounded-lg border border-slate-200 p-3 dark:!border-slate-600" data-testid="reaktivieren-nicht">
                <p className="mb-1 font-semibold text-maja-navy">Wird nicht übernommen</p>
                <ul className="list-disc space-y-0.5 pl-4 text-maja-muted">
                  {NICHT_UEBERNOMMEN.map((x) => <li key={x}>{x}</li>)}
                </ul>
              </div>
            </div>
            <p className="text-xs text-maja-muted">
              Interne Info der neuen Tour (nur Admin): „{infoZeile(tour.tour_id, tour.startdatum ?? tour.enddatum, grund)}"
            </p>

            {fehler && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:!bg-red-950/50 dark:!text-red-200">{fehler}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Abbrechen</button>
              <button type="button" className="btn-primary" onClick={() => void anlegen()} disabled={!kann} data-testid="reaktivieren-anlegen">
                {busy ? 'Wird angelegt …' : 'Neue Tour anlegen'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
