# Datenbank-Tests der Migrationen

```
npm run test:db
```

Prüft Trigger, Sperren, RLS und RPCs der Migrationen 115–130 sowie die
Daten-Skripte aus `supabase/scripts/` gegen einen
**lokalen** PostgreSQL (≥ 15) — nie gegen die echte Datenbank:

1. Vorlage bauen: kleine Supabase-Nachbildung (`bootstrap.sql`: Rollen
   `authenticated`/`service_role`, `auth.uid()`, `storage`), alle Migrationen
   bis 114 und Testnutzer (`seed.sql`).
2. Je Test eine frische Kopie; darin wird die Migration zweimal eingespielt
   (Wiederholbarkeit) und das Verhalten geprüft.

| Datei | Inhalt |
|---|---|
| `115.test.sh` | Fälligkeit, Empfänger-/Positionsfelder, Bestand unverändert |
| `116.test.sh` | Firmendaten-Snapshot, Archiv nur per Server, Sperren, Storno-RPC |
| `118.test.sh` | Niederlassungen: Zuordnung nur zum eigenen Auftraggeber, inaktiv/abgerechnet gesperrt, Löschen nur ohne Bezüge, E-Rechnungs-Angaben beim Erstellen, Storno, Tour aufteilen, Auftraggeber-Konto + Kundensicht ohne Preise |
| `119.test.sh` | Änderungsanzeige nur bei bestätigten Aufträgen (Einträge vor der Bestätigung nur im Protokoll, Alt-Einträge ausgeblendet statt gelöscht), Stand bei jeder Auftraggeber-Änderung, Bestätigen mit Versionsprüfung, nur Admin |
| `120.test.sh` | Interne Info nur für Admins (Fahrer/Auftraggeber/Test lesen und schreiben nichts, keine View enthält die Felder), Protokoll, Leerfahrt mit Grund: Zeile anhängen/ersetzen/entfernen, von Hand geänderte Zeile bleibt (Hinweis), „Keine Auslagen" wie bisher, Tour-Split übernimmt |
| `121.test.sh` | Zusätze folgen dem Kennzeichen: Slot hin/rueck/frei, Text aus der Tour, Bestand per Probelauf/Ausführen (nur Slot, Text/Rechnungen unverändert), abgerechnete Zusätze bleiben, Protokoll, „Keine Auslagen", Tour-Split + Rückgängig |
| `122.test.sh` | Belege-Versand je Tour: Verlauf nur für Admins (Test-Konto lesend), Absender setzt der Server, kein Ändern/Löschen |
| `123.test.sh` | E-Mail-Vorlagen: Änderungsvermerk (am/von) nur bei echter Änderung; Anlagen-PDF: Option je Auftraggeber (Standard aus), Wahl je Rechnung, Einträge unveränderlich (auch für den Server), Entwurf löschen nimmt sie mit, Rechnungen/E-Rechnungen unberührt |
| `124.test.sh` | Belege je Tour: Erfassen nur Admin (Server setzt wer), Schlüssel/Tour unveränderlich, Platz änderbar; Vermerk „Belege noch nicht versendet“ wird beim Versand serverseitig entfernt |
| `125.test.sh` | Einzel-PDFs/Einbetten/Layout: idempotent, Bestand bleibt `pdf_layout` NULL (alle Spalten unverändert), neue Belege Layout 2, gesperrte E-Rechnung blockiert Layout-Änderung, Prüfregeln für `anlagen_modus`/`anlagen_grenze_mb`/`rechnung_anlagen.art`, eingebetteter Vermerk unveränderlich |
| `126.test.sh` | Vermerk „ohne Anlagen erstellt“: idempotent, Bestand unverändert, wer setzt der Server, leerer Grund abgelehnt, unveränderlich (auch für den Server), nur Admin schreibt, Admin/Test lesen, geht mit gelöschtem Entwurf |
| `127.test.sh` | Ohne Tour erledigt: nur Admin (nicht Test/Fahrer), nur eingereicht + unverknüpft, gesehen gesetzt, Protokoll, Entfernen, beim Verknüpfen automatisch weg; Korrektur: Feldregel (nie Kennzeichen/FIN/km/Datum/Unterschrift/Foto/Schaden, auch mit Haken), Pflichtangaben, nur abgeschickte, Original einmal gesetzt und unveränderlich, Verlauf unveränderlich, Rückgängig = neue Version, Versions-Snapshot, Tour-Änderungsquelle `formular_korrektur` |
| `128.test.sh` | Index für Eingänge „nicht verknüpft“; `touren_suche` liefert neueste zuerst (Startdatum, dann höhere Tour-ID), Seiten setzen fort, Filter unverändert, Bestand unverändert |
| `129.test.sh` | Manuelle Abrechnungszuordnung: idempotent; Tour/Zusatz gelten als berechnet (Sicht `abrechnung_belege`, `zusatz_abgerechnet`, `tour_ist_abgerechnet`, Kundensicht nur Status); gesperrte E-Rechnung: Rechnung/Positionen/Archiv-Hash unverändert; doppelt/fremde Position/extern ohne Nummer abgelehnt; unveränderlich; nur Admin schreibt, Fahrer/AG lesen nichts; Storno → gilt nicht; Entwurf löschen → Zuordnung + Protokoll; Tour-Split gesperrt |
| `130.test.sh` | Leerfahrt reaktivieren: idempotent, Prüfregel nur erweitert; neue Tour mit Stammdaten (ABA beide Kennzeichen/FIN/Modell, Adressen, Ansprechpartner, Protokoll-Vorgabe), ohne Zusätze/Formular/Rechnung/Leerfahrt; Interne Info nur Reaktivierungs-Zeile; Leerfahrt unverändert; Tour-ID über bestehende Vergabe; bereits reaktiviert → Hinweis, trotzdem möglich; Kette; nur Admin (Fahrer/AG lesen nichts, Kundensicht ohne Bezug); Rücknahme nur unberührt |
| `adressen.test.sh` | PLZ/Ort-Schreibskript: Probelauf ändert nichts, echter Lauf schreibt nur „eindeutig" und nichts Gefülltes, zweiter Lauf ohne Wirkung |
| `117.test.sh` | ZUGFeRD-Eintrag ohne XML-Pfad, Export-Protokoll, Rechnungsnummer bei gescheitertem Erstellen (keine Lücke, keine Doppelvergabe) |

Verbindung: Standard ist `-h /tmp -p 5463 -U postgres`; anpassen mit
`DBTEST_PSQL="-h localhost -p 5432 -U postgres" npm run test:db`. Es werden
nur Datenbanken mit dem Präfix `fp_test_` angelegt und wieder gelöscht.
