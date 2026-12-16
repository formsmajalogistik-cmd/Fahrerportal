#!/usr/bin/env bash
# Migration 130: Leerfahrt reaktivieren (neue Tour mit Bezug zur Leerfahrt)
source "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"
DB=fp_test_130
neue_db
AGU=00000000-0000-0000-0000-0000000000b1
# Wie in Produktion: alle Migrationen davor
for f in $(ls $M/1{15,16,17,18,19,20,21,22,23,24,25,26,27,28,29}_*.sql 2>/dev/null); do $P -d $DB -f "$f" >/dev/null 2>&1; done

# Leerfahrt: ABA mit zwei Kennzeichen, Ansprechpartner, Protokoll-Vorgabe, Zusätze, Rechnung, verknüpftes Formular
L=$(q "insert into touren (tour_id, start_stadt, ziel_stadt, rueckfuehrung_stadt, tourenart, auftraggeber_id, fahrer_id, startdatum, enddatum,
  kennzeichen, fin, fin_rueck, fahrzeugmodell, fahrzeugmodell_rueck, km_hin, km_rueck, km_gesamt, kundenname, info, verguetung, fahrer_honorar, barauslagen,
  strasse_start, plz_start, zeit_start, zeit_ziel, ist_sondervereinbarung, sondervereinbarung, status, auftrag_versendet_am, bearbeitet_markiert_am)
  values ('T-2099-0001','Bremen','Hamburg','Bremen','ABA','$AGID','$FID','2026-12-03','2026-12-03',
  '{HB-AB 1,HH-CD 2}','WVW1','WVW2','Golf','Polo',120,120,240,'Kunde X','Schlüssel beim Pförtner',300,80,15,
  'Hafenstr. 1','28217','08:00','12:00',true,'Festpreis 300','abgeschlossen',now(),current_date) returning id" | head -1)
TPL=$(q "select id from formular_templates limit 1")
[ -z "$TPL" ] && TPL=$(q "insert into formular_templates (name, schema) values ('Übergabe','{}'::jsonb) returning id" | head -1)
q "insert into tour_ansprechpartner (tour_id, station, name, telefon, sortierung) values ('$L','start','Herr Start','0421',0),('$L','ziel','Frau Ziel','040',0)" >/dev/null
q "insert into tour_protokoll_zuweisungen (tour_id, template_id, sort_order) values ('$L','$TPL',0)" >/dev/null
q "insert into tour_zusaetze (tour_id, kategorie, anzahl, betrag) values ('$L','Wartezeit',1,25)" >/dev/null
FO=$(q "insert into ausgefuellte_formulare (template_id, fahrer_id, daten, status) values ('$TPL', '$FID', '{}'::jsonb, 'submitted') returning id" | head -1)
q "update touren set eingang_id = '$FO' where id = '$L'" >/dev/null
R=$(q "insert into rechnungen (rechnungsnummer, auftraggeber_id, datum, leistungszeitraum_von, leistungszeitraum_bis, status) values ('Re-130-1','$AGID','2026-12-04','2026-12-03','2026-12-03','offen') returning id" | head -1)
q "insert into rechnungspositionen (rechnung_id, position_nr, bezeichnung, menge, einzelpreis, gesamtpreis, tour_id) values ('$R',1,'Leerfahrt',1,150,150,'$L')" >/dev/null
als $A "select tour_leerfahrt_mit_grund('$L', true, 'nicht_abholbereit', null, 'Leerfahrt – Grund: Fahrzeug nicht abholbereit')" >/dev/null
q "insert into tour_zusaetze (tour_id, kategorie, anzahl, betrag, kennzeichen, herkunft) values ('$L','Keine Auslagen',1,0,'HB-AB 1','leerfahrt'),('$L','Keine Auslagen',1,0,'HH-CD 2','leerfahrt')" >/dev/null
stand() { q "select md5(coalesce((select to_jsonb(t)::text from touren t where id='$L'),'') || coalesce((select string_agg(to_jsonb(z)::text,'|' order by id) from tour_zusaetze z where tour_id='$L'),'')
  || coalesce((select string_agg(to_jsonb(p)::text,'|' order by id) from rechnungspositionen p where tour_id='$L'),'') || coalesce((select to_jsonb(i)::text from touren_admin_info i where tour_id='$L'),'')
  || coalesce((select string_agg(to_jsonb(a)::text,'|' order by id) from tour_ansprechpartner a where tour_id='$L'),'') || coalesce((select to_jsonb(l)::text from tour_leerfahrt l where tour_id='$L'),''))"; }
