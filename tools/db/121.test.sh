#!/usr/bin/env bash
# Migration 121: Zusätze folgen dem Kennzeichen der Tour (Slot hin/rueck/frei)
source "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"
DB=fp_test_121
neue_db
for n in 115_erechnung_vorbereitung 116_erechnung_erzeugung 117_erechnung_zugferd_export 118_auftraggeber_niederlassungen 119_aenderungen_nur_bestaetigt 120_interne_info_leerfahrt_grund; do $P -d $DB -f $M/$n.sql >/dev/null 2>&1; done
TA=d1210000-0000-0000-0000-000000000001   # AB, Kennzeichen noch leer
TB=d1210000-0000-0000-0000-000000000002   # ABA, Hin + Rück
TC=d1210000-0000-0000-0000-000000000003   # ABA für Bestand/Probelauf
R1=c1210000-0000-0000-0000-000000000001
q "insert into touren (id, start_stadt, ziel_stadt, rueckfuehrung_stadt, auftraggeber_id, fahrer_id, startdatum, enddatum, tourenart, kennzeichen) values
   ('$TA','Bremen','Hamburg',null,'$AGID','$FID','2026-12-01','2026-12-01','AB', '{}'),
   ('$TB','Achim','Lüneburg','Achim','$AGID','$FID','2026-12-02','2026-12-02','ABA', array['HB-AB 12','LG-X 9']),
   ('$TC','Verden','Celle','Verden','$AGID','$FID','2026-12-03','2026-12-03','ABA', array['VER-A 1','CE-B 2'])" >/dev/null
# Bestand vor 121 (ohne Slot)
q "insert into tour_zusaetze (tour_id, kategorie, betrag, kennzeichen) values
   ('$TC','Tankauslagen', 50, 'ver a1'), ('$TC','Maut', 10, 'CE-B-2'), ('$TC','Wartezeit', 20, null), ('$TC','Wäsche', 15, 'XX-Y 7'),
   ('$TA','Wartezeit', 30, null)" >/dev/null
VORHER=$(q "select md5(string_agg(to_jsonb(z)::text, '|' order by id)) from tour_zusaetze z")

for i in 1 2; do out=$($P -d $DB -v ON_ERROR_STOP=1 -f $M/121_zusaetze_kennzeichen_slot.sql 2>&1 | grep ERROR); pr "Migration 121 (Lauf $i)" "$out" ""; done
pr "Bestand unverändert (Slot leer)" "$(q "select md5(string_agg((to_jsonb(z) - 'kennzeichen_slot')::text, '|' order by id)) from tour_zusaetze z")|$(q "select count(*) from tour_zusaetze where kennzeichen_slot is not null")" "$VORHER|0"

# ---- Probelauf + Ausführen (Bestand)
PL=$($P -d $DB -A -F '|' -f $(dirname $M)/scripts/zusatz_slot_121_probelauf.sql 2>&1)
pr "Probelauf: Vorschläge hin/rueck/manuell, nichts gespeichert" "$(echo "$PL" | grep -c '^T-.*|ver a1|.*|hin|')|$(echo "$PL" | grep -c '|CE-B-2|.*|rueck|')|$(echo "$PL" | grep -c '|Wäsche|XX-Y 7|.*|manuell prüfen|')|$(q "select count(*) from tour_zusaetze where kennzeichen_slot is not null")" "1|1|1|0"
hat "Probelauf-Gegenprobe: Text/Beträge und Rechnungen unverändert" "$(echo "$PL" | grep '^nach dem Schreiben')" "|0|t$"
$P -d $DB -f $(dirname $M)/scripts/zusatz_slot_121_ausfuehren.sql >/dev/null 2>&1
pr "Ausführen: Slots gesetzt, Text unverändert, unklare Fälle offen" "$(q "select string_agg(kategorie||'='||coalesce(kennzeichen_slot,'∅')||':'||coalesce(kennzeichen,'∅'), ',' order by kategorie) from tour_zusaetze where tour_id='$TC'")|$(q "select kennzeichen_slot from tour_zusaetze where tour_id='$TA'")" "Maut=rueck:CE-B-2,Tankauslagen=hin:ver a1,Wartezeit=∅:∅,Wäsche=∅:XX-Y 7|hin"
$P -d $DB -f $(dirname $M)/scripts/zusatz_slot_121_ausfuehren.sql >/dev/null 2>&1
pr "Ausführen ist idempotent" "$(q "select count(*) from tour_zusaetze where kennzeichen_slot is not null")" "3"

