-- Vorabprüfung für Migration 127 (ohne Tour erledigt, Korrektur von Adressen/Kundenname) — NUR LESEN.
-- Erwartung: Abfrage 1 = alles „ok", Abfrage 2 = keine Zeilen.

-- 1) Voraussetzungen
select t.punkt, case when t.ok then 'ok' else 'FEHLT' end as status
  from (values
    ('Tabelle ausgefuellte_formulare', to_regclass('public.ausgefuellte_formulare') is not null),
    ('Tabelle formular_templates', to_regclass('public.formular_templates') is not null),
    ('Tabelle touren mit eingang_id/eingang_id_bc', exists (select 1 from information_schema.columns where table_schema='public' and table_name='touren' and column_name='eingang_id_bc')),
    ('Versionen (Migration 107): daten_vorgang', exists (select 1 from information_schema.columns where table_schema='public' and table_name='ausgefuellte_formulare' and column_name='daten_vorgang')),
    ('Funktionen is_admin / is_test', exists (select 1 from pg_proc where proname='is_admin') and exists (select 1 from pg_proc where proname='is_test'))
  ) as t(punkt, ok);

-- 2) Was 127 anlegt, aber schon existiert
select 'tabelle' as art, n as name from unnest(array['formular_ohne_tour','formular_ohne_tour_protokoll','formular_korrekturen']) n where to_regclass('public.' || n) is not null
union all
select 'spalte', 'ausgefuellte_formulare.daten_original' where exists (select 1 from information_schema.columns where table_schema='public' and table_name='ausgefuellte_formulare' and column_name='daten_original')
union all
select 'funktion', proname from pg_proc where proname in ('formular_ohne_tour_setzen','formular_ohne_tour_entfernen','formular_korrigieren','formular_feld_korrigierbar','app_user_name');

-- 3) Information: Formulare, die heute als „nicht verknüpft" gelten (eingereicht, keine Tour)
select count(*) as eingereicht_ohne_tour
  from ausgefuellte_formulare f
 where f.status = 'submitted' and f.uebertragen_auf_id is null
   and not exists (select 1 from touren t where t.eingang_id = f.id or t.eingang_id_bc = f.id);
