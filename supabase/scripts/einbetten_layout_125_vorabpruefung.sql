-- Vorabprüfung für Migration 125 (Einzel-PDFs, Anlagen einbetten, Layout-Version) — NUR LESEN.
-- Erwartung: Abfrage 1 = alles „ok" (123 sollte vorher eingespielt sein), Abfrage 2 = keine Zeilen.
-- Abfrage 3 = Information: wie viele Belege künftig beim alten Layout bleiben (alle bestehenden).

-- 1) Voraussetzungen
select t.punkt, case when t.ok then 'ok' else 'FEHLT' end as status
  from (values
    ('Tabelle ausgefuellte_formulare', to_regclass('public.ausgefuellte_formulare') is not null),
    ('Tabelle rechnungen / gutschriften', to_regclass('public.rechnungen') is not null and to_regclass('public.gutschriften') is not null),
    ('Tabelle rechnung_anlagen (Migration 123)', to_regclass('public.rechnung_anlagen') is not null),
    ('Sperre rechnung_sperre (Migration 116)', exists (select 1 from pg_proc where proname = 'rechnung_sperre'))
  ) as t(punkt, ok);

-- 2) Was 125 anlegt, aber schon existiert
select 'spalte' as art, table_name || '.' || column_name as name from information_schema.columns
 where table_schema = 'public' and ((table_name = 'ausgefuellte_formulare' and column_name = 'pdf_teile')
    or (table_name = 'auftraggeber' and column_name in ('anlagen_modus', 'anlagen_grenze_mb'))
    or (table_name = 'rechnung_anlagen' and column_name = 'art')
    or (table_name in ('rechnungen', 'gutschriften') and column_name = 'pdf_layout'))
union all
select 'constraint', conname from pg_constraint where conname in ('auftraggeber_anlagen_modus_check', 'auftraggeber_anlagen_grenze_check', 'rechnung_anlagen_art_check');

-- 3) Information: Bestand (bleibt beim bisherigen PDF-Layout)
select 'rechnungen' as tabelle, count(*) as anzahl from public.rechnungen
union all select 'gutschriften', count(*) from public.gutschriften;
