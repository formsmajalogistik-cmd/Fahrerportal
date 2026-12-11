#!/usr/bin/env bash
# Migration 127: Formular „ohne Tour erledigt" + Korrektur von Adressen/Kundenname
source "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"
DB=fp_test_127
neue_db
$P -d $DB -f $M/107_formular_entwurf_versionen.sql >/dev/null 2>&1
SCHEMA='{"sections":[{"id":"s","title":"S","fields":[
 {"id":"kennzeichen","type":"text","label":"Kennzeichen","korrigierbar":true},
 {"id":"fin","type":"text","label":"FIN"},
 {"id":"km_stand","type":"number","label":"km-Stand"},
 {"id":"uebergabe_datum","type":"date","label":"Datum"},
 {"id":"kundenname","type":"text","label":"Kundenname"},
 {"id":"uebergabe_adresse","type":"address","label":"Adresse Ziel"},
 {"id":"abholort","type":"text","label":"Abholort"},
 {"id":"bemerkung","type":"text","label":"Bemerkung"},
 {"id":"notiz","type":"text","label":"Notiz","korrigierbar":true},
 {"id":"sig_kunde","type":"signature","label":"Unterschrift Kunde","korrigierbar":true},
 {"id":"foto_front","type":"photo","label":"Foto","korrigierbar":true},
 {"id":"schaeden","type":"damage_diagram","label":"Schäden"},
 {"id":"adr_ohne","type":"address","label":"Rückführung","korrigierbar":false}]}]}'
TPL=$(q "insert into formular_templates (name, schema) values ('Korrektur-Test', '$SCHEMA') returning id" | head -1)
DATEN='{"kennzeichen":"HB-A 1","fin":"WVW1","km_stand":"123","kundenname":"Autohaus Mueler","uebergabe_adresse":{"strasse":"Weg 1","plz":"28195","stadt":"Bremen"},"sig_kunde":{"verweigert":false,"bild":"x"},"bemerkung":"ok"}'
F1=$(q "insert into ausgefuellte_formulare (template_id, fahrer_id, daten, status) values ('$TPL', '$FID', '$DATEN', 'submitted') returning id" | head -1)
F2=$(q "insert into ausgefuellte_formulare (template_id, fahrer_id, daten, status) values ('$TPL', '$FID', '{\"kennzeichen\":\"HB-B 2\"}', 'submitted') returning id" | head -1)
F3=$(q "insert into ausgefuellte_formulare (template_id, fahrer_id, daten, status) values ('$TPL', '$FID', '{}', 'draft') returning id" | head -1)
vorher=$(q "select md5(string_agg(to_jsonb(a)::text, '|' order by id)) from ausgefuellte_formulare a")
# Produktionsstand nachbilden: Prüfregel wie nach Migration 121 und vorhandene Einträge mit späteren Quellen
T0=$(q "insert into touren (start_stadt, ziel_stadt, auftraggeber_id, fahrer_id, startdatum, enddatum) values ('Kiel','Lübeck','$AGID','$FID','2026-12-01','2026-12-01') returning id" | head -1)
q "alter table tour_aenderungen drop constraint if exists tour_aenderungen_quelle_check; alter table tour_aenderungen add constraint tour_aenderungen_quelle_check check (quelle in ('auftraggeber','verknuepfung','aufteilung','zuweisung','auslagen','leerfahrt','intern','kennzeichen'))" >/dev/null
q "insert into tour_aenderungen (tour_id, feld, quelle) values ('$T0','a','kennzeichen'), ('$T0','b','leerfahrt'), ('$T0','c','intern'), ('$T0','d','auslagen')" >/dev/null
for i in 1 2; do out=$($P -d $DB -v ON_ERROR_STOP=1 -f $M/127_formular_ohne_tour_korrektur.sql 2>&1 | grep ERROR); pr "Migration 127 (Lauf $i)" "$out" ""; done
pr "Bestand unverändert (neue Spalte NULL)" "$(q "select md5(string_agg((to_jsonb(a) - 'daten_original')::text, '|' order by id)) from ausgefuellte_formulare a")|$(q "select count(*) from ausgefuellte_formulare where daten_original is not null")" "$vorher|0"

