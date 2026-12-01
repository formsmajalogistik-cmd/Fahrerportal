// Rückfrage bei großen Mails + Fortschritt (lib/mailVersand).
// Einmal in der Admin-Oberfläche eingehängt; jeder Versandweg (Eingänge,
// Rechnung, Gutschrift, Brief, Auftrags-Mail, E-Mail-Modul, Belege) nutzt
// dieselbe Rückfrage, ohne dass jeder Dialog sie selbst bauen muss.
import { useEffect, useState } from 'react';
import {
  mbText, registriereVersandFrager, registriereVersandMelder,
  type VersandAnfrage, type VersandEntscheidung,
} from '../lib/mailVersand';

export function VersandGroesseProvider() {
  const [anfrage, setAnfrage] = useState<null | { a: VersandAnfrage; ok: (e: VersandEntscheidung) => void }>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    registriereVersandFrager((a) => new Promise<VersandEntscheidung>((ok) => setAnfrage({ a, ok })));
    registriereVersandMelder(setStatus);
    return () => { registriereVersandFrager(null); registriereVersandMelder(null); };
  }, []);

  function antwort(e: VersandEntscheidung) {
    anfrage?.ok(e);
    setAnfrage(null);
  }

  const a = anfrage?.a;
  const zuGross = a ? a.gesamtBytes > a.grenzen.maxMb * 1048576 : false;
  return (
    <>
      {a && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-maja-ink/40 px-4">
          <div role="dialog" aria-modal="true" aria-labelledby="vg-titel" data-testid="versand-groesse" className="card w-full max-w-md p-5">
            <h2 id="vg-titel" className="text-lg font-semibold text-maja-navy">Große E-Mail: {mbText(a.gesamtBytes)}</h2>
            <p className="mt-2 text-sm text-maja-ink">
              {zuGross
                ? <>Die Mail ist größer als die Grenze des Postfachs ({a.grenzen.maxMb} MB) und kann so nicht gesendet werden.</>
                : <>Ab {a.grenzen.warnMb} MB lehnen viele Empfänger-Server Mails ab. Wie soll die Mail gesendet werden?</>}
            </p>
            <div className="mt-4 flex flex-col gap-2">
              {!zuGross && (
                <button type="button" className="btn-primary text-sm" onClick={() => antwort('senden')}>Trotzdem als Anhang senden</button>
              )}
              {a.teile !== null && a.teile > 1 && (
                <button type="button" className="btn-secondary text-sm" onClick={() => antwort('aufteilen')}>
                  Auf {a.teile} Mails aufteilen („Teil 1 von {a.teile}" im Betreff)
                </button>
              )}
              {a.verkleinerbar && (
                <button type="button" className="btn-secondary text-sm" onClick={() => antwort('verkleinern')}>
                  Bilder verkleinern (wie bei Belegen, gut lesbar) und senden
                </button>
              )}
              {!a.verkleinerbar && (
                <p className="text-xs text-maja-muted">PDFs und bereits abgelegte Dateien werden nicht verkleinert — die Lesbarkeit der Belege geht vor.</p>
              )}
              <button type="button" className="btn-secondary text-sm" onClick={() => antwort('abbrechen')}>Abbrechen</button>
            </div>
          </div>
        </div>
      )}
      {status && (
        <div role="status" data-testid="versand-status"
             className="fixed bottom-6 left-1/2 z-50 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-full bg-maja-navy px-4 py-2 text-sm font-medium text-white shadow-lg">
          {status}
        </div>
      )}
    </>
  );
}
