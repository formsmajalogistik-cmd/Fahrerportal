#!/usr/bin/env bash
# Migration 129: Touren/Zusätze manuell als berechnet markieren (abrechnung_zuordnungen)
source "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"
DB=fp_test_129
neue_db
AGU=00000000-0000-0000-0000-0000000000b1
for m in 115_erechnung_vorbereitung 116_erechnung_erzeugung 117_erechnung_zugferd_export 118_auftraggeber_niederlassungen 121_zusaetze_kennzeichen_slot 127_formular_ohne_tour_korrektur; do
  f=$(ls $M/${m}*.sql 2>/dev/null | head -1); [ -n "$f" ] && $P -d $DB -f "$f" >/dev/null 2>&1
done
T1=$(q "insert into touren (tour_id, start_stadt, ziel_stadt, auftraggeber_id, fahrer_id, startdatum, enddatum) values ('T-2099-0129','Bremen','Hamburg','$AGID','$FID','2026-12-01','2026-12-01') returning id" | head -1)
T2=$(q "insert into touren (tour_id, start_stadt, ziel_stadt, auftraggeber_id, fahrer_id, startdatum, enddatum) values ('T-2099-0130','Kiel','Lübeck','$AGID','$FID','2026-12-02','2026-12-02') returning id" | head -1)
Z1=$(q "insert into tour_zusaetze (tour_id, kategorie, anzahl, betrag) values ('$T1','Tankauslagen',1,40) returning id" | head -1)
R1=$(q "insert into rechnungen (rechnungsnummer, auftraggeber_id, datum, leistungszeitraum_von, leistungszeitraum_bis, status) values ('Re-129-1','$AGID','2026-12-03','2026-12-01','2026-12-03','offen') returning id" | head -1)
R2=$(q "insert into rechnungen (rechnungsnummer, auftraggeber_id, datum, leistungszeitraum_von, leistungszeitraum_bis, status) values ('Re-129-2','$AGID','2026-12-03','2026-12-01','2026-12-03','entwurf') returning id" | head -1)
P1=$(q "insert into rechnungspositionen (rechnung_id, position_nr, bezeichnung, menge, einzelpreis, gesamtpreis, ist_manuell) values ('$R1', 1, 'Bremen nach Hamburg (manuell)', 1, 150, 150, true) returning id" | head -1)
P2=$(q "insert into rechnungspositionen (rechnung_id, position_nr, bezeichnung, menge, einzelpreis, gesamtpreis, ist_manuell, tour_id) values ('$R2', 1, 'Kiel nach Lübeck', 1, 120, 120, false, '$T2') returning id" | head -1)
# R1 hat eine archivierte E-Rechnung (gesperrt, Migration 116)
srv "insert into erechnung_dokumente (rechnung_id, format, typ_code, belegnummer, xml_pfad, pdf_pfad, bucket_pfad, sha256_xml, sha256_pdf, xml_bytes, pdf_bytes) values ('$R1','xrechnung_cii','380','Re-129-1','a.xml','a.pdf','2026/a.xml',repeat('a',64),repeat('b',64),10,20)" >/dev/null
beleg() { q "select md5(coalesce((select string_agg(to_jsonb(r)::text, '|') from rechnungen r where id='$R1'), '') || coalesce((select string_agg(to_jsonb(p)::text, '|' order by id) from rechnungspositionen p where rechnung_id='$R1'), '') || coalesce((select string_agg(to_jsonb(d)::text, '|') from erechnung_dokumente d where rechnung_id='$R1'), ''))"; }
vorher=$(beleg)
for i in 1 2; do out=$($P -d $DB -v ON_ERROR_STOP=1 -f $M/129_abrechnung_zuordnungen.sql 2>&1 | grep ERROR); pr "Migration 129 (Lauf $i)" "$out" ""; done

