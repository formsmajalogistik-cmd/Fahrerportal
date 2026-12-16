// „Als berechnet markieren" (Migration 129, nur Admin): Tour(en) und/oder
// Zusätze mit einer Rechnung verknüpfen, auf der sie als MANUELLE Position
// stehen — oder „extern berechnet". Am Beleg selbst ändert sich nichts.
//
// Einstiege: Tour-Detail, Zusatz-Zeile, Tourenliste (einzeln und
// Mehrfachauswahl), Rechnung (an einer manuellen Position, feste Rechnung).
//
// Regeln: bereits berechnet → deutliche Warnung mit Rechnungsnummer(n),
// Speichern erst nach Bestätigung; anderer Auftraggeber/andere
// Niederlassung → nur Hinweis; Entwürfe sind erlaubt (gelten wie erstellte
// Rechnungen); was dieser Rechnung schon zugeordnet ist, wird übersprungen.

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import {
  bestehendeBerechnungen, ladePositionen, sucheRechnungen, zuordnungenSetzen,
  type BestehendeBerechnung, type ManuellePosition, type RechnungsTreffer,
} from '../../lib/abrechnungZuordnung';
import { istKeineAuslagen } from '../../lib/zusatzArten';
import { formatDate, formatEuro, tourTitel } from '../../lib/touren';
import { XIcon } from '../icons';

interface TourInfo {
  id: string; tour_id: string | null; auftraggeber_id: string | null; niederlassung_id: string | null;
  start_stadt: string; ziel_stadt: string; rueckfuehrung_stadt: string | null; startdatum: string | null;
}
interface ZusatzInfo { id: string; tour_id: string; kategorie: string; anzahl: number | null; betrag: number | null; kennzeichen: string | null }

export interface AlsBerechnetDialogProps {
  /** Touren (eine oder mehrere bei Mehrfachauswahl). */
  tourIds: string[];
  /** Vorgewählte Zusätze (Einstieg an der Zusatz-Zeile) — nur bei einer Tour. */
  zusatzIds?: string[];
  /** Die Tour selbst vorgewählt? Standard: ja; an der Zusatz-Zeile: nein. */
  tourVorgewaehlt?: boolean;
  /** Feste Rechnung (Einstieg aus der Rechnung), optional mit Position. */
  festeRechnung?: { id: string; rechnungsnummer: string | null; status: string; datum: string; auftraggeber_id: string | null; niederlassung_id: string | null; rechnungsadresse_firma: string | null; positionId?: string | null };
  onClose: () => void;
  onSaved: (anzahl: number) => void;
}

const STATUS_TEXT: Record<string, string> = { entwurf: 'Entwurf', offen: 'offen', bezahlt: 'bezahlt' };

function rechnungLabel(r: { rechnungsnummer: string | null; status: string }): string {
  return r.status === 'entwurf' ? `Entwurf${r.rechnungsnummer ? ` ${r.rechnungsnummer}` : ''}` : (r.rechnungsnummer || '—');
}

