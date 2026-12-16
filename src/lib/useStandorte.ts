// React-Hook: Auftraggeber + Niederlassungen (siehe lib/niederlassungen.ts).
import { zuordnungenDerTour } from './abrechnungZuordnung';
import { useCallback, useEffect, useState } from 'react';
import { ladeStandorte, standorteNeuLaden, type Standorte } from './niederlassungen';
import { supabase } from './supabase';

export function useStandorte(): { standorte: Standorte | null; neuLaden: () => void } {
  const [standorte, setStandorte] = useState<Standorte | null>(null);
  const [runde, setRunde] = useState(0);
  useEffect(() => {
    let aktiv = true;
    ladeStandorte().then((s) => { if (aktiv) setStandorte(s); })
      .catch((e: unknown) => { console.warn('[Standorte] Laden fehlgeschlagen', e); });
    return () => { aktiv = false; };
  }, [runde]);
  const neuLaden = useCallback(() => { standorteNeuLaden(); setRunde((r) => r + 1); }, []);
  return { standorte, neuLaden };
}

/**
 * Steht die Tour auf einer erstellten Rechnung (offen/bezahlt)? Dann ist
 * ihre Niederlassung serverseitig gesperrt (Migration 118) — für den Hinweis.
 */
export function useNiederlassungGesperrt(tourId: string | null): boolean {
  const [gesperrt, setGesperrt] = useState(false);
  useEffect(() => {
    if (!tourId) return;
    let aktiv = true;
    void Promise.all([
      supabase.from('rechnungspositionen').select('rechnung:rechnung_id (status)').eq('tour_id', tourId),
      zuordnungenDerTour(tourId).catch(() => []),   // Migration 129: manuell zugeordnet (wie die Sperre in der Datenbank)
    ]).then(([{ data }, zu]) => {
      if (!aktiv) return;
      const l = (data ?? []) as unknown as Array<{ rechnung: { status: string } | null }>;
      const erstellt = (st?: string | null) => st === 'offen' || st === 'bezahlt';
      setGesperrt(l.some((p) => erstellt(p.rechnung?.status)) || zu.some((z) => erstellt(z.rechnung?.status)));
    });
    return () => { aktiv = false; };
  }, [tourId]);
  return gesperrt;
}
