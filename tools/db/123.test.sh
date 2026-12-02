#!/usr/bin/env bash
# Migration 123: E-Mail-Vorlagen (Änderungsvermerk) + Anlagen-PDF zur Rechnung
source "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"
DB=fp_test_123
neue_db
AGU=00000000-0000-0000-0000-0000000000b1
R1=d1230000-0000-0000-0000-000000000001
R2=d1230000-0000-0000-0000-000000000002
q "insert into app_settings (key, value) values ('auftrags_email', '{\"subject\":\"alt\"}') on conflict (key) do update set value = excluded.value" >/dev/null
q "update app_settings set updated_at = '2026-01-01' where key = 'auftrags_email'" >/dev/null
q "insert into rechnungen (id, auftraggeber_id, datum, leistungszeitraum_von, leistungszeitraum_bis, status) values ('$R1','$AGID','2026-11-03','2026-10-01','2026-10-31','offen'), ('$R2','$AGID','2026-11-03','2026-10-01','2026-10-31','entwurf')" >/dev/null
vorher=$(q "select md5(string_agg(r::text, '|' order by id)) from rechnungen r")
for i in 1 2; do out=$($P -d $DB -v ON_ERROR_STOP=1 -f $M/123_email_vorlagen_rechnung_anlagen.sql 2>&1 | grep ERROR); pr "Migration 123 (Lauf $i)" "$out" ""; done
pr "Bestehende Werte unverändert (Vorlage, Rechnungen)" "$(q "select value->>'subject' from app_settings where key='auftrags_email'")|$(q "select md5(string_agg(r::text, '|' order by id)) from rechnungen r")" "alt|$vorher"
pr "Auftraggeber: Anlagen standardmäßig aus, Umfang Protokoll+Belege" "$(q "select anlagen_mit_rechnung||'|'||(anlagen_umfang->>'protokoll')||(anlagen_umfang->>'belege')||(anlagen_umfang->>'weitere') from auftraggeber where id='$AGID'")" "false|truetruefalse"

# Teil A: Änderungsvermerk
als $A "update app_settings set value = '{\"subject\":\"neu\"}' where key = 'auftrags_email'" >/dev/null
pr "Vorlage speichern stempelt am/von (Admin)" "$(q "select (updated_at > now() - interval '1 minute')::text||'|'||geaendert_von from app_settings where key='auftrags_email'")" "true|$A"
q "set session_replication_role = replica; update app_settings set updated_at = '2026-02-02' where key = 'auftrags_email'" >/dev/null
als $A "update app_settings set value = '{\"subject\":\"neu\"}' where key = 'auftrags_email'" >/dev/null
pr "Unverändert gespeichert: Vermerk bleibt" "$(q "select updated_at::date from app_settings where key='auftrags_email'")" "2026-02-02"
TPL=$(q "insert into formular_templates (name, schema) values ('Protokoll', '{}') returning id" | head -1)
q "set session_replication_role = replica; update formular_templates set email_config_geaendert_am = '2026-03-03' where id = '$TPL'" >/dev/null
als $A "update formular_templates set name = 'Protokoll 2' where id = '$TPL'" >/dev/null
pr "Template: Name ändern stempelt die Mail-Vorlage nicht" "$(q "select email_config_geaendert_am::date from formular_templates where id='$TPL'")" "2026-03-03"
als $A "update formular_templates set email_config = '{\"subject_pattern\":\"x\"}' where id = '$TPL'" >/dev/null
pr "Template: Mail-Vorlage ändern stempelt am/von" "$(q "select (email_config_geaendert_am > now() - interval '1 minute')::text||'|'||email_config_geaendert_von from formular_templates where id='$TPL'")" "true|$A"

# Teil B: Wahl je Rechnung
als $A "insert into rechnung_anlagen_wahl (rechnung_id, senden, geaendert_von) values ('$R1', true, '$F')" >/dev/null
pr "Wahl je Rechnung: Admin setzt, von = Server" "$(q "select senden||'|'||geaendert_von from rechnung_anlagen_wahl")" "true|$A"
als $A "update rechnung_anlagen_wahl set senden = false where rechnung_id = '$R1'" >/dev/null
pr "Wahl je Rechnung änderbar" "$(q "select senden::text from rechnung_anlagen_wahl")" "false"
hat "Fahrer darf Wahl nicht setzen" "$(als $F "insert into rechnung_anlagen_wahl (rechnung_id, senden) values ('$R2', true)")" "row-level security"
hat "Test-Konto darf Wahl nicht setzen" "$(als $TE "insert into rechnung_anlagen_wahl (rechnung_id, senden) values ('$R2', true)")" "row-level security"

