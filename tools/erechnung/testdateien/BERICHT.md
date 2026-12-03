# E-Rechnung mit Anlagen in EINER Datei — Bewertung + Prototyp

Stand 03.12.2026 · nur Prototyp, **nichts produktiv eingeschaltet** · alle Daten synthetisch
(Musterkäufer „Muster Autovermietung GmbH", Kennzeichen HB-MU 1234, Tour T-2026-TEST-01,
Test-IBAN DE02 1203 0000 0000 2020 51, Hinweis „TESTRECHNUNG … nicht buchen und nicht zahlen"
im Text und als BT-22). Verkäufer sind die Firmendaten von Maja-Logistik (wie in allen
bisherigen Testrechnungen), damit das System des Auftraggebers die Datei realistisch zuordnen kann.

Erzeugen und prüfen: `node tools/erechnung/anlagen-prototyp.mjs` (Messwerte: `messwerte.json`).

## Empfehlung

**Variante B — Anlagen im XML (BG-24), als EINE gebündelte Anlagen-PDF** — als ZUGFeRD
(`Test_ZUGFeRD_mit_Anlagen_im_XML.pdf`) oder reine XRechnung (`Test_XRechnung_mit_Anlagen.xml`),
je nachdem, was das System des Auftraggebers verarbeitet.

