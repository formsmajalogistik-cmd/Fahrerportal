// Einheitliche Reihenfolge in allen Tour-Such- und Auswahldialogen:
// Tourdatum absteigend (neueste zuerst) — Startdatum, bei gleichem Datum
// die höhere Tour-ID zuerst; Touren ohne Termin („auf Eis") ans Ende.
//
// Serverseitig über TOUR_REIHENFOLGE (order by in der Abfrage), damit bei
// vielen Treffern die neuesten im geladenen Ausschnitt sind. Clientseitig
// nur noch dort, wo zwei Ergebnislisten zusammengeführt werden.

/** order-Klauseln für supabase-js: [Spalte, Optionen] in dieser Reihenfolge. */
export const TOUR_REIHENFOLGE: Array<[string, { ascending: boolean; nullsFirst: boolean }]> = [
  ['startdatum', { ascending: false, nullsFirst: false }],
  ['tour_id', { ascending: false, nullsFirst: false }],
  ['id', { ascending: false, nullsFirst: false }],
];

/** Wendet TOUR_REIHENFOLGE auf eine supabase-Abfrage an. */
export function neuesteZuerst<Q extends { order: (spalte: string, opt: { ascending: boolean; nullsFirst: boolean }) => Q }>(q: Q): Q {
  return TOUR_REIHENFOLGE.reduce((acc, [s, o]) => acc.order(s, o), q);
}

/** Dieselbe Reihenfolge im Browser (z.B. nach dem Zusammenführen). */
export function sortiereNeuesteZuerst<T extends { startdatum?: string | null; tour_id?: string | null; id: string }>(touren: T[]): T[] {
  const s = (v: string | null | undefined) => (v ?? '');
  return [...touren].sort((a, b) => {
    const da = s(a.startdatum).slice(0, 10); const db = s(b.startdatum).slice(0, 10);
    if (!da !== !db) return da ? -1 : 1;              // ohne Termin ans Ende
    if (da !== db) return db.localeCompare(da);
    const ta = s(a.tour_id); const tb = s(b.tour_id);
    if (!ta !== !tb) return ta ? -1 : 1;
    if (ta !== tb) return tb.localeCompare(ta, 'de', { numeric: true });
    return b.id.localeCompare(a.id);
  });
}
