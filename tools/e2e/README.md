# Browsertests

```
npm run test:e2e                    # alle Läufe
npm run test:e2e -- zugferd         # nur Läufe, deren Name „zugferd" enthält
npm run test:e2e -- --ausfuehrlich  # jede einzelne Prüfung anzeigen
```

Der Läufer (`lauf.mjs`) startet die App lokal mit einer **Stub-Konfiguration**
und steuert sie mit Playwright. Supabase, OneDrive-API und Mailversand werden
im Test abgefangen und nachgebildet — es wird **nichts** an das echte Projekt,
an OneDrive oder per E-Mail gesendet, und es werden nur erfundene Daten benutzt.

Voraussetzung: Playwright mit Chromium (bewusst keine Abhängigkeit des
Projekts): `npm i -g playwright && npx playwright install chromium`, oder
`E2E_PLAYWRIGHT=/pfad/zu/node_modules/playwright` setzen.

| Datei | Inhalt |
|---|---|
| `leerfahrt` | Leerfahrt markieren/entfernen, Wasserzeichen, Filter — Stand ohne Migration 120 (ohne Grund) |
| `keine-auslagen` | Zusatz „Keine Auslagen" in Tourenliste, Tour-Detail, Posteingang, Prüfdialog |
| `excel-roundtrip` | Excel-Export der Tourenliste → Import derselben Datei → identische Daten; Duplikat-Warnung; Auftraggeber-Filter. Variante `niederlassung`: Anzeige „Name · Standort", Filter/Suche je Standort, Spalte „Niederlassung" (leer = Hauptsitz) |
| `rechnung-neu-laden` | „Touren neu laden", Prüfdialog beim Erstellen. Teil `niederlassung`: Touren neu laden und neue Rechnung je Standort (Hauptsitz ↔ Niederlassung getrennt) |
| `niederlassungen` | Verwaltung der Niederlassungen im Auftraggeber-Dialog (Admin); Auftraggeber-Konto sieht alle Standorte, keine Preise, legt Tour mit Standort an — auch mobil/dunkel |
| `aenderungen-bestaetigen` | „Änderungen durch Auftraggeber" nur bei bestätigten Aufträgen; Bestätigen in Liste und Tour-Detail hält an, wenn der Auftraggeber zwischendurch geändert hat (Hinweis mit Feldern, Neuladen). Variante `ohne`: Verhalten ohne Migration 119 |
| `interne-info` | Interne Info (nur Admin) + Leerfahrt mit Grund: Dialog (Pflichtgrund, Sonstiges mit Text), Grund ändern/entfernen, Hinweis bei von Hand geänderter Zeile, Tooltip, Tour-Detail, Rechnungspositionen; Fahrer/Test-Konto fragen nichts ab. Außerdem prüfen `erechnung-ablauf`/`erechnung-zugferd`, dass die interne Info in keinem PDF, keiner E-Rechnung und keiner Mail landet |
| `zusaetze-kennzeichen` | Zusätze folgen dem Kennzeichen (Platz hin/rück/frei) und Kennzeichen/FIN direkt im Dialog „Zusätze hinzufügen": Format-Hinweis, Hinweise zu abgerechneten Zusätzen, Rechnung und Belege-PDF, Protokoll — auch mobil/dunkel |
| `grosse-mails` | Große E-Mails im E-Mail-Modul: Rückfrage ab der Schwelle (Abbrechen sendet nichts), Aufteilen in „Teil 1 von 2", eigene Dateien per Upload-Session nach `_Versand`, keine Anfrage über 4 MB; kleine Dateien wie bisher. Server-Seite (Entwurf, Upload-Session, Abbruch, Doppelversand): `tools/erechnung/mailversand.test.ts` |
| `belege-senden` | „Belege senden" aus „Zusätze hinzufügen": Vorschau mit Tourdaten und korrigiertem Kennzeichen, Belege der Mail (schon versendete nicht vorgewählt), Kennzeichen je Beleg (ABA), Belege-PDF als OneDrive-Verweis, Vermerk; Thread unberührt — auch mobil/dunkel |
| `erechnung-stammdaten` | Empfänger-Stammdaten, Test-Export (XML und ZUGFeRD), mit/ohne Migration 115 |
| `erechnung-ablauf` | Erstellen, Sperre, Versand, Storno (381), Teilgutschrift, PDF-Versionierung |
| `erechnung-fehlerpfad` | Ablage scheitert → Meldung, erneuter Versuch, nichts doppelt/überschrieben |
| `erechnung-zugferd` | ZUGFeRD im App-Ablauf (eine Datei), Versand, Storno; Messung Größe/Dauer |
| `erechnung-export` | Archiv-Export: Filter, ZIP/CSV, Hash-Prüfung, Protokoll |

Ausgabe (Screenshots, abgefangene Dateien, Messwerte): `tools/e2e/.ausgabe/`.
Die im ZUGFeRD-Lauf abgefangenen PDFs lassen sich direkt validieren:

```
npm run erechnung:pruefe-zugferd -- tools/e2e/.ausgabe/erechnung-zugferd_light/xml/*.pdf
```

Scheitert ein Lauf, wird er **einmal** wiederholt (kalter Start der App); das
steht dann ausdrücklich in der Ausgabe („erst im 2. Versuch").

## Produktions-Build

```
npm run test:e2e:prod
```

Baut die App zweimal (Version A und B, wie vor und nach einem Deploy) und
prüft im echten Build: alle Seiten je Rolle (Admin, Fahrer, Auftraggeber,
Test-Account), dass Fahrer keine Admin-Programmteile laden, den
Versionswechsel (fehlender Programmteil → einmal neu laden bzw. Hinweis,
Schutz gegen Endlosschleife), den Service-Worker-Cache und das
Fahrer-Formular offline mit Abgleich nach dem Wiederverbinden.

Die Datenbank-Trigger selbst (Sperren, Snapshot, Nummernvergabe) prüfen die
Tests in `tools/db/` gegen einen lokalen PostgreSQL — die Browsertests bilden
sie nur so weit nach, wie die Oberfläche sie braucht.

Kalenderabhängige Tests stellen die Browser-Uhr mit `festeUhr(ctx)` (basis.mjs) auf einen festen Testtag, damit sie am Monatswechsel nicht brechen.
