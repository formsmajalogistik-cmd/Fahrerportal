// Anlagen (Protokoll + Belege) als separate PDF zur Rechnung — Anzeige in
// der Rechnung und Erzeugen mit Prüfung (Migration 123).
//
// Anzeige: „Anlagen-PDF: vorhanden (5 Dokumente, 8,2 MB) · ansehen · neu erzeugen"
// Erzeugen: erst prüfen (verknüpfte Protokolle, Belege, Dateien in OneDrive);
// Fehlendes wird angezeigt → „Trotzdem ohne diese Anlage" oder Abbrechen.
// Nie still unvollständig: was ausgelassen wurde, steht am Eintrag.

import { useEffect, useRef, useState } from 'react';
import { anlagenAnsehen } from './useRechnungAnlagen';
import { formatDateTime } from '../../../lib/touren';
import { mbText } from '../../../lib/anlagenPdf';
import {
  anlagenKurztext, erzeugeAnlagenPdf, pruefeAnlagen, setzeAnlagenWahl,
  type AnlagenFehlend, type AnlagenPruefung, type AnlagenStatus, type AnlagenVersion,
} from '../../../lib/rechnungAnlagen';
import { XIcon } from '../../../components/icons';

const MODUS_TEXT: Record<string, string> = { keine: 'keine Anlagen', separat: 'separate PDF', einbetten: 'einbetten' };

/** „Protokoll ✓, Belege ✓ (3 Dateien, 2,1 MB)" */
function eingebettetText(v: AnlagenVersion): string {
  const arten = new Set(v.quellen.map((q) => q.art));
  const teile = [`Protokoll ${arten.has('protokoll') ? '✓' : '—'}`, `Belege ${arten.has('belege') ? '✓' : '—'}`];
  return `${teile.join(', ')} (${v.dokumente} ${v.dokumente === 1 ? 'Datei' : 'Dateien'}, ${mbText(v.groesse_bytes)})`;
}

export interface AnlagenRechnung {
  id: string; rechnungsnummer: string; datum: string; auftraggeber_id: string | null; status: string;
  /** Dateiname der Rechnungs-PDF (mit Standort) — Grundlage für Anlagen_<…>.pdf */
  rechnungPdfName: string;
}

