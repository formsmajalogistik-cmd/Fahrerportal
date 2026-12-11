// Templates (Admin): Wortlaut des Korrekturvermerks in neu erzeugten PDFs
// nach einer nachträglichen Korrektur (Migration 127). Der Vermerk ist
// Standard; hier nur der Text. Platzhalter: {datum}, {felder}.

import { useEffect, useState } from 'react';
import { STANDARD_VERMERK, ladeVermerkVorlage, speichereVermerkVorlage } from '../../lib/formularKorrektur';

export function KorrekturVermerkEinstellung() {
  const [text, setText] = useState('');
  const [gespeichert, setGespeichert] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => { void ladeVermerkVorlage().then((t) => { setText(t); setGespeichert(t); }); }, []);
  const beispiel = (text || STANDARD_VERMERK).replace('{datum}', '11.12.2026').replace('{felder}', 'Adresse Ziel, Kundenname');
  return (
    <section className="card space-y-2 p-4" data-testid="korrektur-vermerk">
      <h2 className="text-base font-semibold text-maja-navy">Korrekturvermerk in Protokoll-PDFs</h2>
      <p className="text-xs text-maja-muted">
        Erscheint nach einer nachträglichen Korrektur (Adressen, Kundenname) in der Fußzeile der betroffenen Seiten — das Protokoll
        wurde mit den alten Angaben unterschrieben. Platzhalter: <code>{'{datum}'}</code>, <code>{'{felder}'}</code>.
      </p>
      <textarea id="korrektur-vermerk-text" className="input min-h-[3.5rem] text-sm" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} />
      <p className="text-xs text-maja-muted">Beispiel: {beispiel}</p>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {status && <span className="mr-auto text-xs">{status}</span>}
        <button type="button" className="btn-secondary text-sm" onClick={() => setText(STANDARD_VERMERK)}>Standard</button>
        <button type="button" className="btn-primary text-sm" disabled={text === gespeichert}
                onClick={() => void speichereVermerkVorlage(text).then(() => { setGespeichert(text); setStatus('Gespeichert.'); }).catch((e) => setStatus(String(e)))}>
          Speichern
        </button>
      </div>
    </section>
  );
}
