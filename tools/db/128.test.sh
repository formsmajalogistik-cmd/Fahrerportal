#!/usr/bin/env bash
# Migration 128: Index Eingänge „nicht verknüpft" + touren_suche neueste zuerst
source "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"
DB=fp_test_128
neue_db
ins() { q "insert into touren (tour_id, start_stadt, ziel_stadt, auftraggeber_id, fahrer_id, startdatum, enddatum, kennzeichen, created_at) values ('$1','Bremen','Hamburg','$AGID','$FID','$2','$3', array['HB-SU 1'], now() - interval '$4') returning id" | head -1 >/dev/null; }
# Angelegt in anderer Reihenfolge als das Tourdatum; T-0010/T-0009 am selben Tag
ins T-2099-0001 2026-12-10 2026-12-10 '1 minute'
ins T-2099-0009 2026-12-12 2026-12-12 '10 days'
ins T-2099-0010 2026-12-12 2026-12-12 '20 days'
ins T-2099-0005 2026-12-01 2026-12-20 '1 day'
ins T-2099-0002 2026-11-05 2026-11-05 '2 days'
vorher=$(q "select md5(string_agg(to_jsonb(t)::text, '|' order by id)) from touren t")
for i in 1 2; do out=$($P -d $DB -v ON_ERROR_STOP=1 -f $M/128_eingaenge_offen_tour_suche_sortierung.sql 2>&1 | grep ERROR); pr "Migration 128 (Lauf $i)" "$out" ""; done
pr "Bestand unverändert" "$(q "select md5(string_agg(to_jsonb(t)::text, '|' order by id)) from touren t")" "$vorher"
pr "Index für die Eingänge-Gruppe vorhanden" "$(q "select count(*) from pg_indexes where indexname = 'idx_af_eingereicht_geaendert'")" "1"
pr "touren_suche: neueste zuerst (Startdatum, dann höhere Tour-ID), Gesamtzahl" "$(als $A "select string_agg(t.tour_id, ',' order by s.ord) || '|' || max(s.gesamt) from (select id, gesamt, row_number() over () ord from touren_suche('HB-SU', null, 50, 0)) s join touren t on t.id = s.id")" "T-2099-0010,T-2099-0009,T-2099-0001,T-2099-0005,T-2099-0002|5"
pr "touren_suche: Seite 2 setzt die Reihenfolge fort" "$(als $A "select string_agg(t.tour_id, ',') from touren_suche('HB-SU', null, 2, 2) s join touren t on t.id = s.id")" "T-2099-0001,T-2099-0005"
pr "touren_suche: Filter unverändert (kein Treffer bei fremdem Begriff)" "$(als $A "select count(*) from touren_suche('ZZ-QQ 999', null, 50, 0)")" "0"
$P -d postgres -c "drop database if exists $DB" >/dev/null 2>&1
exit $FEHLER
