-- Vorabprüfung für Migration 129 (Touren/Zusätze manuell als berechnet markieren) — NUR LESEN.
-- Erwartung: Abfrage 1 = alles „ok", Abfrage 2 = keine Zeilen,
--            Abfrage 3 = überall „Stand vor 129" (bzw. „Stand 129", falls schon eingespielt).
-- Ein „ABWEICHEND" in Abfrage 3 bitte melden, BEVOR 129 eingespielt wird:
-- 129 ersetzt diese Funktionen; eine abweichende Fassung in der Datenbank würde überschrieben.

-- 1) Voraussetzungen
select t.punkt, case when t.ok then 'ok' else 'FEHLT' end as status
  from (values
    ('Tabellen touren / tour_zusaetze / rechnungen / rechnungspositionen',
      to_regclass('public.touren') is not null and to_regclass('public.tour_zusaetze') is not null
      and to_regclass('public.rechnungen') is not null and to_regclass('public.rechnungspositionen') is not null),
    ('rechnungen.storniert_am (Migration 116)', exists (select 1 from information_schema.columns where table_schema='public' and table_name='rechnungen' and column_name='storniert_am')),
    ('rechnungen.niederlassung_id (Migration 118)', exists (select 1 from information_schema.columns where table_schema='public' and table_name='rechnungen' and column_name='niederlassung_id')),
    ('tour_zusaetze.kennzeichen_slot (Migration 121)', exists (select 1 from information_schema.columns where table_schema='public' and table_name='tour_zusaetze' and column_name='kennzeichen_slot')),
    ('Funktion app_user_name (Migration 127)', exists (select 1 from pg_proc where proname='app_user_name')),
    ('Funktionen is_admin / is_test', exists (select 1 from pg_proc where proname='is_admin') and exists (select 1 from pg_proc where proname='is_test')),
    ('PostgreSQL ≥ 15 (Sicht mit security_invoker)', current_setting('server_version_num')::int >= 150000)
  ) as t(punkt, ok);

-- 2) Was 129 neu anlegt, aber schon existiert (leer = noch nicht eingespielt)
select 'tabelle' as art, n as name from unnest(array['abrechnung_zuordnungen','abrechnung_zuordnungen_protokoll','abrechnung_belege']) n where to_regclass('public.' || n) is not null
union all
select 'funktion', proname from pg_proc where proname in ('tour_ist_berechnet','zusatz_ist_berechnet','abrechnung_zuordnungen_stempel','abrechnung_zuordnungen_protokollieren');

-- 3) Funktionen, die 129 ersetzt: Stand in der Datenbank
select f.name,
       case md5(p.prosrc)
         when f.vor then 'Stand vor 129'
         when f.nach then 'Stand 129 (bereits eingespielt)'
         else 'ABWEICHEND – bitte melden'
       end as stand
  from (values
    ('tour_aufteilung_sperrgrund', 'b6c149597ab31d984199f3fdda781ac9', '71aabbf625f843c470f225b5839ca25b'),
    ('niederlassung_pruefen',      'cfa1738c4fab4376a107b41f06bf8f64', '3c105ed02584e4bc2143f5361e17db99'),
    ('zusatz_abgerechnet',         '7c01121b4af2eaf8007b71a7908eb701', '349354b113f59cdf8d4996fe73b0e3ca'),
    ('tour_kennzeichen_vorschau',  'e1090dcbbf1395e807385ae14d6c2610', '5660580e3443ea3a67f06923196ebe8f'),
    ('tour_ist_abgerechnet',       '8cb32a3bcdbbb3f6acfdc664eaa90d60', '8cebf2d4979f5d3e0533caddaae88cad'),
    ('touren_kundensicht_rows',    '31854c84f0a19cc8b2a8b5457103cff3', '2291bdc6118fa725f2e72e1b71734920')
  ) as f(name, vor, nach)
  left join pg_proc p on p.proname = f.name and p.pronamespace = 'public'::regnamespace
 order by 1;

-- 4) Information: abgeschlossene Touren der letzten 60 Tage ohne Rechnungsposition
--    (Kandidaten für „Als berechnet markieren" — nur Zählung, keine Änderung)
select count(*) as abgeschlossen_ohne_position_60_tage
  from touren t
 where t.enddatum between current_date - 60 and current_date - 1
   and not exists (select 1 from rechnungspositionen p join rechnungen r on r.id = p.rechnung_id
                    where p.tour_id = t.id and r.status <> 'storniert');