# ---------------- Teil 1: ohne Tour erledigt
pr "Admin markiert 2 Formulare (Entwurf übersprungen), gesehen gesetzt" "$(als $A "select formular_ohne_tour_setzen(array['$F1','$F2','$F3']::uuid[], 'Testformular')")|$(q "select count(*) from ausgefuellte_formulare where id in ('$F1','$F2') and gesehen_am is not null")" "2|2"
pr "Wer/wann/Notiz: Markierung + Protokoll" "$(q "select count(*)||'|'||min(notiz)||'|'||min(gesetzt_von::text) from formular_ohne_tour")|$(q "select count(*) from formular_ohne_tour_protokoll where aktion='erledigt' and wer='$A'")" "2|Testformular|$A|2"
pr "Doppelt markieren: nichts passiert" "$(als $A "select formular_ohne_tour_setzen(array['$F1']::uuid[], 'x')")" "0"
hat "Test-Konto darf nicht markieren" "$(als $TE "select formular_ohne_tour_setzen(array['$F2']::uuid[], null)")" "Nur Admins"
hat "Fahrer darf nicht markieren" "$(als $F "select formular_ohne_tour_setzen(array['$F2']::uuid[], null)")" "Nur Admins"
hat "Fahrer darf nicht direkt schreiben" "$(als $F "insert into formular_ohne_tour (formular_id) values ('$F3')")" "permission denied"
pr "Fahrer sieht nichts, Test-Konto liest" "$(als $F "select count(*) from formular_ohne_tour")|$(als $F "select count(*) from formular_ohne_tour_protokoll")|$(als $TE "select count(*) from formular_ohne_tour")" "0|0|2"
pr "Rückgängig: Markierung entfernt, Protokoll" "$(als $A "select formular_ohne_tour_entfernen('$F2')")|$(q "select count(*) from formular_ohne_tour where formular_id='$F2'")|$(q "select aktion from formular_ohne_tour_protokoll where formular_id='$F2' order by wann desc limit 1")" "t|0|entfernt"
T1=$(q "insert into touren (start_stadt, ziel_stadt, auftraggeber_id, fahrer_id, startdatum, enddatum) values ('Bremen','Hamburg','$AGID','$FID','2026-12-01','2026-12-01') returning id" | head -1)
als $A "update touren set eingang_id = '$F1' where id = '$T1'" >/dev/null
pr "Später verknüpft: Markierung automatisch weg, Protokoll verknuepft mit Tour" "$(q "select count(*) from formular_ohne_tour where formular_id='$F1'")|$(q "select aktion||'|'||(tour_id='$T1') from formular_ohne_tour_protokoll where formular_id='$F1' order by wann desc limit 1")" "0|verknuepft|true"
pr "Verknüpftes Formular lässt sich nicht markieren" "$(als $A "select formular_ohne_tour_setzen(array['$F1']::uuid[], null)")" "0"

# ---------------- Teil 2: korrigierbar (Regel)
k() { q "select formular_feld_korrigierbar(schema, '$1') from formular_templates where id='$TPL'"; }
pr "Korrigierbar: Kundenname, Adresse, Text-Adresse (Abholort), ausdrücklich gesetzter Text" "$(k kundenname)$(k uebergabe_adresse)$(k abholort)$(k notiz)" "tttt"
pr "Nicht korrigierbar: Kennzeichen (trotz Haken), FIN, km, Datum, Bemerkung (Vorgabe nein)" "$(k kennzeichen)$(k fin)$(k km_stand)$(k uebergabe_datum)$(k bemerkung)" "fffff"
pr "Nie: Unterschrift, Foto (trotz Haken), Schadensdiagramm; Adresse mit Haken aus; unbekanntes Feld" "$(k sig_kunde)$(k foto_front)$(k schaeden)$(k adr_ohne)$(k gibtsnicht)" "fffff"

# ---------------- Teil 2: korrigieren
KORR="select formular_korrigieren('$F1', '{\"kundenname\":\"Autohaus Müller\",\"uebergabe_adresse\":{\"strasse\":\"Weg 11\",\"plz\":\"28195\",\"stadt\":\"Bremen\"}}', 'Hausnummer falsch', 'Fahrer E. Günes, Herr Müller', current_date)"
hat "Fahrer darf nicht korrigieren" "$(als $F "$KORR")" "Nur Admins"
hat "Test-Konto darf nicht korrigieren" "$(als $TE "$KORR")" "Nur Admins"
hat "Ohne Grund abgelehnt" "$(als $A "select formular_korrigieren('$F1', '{\"kundenname\":\"X\"}', ' ', 'Fahrer', current_date)")" "KORREKTUR_GRUND_FEHLT"
hat "Ohne Einverständnis abgelehnt" "$(als $A "select formular_korrigieren('$F1', '{\"kundenname\":\"X\"}', 'Grund', '', current_date)")" "KORREKTUR_EINVERSTAENDNIS_FEHLT"
hat "Datum in der Zukunft abgelehnt" "$(als $A "select formular_korrigieren('$F1', '{\"kundenname\":\"X\"}', 'Grund', 'Fahrer', current_date + 3)")" "KORREKTUR_DATUM"
for f in kennzeichen fin km_stand uebergabe_datum sig_kunde foto_front schaeden; do
  hat "Per API abgelehnt: $f" "$(als $A "select formular_korrigieren('$F1', '{\"$f\":\"neu\"}', 'Grund', 'Fahrer', current_date)")" "FELD_NICHT_KORRIGIERBAR"
