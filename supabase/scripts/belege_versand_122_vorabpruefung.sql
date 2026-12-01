-- Vorabprüfung für Migration 122 (Belege-Versand je Tour) — NUR LESEN.
-- Erwartung: Abfrage 1 = alles „ok", Abfrage 2 = keine Zeilen.

-- 1) Voraussetzungen
select t.punkt, case when t.ok then 'ok' else 'FEHLT' end as status
  from (values
    ('Funktionen is_admin() / is_test()', exists (select 1 from pg_proc where proname='is_admin') and exists (select 1 from pg_proc where proname='is_test')),
    ('Tabelle app_users mit vorname/nachname', exists (select 1 from information_schema.columns where table_schema='public' and table_name='app_users' and column_name='vorname'))
  ) as t(punkt, ok);

-- 2) Was 122 anlegt, aber schon existiert (bitte melden, falls 122 noch nie lief)
select 'tabelle' as art, 'tour_belege_versand' as name where to_regclass('public.tour_belege_versand') is not null
union all
select 'trigger', tgname from pg_trigger where tgname = 'tour_belege_versand_wer'
union all
select 'funktion', proname from pg_proc where proname = 'tour_belege_versand_wer';