export function AlsBerechnetDialog({ tourIds, zusatzIds, tourVorgewaehlt = true, festeRechnung, onClose, onSaved }: AlsBerechnetDialogProps) {
  const einzeln = tourIds.length === 1;
  const [touren, setTouren] = useState<TourInfo[] | null>(null);
  const [zusaetze, setZusaetze] = useState<ZusatzInfo[]>([]);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);

  // Auswahl
  const [tourAn, setTourAn] = useState<Set<string>>(() => new Set(tourVorgewaehlt ? tourIds : []));
  const [zusaetzeAn, setZusaetzeAn] = useState<boolean>((zusatzIds ?? []).length > 0);
  const [zusatzAuswahl, setZusatzAuswahl] = useState<Set<string>>(() => new Set(zusatzIds ?? []));

  // Ziel
  const [modus, setModus] = useState<'rechnung' | 'extern'>('rechnung');
  const [rechnung, setRechnung] = useState<RechnungsTreffer | null>(festeRechnung
    ? { ...festeRechnung, brutto_summe: null, storniert_am: null } : null);
  const [suche, setSuche] = useState('');
  const [nurAg, setNurAg] = useState(true);
  const [treffer, setTreffer] = useState<RechnungsTreffer[] | null>(null);
  const [sucheFehler, setSucheFehler] = useState<string | null>(null);
  const [positionen, setPositionen] = useState<ManuellePosition[]>([]);
  const [positionId, setPositionId] = useState<string>(festeRechnung?.positionId ?? '');
  const [externNummer, setExternNummer] = useState('');
  const [notiz, setNotiz] = useState('');

  // Prüfungen
  const [bestehend, setBestehend] = useState<{ touren: Map<string, BestehendeBerechnung[]>; zusaetze: Map<string, BestehendeBerechnung[]> } | null>(null);
  const [doppeltBestaetigt, setDoppeltBestaetigt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  // Touren + (bei einer Tour) Zusätze laden
  useEffect(() => {
    let weg = false;
    void (async () => {
      const t = await supabase.from('touren')
        .select('id, tour_id, auftraggeber_id, niederlassung_id, start_stadt, ziel_stadt, rueckfuehrung_stadt, startdatum')
        .in('id', tourIds);
      if (weg) return;
      if (t.error) { setLadeFehler(t.error.message); return; }
      const reihenfolge = new Map(tourIds.map((id, i) => [id, i]));
      setTouren(((t.data ?? []) as unknown as TourInfo[]).sort((a, b) => (reihenfolge.get(a.id) ?? 0) - (reihenfolge.get(b.id) ?? 0)));
      if (tourIds.length === 1) {
        const z = await supabase.from('tour_zusaetze').select('id, tour_id, kategorie, anzahl, betrag, kennzeichen').eq('tour_id', tourIds[0]).order('created_at');
        if (weg) return;
        if (z.error) { setLadeFehler(z.error.message); return; }
        setZusaetze(((z.data ?? []) as ZusatzInfo[]).filter((x) => !istKeineAuslagen(x.kategorie)));
      }
    })();
    return () => { weg = true; };
  }, [tourIds]);

  // Bestehende Berechnungen (Positionen + Zuordnungen) für Touren und Zusätze
  const zusatzIdsAlle = useMemo(() => zusaetze.map((z) => z.id), [zusaetze]);
  useEffect(() => {
    if (!touren) return undefined;
    let weg = false;
    void Promise.all([
      bestehendeBerechnungen('tour', touren.map((t) => t.id)),
      zusatzIdsAlle.length ? bestehendeBerechnungen('zusatz', zusatzIdsAlle) : Promise.resolve(new Map<string, BestehendeBerechnung[]>()),
    ]).then(([tm, zm]) => {
      if (weg) return;
      setBestehend({ touren: tm, zusaetze: zm });
      // „Alle Zusätze": standardmäßig nur die noch nicht berechneten vorschlagen
      if ((zusatzIds ?? []).length === 0) setZusatzAuswahl(new Set(zusatzIdsAlle.filter((id) => !(zm.get(id)?.length))));
    }).catch((e: unknown) => { if (!weg) setLadeFehler(e instanceof Error ? e.message : String(e)); });
    return () => { weg = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [touren, zusatzIdsAlle]);

  // Gemeinsamer Auftraggeber der Touren → Vorschlag
  const agVorschlag = useMemo(() => {
    const ags = [...new Set((touren ?? []).map((t) => t.auftraggeber_id))];
    return ags.length === 1 ? ags[0] : null;
  }, [touren]);

  // Rechnungssuche (nicht bei fester Rechnung)
  useEffect(() => {
    if (festeRechnung || modus !== 'rechnung' || !touren) return undefined;
    let weg = false;
    const h = setTimeout(() => {
      void sucheRechnungen({ suche, auftraggeberId: nurAg ? agVorschlag : null, limit: 40 })
        .then((l) => { if (!weg) { setTreffer(l); setSucheFehler(null); } })
        .catch((e: unknown) => { if (!weg) setSucheFehler(e instanceof Error ? e.message : String(e)); });
    }, 250);
    return () => { weg = true; clearTimeout(h); };
  }, [festeRechnung, modus, touren, suche, nurAg, agVorschlag]);

  // Positionen der gewählten Rechnung (für die optionale Verknüpfung)
  const rechnungId = rechnung?.id ?? null;
  useEffect(() => {
    if (!rechnungId) return undefined;
    let weg = false;
    void ladePositionen(rechnungId).then((l) => { if (!weg) setPositionen(l); }).catch(() => { if (!weg) setPositionen([]); });
    return () => { weg = true; };
  }, [rechnungId]);
  const manuellePositionen = positionen.filter((p) => p.ist_manuell || (!p.tour_id && !p.zusatz_id));

  // Gewählte Einträge (Tour zuerst — die Position gehört zum ersten Eintrag)
  const eintraege = useMemo(() => {
    const out: Array<{ tourId?: string; zusatzId?: string; label: string; bestehend: BestehendeBerechnung[] }> = [];
    for (const t of touren ?? []) {
      if (!tourAn.has(t.id)) continue;
      out.push({ tourId: t.id, label: t.tour_id ?? tourTitel(t), bestehend: bestehend?.touren.get(t.id) ?? [] });
    }
    if (einzeln && zusaetzeAn) {
      for (const z of zusaetze) {
        if (!zusatzAuswahl.has(z.id)) continue;
        out.push({ zusatzId: z.id, label: `${z.kategorie}${z.kennzeichen ? ` (${z.kennzeichen})` : ''}`, bestehend: bestehend?.zusaetze.get(z.id) ?? [] });
      }
    }
    return out;
  }, [touren, tourAn, einzeln, zusaetzeAn, zusaetze, zusatzAuswahl, bestehend]);

  // Schon DIESER Rechnung zugeordnet → überspringen; sonst „doppelt"
  const zielId = modus === 'rechnung' ? rechnung?.id ?? null : null;
  const uebersprungen = eintraege.filter((e) => zielId && e.bestehend.some((b) => b.quelle === 'manuell' && b.rechnungId === zielId));
  const zuSpeichern = eintraege.filter((e) => !uebersprungen.includes(e));
  const doppelt = zuSpeichern.filter((e) => e.bestehend.length > 0);

  // Hinweis: anderer Auftraggeber / andere Niederlassung (nicht blockierend)
  const abweichung = useMemo(() => {
    if (modus !== 'rechnung' || !rechnung || !touren) return null;
    const gewaehlt = touren.filter((t) => tourAn.has(t.id) || (einzeln && zusaetzeAn));
    const agAnders = gewaehlt.filter((t) => t.auftraggeber_id && rechnung.auftraggeber_id && t.auftraggeber_id !== rechnung.auftraggeber_id);
    const nlAnders = gewaehlt.filter((t) => !agAnders.includes(t) && t.niederlassung_id && rechnung.niederlassung_id && t.niederlassung_id !== rechnung.niederlassung_id);
    if (agAnders.length === 0 && nlAnders.length === 0) return null;
    const nr = (l: TourInfo[]) => l.map((t) => t.tour_id ?? tourTitel(t)).join(', ');
    return [
      agAnders.length ? `${nr(agAnders)}: anderer Auftraggeber als die Rechnung` : null,
      nlAnders.length ? `${nr(nlAnders)}: andere Niederlassung als die Rechnung` : null,
    ].filter(Boolean).join(' · ');
  }, [modus, rechnung, touren, tourAn, einzeln, zusaetzeAn]);

  const zielOk = modus === 'rechnung' ? !!rechnung : externNummer.trim().length > 0;
  const kannSpeichern = !busy && !!bestehend && zuSpeichern.length > 0 && zielOk && (doppelt.length === 0 || doppeltBestaetigt);

  async function speichern() {
    if (!kannSpeichern) return;
    setBusy(true); setFehler(null);
    try {
      const n = await zuordnungenSetzen(
        zuSpeichern.map((e) => ({ tourId: e.tourId, zusatzId: e.zusatzId })),
        modus === 'rechnung' ? { rechnungId: rechnung!.id, rechnungspositionId: positionId || null } : { externNummer },
        notiz,
      );
      onSaved(n);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Speichern fehlgeschlagen');
      setBusy(false);
    }
  }

  const chip = 'rounded-full px-2 py-0.5 text-[10px] font-semibold';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto bg-maja-ink/40 px-4 py-8 dark:bg-black/60"
         role="dialog" aria-modal="true" aria-labelledby="als-berechnet-titel">
      <div className="card w-full max-w-2xl space-y-4 p-5 sm:p-6" data-testid="als-berechnet-dialog">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="als-berechnet-titel" className="text-lg font-semibold text-maja-navy">Als berechnet markieren</h2>
            <p className="mt-1 text-xs text-maja-muted">
              Für Touren und Auslagen, die manuell auf einer Rechnung stehen. Die Rechnung selbst
              (Positionen, Beträge, PDF, E-Rechnung) bleibt unverändert.
            </p>
            <p className="mt-1 text-xs text-maja-muted" data-testid="als-berechnet-anlagen-hinweis">
              Protokolle und Belege dieser Touren werden nicht als Anlagen in die Rechnung eingebettet.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Schließen" className="rounded-md p-1 text-maja-muted hover:bg-maja-light">
            <XIcon className="h-5 w-5" />
          </button>
        </div>

        {ladeFehler && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:!bg-red-950/50 dark:!text-red-200">{ladeFehler}</p>}
        {!touren && !ladeFehler && <p className="text-sm text-maja-muted">Lade …</p>}

        {touren && (
          <>
            {/* Was wird markiert? */}
            <fieldset className="space-y-2">
              <legend className="label">Was wird markiert?</legend>
              <ul className="max-h-56 space-y-1 overflow-auto rounded-lg border border-maja-navy/10 p-2 dark:!border-slate-600">
                {touren.map((t) => {
                  const b = bestehend?.touren.get(t.id) ?? [];
                  return (
                    <li key={t.id}>
                      <label className="flex flex-wrap items-center gap-2 text-sm">
                        <input type="checkbox" className="h-4 w-4" checked={tourAn.has(t.id)} data-testid={`als-berechnet-tour-${t.id}`}
                               onChange={(e) => setTourAn((s) => { const n = new Set(s); if (e.target.checked) n.add(t.id); else n.delete(t.id); return n; })} />
                        <span className="font-semibold text-maja-navy">{t.tour_id ?? 'Tour'}</span>
                        <span className="text-maja-muted">{tourTitel(t)}{t.startdatum ? ` · ${formatDate(t.startdatum)}` : ''}</span>
                        {b.length > 0 && <span className={`${chip} bg-indigo-100 text-indigo-700 dark:!bg-indigo-900/60 dark:!text-indigo-100`}>auf {b.map((x) => x.nummer).join(', ')}</span>}
                      </label>
                    </li>
                  );
                })}
              </ul>
              {einzeln && zusaetze.length > 0 && (
                <div className="rounded-lg border border-maja-navy/10 p-2 dark:!border-slate-600">
                  <label className="flex items-center gap-2 text-sm font-medium text-maja-navy">
                    <input type="checkbox" className="h-4 w-4" checked={zusaetzeAn} data-testid="als-berechnet-zusaetze"
                           onChange={(e) => setZusaetzeAn(e.target.checked)} />
                    Auch Zusätze der Tour als berechnet markieren
                  </label>
                  {zusaetzeAn && (
                    <ul className="mt-2 space-y-1 pl-6">
                      {zusaetze.map((z) => {
                        const b = bestehend?.zusaetze.get(z.id) ?? [];
                        const summe = Number(z.betrag ?? 0) * Math.max(0.01, Number(z.anzahl ?? 1));
                        return (
                          <li key={z.id}>
                            <label className="flex flex-wrap items-center gap-2 text-sm">
                              <input type="checkbox" className="h-4 w-4" checked={zusatzAuswahl.has(z.id)} data-testid={`als-berechnet-zusatz-${z.id}`}
                                     onChange={(e) => setZusatzAuswahl((s) => { const n = new Set(s); if (e.target.checked) n.add(z.id); else n.delete(z.id); return n; })} />
                              <span>{z.kategorie}</span>
                              {z.kennzeichen && <span className="text-xs text-maja-muted">{z.kennzeichen}</span>}
                              <span className="text-xs text-maja-muted">{formatEuro(summe)}</span>
                              {b.length > 0 && <span className={`${chip} bg-indigo-100 text-indigo-700 dark:!bg-indigo-900/60 dark:!text-indigo-100`}>abgerechnet {b.map((x) => x.nummer).join(', ')}</span>}
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </fieldset>

            {/* Wo berechnet? */}
            <fieldset className="space-y-2">
              <legend className="label">Berechnet auf</legend>
              {festeRechnung ? (
                <p className="text-sm">
                  <span className="font-semibold text-maja-navy">{rechnungLabel(festeRechnung)}</span>
                  <span className="text-maja-muted"> · {formatDate(festeRechnung.datum)}{festeRechnung.rechnungsadresse_firma ? ` · ${festeRechnung.rechnungsadresse_firma}` : ''}</span>
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-4 text-sm">
                    <label className="inline-flex items-center gap-2">
                      <input type="radio" name="ab-modus" checked={modus === 'rechnung'} onChange={() => setModus('rechnung')} />
                      Rechnung aus der App
                    </label>
                    <label className="inline-flex items-center gap-2">
                      <input type="radio" name="ab-modus" checked={modus === 'extern'} onChange={() => setModus('extern')} data-testid="als-berechnet-extern" />
                      Extern berechnet (ohne App-Rechnung)
                    </label>
                  </div>
                  {modus === 'rechnung' ? (
                    <div className="space-y-2">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                        <input type="search" className="input w-full min-w-0 sm:flex-1" placeholder="Rechnungsnummer, Empfänger oder Datum (TT.MM.JJJJ)"
                               value={suche} onChange={(e) => setSuche(e.target.value)} aria-label="Rechnung suchen" data-testid="als-berechnet-suche" />
                        {agVorschlag && !suche.trim() && (
                          <label className="inline-flex items-center gap-2 text-xs text-maja-muted">
                            <input type="checkbox" checked={nurAg} onChange={(e) => setNurAg(e.target.checked)} />
                            nur Rechnungen dieses Auftraggebers
                          </label>
                        )}
                      </div>
                      {sucheFehler && <p role="alert" className="text-sm text-red-700">{sucheFehler}</p>}
                      <ul className="max-h-64 space-y-1 overflow-auto" data-testid="als-berechnet-treffer">
                        {(treffer ?? []).map((r) => {
                          const aktiv = rechnung?.id === r.id;
                          const passt = agVorschlag && r.auftraggeber_id === agVorschlag;
                          return (
                            <li key={r.id}>
                              <button type="button" onClick={() => { setRechnung(r); setPositionId(''); }} aria-pressed={aktiv}
                                      className={`flex w-full flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition ${aktiv
                                        ? 'border-maja-accent bg-maja-light ring-1 ring-maja-accent dark:!border-sky-400 dark:!bg-slate-700'
                                        : 'border-maja-navy/10 hover:bg-maja-light dark:!border-slate-600 dark:hover:!bg-slate-700'}`}>
                                <span className="font-semibold text-maja-navy">{rechnungLabel(r)}</span>
                                <span className="text-maja-muted">{formatDate(r.datum)}</span>
                                <span className="min-w-0 flex-1 truncate text-maja-ink">{r.rechnungsadresse_firma ?? ''}</span>
                                {r.brutto_summe != null && <span className="text-xs text-maja-muted">{formatEuro(r.brutto_summe)}</span>}
                                <span className={`${chip} ${r.status === 'entwurf' ? 'bg-slate-200 text-slate-700 dark:!bg-slate-600 dark:!text-slate-100' : 'bg-emerald-100 text-emerald-800 dark:!bg-emerald-900/60 dark:!text-emerald-100'}`}>
                                  {STATUS_TEXT[r.status] ?? r.status}
                                </span>
                                {passt && !suche.trim() && !nurAg ? <span className={`${chip} bg-sky-100 text-sky-800 dark:!bg-sky-900/60 dark:!text-sky-100`}>Vorschlag</span> : null}
                              </button>
                            </li>
                          );
                        })}
                        {treffer && treffer.length === 0 && <li className="text-sm text-maja-muted">Keine Rechnung gefunden.</li>}
                      </ul>
                    </div>
                  ) : (
                    <div>
                      <label htmlFor="ab-extern" className="label">Rechnungsnummer / Beleg (Pflicht)</label>
                      <input id="ab-extern" className="input" value={externNummer} onChange={(e) => setExternNummer(e.target.value)}
                             placeholder="z.B. Nummer der externen Rechnung" data-testid="als-berechnet-extern-nummer" />
                    </div>
                  )}
                </>
              )}
              {modus === 'rechnung' && rechnung && rechnung.status === 'entwurf' && (
                <p className="text-xs text-maja-muted">Entwurf: gilt wie eine erstellte Rechnung. Wird der Entwurf gelöscht, entfällt die Zuordnung.</p>
              )}
              {modus === 'rechnung' && rechnung && manuellePositionen.length > 0 && (
                <div>
                  <label htmlFor="ab-position" className="label">Manuelle Position (optional)</label>
                  <select id="ab-position" className="input" value={positionId} onChange={(e) => setPositionId(e.target.value)} data-testid="als-berechnet-position">
                    <option value="">— keine bestimmte Position —</option>
                    {manuellePositionen.map((p) => (
                      <option key={p.id} value={p.id}>
                        Pos. {p.position_nr}: {p.bezeichnung.slice(0, 80)}{p.gesamtpreis != null ? ` (${formatEuro(p.gesamtpreis)})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </fieldset>

            <div>
              <label htmlFor="ab-notiz" className="label">Notiz (optional)</label>
              <input id="ab-notiz" className="input" value={notiz} onChange={(e) => setNotiz(e.target.value)} placeholder="z.B. als Sammelposition berechnet" />
            </div>

            {abweichung && (
              <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900 dark:!border-sky-500/40 dark:!bg-sky-950/40 dark:!text-sky-100" data-testid="als-berechnet-abweichung">
                Hinweis: {abweichung}.
              </p>
            )}
            {uebersprungen.length > 0 && (
              <p className="text-xs text-maja-muted">Bereits dieser Rechnung zugeordnet (wird übersprungen): {uebersprungen.map((e) => e.label).join(', ')}</p>
            )}
            {doppelt.length > 0 && (
              <div role="alert" data-testid="als-berechnet-doppelt"
                   className="space-y-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:!border-red-500/50 dark:!bg-red-950/40 dark:!text-red-100">
                <p className="font-semibold">Achtung: bereits berechnet — Gefahr der Doppelberechnung</p>
                <ul className="list-disc pl-5">
                  {doppelt.map((e) => (
                    <li key={e.tourId ?? e.zusatzId}>
                      {e.label}: {e.bestehend.map((b) => `${b.nummer}${b.quelle === 'position' ? '' : ' (manuell)'}`).join(', ')}
                    </li>
                  ))}
                </ul>
                <label className="flex items-center gap-2 font-medium">
                  <input type="checkbox" className="h-4 w-4" checked={doppeltBestaetigt} onChange={(e) => setDoppeltBestaetigt(e.target.checked)} data-testid="als-berechnet-doppelt-ok" />
                  Trotzdem als berechnet markieren
                </label>
              </div>
            )}
            {fehler && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:!bg-red-950/50 dark:!text-red-200">{fehler}</p>}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="mr-auto text-xs text-maja-muted">{zuSpeichern.length} {zuSpeichern.length === 1 ? 'Eintrag' : 'Einträge'}</span>
              <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>Abbrechen</button>
              <button type="button" className="btn-primary" onClick={() => void speichern()} disabled={!kannSpeichern} data-testid="als-berechnet-speichern">
                {busy ? 'Speichert …' : 'Als berechnet markieren'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