pr "Vorbereitung: Leerfahrt mit „Keine Auslagen“ aus der Leerfahrt" "$(q "select count(*) from tour_zusaetze where tour_id='$L' and herkunft='leerfahrt'")" "2"

for i in 1 2; do out=$($P -d $DB -v ON_ERROR_STOP=1 -f $M/130_leerfahrt_reaktivieren.sql 2>&1 | grep ERROR); pr "Migration 130 (Lauf $i)" "$out" ""; done
pr "Prüfregel Änderungsprotokoll erweitert (alte Quellen bleiben)" "$(q "select (pg_get_constraintdef(oid) like '%reaktivierung%' and pg_get_constraintdef(oid) like '%formular_korrektur%' and pg_get_constraintdef(oid) like '%leerfahrt%')::text from pg_constraint where conname='tour_aenderungen_quelle_check'")" "true"

vorher=$(stand)   # nach dem Einspielen (neue Spalte), vor dem Reaktivieren
OPT='{"startdatum":"2026-12-10","enddatum":"2026-12-11","zeit_start":"09:00","verguetung":300,"info_zeile":"Reaktivierung der Leerfahrt T-2099-0001 vom 03.12.2026 (Grund: Fahrzeug nicht abholbereit)","grund":"Fahrzeug nicht abholbereit"}'
hat "Ohne Datum abgelehnt" "$(als $A "select tour_leerfahrt_reaktivieren('$L', '{\"info_zeile\":\"x\"}')")" "DATUM_FEHLT"
hat "Ende vor Start abgelehnt" "$(als $A "select tour_leerfahrt_reaktivieren('$L', '{\"startdatum\":\"2026-12-10\",\"enddatum\":\"2026-12-09\",\"info_zeile\":\"x\"}')")" "DATUM_UNGUELTIG"
hat "Fahrer darf nicht" "$(als $F "select tour_leerfahrt_reaktivieren('$L', '$OPT')")" "NUR_ADMIN"
hat "Test-Konto darf nicht" "$(als $TE "select tour_leerfahrt_reaktivieren('$L', '$OPT')")" "NUR_ADMIN"
N=$(q "select id from touren where tour_id='T-2099-0002'")
X=$(q "insert into touren (tour_id, start_stadt, ziel_stadt, auftraggeber_id, startdatum, enddatum) values ('T-2099-0009','A','B','$AGID','2026-12-01','2026-12-01') returning id" | head -1)
hat "Tour ohne Leerfahrt abgelehnt" "$(als $A "select tour_leerfahrt_reaktivieren('$X', '$OPT')")" "KEINE_LEERFAHRT"

ERG=$(als $A "select tour_leerfahrt_reaktivieren('$L', '$OPT')")
N=$(echo "$ERG" | sed -n 's/.*"neue_tour_id": "\([^"]*\)".*/\1/p')
NNR=$(echo "$ERG" | sed -n 's/.*"neue_tour_nr": "\([^"]*\)".*/\1/p')
pr "Neue Tour angelegt, Tour-ID über die bestehende Vergabe (T-Jahr-Nr, eindeutig)" "$(q "select (tour_id ~ '^T-[0-9]{4}-[0-9]{4}$')::text || (select count(*) from touren where tour_id='$NNR')::text from touren where id='$N'")" "true1"
pr "Stammdaten übernommen (Route, ABA, beide Kennzeichen/FIN/Modell, km, Kunde, Info, Sondervereinbarung, Adresse, AG, Fahrer)" \
  "$(q "select concat_ws('|', start_stadt, ziel_stadt, rueckfuehrung_stadt, tourenart, array_to_string(kennzeichen, ','), fin, fin_rueck, fahrzeugmodell, fahrzeugmodell_rueck, km_hin, km_rueck, km_gesamt, kundenname, info, ist_sondervereinbarung, sondervereinbarung, strasse_start, plz_start, auftraggeber_id = '$AGID', fahrer_id = '$FID') from touren where id='$N'")" \
  "Bremen|Hamburg|Bremen|ABA|HB-AB 1,HH-CD 2|WVW1|WVW2|Golf|Polo|120|120|240|Kunde X|Schlüssel beim Pförtner|t|Festpreis 300|Hafenstr. 1|28217|t|t"
