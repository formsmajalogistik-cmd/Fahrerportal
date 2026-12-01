// Kennzeichen (Hin/Rück) und FIN einer Tour direkt im Dialog „Zusätze
// hinzufügen" anzeigen und korrigieren — ohne den Dialog zu verlassen.
//
// Gleiche Regeln wie in der Tour-Bearbeitung: getrimmt, Großbuchstaben,
// Kennzeichen [Hin, Rück] (Rück nur bei ABA/ABC); ungewöhnliches Format
// ist nur ein Hinweis (provisorische/ausländische Kennzeichen bleiben
// möglich). Die Zusätze folgen dem neuen Kennzeichen über die Datenbank
// (Migration 121); abgerechnete Zusätze und Rechnungen bleiben unverändert.
import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { kennzeichenAuffaellig } from '../lib/onedrivePaths';
import { istZweiKennzeichen, kennzeichenHinweis, kennzeichenVorschau } from '../lib/zusatzKennzeichen';

export interface FahrzeugTour {
  id: string;
  tourenart: string | null;
  kennzeichen: string[] | null;
  fin: string | null;
  fin_rueck: string | null;
}

interface Props {
  tour: FahrzeugTour;
  /** Rechnungsnummern, auf denen die Tour steht (Hinweis). */
  rechnungen: string[];
  /** Nach dem Speichern: Meldung anzeigen und Tour/Zusätze neu laden. */
  onGespeichert: (meldung: string) => void;
  onFehler: (meldung: string) => void;
}

const STIFT = (
  <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" className="h-3.5 w-3.5">
    <path d="M13.586 3.586a2 2 0 1 1 2.828 2.828l-.793.793-2.828-2.828.793-.793ZM11.379 5.793 3 14.172V17h2.828l8.38-8.379-2.83-2.828Z" />
  </svg>
);

