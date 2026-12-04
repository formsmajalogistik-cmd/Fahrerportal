// Anlagen IN die Rechnungsdatei einbetten — Prüfung, Vorschau und
// ausdrückliche Entscheidung vor dem Erzeugen (lib/rechnungEinbetten).
//
// Nie still ohne Anlagen: Das Ergebnis ist immer eine Entscheidung —
//   „Mit diesen Anlagen erstellen" (Vorschau: was je Tour eingebettet wird)
//   oder „Ohne … erstellen" (nur nach Anzeige, was fehlt und warum:
//   Formular nicht gefunden / Einzel-PDF fehlt / Download fehlgeschlagen).
// Eine E-Rechnung ist nach dem Erstellen gesperrt — fehlende Anlagen lassen
// sich dann nur über Storno + Neuausstellung nachreichen.

import { useEffect, useRef, useState } from 'react';
import { XIcon } from '../../../components/icons';
import type { AnlagenFehlend, AnlagenUmfang } from '../../../lib/rechnungAnlagen';
import {
  bereiteEinbettungVor, groessenText, pruefeEinbettung,
  type AnlagenEntscheidung, type EinbettPruefung, type EinbettVorbereitung, type RechnungsFormat,
} from '../../../lib/rechnungEinbetten';

export type EinbettAnlass = 'erstellen' | 'pdf' | 'nachholen' | 'test';

const LABEL: Record<EinbettAnlass, { titel: string; verb: string }> = {
  erstellen: { titel: 'Rechnung erstellen — Anlagen einbetten', verb: 'erstellen' },
  nachholen: { titel: 'E-Rechnung erzeugen — Anlagen einbetten', verb: 'erzeugen' },
  pdf: { titel: 'PDF erzeugen — Anlagen einbetten', verb: 'erzeugen' },
  test: { titel: 'Test-Export — Anlagen einbetten', verb: 'erzeugen' },
};
const ART: Record<string, string> = { protokoll: 'Protokoll', belege: 'Belege' };

