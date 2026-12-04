-- Vorabprüfung für Migration 126 (Vermerk „ohne Anlagen erstellt") — NUR LESEN.
-- Erwartung: Abfrage 1 = alles „ok", Abfrage 2 = keine Zeilen (Tabelle noch nicht vorhanden).

-- 1) Voraussetzungen
select t.punkt, case when t.ok then 'ok' else 'FEHLT' end as status
  from (values
    ('Tabelle rechnungen', to_regclass('public.rechnungen') is not null),
    ('Tabelle rechnung_anlagen (Migration 123)', to_regclass('public.rechnung_anlagen') is not null),
    ('Spalte auftraggeber.anlagen_modus (Migration 125)', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'auftraggeber' and column_name = 'anlagen_modus')),
    ('Funktionen is_admin / is_test', exists (select 1 from pg_proc where proname = 'is_admin') and exists (select 1 from pg_proc where proname = 'is_test'))
  ) as t(punkt, ok);

-- 2) Was 126 anlegt, aber schon existiert
select 'tabelle' as art, 'rechnung_anlagen_verzicht' as name where to_regclass('public.rechnung_anlagen_verzicht') is not null
union all
select 'funktion', proname from pg_proc where proname = 'rechnung_anlagen_verzicht_stempel';