export function AnlagenAbschnitt({
  rechnung, status, onGeaendert, onErzeugen, nurLesen,
}: {
  rechnung: AnlagenRechnung;
  status: AnlagenStatus;
  onGeaendert: () => void;
  onErzeugen: () => void;
  nurLesen?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const einbetten = status.modus === 'einbetten';
  const eingebettet = status.versionen.find((v) => v.art === 'eingebettet') ?? null;
  const separate = status.versionen.filter((v) => v.art !== 'eingebettet');
  const aktuell = separate[0] ?? null;
  const istKorrektur = rechnung.status === 'storniert';

  const abweichend = status.wahl !== null && status.wahl !== status.agAktiv;
  async function uebernehmen() {
    setBusy(true); setFehler(null);
    try { await setzeAnlagenWahl(rechnung.id, null); onGeaendert(); } catch (e) { setFehler(e instanceof Error ? e.message : 'Speichern fehlgeschlagen'); } finally { setBusy(false); }
  }
  async function wahl(senden: boolean) {
    setBusy(true); setFehler(null);
    try {
      // Entspricht die Wahl der Auftraggeber-Einstellung, wird die Abweichung entfernt.
      await setzeAnlagenWahl(rechnung.id, senden === status.agAktiv ? null : senden);
      onGeaendert();
    } catch (e) { setFehler(e instanceof Error ? e.message : 'Speichern fehlgeschlagen'); } finally { setBusy(false); }
  }

  return (
    <section className="card space-y-2 p-5" data-testid="anlagen-abschnitt">
      <h2 className="text-base font-semibold text-maja-navy">Anlagen (Protokoll + Belege)</h2>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4" checked={status.aktiv} disabled={busy || istKorrektur || (einbetten && rechnung.status !== 'entwurf')}
               onChange={(e) => void wahl(e.target.checked)} data-testid="anlagen-wahl" />
        <span>
          {einbetten ? 'Anlagen in die Rechnungsdatei einbetten' : 'Anlagen als separate PDF mit dieser Rechnung versenden'}
          <span className="block text-xs text-maja-muted">
            Einstellung des Auftraggebers: {status.modus === 'einbetten' ? 'einbetten' : status.modus === 'separat' ? 'separate PDF' : 'keine'}
            {status.wahl !== null ? ' · für diese Rechnung abweichend gewählt' : ''}
            {' · '}Umfang: {[status.umfang.protokoll && 'Protokoll', status.umfang.belege && 'Belege', status.umfang.weitere && 'weitere Dokumente'].filter(Boolean).join(', ') || '—'}
          </span>
        </span>
      </label>
      {abweichend && rechnung.status === 'entwurf' && !nurLesen && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:!bg-amber-900/30 dark:!text-amber-100" data-testid="anlagen-abweichend">
          Einstellung des Auftraggebers weicht vom Entwurf ab (Auftraggeber: {MODUS_TEXT[status.modus]}, dieser Entwurf: {status.wahl ? 'mit' : 'ohne'} Anlagen).{' '}
          <button type="button" className="underline" disabled={busy} onClick={() => void uebernehmen()}>Einstellung des Auftraggebers übernehmen</button>
        </p>
      )}
      {(status.wirksam === 'einbetten' || eingebettet || (einbetten && status.verzicht.length > 0)) && (
        <div className="space-y-1 text-sm" data-testid="anlagen-eingebettet">
          {eingebettet ? (
            <p data-testid="anlagen-ergebnis">
              <span className="font-medium text-maja-ink">Anlagen eingebettet:</span> {eingebettetText(eingebettet)}
              {' · '}<button type="button" className="text-maja-navy underline" onClick={() => void anlagenAnsehen(eingebettet)}>Anlagen-PDF ansehen</button>
            </p>
          ) : status.verzicht.length > 0 ? (
            <p data-testid="anlagen-ergebnis" className="text-amber-800 dark:text-amber-200">
              <span className="font-medium">Anlagen: keine</span> — Grund: {status.verzicht[0].grund} <span className="text-xs text-maja-muted">(bestätigt {formatDateTime(status.verzicht[0].erzeugt_am)})</span>
            </p>
          ) : rechnung.status !== 'entwurf' && !istKorrektur ? (
            <p data-testid="anlagen-ergebnis" className="text-red-700 dark:text-red-300">
              <span className="font-medium">Anlagen: keine</span> — Grund: kein Vermerk (ohne Anlagen-Prüfung erstellt{einbetten ? ', z.B. vor dieser Prüfung' : ''}). Lösung: Storno und neue Rechnung.
            </p>
          ) : (
            <p className="text-maja-muted">
              Wird beim Erstellen geprüft und eingebettet — ZUGFeRD: als Seiten nach der Rechnung und im XML (BG-24);
              XRechnung: im XML, die Lesekopie mit Anlage-Seiten; PDF: als Seiten. Danach ist eine E-Rechnung gesperrt.
            </p>
          )}
          {eingebettet && eingebettet.ausgelassen.length > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300">Bewusst ohne: {eingebettet.ausgelassen.map((a) => a.text).join(' ')}</p>
          )}
        </div>
      )}
      {(status.wirksam === 'separat' || aktuell) && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" data-testid="anlagen-stand">
          <span className="font-medium text-maja-ink">Anlagen-PDF:</span>
          {aktuell ? (
            <>
              <span>vorhanden ({anlagenKurztext(aktuell)})</span>
              <span className="text-maja-muted">·</span>
              <button type="button" className="text-maja-navy underline" onClick={() => void anlagenAnsehen(aktuell)}>ansehen</button>
              {!nurLesen && !istKorrektur && <>
                <span className="text-maja-muted">·</span>
                <button type="button" className="text-maja-navy underline" onClick={onErzeugen}>neu erzeugen</button>
              </>}
            </>
          ) : (
            <>
              <span className="text-maja-muted">noch nicht erzeugt (spätestens beim Versand)</span>
              {!istKorrektur && <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={onErzeugen}>jetzt erzeugen</button>}
            </>
          )}
        </div>
      )}
      {aktuell && aktuell.ausgelassen.length > 0 && (
        <p className="text-xs text-amber-700 dark:text-amber-300">Bewusst ohne: {aktuell.ausgelassen.map((a) => a.text).join(' ')}</p>
      )}
      {separate.length > 1 && (
        <details className="text-xs text-maja-muted">
          <summary className="cursor-pointer">Frühere Fassungen ({separate.length - 1})</summary>
          <ul className="mt-1 space-y-0.5">
            {separate.slice(1).map((v) => (
              <li key={v.id}>v{v.version} · {formatDateTime(v.erzeugt_am)} · {anlagenKurztext(v)} · <button type="button" className="underline" onClick={() => void anlagenAnsehen(v)}>ansehen</button></li>
            ))}
          </ul>
        </details>
      )}
      {istKorrektur && <p className="text-xs text-maja-muted">Storniert — Stornorechnungen und Teilgutschriften gehen ohne Anlagen.</p>}
      {fehler && <p role="alert" className="text-sm text-red-700">{fehler}</p>}
    </section>
  );
}