Gründe:
1. **Die Spezifikation verlangt es für Deutschland ausdrücklich.** Factur-X 1.08 / ZUGFeRD 2.4
   (04.12.2025), Anhang Geschäftsregeln, **BR-FX-DE-01** (DE, „Fatal", nicht technisch prüfbar):
   > „Supporting documents that are a base to verify the place, time and kind of the provided
   > services or delivered goods must be provided in BG-24. Providing this information in the PDF
   > itself, an additional embedded file in the PDF or an external document is not sufficient."

   Übergabeprotokoll und Belege sind genau solche Unterlagen. Anlagen nur als PDF-Seiten
   (Variante A) erfüllen das nicht.
2. Die Anlagen stecken **in der Rechnung selbst** (im XML) — sie kommen an, egal ob das System
   das PDF, nur das eingebettete XML oder eine reine XML-Rechnung verarbeitet.
3. Validatoren: 0 Fehler, 0 Warnungen (veraPDF, KoSIT, Mustang).
4. Baustein vorhanden: die gebündelte PDF ist dieselbe Anlagen-PDF wie aus Prompt 131.

**Wichtig — nur EINE Anlage:** Mit mehreren BG-24-Anlagen (z. B. Protokoll + 5 Belege einzeln)
sagt KoSIT „gültig, keine Meldungen", die Factur-X-Regeln in Mustang melden aber je
**CII-SR-475/476** eine Warnung („Only one AdditionalReferencedDocument … with TypeCode 916").
Ursache: Die CEN-Regel prüft „höchstens ein Name/Anhang **je** Dokument"
(`CEN-EN16931-CII.sch`, Kontext `ram:AdditionalReferencedDocument`), die Factur-X-Regel wertet
dieselbe Bedingung über **alle** Dokumente im Kopf aus. Empfänger, die die Factur-X-Regeln
nutzen, würden also warnen. Mit einer gebündelten PDF (Deckblatt + Lesezeichen) gibt es dieses
Problem nicht. (Gegenprobe mit 6 Einzelanlagen liegt nur lokal in `.ausgabe-anlagen/`, nicht zum Versand.)

Variante A (sichtbare Seiten) ist technisch sauber machbar, aber normativ schwächer (BR-FX-DE-01,
s. u.). Die Kombination A + B nur, wenn das System des Auftraggebers BG-24-Anhänge nicht anzeigt
und der Mensch die Anlagen im PDF sehen muss — sie ist ~1,7× so groß wie B.

## Testdateien (zum Versand an den Auftraggeber)

| Datei | Variante | Größe | Seiten | Anlagen im XML | veraPDF | KoSIT | Mustang |
|---|---|---|---|---|---|---|---|
| `Test_ZUGFeRD_mit_Anlagen_im_XML.pdf` | **B (empfohlen)** | 1,4 MB | 1 | 1 PDF (8 S.) | bestanden | 0/0 | gültig, 0 Warnungen |
| `Test_XRechnung_mit_Anlagen.xml` | **B (empfohlen)** | 1,5 MB | – | 1 PDF (8 S.) | – | 0/0 (XRechnung 3.0) | gültig, 0 Warnungen |
| `Test_ZUGFeRD_mit_Anlagen_Seiten.pdf` | A | 1,3 MB | 8 (1 + 7 Anlagen) | – | bestanden | 0/0 | gültig, 0 Warnungen |
| `Test_ZUGFeRD_mit_Anlagen_Seiten_und_XML.pdf` | A + B | 2,3 MB | 8 | 1 PDF (8 S.) | bestanden | 0/0 | gültig, 0 Warnungen |
| `Referenz_ZUGFeRD_ohne_Anlagen.pdf` | Vergleich (heute) | 362 KB | 1 | – | bestanden | 0/0 | gültig, 0 Warnungen |

Mustang meldet bei allen Dateien zusätzlich die *Hinweise* (notice, keine Warnung)
PEPPOL-EN16931-R001 und BR-DE-21 aus seiner XRechnung-Gegenprüfung — wie bei allen bisherigen
freigegebenen ZUGFeRD-Dateien. Inhalt jeweils: 1 Tour, Übergabeprotokoll (2 Seiten, 4 Fotos,
6-pt-Kleingedrucktes) + 5 Belege (2 Kassenbon-Fotos, 1 Scan als PNG, Maut-Quittung PDF mit
5,5 pt, Bahnticket PDF mit 6 pt).

## Variante A — Anlagen als zusätzliche Seiten im ZUGFeRD-PDF

**Technisch machbar: ja.** Die fertige ZUGFeRD-Datei wird geladen, je Anlage-Seite ein JPEG
(sRGB, ohne Transparenz) mit kleiner Kopfzeile angehängt; Rechnungsseite, eingebettetes XML,
XMP und Dokument-ID bleiben unverändert (Unit-Test). So bleibt die Datei PDF/A-3b, egal ob die
Original-Anlage Fotos, Scans mit Transparenz, nicht eingebettete Schriften oder Formularfelder hat
(unser Muster-Protokoll hat bewusst nicht eingebettete Schriften und eine halbtransparente Markierung).

**Zulässigkeit nach Spezifikation:**
- Factur-X 1.08, §3 Prinzip 1 (S. 17): Das PDF ist „the human readable presentation of one and only
  one invoice"; „other supporting documents … may be added, such as purchase order, delivery note …
  as long as they comply with authorized formats listed" — gemeint sind dort angehängte Dateien.
- §5.2 (S. 21) empfiehlt nur zwei Layouts: einseitige Rechnung oder mehrseitige Rechnung, deren
  Folgeseiten Positionszeilen enthalten. Zusätzliche Seiten mit fremden Dokumenten sind **weder
  erlaubt noch verboten** — keine ausdrückliche Regel gefunden.
- §5.3 / §6.2.2: In Deutschland nur AFRelationship „Alternative" — „alle Information, die im
  menschenlesbaren Teil gegenwärtig sind, [müssen] auch im XML-Teil enthalten sein" (DE-Fassung
  1.07.3, S. 25). Der Inhalt der Anlage-Seiten (Protokolltext, Belege) steht nicht im XML. Ob das
  hier „Rechnungsinformation" ist, ist eine Auslegungsfrage → **bitte nicht ohne Steuerberater
  entscheiden** (keine eigene steuerliche Annahme).
- **BR-FX-DE-01** (s. o.): Nachweise in den PDF-Seiten genügen in Deutschland nicht.

**Validatoren:** veraPDF (PDF/A-3b) bestanden, KoSIT (eingebettetes XML) 0/0, Mustang gültig, 0 Warnungen.

**Auflösung / Qualität / Größe** (JPEG aus pdf.js, Chromium):

| Einstellung | Protokoll S. 1 (Text) | Protokoll S. 2 (Fotos) | Maut A6 | Bahnticket A4 quer | Lesbarkeit 5,5–6 pt |
|---|---|---|---|---|---|
| 150 dpi, q 0,85 | 130 KB | 93 KB | 34 KB | 126 KB | knapp lesbar |
| 200 dpi, q 0,80 | 180 KB | 123 KB | 47 KB | 176 KB | gut |
| **200 dpi, q 0,85 (gewählt)** | 198 KB | 147 KB | 52 KB | 192 KB | gut |
| 300 dpi, q 0,85 | 352 KB | 298 KB | 93 KB | 326 KB | sehr gut, ~1,8× Größe |

Kassenbon-Fotos/Scans: nicht neu gerendert, nur als JPEG (max. 2000 px, q 0,85) aufbereitet:
116 KB, 120 KB, 86 KB je Seite. **Typische Rechnung (1 Tour, Protokoll + 5 Belege):**
7 Anlage-Seiten ≈ 0,9 MB, ganze Datei **1,3 MB** (heute ohne Anlagen: 362 KB).
Echte Handyfotos sind größer als unsere synthetischen; mit der Verkleinerung bleibt es erfahrungsgemäß bei
~100–300 KB je Seite — bei vielen Protokoll-Fotos sind 3–5 MB je Rechnung realistisch.

Beispiele (Ausschnitte in Originalgröße):

| | |
|---|---|
| Maut 5,5 pt, 150 dpi | ![](bericht-bilder/lesbarkeit_maut_150dpi_q85.png) |
| Maut 5,5 pt, 200 dpi | ![](bericht-bilder/lesbarkeit_maut_200dpi_q85.png) |
| Maut 5,5 pt, 300 dpi | ![](bericht-bilder/lesbarkeit_maut_300dpi_q85.png) |
| Protokoll 6 pt, 200 dpi | ![](bericht-bilder/lesbarkeit_protokoll_200dpi_q85.png) |
| Kassenbon-Foto (TSE-Zeilen) | ![](bericht-bilder/lesbarkeit_tankquittung_kleingedrucktes.png) |

Ganze Seiten: [Protokoll 200 dpi](bericht-bilder/beispiel_seite_protokoll_200dpi.jpg) ·
[Kassenbon](bericht-bilder/beispiel_seite_tankquittung.jpg).

**Rendern im Browser (pdf.js, gemessen in Chromium):**

| Gerät | Protokoll + 5 Belege (7 Seiten) | davon Protokoll (2 S.) | Speicher |
|---|---|---|---|
| Desktop | 0,9 s | 0,4 s | Canvas 14,8 MB je A4-Seite (200 dpi, eine Seite gleichzeitig) |
| Handy-Emulation, CPU 4× gedrosselt | 2,3 s | 1,0 s | JS-Heap +10 MB |
| Handy-Emulation, CPU 6× gedrosselt | 3,0 s | 1,2 s | wie oben |

Zuverlässig (pdf.js ist in der App schon für Belege im Einsatz, gleiche Technik). Grenzen: sehr
viele Seiten auf alten iPhones (Canvas-Limit ~16 MP je Fläche — bei 200 dpi A4 = 3,9 MP, unkritisch);
verschlüsselte/kaputte PDFs → Fehlermeldung statt Seite (wie bei der Anlagen-PDF).

**Aufwand (geschätzt):** ~2 Tage (Option je Auftraggeber, Erzeugung beim Erstellen der E-Rechnung,
Archivierung der größeren Datei, Tests). **Risiken:** BR-FX-DE-01/„Alternative" (s. o.); Empfänger,
die PDF-Seiten mit dem XML abgleichen, könnten die Zusatzseiten bemängeln; Belege nur als Bild
(nicht durchsuchbar).

## Variante B — Anlagen im XML (BG-24)

**Technisch machbar: ja.** `ciiMitAnlagen()` (Prototyp in `src/lib/erechnung/anlagen.ts`) fügt
`ram:AdditionalReferencedDocument` mit `ram:TypeCode` 916, BT-122 (Kennung), BT-123 (Beschreibung)
und `ram:AttachmentBinaryObject` (Base64, `mimeCode`, `filename`) am Ende von
`ram:ApplicableHeaderTradeAgreement` ein — für XRechnung und für das XML im ZUGFeRD-PDF.

**Erlaubte Dateitypen / Grenzen (Quellen):**
- MIME-Codes BT-125 (EN 16931, Regel **BR-CL-24**, CEN-Validierungsartefakte; identisch Peppol-Codeliste):
  `application/pdf`, `image/png`, `image/jpeg`, `text/csv`, `…spreadsheetml.sheet` (XLSX),
  `…opendocument.spreadsheet` (ODS).
- XRechnung 3.0.1 (KoSIT, 22.09.2023), Kap. 8.2: „Derartige Anhänge müssen mit der Rechnung
  übermittelt werden … Gegebenenfalls liegen Größenbeschränkungen vor. Eine Orientierung ist im
  Übermittlungsleitfaden CEN/TR 16931-4 gegeben." **BR-DE-22**: eindeutige Dateinamen in BG-24
  (nicht case-sensitiv). **Keine** Höchstzahl, **keine** Größengrenze in Spezifikation oder Regeln.
- ZUGFeRD 2.3.3 / Factur-X 1.08 Technischer Anhang Profil EN 16931: BT-125 ist im Profil
  EN 16931 (COMFORT) vorgesehen (0..1 je Dokument); keine Einschränkung auf EXTENDED.
- Praxis-Grenzen (Sekundärquellen, nicht selbst geprüft): Rechnungseingang des Bundes 15 MB je
  Mail bzw. Anhänge < 15 MB eingebettet. Unsere typische Datei: **1,4–1,5 MB**.

**Größe:** Anlagen-PDF (Protokoll + 5 Belege, Deckblatt, Lesezeichen) 1,1 MB → Base64 1,5 MB.
XRechnung-XML **1,5 MB**, ZUGFeRD-PDF mit Anlagen im XML **1,4 MB** (XML im PDF komprimiert).
Base64 macht Anlagen ~33 % größer; Fotos sollten vorher verkleinert werden (wie in der App).

**Lesbarkeit:** Anlagen bleiben im Original (Vektor-PDF, Fotos in voller Qualität) — besser als A.

**Validatoren:** KoSIT 0/0 (XRechnung 3.0 bzw. EN 16931), veraPDF bestanden, Mustang gültig, 0 Warnungen.

**Zeigen Empfängersysteme die Anhänge an? Ehrlich:** Das ist von System zu System verschieden und
von hier aus nicht prüfbar. BG-24 ist Teil der Norm, Prüf- und Anzeigewerkzeuge (z. B. die
KoSIT-Visualisierung) führen die Anhänge als Liste/Download. Viele Buchhaltungs- und
Rechnungseingangssysteme lesen aber nur die Rechnungsdaten aus und zeigen Anhänge gar nicht oder
nur als Download — genau deshalb die Testdateien. **Erst der Test im System des Auftraggebers entscheidet.**

**Aufwand (geschätzt):** ~2–3 Tage (Option je Auftraggeber „Anlagen in die E-Rechnung", die
Anlagen-PDF aus Prompt 131 vor dem Archivieren ins XML, Größenprüfung/Verkleinerung, Archiv mit
größeren Dateien, Tests mit Validatoren). **Risiken:** Empfänger zeigt BG-24 nicht an (Test!);
Dateigröße bei vielen Fotos; die E-Rechnung ist nach dem Erstellen gesperrt — fehlende Anlagen
können danach nur über Storno/Neu nachgereicht werden (also vor dem Erstellen vollständig prüfen).

## Kombination A + B

Valide (0/0), aber **2,3 MB statt 1,4 MB** — jede Anlage steckt doppelt drin (Bild-Seiten + Original
im XML). Nutzen nur, wenn das System des Auftraggebers BG-24 nicht anzeigt UND ein Mensch die
Anlagen im PDF sehen muss. Die normativen Bedenken zu A bleiben. **Nicht als Standard empfohlen.**

## Was du den Auftraggeber fragen solltest

1. Welches System liest unsere Rechnungen ein (Produkt/Version, ggf. Dienstleister)? Verarbeitet es
   **ZUGFeRD-PDF** oder **XRechnung-XML** (oder beides)?
2. Bitte alle drei Testdateien einspielen: Werden die Anlagen angezeigt bzw. als Anhang übernommen —
   bei `…_im_XML.pdf`/`.xml` (BG-24) und bei `…_Seiten.pdf` (sichtbare Seiten)?
3. Gibt es eine **Größengrenze** je Mail bzw. je Rechnungsdatei (MB)?
4. Reicht **eine** gebündelte Anlagen-PDF je Rechnung, oder braucht ihr Protokoll und Belege als
   **getrennte** Dateien? (Getrennt erzeugt bei Factur-X-Prüfregeln Warnungen.)
5. Soll das Protokoll **je Tour** oder **je Rechnung** gebündelt sein (bei Sammelrechnungen)?
6. Kommt es auf die Lesbarkeit von Kleingedrucktem (Kassenbon, TSE-Daten) an — reichen Fotos der Belege?
7. Wohin sollen E-Rechnungen künftig gehen (Adresse/Portal/Peppol)?

## Offene Punkte / nicht verifiziert

- BMF-Schreiben zur E-Rechnung: Sekundärquellen zitieren sinngemäß, ergänzende Angaben könnten in
  einem in der E-Rechnung eingebetteten Anhang stehen (z. B. Stundennachweise als PDF); Rz. nicht
  selbst geprüft (Seite des BMF hier nicht erreichbar). → Bei Bedarf Steuerberater.
- Factur-X §6.4 (S. 29) listet für *eingebettete Dateien im PDF* (nicht BG-24) die Formate PDF, TXT,
  GIF, TIFF, JPG, CSV, XML, JSON, XLSX, ODS — PNG fehlt dort; für unsere Varianten nicht relevant.
- Quellen der Zitate: Factur-X 1.08 / ZUGFeRD 2.4 (EN, 04.12.2025), Factur-X 1.07.3 / ZUGFeRD 2.3.3 (DE),
  XRechnung 3.0.1, CEN EN16931-CII-Validierungsartefakte (Schematron), Mustang 2.26 (Regelsatz ZF_250).
  Die Spezifikations-PDFs stammen aus einer öffentlichen GitHub-Kopie (die Seiten von FeRD/FNFE/KoSIT
  waren aus dieser Umgebung nicht erreichbar); Wortlaut am Text geprüft.
