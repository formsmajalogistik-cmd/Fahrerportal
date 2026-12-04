#!/usr/bin/env bash
# Migration 126: Vermerk „ohne Anlagen erstellt" (rechnung_anlagen_verzicht)
source "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"
DB=fp_test_126
neue_db
for m in 115_erechnung_vorbereitung 116_erechnung_erzeugung 123_email_vorlagen_rechnung_anlagen 125_pdf_teile_anlagen_einbetten_layout; do $P -d $DB -f $M/$m.sql >/dev/null 2>&1; done
R1=d1260000-0000-0000-0000-000000000001
R2=d1260000-0000-0000-0000-000000000002
q "insert into rechnungen (id, rechnungsnummer, auftraggeber_id, datum, leistungszeitraum_von, leistungszeitraum_bis, status) values
  ('$R1','Re-126-1','$AGID','2026-12-03','2026-12-01','2026-12-03','entwurf'),
  ('$R2','Re-126-2','$AGID','2026-12-03','2026-12-01','2026-12-03','entwurf')" >/dev/null
vorher=$(q "select md5(string_agg(to_jsonb(r)::text, '|' order by id)) from rechnungen r")
for i in 1 2; do out=$($P -d $DB -v ON_ERROR_STOP=1 -f $M/126_rechnung_anlagen_verzicht.sql 2>&1 | grep ERROR); pr "Migration 126 (Lauf $i)" "$out" ""; done
pr "Bestand unverändert" "$(q "select md5(string_agg(to_jsonb(r)::text, '|' order by id)) from rechnungen r")" "$vorher"
als $A "insert into rechnung_anlagen_verzicht (rechnung_id, grund, ausgelassen, erzeugt_von) values ('$R1', 'Tour T-1: Protokoll fehlt', '[{\"art\":\"protokoll\",\"tour_nr\":\"T-1\"}]', '$F')" >/dev/null
pr "Admin hält Verzicht auf Anlagen fest; wer setzt der Server" "$(q "select grund||'|'||erzeugt_von from rechnung_anlagen_verzicht")" "Tour T-1: Protokoll fehlt|$A"
hat "Leerer Grund abgelehnt" "$(als $A "insert into rechnung_anlagen_verzicht (rechnung_id, grund) values ('$R1', '  ')")" "check constraint"
als $A "update rechnung_anlagen_verzicht set grund = 'x'" >/dev/null; als $A "delete from rechnung_anlagen_verzicht" >/dev/null
pr "Admin kann nicht ändern/löschen (keine Richtlinie)" "$(q "select grund from rechnung_anlagen_verzicht")" "Tour T-1: Protokoll fehlt"
hat "Unveränderlich auch für den Server (Trigger, Update)" "$(q "update rechnung_anlagen_verzicht set grund = 'x'")" "unveränderlich"
hat "Unveränderlich auch für den Server (Trigger, Löschen)" "$(q "delete from rechnung_anlagen_verzicht")" "unveränderlich"
hat "Fahrer darf nicht eintragen" "$(als $F "insert into rechnung_anlagen_verzicht (rechnung_id, grund) values ('$R1', 'x')")" "row-level security"
hat "Test-Konto darf nicht eintragen" "$(als $TE "insert into rechnung_anlagen_verzicht (rechnung_id, grund) values ('$R1', 'x')")" "row-level security"
pr "Lesen: Admin/Test ja, Fahrer nein" "$(als $A "select count(*) from rechnung_anlagen_verzicht")|$(als $TE "select count(*) from rechnung_anlagen_verzicht")|$(als $F "select count(*) from rechnung_anlagen_verzicht")" "1|1|0"
q "delete from rechnungen where id = '$R1'" >/dev/null
pr "Entwurf gelöscht → Vermerk geht mit" "$(q "select count(*) from rechnung_anlagen_verzicht")" "0"
$P -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
exit $FEHLER
