// Kleine Hilfen für Datenbank-Fehler — bewusst ohne weitere Abhängigkeiten,
// damit z.B. Fahrer-Seiten keine großen Pakete (PDF, E-Rechnung) mitladen.

/** Fehler „Tabelle/Spalte gibt es nicht" (Migration fehlt) — alles andere ist ein echter Fehler. */
export function tabelleFehlt(e: { code?: string; message?: string } | null | undefined): boolean {
  if (!e) return false;
  return e.code === '42P01' || e.code === 'PGRST205' || e.code === '42703' || e.code === 'PGRST204'
    || /does not exist|Could not find the (table|.*column)|schema cache/i.test(e.message ?? '');
}
