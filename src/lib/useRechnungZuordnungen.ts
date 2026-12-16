// Manuelle Abrechnungszuordnungen einer Rechnung (Migration 129) samt
// Tour-Nummern für die Anzeige in der Rechnungsansicht.

import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { ladeZuordnungen, type Zuordnung } from './abrechnungZuordnung';

/** Zuordnungen einer Rechnung + Tour-Nummern für die Anzeige. */
export function useRechnungZuordnungen(rechnungId: string | null | undefined) {
  const [liste, setListe] = useState<Zuordnung[]>([]);
  const [verfuegbar, setVerfuegbar] = useState(false);
  const [tourNr, setTourNr] = useState<Map<string, string>>(new Map());
  const [neu, setNeu] = useState(0);
  useEffect(() => {
    if (!rechnungId) return undefined;
    let weg = false;
    void (async () => {
      try {
        const r = await ladeZuordnungen({ rechnungId });
        if (weg) return;
        setVerfuegbar(r.verfuegbar); setListe(r.liste);
        const ids = [...new Set(r.liste.map((z) => z.tour_id ?? z.zusatz?.tour_id).filter((x): x is string => !!x))];
        if (ids.length) {
          const t = await supabase.from('touren').select('id, tour_id').in('id', ids);
          if (!weg) setTourNr(new Map(((t.data ?? []) as Array<{ id: string; tour_id: string | null }>).map((x) => [x.id, x.tour_id ?? 'Tour'])));
        }
      } catch (e) { console.warn('[RechnungZuordnungen]', e); }
    })();
    return () => { weg = true; };
  }, [rechnungId, neu]);
  const neuLaden = useCallback(() => setNeu((n) => n + 1), []);
  return { liste, verfuegbar, tourNr, neuLaden };
}

