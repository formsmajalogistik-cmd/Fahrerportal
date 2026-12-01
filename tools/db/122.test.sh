#!/usr/bin/env bash
# Migration 122: Belege-Versand je Tour (Verlauf, nur Admin)
source "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"
DB=fp_test_122
neue_db
AGU=00000000-0000-0000-0000-0000000000b1
T1=d1220000-0000-0000-0000-000000000001
q "insert into touren (id, start_stadt, ziel_stadt, auftraggeber_id, fahrer_id, startdatum, enddatum) values ('$T1','Bremen','Hamburg','$AGID','$FID','2026-12-01','2026-12-01')" >/dev/null
for i in 1 2; do out=$($P -d $DB -v ON_ERROR_STOP=1 -f $M/122_tour_belege_versand.sql 2>&1 | grep ERROR); pr "Migration 122 (Lauf $i)" "$out" ""; done
als $A "insert into tour_belege_versand (tour_id, an, betreff, pdf_pfad, anzahl_belege, quellen, kennzeichen, gesendet_von) values ('$T1', array['kunde@x.de'], 'Belege T-1', 'Maja-Logistik/Tour-Dokumente/x/Belege.pdf', 3, array['m1/a1','m1/a2','m1/a3'], array['HB-1'], '$F')" >/dev/null
pr "Admin trägt Versand ein; Absender setzt der Server, nicht der Client" "$(q "select gesendet_von||'|'||anzahl_belege||'|'||array_length(quellen,1) from tour_belege_versand")" "$A|3|3"
pr "Fahrer, Auftraggeber sehen nichts; Test-Konto liest" "$(als $F "select count(*) from tour_belege_versand")|$(als $AGU "select count(*) from tour_belege_versand")|$(als $TE "select count(*) from tour_belege_versand")" "0|0|1"
hat "Test-Konto darf nicht eintragen" "$(als $TE "insert into tour_belege_versand (tour_id, an, betreff) values ('$T1', array['x@y.de'], 'x')")" "row-level security"
hat "Fahrer darf nicht eintragen" "$(als $F "insert into tour_belege_versand (tour_id, an, betreff) values ('$T1', array['x@y.de'], 'x')")" "row-level security"
pr "Verlauf: Admin kann nicht ändern oder löschen" "$(als $A "update tour_belege_versand set betreff='y' returning 1" | grep -c 1)|$(als $A "delete from tour_belege_versand returning 1" | grep -c 1)|$(q "select count(*) from tour_belege_versand")" "0|0|1"
$P -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
exit $FEHLER