export function TourFahrzeugBearbeiten({ tour, rechnungen, onGespeichert, onFehler }: Props) {
  const zwei = istZweiKennzeichen(tour.tourenart);
  const [offen, setOffen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hin, setHin] = useState('');
  const [rueck, setRueck] = useState('');
  const [fin, setFin] = useState('');
  const [finRueck, setFinRueck] = useState('');

  function bearbeiten() {
    setHin(tour.kennzeichen?.[0] ?? '');
    setRueck(tour.kennzeichen?.[1] ?? '');
    setFin(tour.fin ?? '');
    setFinRueck(tour.fin_rueck ?? '');
    setOffen(true);
  }

  async function uebernehmen() {
    const kzHin = hin.trim().toUpperCase();
    const kzRueck = zwei ? rueck.trim().toUpperCase() : '';
    const kennzeichen: string[] = [];
    if (kzHin || kzRueck) kennzeichen.push(kzHin);
    if (kzRueck) kennzeichen.push(kzRueck);
    const alt = (tour.kennzeichen ?? []).map((k) => k.trim());
    const kzGeaendert = kennzeichen.length !== alt.length || kennzeichen.some((k, i) => k !== alt[i]);
    const finNeu = fin.trim().toUpperCase() || null;
    const finRueckNeu = zwei ? (finRueck.trim().toUpperCase() || null) : (tour.fin_rueck ?? null);
    const patch: { kennzeichen?: string[]; fin?: string | null; fin_rueck?: string | null } = {};
    if (kzGeaendert) patch.kennzeichen = kennzeichen;
    if (finNeu !== (tour.fin ?? null)) patch.fin = finNeu;
    if (zwei && finRueckNeu !== (tour.fin_rueck ?? null)) patch.fin_rueck = finRueckNeu;
    if (Object.keys(patch).length === 0) { setOffen(false); return; }

    setBusy(true);
    const vorschau = kzGeaendert ? await kennzeichenVorschau(tour.id, kennzeichen) : null;
    const { error } = await supabase.from('touren').update(patch).eq('id', tour.id);
    if (error) { setBusy(false); onFehler(error.message); return; }

    // Änderungsprotokoll der Tour (nur Admin lesbar, keine Benachrichtigung).
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user.id ?? null;
    const jetzt = new Date().toISOString();
    const eintraege: Array<{ feld: string; alt: string | null; neu: string | null }> = [];
    if (kzGeaendert) eintraege.push({ feld: 'kennzeichen', alt: alt.filter(Boolean).join(', ') || null, neu: kennzeichen.filter(Boolean).join(', ') || null });
    if ('fin' in patch) eintraege.push({ feld: 'fin', alt: tour.fin ?? null, neu: finNeu });
    if ('fin_rueck' in patch) eintraege.push({ feld: 'fin_rueck', alt: tour.fin_rueck ?? null, neu: finRueckNeu });
    const { error: pErr } = await supabase.from('tour_aenderungen').insert(eintraege.map((e) => ({
      tour_id: tour.id, geaendert_von: uid, feld: e.feld, wert_alt: e.alt, wert_neu: e.neu,
      quelle: 'kennzeichen', gesehen_am: jetzt, gesehen_von: uid,
    })));
    if (pErr) console.warn('[TourFahrzeugBearbeiten] Protokoll nicht geschrieben', pErr.message);

    setBusy(false);
    setOffen(false);
    const teile = [kzGeaendert ? 'Kennzeichen gespeichert.' : 'FIN gespeichert.'];
    const kzText = kennzeichenHinweis(vorschau);
    if (kzText) teile.push(kzText);
    if (rechnungen.length > 0) {
      teile.push(`Die Tour steht bereits auf ${rechnungen.length > 1 ? 'den Rechnungen' : 'Rechnung'} ${rechnungen.join(', ')} — die Rechnung wird nicht geändert.`);
    }
    onGespeichert(teile.join(' '));
  }

  const zeile = (label: string, wert: string | null | undefined) => (
    <div className="flex items-baseline gap-2 text-sm">
      <span className="w-28 shrink-0 text-xs text-maja-muted">{label}</span>
      <span className={wert ? 'font-medium text-maja-ink' : 'text-maja-muted'}>{wert || 'noch offen'}</span>
    </div>
  );
  const feld = (id: string, label: string, wert: string, setze: (v: string) => void, kz: boolean) => (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <input id={id} className="input uppercase" value={wert} onChange={(e) => setze(e.target.value)} disabled={busy}
             autoComplete="off" spellCheck={false} />
      {kz && kennzeichenAuffaellig(wert) && (
        <p className="mt-0.5 text-[11px] text-amber-700 dark:!text-amber-300">Bitte Kennzeichen prüfen (ungewöhnliches Format) — Speichern ist trotzdem möglich.</p>
      )}
    </div>
  );

  return (
    <section className="space-y-2 rounded-lg border border-maja-navy/15 p-3" data-testid="tour-fahrzeug">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-maja-navy">Fahrzeug der Tour</h3>
        {!offen && (
          <button type="button" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-maja-navy hover:bg-maja-light dark:hover:!bg-slate-700"
                  onClick={bearbeiten} aria-label="Kennzeichen und FIN bearbeiten">
            {STIFT} Bearbeiten
          </button>
        )}
      </div>
      {!offen ? (
        <div className="space-y-0.5">
          {zeile(zwei ? 'Kennzeichen Hin' : 'Kennzeichen', tour.kennzeichen?.[0])}
          {zwei && zeile('Kennzeichen Rück', tour.kennzeichen?.[1])}
          {zeile(zwei ? 'FIN Hin' : 'FIN', tour.fin)}
          {zwei && zeile('FIN Rück', tour.fin_rueck)}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            {feld('fz-kz-hin', zwei ? 'Kennzeichen Hin' : 'Kennzeichen', hin, setHin, true)}
            {zwei && feld('fz-kz-rueck', 'Kennzeichen Rück', rueck, setRueck, true)}
            {feld('fz-fin', zwei ? 'FIN Hin' : 'FIN', fin, setFin, false)}
            {zwei && feld('fz-fin-rueck', 'FIN Rück', finRueck, setFinRueck, false)}
          </div>
          {rechnungen.length > 0 && (
            <p className="text-xs text-amber-800 dark:!text-amber-200">
              Tour steht bereits auf {rechnungen.length > 1 ? 'den Rechnungen' : 'Rechnung'} {rechnungen.join(', ')} — die Rechnung wird nicht geändert.
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-secondary text-sm" disabled={busy} onClick={() => setOffen(false)}>Abbrechen</button>
            <button type="button" className="btn-primary text-sm" disabled={busy} onClick={() => void uebernehmen()}>
              {busy ? 'Speichert …' : 'Übernehmen'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
