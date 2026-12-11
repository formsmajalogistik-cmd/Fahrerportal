// Eingänge (Admin): „Angaben korrigieren" an einem abgeschickten Formular.
//
//   1. Eingabe: NUR die korrigierbaren Felder (Adressen, Kundenname) mit
//      aktuellem Wert; Pflicht: Grund, Einverständnis von, Datum
//   2. Gegenüberstellung alt → neu
//   3. Speichern (Server prüft jedes Feld) → bisherige PDFs als _vN sichern
//      → PDFs mit Korrekturvermerk neu erzeugen (Gesamt, Einzel-PDFs,
//      ggf. Zwischenprotokoll)
//   4. Ergebnis: verknüpfte Tour (Übernahme nur mit Haken), Hinweise zu
//      Rechnungen, „Korrigiertes Protokoll senden", Feldvorschläge

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { XIcon } from '../../components/icons';
import { AddressField } from '../../components/forms/fields/AddressField';
import { supabase } from '../../lib/supabase';
import {
  gleicherWert, korrigierbareFelder, korrigieren, ladeKorrekturVermerk, rechnungenDerTour, tourAbgleich, tourUebernehmen, wertText,
  type RechnungHinweis, type TourAbgleichZeile,
} from '../../lib/formularKorrektur';
import { generateAndUploadZwischenprotokoll, neuerzeugungsZiele, zwischenprotokollPath, zwischenprotokollPdfIds } from '../../lib/pdfGenerate';
import { pdfJobStarten } from '../../lib/pdfJobs';
import { versioniereFormularPdfs } from '../../lib/onedrive';
import { adressTeilTyp, feldTypVon, merkeAusFormular } from '../../lib/feldVorschlaege';
import type { AusgefuelltesFormular, FormField, FormularTemplate } from '../../types/db';

export interface KorrekturFormular extends AusgefuelltesFormular {
  tour?: { id: string; tour_id: string | null } | null;
}

const heute = () => new Date().toISOString().slice(0, 10);

