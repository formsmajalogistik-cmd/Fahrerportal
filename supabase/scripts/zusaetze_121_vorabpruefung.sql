-- Vorabprüfung für Migration 121 (Zusätze folgen dem Kennzeichen) — NUR LESEN.
-- VOR Migration 121 im Supabase-SQL-Editor ausführen (nach 120).
-- Erwartung: Abfrage 1 = alles „ok", Abfrage 2 = keine Zeilen.
-- Abfrage 3 ist eine Übersicht (zur Info); die eigentliche Zuordnung des
-- Bestands zeigt danach zusatz_slot_121_probelauf.sql.

-- 1) Voraussetzungen
select t.punkt, case when t.ok then 'ok' else 'FEHLT' end as status
  from (values
    ('Funktion kz_norm() (Migration 113)', exists (select 1 from pg_proc where proname = 'kz_norm')),
    ('Spalte tour_zusaetze.kennzeichen (Migration 043)', exists (select 1 from information_schema.columns where table_schema='public' and table_name='tour_zusaetze' and column_name='kennzeichen')),
    ('Spalte rechnungspositionen.zusatz_id', exists (select 1 from information_schema.columns where table_schema='public' and table_name='rechnungspositionen' and column_name='zusatz_id')),
    ('Spalte rechnungen.storniert_am (Migration 116)', exists (select 1 from information_schema.columns where table_schema='public' and table_name='rechnungen' and column_name='storniert_am')),
    ('Tabelle tour_aufteilungen (Migration 106)', to_regclass('public.tour_aufteilungen') is not null),
    ('Quelle „intern" im Änderungsprotokoll (Migration 120)', exists (select 1 from pg_constraint where conname = 'tour_aenderungen_quelle_check' and pg_get_constraintdef(oid) like '%intern%'))
  ) as t(punkt, ok);

-- 2) Was 121 anlegt, aber schon existiert (bitte melden, falls 121 noch nie lief)
select 'spalte' as art, 'tour_zusaetze.kennzeichen_slot' as name
 where exists (select 1 from information_schema.columns where table_schema='public' and table_name='tour_zusaetze' and column_name='kennzeichen_slot')
union all
select 'trigger', tgname from pg_trigger where tgname in ('tour_zusaetze_kennzeichen_slot', 'touren_zusaetze_kennzeichen_folgen', 'zusatz_slot_aufteilung')
union all
select 'funktion', proname from pg_proc where proname in ('zusatz_abgerechnet', 'zusatz_slot_ermitteln', 'kennzeichen_protokoll',
  'zusatz_kennzeichen_slot', 'zusaetze_kennzeichen_folgen', 'tour_kennzeichen_vorschau', 'zusatz_slot_bei_aufteilung');

-- 3) Übersicht Bestand
select count(*) as zusaetze_gesamt,
       count(*) filter (where nullif(btrim(coalesce(z.kennzeichen, '')), '') is null) as ohne_kennzeichen,
       count(*) filter (where t.tourenart in ('ABA', 'ABC')) as an_aba_abc_touren,
       count(*) filter (where exists (select 1 from rechnungspositionen rp join rechnungen r on r.id = rp.rechnung_id
                                       where rp.zusatz_id = z.id and r.status <> 'entwurf' and r.storniert_am is null)) as auf_erstellten_rechnungen
  from tour_zusaetze z join touren t on t.id = z.tour_id;