# ---- AB: Zusatz vor dem Kennzeichen erfasst, Kennzeichen danach eingetragen
als $A "insert into tour_zusaetze (tour_id, kategorie, betrag, kennzeichen_slot) values ('$TA', 'Maut', 12, 'hin')" >/dev/null
als $A "update touren set kennzeichen = array['HH-AB 1234'] where id='$TA'" >/dev/null
pr "Kennzeichen eingetragen → Zusätze (Slot hin) zeigen es" "$(q "select string_agg(kategorie||':'||coalesce(kennzeichen,'∅'), ',' order by kategorie) from tour_zusaetze where tour_id='$TA'")" "Maut:HH-AB 1234,Wartezeit:HH-AB 1234"
pr "Protokoll: „2 Zusätze auf Kennzeichen HH-AB 1234 aktualisiert\"" "$(als $A "select wert_neu from tour_aenderungen where tour_id='$TA' and quelle='kennzeichen'")" "2 Zusätze auf Kennzeichen HH-AB 1234 aktualisiert"
als $A "update touren set kennzeichen = array['HH-AB 1235'] where id='$TA'" >/dev/null
pr "Kennzeichen korrigiert → Zusätze folgen" "$(q "select count(*) from tour_zusaetze where tour_id='$TA' and kennzeichen='HH-AB 1235'")" "2"

# ---- ABA: Slots, freies Kennzeichen, ältere Oberfläche ohne Slot
als $A "insert into tour_zusaetze (tour_id, kategorie, betrag, kennzeichen_slot) values ('$TB','Tankauslagen', 40, 'hin'), ('$TB','Maut', 9, 'rueck')" >/dev/null
als $A "insert into tour_zusaetze (tour_id, kategorie, betrag, kennzeichen_slot, kennzeichen) values ('$TB','Wäsche', 15, 'frei', 'HB-ANDERS 1')" >/dev/null
als $A "insert into tour_zusaetze (tour_id, kategorie, betrag, kennzeichen) values ('$TB','Parken', 5, 'lg x9'), ('$TB','Kraftstoff', 7, 'FREMD 1')" >/dev/null
pr "Slot → Text aus der Tour; ohne Slot → aus dem Text ermittelt (rueck), unbekannt → frei" "$(q "select string_agg(kategorie||'='||kennzeichen_slot||':'||kennzeichen, ',' order by kategorie) from tour_zusaetze where tour_id='$TB'")" "Kraftstoff=frei:FREMD 1,Maut=rueck:LG-X 9,Parken=rueck:lg x9,Tankauslagen=hin:HB-AB 12,Wäsche=frei:HB-ANDERS 1"
als $A "update touren set kennzeichen = array['HB-AB 12','LG-Y 10'] where id='$TB'" >/dev/null
pr "Rück-Kennzeichen geändert → nur Rück-Zusätze folgen, freies Kennzeichen bleibt" "$(q "select string_agg(kategorie||':'||kennzeichen, ',' order by kategorie) from tour_zusaetze where tour_id='$TB'")" "Kraftstoff:FREMD 1,Maut:LG-Y 10,Parken:LG-Y 10,Tankauslagen:HB-AB 12,Wäsche:HB-ANDERS 1"

# ---- Zusatz auf erstellter Rechnung bleibt
ZT=$(q "select id from tour_zusaetze where tour_id='$TB' and kategorie='Tankauslagen'")
q "insert into rechnungen (id, auftraggeber_id, datum, leistungszeitraum_von, leistungszeitraum_bis, status) values ('$R1','$AGID','2026-12-05','2026-12-02','2026-12-02','entwurf')" >/dev/null
q "insert into rechnungspositionen (rechnung_id, position_nr, bezeichnung, menge, einzelpreis, gesamtpreis, tour_id, zusatz_id) values ('$R1', 1, 'Tankauslagen HB-AB 12', 1, 40, 40, '$TB', '$ZT')" >/dev/null
q "update rechnungen set status='offen' where id='$R1'" >/dev/null
RP=$(q "select md5(string_agg(to_jsonb(rp)::text,'|')) from rechnungspositionen rp where rechnung_id='$R1'")
pr "Vorschau: 0 anpassen, 1 abgerechnet" "$(als $A "select tour_kennzeichen_vorschau('$TB', array['HB-NEU 1','LG-Y 10'])->>'anpassen'")|$(als $A "select tour_kennzeichen_vorschau('$TB', array['HB-NEU 1','LG-Y 10'])->>'abgerechnet'")" "0|1"
als $A "update touren set kennzeichen = array['HB-NEU 1','LG-Y 10'] where id='$TB'" >/dev/null
pr "Abgerechneter Zusatz behält Text, Rechnungsposition unverändert" "$(q "select kennzeichen from tour_zusaetze where id='$ZT'")|$(q "select md5(string_agg(to_jsonb(rp)::text,'|')) from rechnungspositionen rp where rechnung_id='$R1'")" "HB-AB 12|$RP"
pr "Protokoll: „1 Zusatz ist bereits abgerechnet und wird nicht angepasst\"" "$(als $A "select count(*) from tour_aenderungen where tour_id='$TB' and wert_neu like '1 Zusatz ist bereits abgerechnet und wird nicht angepasst%'")" "1"
hat "Vorschau nur für Admins" "$(als $F "select tour_kennzeichen_vorschau('$TB', array['X'])")" "NUR_ADMIN"