pr "Neu: Datum, Zeiten (geändert/übernommen), Preis, Verweis; Ergebnis der Fahrt NICHT übernommen" \
  "$(q "select concat_ws('|', startdatum, enddatum, zeit_start, zeit_ziel, verguetung, reaktiviert_von_id = '$L', status, bestaetigt, erstellt_von_rolle, coalesce(eingang_id::text,'-'), fahrer_honorar, barauslagen, coalesce(auftrag_versendet_am::text,'-'), coalesce(bearbeitet_markiert_am::text,'-')) from touren where id='$N'")" \
  "2026-12-10|2026-12-11|09:00|12:00|300.00|t|geplant|t|admin|-|0.00|0.00|-|-"
pr "Ansprechpartner + Protokoll-Vorgabe übernommen" "$(q "select (select count(*) from tour_ansprechpartner where tour_id='$N')||'|'||(select count(*) from tour_protokoll_zuweisungen where tour_id='$N')")" "2|1"
pr "Keine Zusätze, keine Leerfahrt, keine Rechnung an der neuen Tour" "$(q "select (select count(*) from tour_zusaetze where tour_id='$N')||'|'||(select count(*) from tour_leerfahrt where tour_id='$N')||'|'||(select count(*) from rechnungspositionen where tour_id='$N')")" "0|0|0"
pr "Interne Info der neuen Tour: nur die Reaktivierungs-Zeile, kein Leerfahrt-Grund" "$(q "select interne_info||'|'||coalesce(leerfahrt_grund,'-') from touren_admin_info where tour_id='$N'")" "Reaktivierung der Leerfahrt T-2099-0001 vom 03.12.2026 (Grund: Fahrzeug nicht abholbereit)|-"
pr "Leerfahrt unverändert (Tour, Zusätze, Rechnung, Interne Info, Ansprechpartner, Markierung)" "$(stand)" "$vorher"
pr "Änderungsprotokoll beider Touren (wer/wann)" "$(q "select count(*)||'|'||count(distinct tour_id)||'|'||bool_and(geaendert_von = '$A') from tour_aenderungen where quelle='reaktivierung'")" "2|2|true"
pr "Nachweis: Nummern, Grund, wer" "$(q "select concat_ws('|', leerfahrt_nr, neue_tour_nr = '$NNR', leerfahrt_datum, grund, reaktiviert_von = '$A') from tour_reaktivierungen")" "T-2099-0001|t|2026-12-03|Fahrzeug nicht abholbereit|t"

hat "Bereits reaktiviert → Hinweis mit Nummer" "$(als $A "select tour_leerfahrt_reaktivieren('$L', '$OPT')")" "BEREITS_REAKTIVIERT: Bereits reaktiviert als $NNR"
OPT2=$(echo "$OPT" | sed 's/}$/,"trotzdem":true}/')
ERG2=$(als $A "select tour_leerfahrt_reaktivieren('$L', '$OPT2')")
N2=$(echo "$ERG2" | sed -n 's/.*"neue_tour_id": "\([^"]*\)".*/\1/p')
pr "Trotzdem: weitere Tour, andere Tour-ID" "$(q "select count(distinct tour_id) from touren where reaktiviert_von_id='$L'")" "2"

# Kette: neue Tour wird selbst Leerfahrt und erneut reaktiviert
als $A "select tour_leerfahrt_mit_grund('$N', true, 'defekt', null, 'Leerfahrt – Grund: Fahrzeug defekt')" >/dev/null
ERG3=$(als $A "select tour_leerfahrt_reaktivieren('$N', '{\"startdatum\":\"2026-12-20\",\"enddatum\":\"2026-12-20\",\"info_zeile\":\"Reaktivierung der Leerfahrt $NNR\"}')")
N3=$(echo "$ERG3" | sed -n 's/.*"neue_tour_id": "\([^"]*\)".*/\1/p')
pr "Kette von der letzten Tour aus: Leerfahrt → Leerfahrt → neue Tour (+ zweite Reaktivierung)" \
  "$(als $A "select string_agg(tiefe||':'||tour_nr||':'||ist_leerfahrt, ' ' order by tiefe, startdatum, tour_nr) from tour_reaktivierung_kette('$N3')")" \
  "0:T-2099-0001:true 1:$NNR:true 1:$(q "select tour_id from touren where id='$N2'"):false 2:$(q "select tour_id from touren where id='$N3'"):false"