export function FormularKorrekturDialog({ formular, template, vorbelegung, rueckgaengigVon, onClose, onDone, onMailSenden }: {
  formular: KorrekturFormular;
  template: FormularTemplate;
  /** Rückgängig: Werte einer früheren Version vorbelegen */
  vorbelegung?: Record<string, unknown> | null;
  rueckgaengigVon?: number | null;
  onClose: () => void;
  /** Nach dem Speichern (auch wenn danach etwas scheiterte): Zeile neu laden */
  onDone: (frisch: Partial<AusgefuelltesFormular>) => void;
  onMailSenden: (frisch: Partial<AusgefuelltesFormular>) => void;
}) {
  const felder = useMemo(() => korrigierbareFelder(template.schema), [template.schema]);
  const daten = (formular.daten ?? {}) as Record<string, unknown>;
  const [werte, setWerte] = useState<Record<string, unknown>>(() => Object.fromEntries(felder.map((f) => [f.id, (vorbelegung && f.id in vorbelegung) ? vorbelegung[f.id] : daten[f.id] ?? (f.type === 'address' ? { strasse: '', plz: '', stadt: '' } : '')])));
  const [grund, setGrund] = useState(rueckgaengigVon ? `Rückgängig: Korrektur Version ${rueckgaengigVon}` : '');
  const [einverstaendnis, setEinverstaendnis] = useState('');
  const [datum, setDatum] = useState(heute());
  const [phase, setPhase] = useState<'eingabe' | 'vergleich' | 'laeuft' | 'fertig'>('eingabe');
  const [fehler, setFehler] = useState<string | null>(null);
  const [schritte, setSchritte] = useState<Array<{ text: string; ok: boolean | null }>>([]);
  const [mitZwischen, setMitZwischen] = useState(!!formular.zwischenprotokoll_url);
  const [ergebnis, setErgebnis] = useState<null | {
    version: number; alteFassungen: string[]; neuePdfs: string[]; pdfFehler: string | null;
    tourZeilen: TourAbgleichZeile[]; rechnungen: RechnungHinweis[]; poolHinweise: string[]; frisch: Partial<AusgefuelltesFormular>;
  }>(null);
  const [tourWahl, setTourWahl] = useState<Record<string, boolean>>({});
  const [tourStatus, setTourStatus] = useState<string | null>(null);

  const aenderungen = felder.filter((f) => !gleicherWert(daten[f.id], werte[f.id]));
  const pflichtOk = grund.trim() && einverstaendnis.trim() && datum && datum <= heute();

  function schritt(text: string, ok: boolean | null = null) {
    setSchritte((l) => {
      const i = l.findIndex((x) => x.text === text);
      if (i >= 0) { const n = [...l]; n[i] = { text, ok }; return n; }
      return [...l, { text, ok }];
    });
  }

  async function speichern() {
    setPhase('laeuft'); setFehler(null); setSchritte([]);
    const neuWerte = Object.fromEntries(aenderungen.map((f) => [f.id, werte[f.id]]));
    let version = 0;
    try {
      schritt('Korrektur speichern (Server prüft jedes Feld)');
      const r = await korrigieren({ formularId: formular.id, werte: neuWerte, grund, einverstaendnisVon: einverstaendnis, einverstaendnisDatum: datum, rueckgaengigVon });
      version = r.version;
      schritt('Korrektur speichern (Server prüft jedes Feld)', true);
    } catch (e) {
      schritt('Korrektur speichern (Server prüft jedes Feld)', false);
      setFehler(e instanceof Error ? e.message : String(e)); setPhase('vergleich');
      return;
    }
    // Ab hier ist die Korrektur gespeichert — Fehler danach werden gemeldet, nichts ist verloren.
    const { data: fr } = await supabase.from('ausgefuellte_formulare')
      .select('id, template_id, fahrer_id, daten, status, created_at, pdf_paths, pdf_teile, zwischenprotokoll_url, email_send_log, email_versendet_am')
      .eq('id', formular.id).single();
    const frisch = { ...formular, ...(fr as Partial<AusgefuelltesFormular>) } as KorrekturFormular;
    let alteFassungen: string[] = []; let neuePdfs: string[] = []; let pdfFehler: string | null = null;
    try {
      schritt('Bisherige PDFs als _v1 … sichern');
      const ziele = neuerzeugungsZiele(template, frisch);
      if (mitZwischen && frisch.zwischenprotokoll_url) ziele.push(zwischenprotokollPath(frisch));
      const v = await versioniereFormularPdfs(ziele);
      alteFassungen = Object.values(v).filter((x): x is string => !!x);
      schritt('Bisherige PDFs als _v1 … sichern', true);
      schritt('PDFs mit Korrekturvermerk neu erzeugen');
      const job = await pdfJobStarten({ template, formular: frisch, neu: true });
      if (job.status !== 'fertig') throw new Error(job.fehler ?? 'PDF-Erzeugung nicht vollständig — in Eingänge „PDFs erzeugen" fortsetzen.');
      neuePdfs = ziele.filter((z) => !z.includes('/Zwischenprotokolle/')).map((z) => z.split('/').pop() ?? z);
      schritt('PDFs mit Korrekturvermerk neu erzeugen', true);
      if (mitZwischen && frisch.zwischenprotokoll_url) {
        schritt('Zwischenprotokoll neu erzeugen');
        const vermerk = await ladeKorrekturVermerk(frisch, template.schema);
        const zp = await generateAndUploadZwischenprotokoll(template, frisch, zwischenprotokollPdfIds(template), vermerk);
        await supabase.from('ausgefuellte_formulare').update({ zwischenprotokoll_url: zp.path, zwischenprotokoll_erstellt_am: zp.erstellt_am }).eq('id', formular.id);
        neuePdfs.push(zp.filename);
        schritt('Zwischenprotokoll neu erzeugen', true);
      }
    } catch (e) {
      pdfFehler = e instanceof Error ? e.message : String(e);
      setSchritte((l) => l.map((x) => (x.ok === null ? { ...x, ok: false } : x)));
    }
    // Feldvorschläge: korrigierte Adresse darf in den Pool; die alte bleibt (Hinweis).
    const poolHinweise: string[] = [];
    const geaenderteFelder = aenderungen.filter((f) => f.type === 'address' && !!feldTypVon(f as FormField));
    try {
      if (geaenderteFelder.length) await merkeAusFormular({ sections: [{ id: 'k', title: 'k', fields: geaenderteFelder }] } as FormularTemplate['schema'], neuWerte, false);
    } catch { /* Vorschläge sind eine Eingabehilfe — kein Abbruch */ }
    try {
      if (geaenderteFelder.length) {
        for (const f of geaenderteFelder) {
          const alt = daten[f.id] as { strasse?: string } | undefined;
          const basis = feldTypVon(f as FormField);
          if (!alt?.strasse || !basis) continue;
          const { data: v } = await supabase.from('feld_vorschlaege').select('anzahl').eq('feld_typ', adressTeilTyp(basis, 'strasse')).eq('wert', alt.strasse.trim()).maybeSingle();
          if (v && Number((v as { anzahl: number }).anzahl) <= 1) poolHinweise.push(`Die alte Angabe „${alt.strasse}" (${f.label}) steht weiterhin in den Feldvorschlägen — sie kam vermutlich nur über dieses Formular hinein.`);
        }
      }
    } catch { /* Vorschläge sind eine Eingabehilfe — kein Abbruch */ }
    // Verknüpfte Tour + Rechnungen
    let tourZeilen: TourAbgleichZeile[] = []; let rechnungen: RechnungHinweis[] = [];
    if (formular.tour) {
      try {
        const { data: t } = await supabase.from('touren')
          .select('id, eingang_id, eingang_id_bc, kundenname, strasse_start, plz_start, start_stadt, adresse_start, strasse_ziel, plz_ziel, ziel_stadt, adresse_ziel, strasse_rueckfuehrung, plz_rueckfuehrung, rueckfuehrung_stadt, adresse_rueckfuehrung')
          .eq('id', formular.tour.id).single();
        if (t) tourZeilen = tourAbgleich({ formularId: formular.id, alt: daten, neu: (frisch.daten ?? {}) as Record<string, unknown>, tour: t as never });
        rechnungen = await rechnungenDerTour(formular.tour.id);
      } catch (e) { pdfFehler = [pdfFehler, `Tour/Rechnung nicht prüfbar: ${e instanceof Error ? e.message : e}`].filter(Boolean).join(' · '); }
    }
    const frischPatch = { daten: frisch.daten, pdf_paths: frisch.pdf_paths };
    setErgebnis({ version, alteFassungen, neuePdfs, pdfFehler, tourZeilen, rechnungen, poolHinweise, frisch: frischPatch });
    setPhase('fertig');
    onDone(frischPatch);
  }

  async function tourAnwenden() {
    if (!ergebnis || !formular.tour) return;
    const zeilen = ergebnis.tourZeilen.filter((z) => tourWahl[z.key]);
    if (zeilen.length === 0) return;
    setTourStatus('Wird übernommen …');
    try { await tourUebernehmen(formular.tour.id, zeilen); setTourStatus(`In Tour ${formular.tour.tour_id ?? ''} übernommen: ${zeilen.map((z) => z.label).join(', ')} (Änderungsprotokoll der Tour). km/Preis nicht neu berechnet.`); }
    catch (e) { setTourStatus(`Fehler: ${e instanceof Error ? e.message : e}`); }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-auto bg-maja-ink/40 px-4 py-8" role="dialog" aria-modal="true" aria-label="Angaben korrigieren">
      <div className="card w-full max-w-2xl space-y-3 p-5" data-testid="korrektur-dialog">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-maja-navy">Angaben korrigieren{rueckgaengigVon ? ` — Rückgängig (Version ${rueckgaengigVon})` : ''}</h2>
          {phase !== 'laeuft' && <button type="button" aria-label="Schließen" onClick={onClose}><XIcon className="h-5 w-5" /></button>}
        </div>

        {phase === 'eingabe' && (
          <>
            <p className="text-xs text-maja-muted">
              Nur Adressen und Kundenname sind korrigierbar — immer im Einverständnis der Beteiligten. Das Original bleibt erhalten,
              die Korrektur wird als eigene Version gespeichert. Alle anderen Angaben (Kennzeichen, FIN, km, Zeiten, Schäden, Fotos,
              Unterschriften …) bleiben unverändert.
            </p>
            {felder.length === 0 && <p role="alert" className="text-sm text-red-700">Dieses Template hat keine korrigierbaren Felder (Adressen, Kundenname).</p>}
            <div className="space-y-3" data-testid="korrektur-felder">
              {felder.map((f) => (
                <div key={f.id} data-feld={f.id}>
                  {f.type === 'address'
                    ? <AddressField field={{ ...f, required: false }} value={werte[f.id]} onChange={(v) => setWerte((w) => ({ ...w, [f.id]: v }))} />
                    : (<>
                        <label htmlFor={`korr-${f.id}`} className="label">{f.label}</label>
                        <input id={`korr-${f.id}`} className="input" value={String(werte[f.id] ?? '')} onChange={(e) => setWerte((w) => ({ ...w, [f.id]: e.target.value }))} />
                      </>)}
                </div>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="korr-grund" className="label">Grund *</label>
                <input id="korr-grund" className="input" placeholder="z.B. falsche Hausnummer vom Fahrer angegeben" value={grund} onChange={(e) => setGrund(e.target.value)} />
              </div>
              <div>
                <label htmlFor="korr-einverstaendnis" className="label">Einverständnis von (Name/Rolle) *</label>
                <input id="korr-einverstaendnis" className="input" placeholder="z.B. Fahrer E. Günes und Herr Müller, Autohaus X" value={einverstaendnis} onChange={(e) => setEinverstaendnis(e.target.value)} />
              </div>
              <div>
                <label htmlFor="korr-datum" className="label">Datum des Einverständnisses *</label>
                <input id="korr-datum" type="date" className="input" max={heute()} value={datum} onChange={(e) => setDatum(e.target.value)} />
              </div>
            </div>
            {fehler && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:!bg-red-900/40 dark:!text-red-100">{fehler}</p>}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="mr-auto text-xs text-maja-muted">{aenderungen.length} Angabe(n) geändert</span>
              <button type="button" className="btn-secondary" onClick={onClose}>Abbrechen</button>
              <button type="button" className="btn-primary" disabled={aenderungen.length === 0 || !pflichtOk} onClick={() => setPhase('vergleich')}>Weiter zur Gegenüberstellung</button>
            </div>
          </>
        )}

        {phase === 'vergleich' && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="korrektur-vergleich">
                <thead><tr className="text-left text-xs text-maja-muted"><th className="py-1 pr-3">Angabe</th><th className="py-1 pr-3">bisher</th><th className="py-1">neu</th></tr></thead>
                <tbody>
                  {aenderungen.map((f) => (
                    <tr key={f.id} className="border-t border-maja-navy/10 align-top dark:border-slate-700">
                      <td className="py-1.5 pr-3 font-medium">{f.label}</td>
                      <td className="py-1.5 pr-3 text-red-700 line-through dark:text-red-300">{wertText(daten[f.id])}</td>
                      <td className="py-1.5 text-emerald-700 dark:text-emerald-300">{wertText(werte[f.id])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-maja-muted">Grund: {grund} · Einverständnis: {einverstaendnis} am {datum.split('-').reverse().join('.')}</p>
            <p className="text-xs text-maja-muted">
              Danach werden die PDFs mit Korrekturvermerk neu erzeugt; die bisherigen Dateien bleiben als <code>…_v1.pdf</code> erhalten.
            </p>
            {formular.zwischenprotokoll_url && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4" checked={mitZwischen} onChange={(e) => setMitZwischen(e.target.checked)} />
                Zwischenprotokoll ebenfalls neu erzeugen (aus dem aktuellen Formularstand)
              </label>
            )}
            {fehler && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:!bg-red-900/40 dark:!text-red-100">{fehler}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setPhase('eingabe')}>Zurück</button>
              <button type="button" className="btn-primary" onClick={() => void speichern()}>Korrektur speichern</button>
            </div>
          </>
        )}

        {(phase === 'laeuft' || phase === 'fertig') && (
          <ul className="space-y-1 text-sm" role="status">
            {schritte.map((x) => <li key={x.text}>{x.ok === null ? '…' : x.ok ? '✓' : '✗'} {x.text}</li>)}
          </ul>
        )}

        {phase === 'fertig' && ergebnis && (
          <div className="space-y-3" data-testid="korrektur-ergebnis">
            <p className="text-sm font-medium text-emerald-800 dark:text-emerald-300">Korrektur gespeichert (Version {ergebnis.version}).</p>
            {ergebnis.neuePdfs.length > 0 && <p className="text-xs">Neu erzeugt (mit Korrekturvermerk): {ergebnis.neuePdfs.join(', ')}</p>}
            {ergebnis.alteFassungen.length > 0 && <p className="text-xs text-maja-muted">Bisherige Fassungen erhalten als: {ergebnis.alteFassungen.join(', ')}</p>}
            {ergebnis.pdfFehler && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:!bg-red-900/40 dark:!text-red-100">{ergebnis.pdfFehler}</p>}
            {ergebnis.tourZeilen.length > 0 && formular.tour && (
              <div className="rounded-md border border-maja-navy/10 p-3 dark:border-slate-700" data-testid="korrektur-tour">
                <p className="text-sm font-medium">Tour {formular.tour.tour_id ?? ''} enthält noch die alten Angaben:</p>
                <ul className="mt-1 space-y-1 text-sm">
                  {ergebnis.tourZeilen.map((z) => (
                    <li key={z.key}>
                      <label className="flex items-start gap-2">
                        <input type="checkbox" className="mt-0.5 h-4 w-4" checked={!!tourWahl[z.key]} onChange={(e) => setTourWahl((w) => ({ ...w, [z.key]: e.target.checked }))} />
                        <span>{z.label}: <span className="line-through">{z.tourAlt ?? '—'}</span> → {z.neu ?? '—'} <span className="text-xs text-maja-muted">— auch in der Tour übernehmen</span></span>
                      </label>
                    </li>
                  ))}
                </ul>
                <button type="button" className="btn-secondary mt-2 text-xs" disabled={!Object.values(tourWahl).some(Boolean)} onClick={() => void tourAnwenden()}>Ausgewählte in der Tour übernehmen</button>
                {tourStatus && <p className="mt-1 text-xs">{tourStatus}</p>}
              </div>
            )}
            {ergebnis.rechnungen.map((r) => (
              <p key={r.id} className={`rounded-md px-3 py-2 text-sm ${r.eingebettet ? 'bg-red-50 text-red-800 dark:!bg-red-900/40 dark:!text-red-100' : 'bg-amber-50 text-amber-900 dark:!bg-amber-900/30 dark:!text-amber-100'}`} data-testid="korrektur-rechnung">
                {r.eingebettet
                  ? <>Die E-Rechnung <Link className="underline" to={`/rechnungen/${r.id}`}>{r.rechnungsnummer}</Link> enthält das Protokoll mit den alten Angaben. Änderung nur über Storno und neue Rechnung.</>
                  : <>Die Tour steht auf der erstellten Rechnung <Link className="underline" to={`/rechnungen/${r.id}`}>{r.rechnungsnummer}</Link> — sie wird nicht geändert.</>}
              </p>
            ))}
            {ergebnis.poolHinweise.map((h) => (
              <p key={h} className="text-xs text-maja-muted">{h} <Link className="underline" to="/einstellungen/vorschlaege">Feldvorschläge pflegen</Link></p>
            ))}
            <div className="flex flex-wrap justify-end gap-2">
              {template.email_config && (
                <button type="button" className="btn-secondary" onClick={() => onMailSenden(ergebnis.frisch)}>Korrigiertes Protokoll senden</button>
              )}
              <button type="button" className="btn-primary" onClick={onClose}>Schließen</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
