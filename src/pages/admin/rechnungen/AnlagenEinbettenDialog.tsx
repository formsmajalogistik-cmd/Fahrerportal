// Anlagen IN die Rechnungsdatei einbetten — Prüfung und Vorbereitung vor dem
// Erstellen (lib/rechnungEinbetten). Strenger als die separate Anlagen-PDF:
// Eine E-Rechnung ist nach dem Erstellen gesperrt, fehlende Anlagen lassen
// sich nur über Storno + Neuausstellung nachreichen. Deshalb hält der Ablauf
// an, bis „Ohne diese Anlage erstellen" ausdrücklich bestätigt ist (mit Liste).
// Danach: Anlagen laden, bündeln, ggf. Seiten rendern, Größe prüfen.

import { useEffect, useRef, useState } from 'react';
import { XIcon } from '../../../components/icons';
import type { AnlagenFehlend, AnlagenUmfang } from '../../../lib/rechnungAnlagen';
import {
  bereiteEinbettungVor, groessenText, pruefeEinbettung, type EinbettPruefung, type EinbettVorbereitung, type RechnungsFormat,
} from '../../../lib/rechnungEinbetten';

export type EinbettAnlass = 'erstellen' | 'pdf' | 'nachholen' | 'test';

const LABEL: Record<EinbettAnlass, { titel: string; ohne: string; weiter: string }> = {
  erstellen: { titel: 'Rechnung erstellen — Anlagen einbetten', ohne: 'Ohne diese Anlage erstellen', weiter: 'Trotzdem erstellen' },
  nachholen: { titel: 'E-Rechnung erzeugen — Anlagen einbetten', ohne: 'Ohne diese Anlage erzeugen', weiter: 'Trotzdem erzeugen' },
  pdf: { titel: 'PDF erzeugen — Anlagen einbetten', ohne: 'Ohne diese Anlage erzeugen', weiter: 'Trotzdem erzeugen' },
  test: { titel: 'Test-Export — Anlagen einbetten', ohne: 'Ohne diese Anlage erzeugen', weiter: 'Trotzdem erzeugen' },
};

export function AnlagenEinbettenDialog({
  rechnung, umfang, grenzeMb, anlass, onFertig, onAbbrechen,
}: {
  rechnung: { id: string; rechnungsnummer: string; format: RechnungsFormat };
  umfang: AnlagenUmfang;
  grenzeMb: number;
  anlass: EinbettAnlass;
  /** null = es gibt nichts einzubetten (keine Tour auf der Rechnung). */
  onFertig: (v: EinbettVorbereitung | null) => void;
  onAbbrechen: () => void;
}) {
  const [phase, setPhase] = useState<'pruefen' | 'fehlt' | 'vorbereiten' | 'gross' | 'fehler'>('pruefen');
  const [pruefung, setPruefung] = useState<EinbettPruefung | null>(null);
  const [schritt, setSchritt] = useState('');
  const [fehler, setFehler] = useState<string | null>(null);
  const [vorbereitet, setVorbereitet] = useState<EinbettVorbereitung | null>(null);
  const gestartet = useRef(false);
  const L = LABEL[anlass];

  async function vorbereiten(p: EinbettPruefung, ausgelassen: AnlagenFehlend[]) {
    setPhase('vorbereiten'); setFehler(null);
    try {
      if (p.quellen.length === 0) { onFertig(null); return; }
      const v = await bereiteEinbettungVor({ rechnungsnummer: rechnung.rechnungsnummer, format: rechnung.format, pruefung: p, ausgelassen, onSchritt: setSchritt });
      if (v.geschaetztBytes > grenzeMb * 1_048_576) { setVorbereitet(v); setPhase('gross'); return; }
      onFertig(v);
    } catch (e) {
      setFehler(e instanceof Error ? e.message : 'Vorbereitung fehlgeschlagen'); setPhase('fehler');
    }
  }

  useEffect(() => {
    if (gestartet.current) return;
    gestartet.current = true;
    void (async () => {
      try {
        const p = await pruefeEinbettung(rechnung.id, umfang);
        setPruefung(p);
        if (p.fehlend.length) { setPhase('fehlt'); return; }
        await vorbereiten(p, []);
      } catch (e) {
        setFehler(e instanceof Error ? e.message : 'Prüfung fehlgeschlagen'); setPhase('fehler');
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-auto bg-maja-ink/40 px-4 py-8" role="dialog" aria-modal="true" aria-label={L.titel}>
      <div className="card w-full max-w-lg space-y-3 p-5" data-testid="einbetten-dialog">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-maja-navy">{L.titel}</h2>
          {phase !== 'vorbereiten' && <button type="button" aria-label="Schließen" onClick={onAbbrechen}><XIcon className="h-5 w-5" /></button>}
        </div>
        {phase === 'pruefen' && <p className="text-sm text-maja-muted">Protokolle und Belege der Touren werden geprüft …</p>}
        {phase === 'vorbereiten' && <p className="text-sm text-maja-muted" role="status">{schritt || 'Anlagen werden vorbereitet …'}</p>}
        {phase === 'fehlt' && pruefung && (
          <>
            <p className="text-sm font-medium text-maja-ink">Nicht alle Anlagen sind vorhanden — {anlass === 'test' ? 'Test-Export' : 'Erstellen'} angehalten:</p>
            <ul className="space-y-1 text-sm" data-testid="einbetten-fehlt">
              {pruefung.fehlend.map((f, i) => (
                <li key={i} className="rounded-md bg-amber-50 px-3 py-1.5 text-amber-900 dark:!bg-amber-900/30 dark:!text-amber-100">⚠ {f.text}</li>
              ))}
            </ul>
            {anlass !== 'test' && anlass !== 'pdf' && (
              <p className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-800 dark:!bg-red-900/30 dark:!text-red-100">
                Eine E-Rechnung ist nach dem Erstellen gesperrt. Fehlende Anlagen lassen sich dann nur über Storno und Neuausstellung nachreichen.
              </p>
            )}
            <p className="text-xs text-maja-muted">{pruefung.quellen.length} Dokument(e) vorhanden. Was fehlt, wird an der Rechnung vermerkt.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={onAbbrechen}>Abbrechen</button>
              <button type="button" className="btn-primary" onClick={() => void vorbereiten(pruefung, pruefung.fehlend)}>{L.ohne}</button>
            </div>
          </>
        )}
        {phase === 'gross' && vorbereitet && (
          <>
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:!bg-amber-900/30 dark:!text-amber-100" data-testid="einbetten-gross">
              Die Rechnungsdatei wird voraussichtlich ca. {groessenText(vorbereitet.geschaetztBytes)} groß — mehr als die Grenze von {String(grenzeMb).replace('.', ',')} MB
              für diesen Auftraggeber. Das System des Empfängers könnte sie ablehnen.
            </p>
            <p className="text-xs text-maja-muted">{vorbereitet.dokumente} Dokumente, {vorbereitet.seiten} Seiten Anlagen.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={onAbbrechen}>Abbrechen</button>
              <button type="button" className="btn-primary" onClick={() => onFertig(vorbereitet)}>{L.weiter}</button>
            </div>
          </>
        )}
        {phase === 'fehler' && (
          <>
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:!bg-red-900/40 dark:!text-red-100">{fehler}</p>
            <p className="text-xs text-maja-muted">Es wurde nichts erstellt. Bitte die Ursache beheben (z.B. PDFs des Formulars neu erzeugen) und erneut versuchen.</p>
            <div className="flex justify-end"><button type="button" className="btn-secondary" onClick={onAbbrechen}>Schließen</button></div>
          </>
        )}
      </div>
    </div>
  );
}