done
hat "Gemischt (Kundenname + Kennzeichen) → ganz abgelehnt" "$(als $A "select formular_korrigieren('$F1', '{\"kundenname\":\"Y\",\"kennzeichen\":\"HB-X\"}', 'Grund', 'Fahrer', current_date)")" "FELD_NICHT_KORRIGIERBAR"
hat "Adresse mit fremdem Schlüssel abgelehnt" "$(als $A "select formular_korrigieren('$F1', '{\"uebergabe_adresse\":{\"strasse\":\"a\",\"kennzeichen\":\"b\"}}', 'Grund', 'Fahrer', current_date)")" "KORREKTUR_WERT"
hat "Entwurf nicht korrigierbar" "$(als $A "select formular_korrigieren('$F3', '{\"kundenname\":\"Y\"}', 'Grund', 'Fahrer', current_date)")" "KORREKTUR_NUR_ABGESCHICKT"
pr "Korrektur 1: Version 1, 2 Änderungen" "$(als $A "$KORR" | head -1 | grep -o '"version": 1')|$(q "select jsonb_array_length(aenderungen)||'|'||array_to_string(felder, ',')||'|'||erzeugt_von from formular_korrekturen where formular_id='$F1'")" "\"version\": 1|2|kundenname,uebergabe_adresse|$A"
pr "Werte korrigiert, Original erhalten, Rest unverändert" "$(q "select (daten->>'kundenname')||'|'||(daten->'uebergabe_adresse'->>'strasse')||'|'||(daten_original->>'kundenname')||'|'||(daten_original->'uebergabe_adresse'->>'strasse')||'|'||(daten->>'kennzeichen')||'|'||(daten->'sig_kunde'->>'bild') from ausgefuellte_formulare where id='$F1'")" "Autohaus Müller|Weg 11|Autohaus Mueler|Weg 1|HB-A 1|x"
hat "Gleicher Wert erneut → keine Änderung" "$(als $A "$KORR")" "KORREKTUR_KEINE_AENDERUNG"
als $A "select formular_korrigieren('$F1', '{\"kundenname\":\"Autohaus Mueler\"}', 'Rückgängig', 'Herr Müller', current_date, 1)" >/dev/null
pr "Rückgängig = neue Version 2; Original bleibt das erste" "$(q "select count(*)||'|'||max(version)||'|'||max(rueckgaengig_von) from formular_korrekturen where formular_id='$F1'")|$(q "select (daten->>'kundenname')||'|'||(daten_original->'uebergabe_adresse'->>'strasse') from ausgefuellte_formulare where id='$F1'")" "2|2|1|Autohaus Mueler|Weg 1"
hat "Original unveränderlich (auch für Admin direkt)" "$(als $A "update ausgefuellte_formulare set daten_original = '{}' where id='$F1'")" "unveränderlich"
hat "Original nicht von Hand setzbar" "$(als $A "update ausgefuellte_formulare set daten_original = '{}' where id='$F2'")" "nur von formular_korrigieren"
hat "Korrektur nicht direkt eintragbar" "$(q "insert into formular_korrekturen (formular_id, version, aenderungen, felder, grund, einverstaendnis_von, einverstaendnis_datum) values ('$F2', 1, '[]', '{}', 'g', 'e', current_date)")" "nur über formular_korrigieren"
hat "Verlauf unveränderlich" "$(q "update formular_korrekturen set grund = 'x'")" "unveränderlich"
pr "Verlauf: Fahrer sieht nichts, Admin/Test lesen" "$(als $F "select count(*) from formular_korrekturen")|$(als $A "select count(*) from formular_korrekturen")|$(als $TE "select count(*) from formular_korrekturen")" "0|2|2"
pr "Versions-Snapshot (107) mit Vorgang admin_korrektur" "$(q "select count(*) > 0 from formular_entwurf_versionen where formular_id='$F1' and vorgang='admin_korrektur'")" "t"
pr "Tour-Änderungsprotokoll: Quelle formular_korrektur erlaubt, bisherige bleiben" "$(q "insert into tour_aenderungen (tour_id, feld, wert_alt, wert_neu, quelle) values ('$T1', 'kundenname', 'A', 'B', 'formular_korrektur') returning quelle" | head -1)|$(q "insert into tour_aenderungen (tour_id, feld, wert_alt, wert_neu, quelle) values ('$T1', 'kennzeichen', 'A', 'B', 'verknuepfung') returning quelle" | head -1)" "formular_korrektur|verknuepfung"
pr "Bestehende Quellen (121: kennzeichen, leerfahrt, intern, auslagen …) bleiben erlaubt" "$(for w in kennzeichen leerfahrt intern auslagen aufteilung zuweisung auftraggeber; do q "insert into tour_aenderungen (tour_id, feld, quelle) values ('$T0', 'x', '$w') returning quelle" | head -1; done | tr '\n' ',')" "kennzeichen,leerfahrt,intern,auslagen,aufteilung,zuweisung,auftraggeber,"
pr "Bestand im Protokoll unverändert" "$(q "select count(*) from tour_aenderungen where tour_id='$T0' and feld in ('a','b','c','d')")" "4"
hat "Unbekannte Quelle weiterhin abgelehnt" "$(q "insert into tour_aenderungen (tour_id, feld, quelle) values ('$T1', 'x', 'irgendwas')")" "check constraint"
$P -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
exit $FEHLER
