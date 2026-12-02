-- Vorabprüfung für Migration 123 (E-Mail-Vorlagen-Vermerk + Anlagen-PDF zur Rechnung) — NUR LESEN.
-- Erwartung: Abfrage 1 = alles „ok", Abfrage 2 = keine Zeilen (sonst bitte melden),
-- Abfrage 3 = nur zur Information (welche Vorlagen heute gespeichert sind).

-- 1) Voraussetzungen
select t.punkt, case when t.ok then 'ok' else 'FEHLT' end as status
  from (values
    ('Funktionen is_admin() / is_test()', exists (select 1 from pg_proc where proname='is_admin') and exists (select 1 from pg_proc where proname='is_test')),
    ('Tabelle app_settings (key, value, updated_at)', exists (select 1 from information_schema.columns where table_schema='public' and table_name='app_settings' and column_name='updated_at')),
    ('Tabelle formular_templates mit email_config', exists (select 1 from information_schema.columns where table_schema='public' and table_name='formular_templates' and column_name='email_config')),
    ('Tabelle rechnungen', to_regclass('public.rechnungen') is not null),
    ('Tabelle auftraggeber', to_regclass('public.auftraggeber') is not null)
  ) as t(punkt, ok);

-- 2) Was 123 anlegt, aber schon existiert
select 'spalte' as art, table_name||'.'||column_name as name from information_schema.columns
 where table_schema='public' and ((table_name='app_settings' and column_name='geaendert_von')
    or (table_name='formular_templates' and column_name in ('email_config_geaendert_am','email_config_geaendert_von'))
    or (table_name='auftraggeber' and column_name in ('anlagen_mit_rechnung','anlagen_umfang')))
union all
select 'tabelle', relname from pg_class where relname in ('rechnung_anlagen','rechnung_anlagen_wahl') and relkind='r'
union all
select 'trigger', tgname from pg_trigger where tgname in ('app_settings_stempel','formular_templates_mail_stempel','rechnung_anlagen_stempel','rechnung_anlagen_wahl_stempel')
union all
select 'trigger auf app_settings/formular_templates (bestehend)', tgname from pg_trigger
 where not tgisinternal and tgrelid in ('public.app_settings'::regclass, 'public.formular_templates'::regclass)
   and tgname not in ('app_settings_stempel','formular_templates_mail_stempel');

-- 3) Gespeicherte Mail-Vorlagen (Information; Texte werden von 123 nicht verändert)
select key, updated_at, length(value::text) as zeichen
  from public.app_settings
 where key in ('auftrags_email','belege_email','rechnung_email')
 order by key;
