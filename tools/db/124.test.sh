#!/usr/bin/env bash
# Migration 124: Belege je Tour (Quellen) + Vermerk „Belege noch nicht versendet"
source "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"
DB=fp_test_124
neue_db
AGU=00000000-0000-0000-0000-0000000000b1
T1=d1240000-0000-0000-0000-000000000001
T2=d1240000-0000-0000-0000-000000000002
q "insert into touren (id, start_stadt, ziel_stadt, auftraggeber_id, fahrer_id, startdatum, enddatum) values ('$T1','Bremen','Hamburg','$AGID','$FID','2026-12-01','2026-12-01'), ('$T2','Kiel','Lübeck','$AGID','$FID','2026-12-01','2026-12-01')" >/dev/null
$P -d $DB -v ON_ERROR_STOP=1 -f $M/122_tour_belege_versand.sql >/dev/null 2>&1
for i in 1 2; do out=$($P -d $DB -v ON_ERROR_STOP=1 -f $M/124_tour_beleg_quellen.sql 2>&1 | grep ERROR); pr "Migration 124 (Lauf $i)" "$out" ""; done
ins() { echo "insert into tour_beleg_quellen (tour_id, quelle, mailbox, message_id, attachment_id, internet_message_id, name, content_type, groesse, absender, slot, erfasst_von) values ('$1', '$2', 'protokollierung@x.de', '${2%%/*}', '${2##*/}', '<$2@mail>', '$3', 'image/jpeg', 1000, 'fahrer@x.de', $4, '$F')"; }
als $A "$(ins $T1 m1/a1 tank.jpg "'hin'")" >/dev/null
als $A "$(ins $T1 m2/a1 maut.jpg "'rueck'")" >/dev/null
pr "Admin erfasst Belege je Tour; wer setzt der Server" "$(q "select count(*)||'|'||min(erfasst_von::text) from tour_beleg_quellen")" "2|$A"
hat "Gleiche Quelle doppelt → abgelehnt (Erfassung ist idempotent per upsert)" "$(als $A "$(ins $T1 m1/a1 tank.jpg "'hin'")")" "duplicate key"
als $A "update tour_beleg_quellen set slot = 'rueck', message_id = 'm1neu', attachment_id = 'a1neu', quelle = 'x/y', tour_id = '$T2' where quelle = 'm1/a1'" >/dev/null
pr "Änderbar: Platz + neu ermittelte Nachricht; Schlüssel und Tour bleiben" "$(q "select slot||'|'||message_id||'|'||quelle||'|'||(tour_id = '$T1') from tour_beleg_quellen where name = 'tank.jpg'")" "rueck|m1neu|m1/a1|true"
hat "Ungültiger Platz → abgelehnt" "$(als $A "$(ins $T1 m3/a1 x.jpg "'frei'")")" "check constraint"
pr "Fahrer/Auftraggeber sehen nichts; Test-Konto liest" "$(als $F "select count(*) from tour_beleg_quellen")|$(als $AGU "select count(*) from tour_beleg_quellen")|$(als $TE "select count(*) from tour_beleg_quellen")" "0|0|2"
hat "Test-Konto darf nicht erfassen" "$(als $TE "$(ins $T1 m4/a1 y.jpg null)")" "row-level security"
hat "Fahrer darf nicht erfassen" "$(als $F "$(ins $T1 m5/a1 y.jpg null)")" "row-level security"

# Vermerk „Belege noch nicht versendet"
als $A "insert into tour_belege_vermerk (tour_id, hinweis, gesetzt_von) values ('$T1', 'Rück fehlt', '$F'), ('$T2', null, null)" >/dev/null
pr "Später senden: Vermerk gesetzt, von = Server" "$(q "select count(*)||'|'||min(gesetzt_von::text) from tour_belege_vermerk")" "2|$A"
hat "Fahrer darf keinen Vermerk setzen" "$(als $F "insert into tour_belege_vermerk (tour_id) values ('$T1')")" "row-level security"
als $A "insert into tour_belege_versand (tour_id, an, betreff, quellen) values ('$T1', array['ag@x.de'], 'Belege', array['m1/a1','m2/a1'])" >/dev/null
pr "Versand der Tour entfernt ihren Vermerk (serverseitig), andere Tour bleibt" "$(q "select string_agg(tour_id::text, ',') from tour_belege_vermerk")" "$T2"
q "delete from touren where id = '$T1'" >/dev/null
pr "Tour gelöscht → Belege-Quellen gehen mit" "$(q "select count(*) from tour_beleg_quellen")" "0"
$P -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
exit $FEHLER
