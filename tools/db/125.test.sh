#!/usr/bin/env bash
# Migration 125: Einzel-PDFs (pdf_teile), Anlagen einbetten (Auftraggeber), Layout-Version der Belege
source "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"
DB=fp_test_125
neue_db
for m in 115_erechnung_vorbereitung 116_erechnung_erzeugung 117_erechnung_export_zugferd 123_email_vorlagen_rechnung_anlagen; do $P -d $DB -f $M/$m.sql >/dev/null 2>&1; done
R1=d1250000-0000-0000-0000-000000000001
R2=d1250000-0000-0000-0000-000000000002
R3=d1250000-0000-0000-0000-000000000003
q "insert into rechnungen (id, rechnungsnummer, auftraggeber_id, datum, leistungszeitraum_von, leistungszeitraum_bis, status) values
  ('$R1','Re-125-1','$AGID','2026-11-03','2026-10-01','2026-10-31','offen'),
  ('$R2','Re-125-2','$AGID','2026-11-03','2026-10-01','2026-10-31','offen'),
  ('$R3','Re-125-3','$AGID','2026-11-03','2026-10-01','2026-10-31','entwurf')" >/dev/null
# R2 hat eine archivierte E-Rechnung (gesperrt)
srv "insert into erechnung_dokumente (rechnung_id, format, typ_code, belegnummer, xml_pfad, pdf_pfad, bucket_pfad, sha256_xml, sha256_pdf, xml_bytes, pdf_bytes) values ('$R2','xrechnung_cii','380','Re-125-2','a.xml','a.pdf','2026/a.xml',repeat('a',64),repeat('b',64),10,20)" >/dev/null
TPL=$(q "insert into formular_templates (name, schema) values ('Protokoll', '{}') returning id" | head -1)
FO=$(q "insert into ausgefuellte_formulare (template_id, fahrer_id, daten, status) values ('$TPL', '$FID', '{\"km\":\"1\"}', 'submitted') returning id" | head -1)
q "insert into rechnung_anlagen (rechnung_id, version, pdf_pfad, pdf_sha256, groesse_bytes) values ('$R1', 1, 'x.pdf', repeat('a',64), 1)" >/dev/null
vorher=$(q "select md5(string_agg(to_jsonb(r)::text, '|' order by id)) from rechnungen r where id in ('$R1','$R2')")
for i in 1 2; do out=$($P -d $DB -v ON_ERROR_STOP=1 -f $M/125_pdf_teile_anlagen_einbetten_layout.sql 2>&1 | grep ERROR); pr "Migration 125 (Lauf $i)" "$out" ""; done
pr "Bestand: Layout NULL (altes Layout), Anlagen-Eintrag = separat, AG-Modus NULL" "$(q "select count(*) filter (where pdf_layout is null) from rechnungen")|$(q "select art from rechnung_anlagen")|$(q "select coalesce(anlagen_modus,'NULL') from auftraggeber where id='$AGID'")" "3|separat|NULL"
pr "Neue Rechnung/Gutschrift: Layout 2" "$(q "insert into rechnungen (rechnungsnummer, auftraggeber_id, datum, leistungszeitraum_von, leistungszeitraum_bis, status) values ('Re-125-4','$AGID','2026-12-03','2026-12-01','2026-12-03','entwurf') returning pdf_layout" | head -1)" "2"
pr "Entwurf wird erstellt: Layout 2 setzbar" "$(als $A "update rechnungen set status='offen', pdf_layout=2 where id='$R3' returning pdf_layout" | head -1)" "2"
hat "Gesperrte E-Rechnung: Layout nicht änderbar (Sperre 116)" "$(als $A "update rechnungen set pdf_layout=2 where id='$R2'")" "ERECHNUNG_GESPERRT"
pr "Offene Rechnung ohne E-Rechnung bleibt beim alten Layout, solange nichts gesetzt wird" "$(q "select coalesce(pdf_layout::text,'NULL') from rechnungen where id='$R1'")" "NULL"
# Teil 1
als $A "update ausgefuellte_formulare set pdf_teile = '[{\"teil\":\"protokoll\",\"pdf_ids\":[\"protokoll\"],\"filename\":\"P_Protokoll.pdf\",\"onedrive_path\":\"Maja-Logistik/Formulare/x/P_Protokoll.pdf\",\"sha256\":\"$(printf 'a%.0s' {1..64})\",\"bytes\":10}]' where id='$FO'" >/dev/null
pr "Admin speichert pdf_teile am eingereichten Formular; Daten unverändert" "$(q "select (pdf_teile->0->>'teil')||'|'||(daten->>'km') from ausgefuellte_formulare where id='$FO'")" "protokoll|1"
# Teil 2
hat "Anlagen-Modus nur keine/separat/einbetten" "$(als $A "update auftraggeber set anlagen_modus='alles' where id='$AGID'")" "check constraint"
als $A "update auftraggeber set anlagen_modus='einbetten', anlagen_grenze_mb=8.5 where id='$AGID'" >/dev/null
pr "Auftraggeber: einbetten + Grenze 8,5 MB" "$(q "select anlagen_modus||'|'||anlagen_grenze_mb from auftraggeber where id='$AGID'")" "einbetten|8.5"
als $A "insert into rechnung_anlagen (rechnung_id, version, pdf_pfad, pdf_sha256, groesse_bytes, art) values ('$R1', 2, 'y.pdf', repeat('b',64), 2, 'eingebettet')" >/dev/null
pr "Anlagen-Eintrag eingebettet (unveränderlich wie bisher)" "$(q "select art from rechnung_anlagen where version=2")|$(srv "update rechnung_anlagen set art='separat'" 2>&1 | grep -c unveränderlich)" "eingebettet|1"
hat "Ungültige Art abgelehnt" "$(als $A "insert into rechnung_anlagen (rechnung_id, version, pdf_pfad, pdf_sha256, groesse_bytes, art) values ('$R1', 3, 'z.pdf', repeat('c',64), 2, 'irgendwie')")" "check constraint"
pr "Rechnungsinhalte des Bestands unverändert (außer der neuen Spalte)" "$(q "select md5(string_agg((to_jsonb(r) - 'pdf_layout')::text, '|' order by id)) from rechnungen r where id in ('$R1','$R2')")" "$vorher"
$P -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
exit $FEHLER