export function AnlagenEinbettenDialog({
  rechnung, umfang, grenzeMb, anlass, einstellung, onFertig, onAbbrechen,
}: {
  rechnung: { id: string; rechnungsnummer: string; format: RechnungsFormat };
  umfang: AnlagenUmfang;
  grenzeMb: number;
  anlass: EinbettAnlass;
  /** Anzeige der wirksamen Einstellung (z.B. „Auftraggeber: einbetten · Protokoll, Belege"). */
  einstellung?: string | null;
  onFertig: (e: AnlagenEntscheidung) => void;
  onAbbrechen: () => void;
}) {
  const [phase, setPhase] = useState<'pruefen' | 'fehlt' | 'vorbereiten' | 'bereit' | 'leer' | 'fehler'>('pruefen');
  const [pruefung, setPruefung] = useState<EinbettPruefung | null>(null);
  const [schritt, setSchritt] = useState('');
  const [fehler, setFehler] = useState<string | null>(null);
  const [vorbereitet, setVorbereitet] = useState<EinbettVorbereitung | null>(null);
  const [ausgelassen, setAusgelassen] = useState<AnlagenFehlend[]>([]);
  const gestartet = useRef(false);
  const L = LABEL[rechnung.format === 'pdf' && anlass === 'erstellen' ? 'pdf' : anlass];
  const ohneLabel = `Ohne Anlagen ${L.verb}`;

  async function vorbereiten(p: EinbettPruefung, aus: AnlagenFehlend[]) {
    setAusgelassen(aus);
    if (p.quellen.length === 0) { setPhase('leer'); return; }
    setPhase('vorbereiten'); setFehler(null);
    try {
      const v = await bereiteEinbettungVor({ rechnungsnummer: rechnung.rechnungsnummer, format: rechnung.format, pruefung: p, ausgelassen: aus, onSchritt: setSchritt });
      setVorbereitet(v); setPhase('bereit');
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

  const ohne = (grund: string, aus: AnlagenFehlend[]) => onFertig({ art: 'ohne', grund, ausgelassen: aus });
  const leerGrund = (): string => {
    if (!pruefung || pruefung.touren === 0) return 'Keine Tour auf der Rechnung — es gibt nichts einzubetten.';
    if (ausgelassen.length) return ausgelassen.map((a) => a.text).join(' ');
    return 'Zu den Touren wurden weder Protokoll noch Belege gefunden.';
  };
  const sperrHinweis = anlass === 'erstellen' || anlass === 'nachholen';
  const gross = vorbereitet ? vorbereitet.geschaetztBytes > grenzeMb * 1_048_576 : false;

  // Vorschau: je Tour, was eingebettet wird
  const jeTour = new Map<string, Array<{ art: string; name: string; bytes: number; seiten: number }>>();
  for (const q of vorbereitet?.quellen ?? []) {
    const l = jeTour.get(q.tour_nr) ?? [];
    l.push({ art: q.art, name: q.name, bytes: q.bytes, seiten: q.seiten });
    jeTour.set(q.tour_nr, l);
  }

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-auto bg-maja-ink/40 px-4 py-8" role="dialog" aria-modal="true" aria-label={L.titel}>
      <div className="card w-full max-w-lg space-y-3 p-5" data-testid="einbetten-dialog">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-maja-navy">{L.titel}</h2>
          {phase !== 'vorbereiten' && <button type="button" aria-label="Schließen" onClick={onAbbrechen}><XIcon className="h-5 w-5" /></button>}
        </div>
        {einstellung && <p className="text-xs text-maja-muted" data-testid="einbetten-einstellung">{einstellung}</p>}
        {phase === 'pruefen' && <p className="text-sm text-maja-muted">Protokolle und Belege der Touren werden gesucht …</p>}
        {phase === 'vorbereiten' && <p className="text-sm text-maja-muted" role="status">{schritt || 'Anlagen werden geladen …'}</p>}
        {phase === 'fehlt' && pruefung && (
          <>
            <p className="text-sm font-medium text-maja-ink">Nicht alle Anlagen sind vorhanden — {anlass === 'test' ? 'Test-Export' : 'Erstellen'} angehalten:</p>
            <ul className="space-y-1 text-sm" data-testid="einbetten-fehlt">
              {pruefung.fehlend.map((f, i) => (
                <li key={i} className="rounded-md bg-amber-50 px-3 py-1.5 text-amber-900 dark:!bg-amber-900/30 dark:!text-amber-100">⚠ {f.text}</li>
              ))}
            </ul>
            {sperrHinweis && (
              <p className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-800 dark:!bg-red-900/30 dark:!text-red-100">
                Eine E-Rechnung ist nach dem Erstellen gesperrt. Fehlende Anlagen lassen sich dann nur über Storno und Neuausstellung nachreichen.
              </p>
            )}
            <p className="text-xs text-maja-muted">{pruefung.quellen.length} Dokument(e) vorhanden. Was fehlt, wird an der Rechnung vermerkt.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={onAbbrechen}>Abbrechen</button>
              <button type="button" className="btn-primary" onClick={() => void vorbereiten(pruefung, pruefung.fehlend)}>Ohne diese Anlage {L.verb}</button>
            </div>
          </>
        )}
        {phase === 'bereit' && vorbereitet && (
          <>
            <p className="text-sm font-medium text-maja-ink">Diese Anlagen werden eingebettet:</p>
            <ul className="space-y-1.5 text-sm" data-testid="einbetten-vorschau">
              {[...jeTour.entries()].map(([tour, l]) => (
                <li key={tour} className="rounded-md bg-maja-navy/5 px-3 py-1.5 dark:bg-slate-800">
                  <span className="font-medium">Tour {tour}:</span>{' '}
                  {['protokoll', 'belege'].map((art) => {
                    const n = l.filter((x) => x.art === art).length;
                    return <span key={art} className="mr-2">{ART[art]} {n ? `✓ (${n})` : '—'}</span>;
                  })}
                  <span className="block text-xs text-maja-muted">{l.map((x) => `${x.name} (${x.seiten} S.)`).join(' · ')}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-maja-muted">
              {vorbereitet.dokumente} Dateien, {vorbereitet.seiten} Seiten Anlagen · Rechnungsdatei ca. {groessenText(vorbereitet.geschaetztBytes)}.
              {ausgelassen.length > 0 && <> Bewusst ohne: {ausgelassen.map((a) => a.text).join(' ')}</>}
            </p>
            {gross && (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:!bg-amber-900/30 dark:!text-amber-100" data-testid="einbetten-gross">
                Die Rechnungsdatei wird voraussichtlich ca. {groessenText(vorbereitet.geschaetztBytes)} groß — mehr als die Grenze von {String(grenzeMb).replace('.', ',')} MB
                für diesen Auftraggeber. Das System des Empfängers könnte sie ablehnen.
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={onAbbrechen}>Abbrechen</button>
              <button type="button" className="btn-primary" onClick={() => onFertig({ art: 'eingebettet', v: vorbereitet })}>
                {gross ? `Trotzdem ${L.verb}` : `Mit diesen Anlagen ${L.verb}`}
              </button>
            </div>
          </>
        )}
        {phase === 'leer' && (
          <>
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:!bg-amber-900/30 dark:!text-amber-100" data-testid="einbetten-leer">
              Es würde keine Anlage eingebettet. Grund: {leerGrund()}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={onAbbrechen}>Abbrechen</button>
              <button type="button" className="btn-primary" onClick={() => ohne(leerGrund(), ausgelassen)}>{ohneLabel}</button>
            </div>
          </>
        )}
        {phase === 'fehler' && (
          <>
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:!bg-red-900/40 dark:!text-red-100" data-testid="einbetten-fehler">{fehler}</p>
            <p className="text-xs text-maja-muted">Es wurde nichts erstellt. Ursache beheben (z.B. PDFs des Formulars neu erzeugen, später erneut versuchen) — oder ausdrücklich ohne Anlagen fortfahren.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={onAbbrechen}>Abbrechen</button>
              <button type="button" className="btn-primary" onClick={() => ohne(`Anlagen nicht verfügbar: ${fehler ?? 'Fehler'}`, ausgelassen)}>{ohneLabel}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