pr "Kette für Fahrer/Auftraggeber leer" "$(als $F "select count(*) from tour_reaktivierung_kette('$N3')")|$(als $AGU "select count(*) from tour_reaktivierung_kette('$N3')")" "0|0"

# Sichtbarkeit
pr "Nachweis nur für Admin (Fahrer/AG lesen nichts, Test-Konto liest)" "$(als $F "select count(*) from tour_reaktivierungen")|$(als $AGU "select count(*) from tour_reaktivierungen")|$(als $TE "select count(*) from tour_reaktivierungen")" "0|0|3"
pr "Auftraggeber: neue Tour sichtbar, ohne Leerfahrt-Bezug in der Kundensicht" "$(als $AGU "select count(*) from touren_kundensicht where id='$N2'")|$(q "select count(*) from information_schema.columns where table_name='touren_kundensicht' and column_name like '%reaktiv%'")" "1|0"
hat "Schreiben am Nachweis direkt nicht möglich" "$(als $A "insert into tour_reaktivierungen (leerfahrt_nr) values ('x')")" "permission denied"

# Zurücknehmen
RID2=$(q "select id from tour_reaktivierungen where neue_tour_id='$N2'")
RID1=$(q "select id from tour_reaktivierungen where neue_tour_id='$N'")
pr "Unberührte Tour: zurücknehmbar" "$(als $A "select coalesce(tour_reaktivierung_sperrgrund('$RID2'), 'frei')")" "frei"
q "insert into tour_zusaetze (tour_id, kategorie, anzahl, betrag) values ('$N2','Maut',1,10)" >/dev/null
hat "Mit Zusatz: gesperrt mit Grund" "$(als $A "select tour_reaktivierung_zuruecknehmen('$RID2')")" "Zusätze sind erfasst"
q "delete from tour_zusaetze where tour_id='$N2'" >/dev/null
FO2=$(q "insert into ausgefuellte_formulare (template_id, fahrer_id, daten, status) values ('$TPL', '$FID', '{}'::jsonb, 'submitted') returning id" | head -1)
q "update touren set eingang_id='$FO2' where id='$N2'" >/dev/null
hat "Mit Formular: gesperrt" "$(als $A "select tour_reaktivierung_zuruecknehmen('$RID2')")" "ein Formular ist verknüpft"
pr "Gesperrt: neue Tour bleibt" "$(q "select count(*) from touren where id='$N2'")" "1"
q "update touren set eingang_id=null where id='$N2'" >/dev/null
hat "Fahrer darf nicht zurücknehmen" "$(als $F "select tour_reaktivierung_zuruecknehmen('$RID2')")" "NUR_ADMIN"
vorher2=$(stand)
als $A "select tour_reaktivierung_zuruecknehmen('$RID2')" >/dev/null
pr "Zurückgenommen: neue Tour gelöscht, Nachweis markiert, Leerfahrt unverändert" "$(q "select (select count(*) from touren where id='$N2')||'|'||(select (rueckgaengig_am is not null)::text from tour_reaktivierungen where id='$RID2')")|$(stand)" "0|true|$vorher2"
pr "Protokoll der Leerfahrt: Rücknahme eingetragen" "$(q "select count(*) from tour_aenderungen where tour_id='$L' and quelle='reaktivierung' and wert_neu like 'Reaktivierung zurückgenommen%'")" "1"
pr "Selbst reaktivierte Tour: Rücknahme gesperrt" "$(als $A "select tour_reaktivierung_sperrgrund('$RID1')" | grep -c "selbst")" "1"
pr "Nach Rücknahme: erneutes Reaktivieren nennt nur die verbliebene Tour" "$(als $A "select tour_leerfahrt_reaktivieren('$L', '$OPT')" | grep -o 'als [^ ]*' | head -1)" "als $NNR"

echo "FEHLER: $FEHLER"
$P -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
[ "$FEHLER" = "0" ]
