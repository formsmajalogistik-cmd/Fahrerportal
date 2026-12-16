-- Vorabprüfung für Migration 130 (Leerfahrt reaktivieren) — NUR LESEN.
-- Erwartung: Abfrage 1 = alles „ok", Abfrage 2 = keine Zeilen.
-- 130 ersetzt KEINE bestehende Funktion; sie ergänzt eine Spalte, eine
-- Tabelle, vier Funktionen und den Wert 'reaktivierung' in der Prüfregel
-- des Änderungsprotokolls (bestehende Werte bleiben erlaubt).

-- 1) Voraussetzungen
select t.punkt, case when t.ok then 'ok' else 'FEHLT' end as status
  from (values
    ('Leerfahrt (Migration 114): tour_leerfahrt', to_regclass('public.tour_leerfahrt') is not null),
    ('Interne Info (Migration 120): touren_admin_info', to_regclass('public.touren_admin_info') is not null),
    ('Tour-Split (Migration 106): tour_aufteilungen', to_regclass('public.tour_aufteilungen') is not null),
    ('Ansprechpartner je Station: tour_ansprechpartner', to_regclass('public.tour_ansprechpartner') is not null),
    ('Protokoll-Vorgaben: tour_protokoll_zuweisungen', to_regclass('public.tour_protokoll_zuweisungen') is not null),
    ('Niederlassung (Migration 118): touren.niederlassung_id', exists (select 1 from information_schema.columns where table_schema='public' and table_name='touren' and column_name='niederlassung_id')),
    ('Fahrzeug-Zeiten: touren.zeit_rueckfuehrung', exists (select 1 from information_schema.columns where table_schema='public' and table_name='touren' and column_name='zeit_rueckfuehrung')),
    ('Funktion app_user_name (Migration 127)', exists (select 1 from pg_proc where proname='app_user_name')),
    ('Tour-ID-Vergabe (Trigger touren_assign_tour_id)', exists (select 1 from pg_trigger where tgname='touren_assign_tour_id')),
    ('Prüfregel tour_aenderungen_quelle_check vorhanden', exists (select 1 from pg_constraint where conname='tour_aenderungen_quelle_check'))
  ) as t(punkt, ok);

-- 2) Was 130 anlegt, aber schon existiert (leer = noch nicht eingespielt)
select 'spalte' as art, 'touren.reaktiviert_von_id' as name
 where exists (select 1 from information_schema.columns where table_schema='public' and table_name='touren' and column_name='reaktiviert_von_id')
union all
select 'tabelle', 'tour_reaktivierungen' where to_regclass('public.tour_reaktivierungen') is not null
union all
select 'funktion', proname from pg_proc
 where proname in ('tour_leerfahrt_reaktivieren','tour_reaktivierung_sperrgrund','tour_reaktivierung_zuruecknehmen','tour_reaktivierung_kette');

-- 3) Information: heutige Werte der Prüfregel (bleiben alle erlaubt) und Anzahl Leerfahrten
select pg_get_constraintdef(oid) as quelle_pruefregel from pg_constraint where conname = 'tour_aenderungen_quelle_check';
select count(*) as leerfahrten from public.tour_leerfahrt;
