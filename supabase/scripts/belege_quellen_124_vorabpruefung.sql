-- Vorabprüfung für Migration 124 (Belege je Tour, gesammelt senden) — NUR LESEN.
-- Erwartung: Abfrage 1 = alles „ok" (Migration 122 sollte vorher eingespielt sein),
-- Abfrage 2 = keine Zeilen (sonst bitte melden).

-- 1) Voraussetzungen
select t.punkt, case when t.ok then 'ok' else 'FEHLT' end as status
  from (values
    ('Funktionen is_admin() / is_test()', exists (select 1 from pg_proc where proname='is_admin') and exists (select 1 from pg_proc where proname='is_test')),
    ('Tabelle touren', to_regclass('public.touren') is not null),
    ('Tabelle tour_belege_versand (Migration 122)', to_regclass('public.tour_belege_versand') is not null)
  ) as t(punkt, ok);

-- 2) Was 124 anlegt, aber schon existiert
select 'tabelle' as art, relname as name from pg_class where relname in ('tour_beleg_quellen', 'tour_belege_vermerk') and relkind = 'r'
union all
select 'trigger', tgname from pg_trigger where tgname in ('tour_beleg_quellen_wer', 'tour_belege_vermerk_wer', 'tour_belege_versand_vermerk_weg')
union all
select 'funktion', proname from pg_proc where proname in ('tour_beleg_quellen_wer', 'tour_belege_vermerk_wer', 'tour_belege_versand_vermerk_weg');