pr "Vorher: Tour/Zusatz nicht berechnet (manuelle Position ohne tour_id)" "$(q "select public.tour_ist_berechnet('$T1')::text || public.zusatz_ist_berechnet('$Z1')::text")" "falsefalse"
als $A "insert into abrechnung_zuordnungen (tour_id, rechnung_id, rechnungsposition_id, notiz) values ('$T1', '$R1', '$P1', 'manuell geschrieben')" >/dev/null
als $A "insert into abrechnung_zuordnungen (zusatz_id, rechnung_id) values ('$Z1', '$R1')" >/dev/null
pr "Gesperrte E-Rechnung: Zuordnung gesetzt, wer = Server" "$(q "select count(*)||'|'||min(erstellt_von::text) from abrechnung_zuordnungen")" "2|$A"
pr "Danach: Tour + Zusatz berechnet (Sicht + Funktionen)" "$(q "select public.tour_ist_berechnet('$T1')::text || public.zusatz_ist_berechnet('$Z1')::text || (select string_agg(quelle, ',' order by quelle) from abrechnung_belege where tour_id='$T1' or zusatz_id='$Z1')")" "truetruemanuell,manuell"
pr "zusatz_abgerechnet (121) zählt die Zuordnung" "$(q "select public.zusatz_abgerechnet('$Z1')")" "t"
pr "Beleg unverändert: Rechnung, Positionen, Archiv-Hash" "$(beleg)" "$vorher"
hat "Doppelt auf derselben Rechnung abgelehnt" "$(als $A "insert into abrechnung_zuordnungen (tour_id, rechnung_id) values ('$T1', '$R1')")" "duplicate key"
hat "Position einer anderen Rechnung abgelehnt" "$(als $A "insert into abrechnung_zuordnungen (tour_id, rechnung_id, rechnungsposition_id) values ('$T2', '$R1', '$P2')")" "ZUORDNUNG_POSITION_FREMD"
hat "Extern ohne Nummer abgelehnt" "$(als $A "insert into abrechnung_zuordnungen (tour_id) values ('$T2')")" "abrechnung_zuordnungen_beleg"
hat "Tour und Zusatz zugleich abgelehnt" "$(als $A "insert into abrechnung_zuordnungen (tour_id, zusatz_id, rechnung_id) values ('$T2', '$Z1', '$R2')")" "abrechnung_zuordnungen_ziel"
hat "Unveränderlich (Update)" "$(q "update abrechnung_zuordnungen set notiz = 'x'")" "unveränderlich"
hat "Fahrer darf nicht eintragen" "$(als $F "insert into abrechnung_zuordnungen (tour_id, rechnung_id) values ('$T2', '$R2')")" "row-level security"
hat "Test-Konto darf nicht eintragen" "$(als $TE "insert into abrechnung_zuordnungen (tour_id, rechnung_id) values ('$T2', '$R2')")" "row-level security"
pr "Lesen: Fahrer/Auftraggeber nichts (Tabelle, Sicht, Protokoll), Test-Konto liest" "$(als $F "select count(*) from abrechnung_zuordnungen")|$(als $AGU "select count(*) from abrechnung_zuordnungen")|$(als $F "select count(*) from abrechnung_belege")|$(als $AGU "select count(*) from abrechnung_belege")|$(als $AGU "select count(*) from abrechnung_zuordnungen_protokoll")|$(als $TE "select count(*) from abrechnung_zuordnungen")" "0|0|0|0|0|2"
hat "Funktionen nicht direkt aufrufbar (nur intern)" "$(als $F "select tour_ist_berechnet('$T1')")" "permission denied"
q "update touren set bestaetigt = true where id in ('$T1', '$T2')" >/dev/null
pr "Auftraggeber: sieht nur abgerechnet (Kundensicht) und darf nicht mehr bearbeiten" "$(als $AGU "select abgerechnet from touren_kundensicht where id = '$T1'")|$(q "select public.tour_ist_abgerechnet('$T1')")" "t|t"
pr "Tour-Split gesperrt mit Hinweis auf die Zuordnung" "$(q "select public.tour_aufteilung_sperrgrund('$T1')")" "Diese Tour ist manuell als berechnet markiert (Re-129-1). Bitte zuerst die Zuordnung entfernen."
pr "Echte Position (Entwurf) weiterhin erkannt" "$(q "select string_agg(quelle||':'||coalesce(rechnungsnummer,'-'), ',') from abrechnung_belege where tour_id='$T2'")" "position:Re-129-2"
als $A "insert into abrechnung_zuordnungen (tour_id, extern_nummer, notiz) values ('$T2', 'ALT-SYS 4711', 'Rechnung aus altem System')" >/dev/null
pr "Extern berechnet (ohne App-Rechnung) zählt" "$(q "select string_agg(quelle||':'||rechnungsnummer, ',' order by quelle) from abrechnung_belege where tour_id='$T2'")" "extern:ALT-SYS 4711,position:Re-129-2"
# Entfernen (auch bei gesperrter E-Rechnung) + Protokoll
als $A "delete from abrechnung_zuordnungen where zusatz_id = '$Z1'" >/dev/null
pr "Zuordnung entfernen: Zusatz wieder offen, Beleg unverändert" "$(q "select public.zusatz_ist_berechnet('$Z1')")|$(beleg)" "f|$vorher"
pr "Protokoll: gesetzt/entfernt mit Rechnung und wer" "$(q "select string_agg(aktion||':'||coalesce(rechnungsnummer,'-')||':'||(wer='$A'), ',' order by wann, aktion desc) from abrechnung_zuordnungen_protokoll where zusatz_id='$Z1'")" "gesetzt:Re-129-1:true,entfernt:Re-129-1:true"
pr "Protokoll der Zusatz-Zuordnung hängt an der Tour" "$(q "select count(*) from abrechnung_zuordnungen_protokoll where zusatz_id='$Z1' and tour_id='$T1'")" "2"
# Storno
q "update rechnungen set status = 'storniert', storniert_am = now() where id = '$R1'" >/dev/null 2>&1 || true
srv "update rechnungen set status = 'storniert', storniert_am = now() where id = '$R1'" >/dev/null 2>&1
pr "Rechnung storniert → Zuordnung gilt nicht mehr (Tour nicht berechnet)" "$(q "select public.tour_ist_berechnet('$T1')::text || (select count(*) from abrechnung_zuordnungen where tour_id='$T1')")" "false1"
# Entwurf gelöscht → Zuordnung + Protokoll
als $A "insert into abrechnung_zuordnungen (tour_id, rechnung_id) values ('$T1', '$R2')" >/dev/null
q "delete from rechnungen where id = '$R2'" >/dev/null
pr "Entwurf gelöscht → Zuordnung mitgelöscht, Protokoll mit Grund" "$(q "select count(*) from abrechnung_zuordnungen where rechnung_id='$R2'")|$(q "select grund from abrechnung_zuordnungen_protokoll where rechnung_id='$R2' and aktion='entfernt'")" "0|Rechnung gelöscht"
$P -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
exit $FEHLER