# ---- Kennzeichen gelöscht: Zusätze behalten ihren Text
als $A "update touren set kennzeichen = array['HB-NEU 1'] where id='$TB'" >/dev/null
pr "Rück-Kennzeichen gelöscht → Rück-Zusätze behalten ihren Text" "$(q "select string_agg(kennzeichen, ',' order by kategorie) from tour_zusaetze where tour_id='$TB' and kennzeichen_slot='rueck'")" "LG-Y 10,LG-Y 10"
als $A "update touren set kennzeichen = array['HB-NEU 1','LG-Y 10'] where id='$TB'" >/dev/null

# ---- „Keine Auslagen" folgt ebenfalls
q "delete from tour_zusaetze where tour_id='$TA'" >/dev/null
q "insert into tour_zusaetze (tour_id, kategorie, anzahl, betrag, kennzeichen_slot) values ('$TA', 'Keine Auslagen', 1, 0, 'hin')" >/dev/null
als $A "update touren set kennzeichen = array['HH-ZZ 1'] where id='$TA'" >/dev/null
pr "„Keine Auslagen\" folgt dem Kennzeichen" "$(q "select string_agg(kennzeichen, ',') from tour_zusaetze where tour_id='$TA' and kategorie='Keine Auslagen'")" "HH-ZZ 1"

# ---- Tour-Split: Rück-Zusätze werden in Tour 2 zu Hin; Rückgängig → wieder Rück
TS=d1210000-0000-0000-0000-000000000004
q "insert into touren (id, start_stadt, ziel_stadt, rueckfuehrung_stadt, auftraggeber_id, fahrer_id, startdatum, enddatum, tourenart, kennzeichen) values ('$TS','Achim','Lüneburg','Achim','$AGID','$FID','2026-12-04','2026-12-04','ABA', array['HB-S 1','LG-S 2'])" >/dev/null
als $A "insert into tour_zusaetze (tour_id, kategorie, betrag, kennzeichen_slot) values ('$TS','Maut', 9, 'hin'), ('$TS','Tankauslagen', 30, 'rueck')" >/dev/null
ZR=$(q "select id from tour_zusaetze where tour_id='$TS' and kennzeichen_slot='rueck'")
T2=$(als $A "select tour_aufteilen('$TS', '{\"zusatz_ids_tour2\":[\"$ZR\"]}'::jsonb) ->> 'neue_tour_id'")
pr "Split: Rück-Zusatz in Tour 2 mit Slot hin und Kennzeichen der Tour 2" "$(q "select kennzeichen_slot||':'||kennzeichen from tour_zusaetze where id='$ZR'")|$(q "select tour_id from tour_zusaetze where id='$ZR'")|$(q "select kennzeichen[1] from touren where id='$T2'")" "hin:LG-S 2|$T2|LG-S 2"
pr "Split: Hin-Zusatz bleibt in Tour 1" "$(q "select kennzeichen_slot||':'||kennzeichen from tour_zusaetze where tour_id='$TS'")" "hin:HB-S 1"
als $A "update touren set kennzeichen = array['LG-NEU 3'] where id='$T2'" >/dev/null
pr "Split: Kennzeichen von Tour 2 korrigiert → Zusatz folgt" "$(q "select kennzeichen from tour_zusaetze where id='$ZR'")" "LG-NEU 3"
als $A "update touren set kennzeichen = array['LG-S 2'] where id='$T2'" >/dev/null
AID=$(q "select id from tour_aufteilungen where neue_tour_id='$T2'")
als $A "select tour_aufteilung_rueckgaengig('$AID', true)" >/dev/null
pr "Rückgängig: Zusatz wieder in Tour 1, Slot rueck" "$(q "select tour_id||'|'||kennzeichen_slot||':'||kennzeichen from tour_zusaetze where id='$ZR'")" "$TS|rueck:LG-S 2"

$P -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
exit $FEHLER
