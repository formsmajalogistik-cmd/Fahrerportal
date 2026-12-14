-- ============================================================
-- Maja-Logistik Business-Portal — 128: Eingänge „nicht verknüpft"
-- vollständig + Tour-Suche neueste zuerst
-- ------------------------------------------------------------
-- Keine Datenänderung, keine neuen Spalten.
--
-- 1) Index für die Eingänge-Gruppe „abgeschlossen, nicht verknüpft"
--    (Sortierung nach letzter Änderung der Formularwerte = Abschluss).
-- 2) touren_suche (Migration 103): gleiche Treffer, nur die Reihenfolge
--    ist jetzt einheitlich „neueste zuerst" — Startdatum absteigend, bei
--    gleichem Datum die höhere Tour-ID zuerst. Vorher Enddatum/Anlage-
--    zeitpunkt. Signatur, Filter und Limit unverändert.
-- Idempotent.
-- ============================================================

create index if not exists idx_af_eingereicht_geaendert
  on public.ausgefuellte_formulare (daten_geaendert_am desc, created_at desc)
  where status = 'submitted' and uebertragen_auf_id is null;

create or replace function public.touren_suche(
  p_suche      text,
  p_fahrer_ids uuid[] default null,
  p_limit      int default 50,
  p_offset     int default 0
)
returns table (id uuid, gesamt bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with eingabe as (
    select
      -- % und _ wörtlich nehmen
      replace(replace(replace(lower(trim(coalesce(p_suche, ''))), '\', '\\'), '%', '\%'), '_', '\_') as roh,
      regexp_replace(lower(coalesce(p_suche, '')), '[^a-z0-9äöüß]', '', 'g') as kompakt,
      lower(trim(coalesce(p_suche, ''))) as klar
  ),
  fahrer_treffer as (
    select f.id
    from public.fahrer f
    left join public.app_users u on u.id = f.user_id
    cross join eingabe e
    where length(e.klar) >= 2
      and (concat_ws(' ', f.vorname, f.nachname) ilike '%' || e.roh || '%'
           or concat_ws(' ', u.vorname, u.nachname) ilike '%' || e.roh || '%')
  ),
  treffer as (
    select t.id, t.startdatum, t.tour_id
    from public.touren t
    cross join eingabe e
    where length(e.klar) >= 2
      and (p_fahrer_ids is null or t.fahrer_id = any(p_fahrer_ids))
      and (
        public.tour_suchtext(t.tour_id, t.start_stadt, t.ziel_stadt, t.rueckfuehrung_stadt,
                             t.kundenname, t.kennzeichen, t.fin, t.fin_rueck) like '%' || e.roh || '%'
        or (length(e.kompakt) >= 2 and
            public.tour_suchtext_kompakt(t.tour_id, t.kennzeichen, t.fin, t.fin_rueck) like '%' || e.kompakt || '%')
        or t.fahrer_id in (select ft.id from fahrer_treffer ft)
      )
  )
  select tr.id, count(*) over () as gesamt
  from treffer tr
  order by tr.startdatum desc nulls last, tr.tour_id desc nulls last, tr.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

notify pgrst, 'reload schema';