/**
 * Prüfen → (Warnungen bestätigen) → optional `vorher` (z.B. Rechnung
 * erstellen) → erzeugen. onFertig bekommt die neue Version (null = ohne
 * Anlagen fortgefahren, weil es nichts anzuhängen gab).
 */
export function AnlagenErzeugenDialog({
  rechnung, status, anlass, vorher, onFertig, onAbbrechen,
}: {
  rechnung: AnlagenRechnung;
  status: AnlagenStatus;
  anlass: 'erstellen' | 'versenden' | 'manuell';
  vorher?: () => Promise<boolean>;
  onFertig: (v: AnlagenVersion | null) => void;
  onAbbrechen: () => void;
}) {
  const [phase, setPhase] = useState<'pruefen' | 'warnung' | 'erzeugen' | 'leer' | 'fehler'>('pruefen');
  const [pruefung, setPruefung] = useState<(AnlagenPruefung & { urls: Record<string, string> }) | null>(null);
  const [warnungen, setWarnungen] = useState<AnlagenFehlend[]>([]);
  const [ausgelassen, setAusgelassen] = useState<AnlagenFehlend[]>([]);
  const [schritt, setSchritt] = useState('');
  const [fehler, setFehler] = useState<string | null>(null);
  /** `vorher` (z.B. Rechnung erstellen) läuft höchstens einmal. */
  const vorherErledigt = useRef(false);
  async function vorherAusfuehren(): Promise<boolean> {
    if (!vorher || vorherErledigt.current) return true;
    const ok = await vorher();
    if (ok) vorherErledigt.current = true;
    return ok;
  }

  useEffect(() => {
    let ab = false;
    void (async () => {
      try {
        const p = await pruefeAnlagen(rechnung.id, status.umfang);
        if (ab) return;
        setPruefung(p);
        if (p.fehlend.length) { setWarnungen(p.fehlend); setPhase('warnung'); return; }
        if (p.quellen.length === 0) { setPhase('leer'); return; }
        await los(p, []);
      } catch (e) {
        if (!ab) { setFehler(e instanceof Error ? e.message : 'Prüfung fehlgeschlagen'); setPhase('fehler'); }
      }
    })();
    return () => { ab = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function los(p: AnlagenPruefung & { urls: Record<string, string> }, aus: AnlagenFehlend[]) {
    setPhase('erzeugen'); setFehler(null);
    try {
      if (vorher && !vorherErledigt.current) {
        setSchritt(anlass === 'erstellen' ? 'Rechnung wird erstellt …' : 'Vorbereitung …');
        if (!(await vorherAusfuehren())) { onAbbrechen(); return; }
      }
      if (p.quellen.filter((q) => !aus.some((a) => a.pfad === q.pfad)).length === 0) { onFertig(null); return; }
      const erg = await erzeugeAnlagenPdf({
        rechnung: { id: rechnung.id, rechnungsnummer: rechnung.rechnungsnummer, datum: rechnung.datum, rechnungPdfName: rechnung.rechnungPdfName },
        pruefung: p, ausgelassen: aus, ohne: aus.map((a) => a.pfad).filter((x): x is string => !!x), onSchritt: setSchritt,
      });
      if (erg.fehler.length) { setWarnungen(erg.fehler); setAusgelassen(aus); setPhase('warnung'); return; }
      onFertig(erg.version);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Erzeugen fehlgeschlagen'); setPhase('fehler');
    }
  }

  const titel = anlass === 'erstellen' ? 'Rechnung erstellen — Anlagen prüfen' : anlass === 'versenden' ? 'Versand — Anlagen-PDF erzeugen' : 'Anlagen-PDF erzeugen';
  const weiterLabel = anlass === 'erstellen' ? 'Trotzdem ohne diese Anlage(n) erstellen' : anlass === 'versenden' ? 'Trotzdem ohne diese Anlage(n) versenden' : 'Trotzdem ohne diese Anlage(n) erzeugen';

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-auto bg-maja-ink/40 px-4 py-8" role="dialog" aria-modal="true" aria-label={titel}>
      <div className="card w-full max-w-lg space-y-3 p-5" data-testid="anlagen-dialog">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-maja-navy">{titel}</h2>
          {phase !== 'erzeugen' && <button type="button" aria-label="Schließen" onClick={onAbbrechen}><XIcon className="h-5 w-5" /></button>}
        </div>
        {phase === 'pruefen' && <p className="text-sm text-maja-muted">Protokolle, Belege und Dateien werden geprüft …</p>}
        {phase === 'erzeugen' && <p className="text-sm text-maja-muted" role="status">{schritt || 'Anlagen-PDF wird erzeugt …'}</p>}
        {phase === 'leer' && (
          <>
            <p className="text-sm">Zu dieser Rechnung gibt es keine Anlagen (keine Touren mit Protokoll oder Belegen).</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={onAbbrechen}>Abbrechen</button>
              <button type="button" className="btn-primary" onClick={() => void (async () => { if (!(await vorherAusfuehren())) { onAbbrechen(); return; } onFertig(null); })()}>Ohne Anlagen fortfahren</button>
            </div>
          </>
        )}
        {phase === 'warnung' && pruefung && (
          <>
            <p className="text-sm">Nicht alle Anlagen sind vorhanden:</p>
            <ul className="space-y-1 text-sm" data-testid="anlagen-warnungen">
              {warnungen.map((w, i) => (
                <li key={i} className="rounded-md bg-amber-50 px-3 py-1.5 text-amber-900 dark:!bg-amber-900/30 dark:!text-amber-100">⚠ {w.text}</li>
              ))}
            </ul>
            <p className="text-xs text-maja-muted">
              {pruefung.quellen.length} Dokument(e) vorhanden{pruefung.gesamtBytes ? `, zusammen ${mbText(pruefung.gesamtBytes)}` : ''}. Was fehlt, wird an der Anlagen-PDF vermerkt.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={onAbbrechen}>Abbrechen</button>
              <button type="button" className="btn-primary" onClick={() => { const aus = [...ausgelassen, ...warnungen]; void los(pruefung, aus); }}>{weiterLabel}</button>
            </div>
          </>
        )}
        {phase === 'fehler' && (
          <>
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:!bg-red-900/40 dark:!text-red-100">{fehler}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={onAbbrechen}>Abbrechen</button>
              {anlass !== 'manuell' && (
                <button type="button" className="btn-primary" onClick={() => void (async () => { if (!(await vorherAusfuehren())) { onAbbrechen(); return; } onFertig(null); })()}>
                  Ohne Anlagen {anlass === 'erstellen' ? 'erstellen' : 'versenden'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