# Teil B: Anlagen-PDF-Einträge
H=$(printf 'a%.0s' {1..64})
als $A "insert into rechnung_anlagen (rechnung_id, version, pdf_pfad, pdf_sha256, groesse_bytes, dokumente, seiten, quellen, erzeugt_von, erzeugt_am) values ('$R1', 1, 'Maja-Logistik/Rechnungen/2026/Anlagen_Re-2026_1.pdf', '$H', 8600000, 5, 12, '[{\"art\":\"protokoll\",\"pfad\":\"p.pdf\",\"sha256\":\"$H\"}]', '$F', '2020-01-01')" >/dev/null
pr "Anlagen-Eintrag: Admin legt an; wer/wann setzt der Server" "$(q "select version||'|'||erzeugt_von||'|'||(erzeugt_am > now() - interval '1 minute')||'|'||(quellen->0->>'art') from rechnung_anlagen")" "1|$A|true|protokoll"
hat "Gleiche Version doppelt → abgelehnt" "$(als $A "insert into rechnung_anlagen (rechnung_id, version, pdf_pfad, pdf_sha256, groesse_bytes) values ('$R1', 1, 'x.pdf', '$H', 1)")" "duplicate key"
hat "Ungültiger SHA-256 → abgelehnt" "$(als $A "insert into rechnung_anlagen (rechnung_id, version, pdf_pfad, pdf_sha256, groesse_bytes) values ('$R1', 2, 'x.pdf', 'xyz', 1)")" "check constraint"
pr "Unveränderlich: Admin kann nicht ändern (keine Policy, Pfad bleibt)" "$(als $A "update rechnung_anlagen set pdf_pfad = 'y.pdf' returning 1" | grep -c 1)|$(q "select pdf_pfad from rechnung_anlagen")" "0|Maja-Logistik/Rechnungen/2026/Anlagen_Re-2026_1.pdf"
hat "Unveränderlich: auch der Server nicht" "$(srv "update rechnung_anlagen set pdf_pfad = 'y.pdf'")" "unveränderlich"
hat "Unveränderlich: Löschen abgelehnt" "$(srv "delete from rechnung_anlagen")" "unveränderlich"
pr "Fahrer, Auftraggeber sehen nichts; Test-Konto liest" "$(als $F "select count(*) from rechnung_anlagen")|$(als $AGU "select count(*) from rechnung_anlagen")|$(als $TE "select count(*) from rechnung_anlagen")" "0|0|1"
hat "Test-Konto darf nicht eintragen" "$(als $TE "insert into rechnung_anlagen (rechnung_id, version, pdf_pfad, pdf_sha256, groesse_bytes) values ('$R1', 3, 'x.pdf', '$H', 1)")" "row-level security"
als $A "insert into rechnung_anlagen (rechnung_id, version, pdf_pfad, pdf_sha256, groesse_bytes) values ('$R2', 1, 'e.pdf', '$H', 1)" >/dev/null
als $A "insert into rechnung_anlagen_wahl (rechnung_id, senden) values ('$R2', true)" >/dev/null
q "delete from rechnungen where id = '$R2'" >/dev/null
pr "Entwurf gelöscht → seine Anlagen-Einträge/Wahl gehen mit" "$(q "select count(*) from rechnung_anlagen where rechnung_id='$R2'")|$(q "select count(*) from rechnung_anlagen_wahl where rechnung_id='$R2'")|$(q "select count(*) from rechnung_anlagen")" "0|0|1"
pr "Rechnungen und E-Rechnungs-Tabelle ohne neue Spalten" "$(q "select count(*) from information_schema.columns where table_name in ('rechnungen','erechnung_dokumente') and column_name like 'anlagen%'")" "0"
$P -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
exit $FEHLER
