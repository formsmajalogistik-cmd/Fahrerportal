-- Zusätze → Kennzeichen-Platz (Migration 121) — PROBELAUF.
--
-- Erst NACH Migration 121 ausführen. Schreibt testweise und macht am Ende
-- alles rückgängig (rollback) — es bleibt NICHTS gespeichert.
--
-- Regeln je Zusatz ohne Slot (kennzeichen_slot IS NULL):
--   * Kennzeichen passt (tolerant: Leerzeichen, Bindestriche, Groß/Klein)
--     zum Kennzeichen Hin der Tour      → 'hin'
--   * passt zum Kennzeichen Rück (ABA/ABC) → 'rueck'
--   * leer und AB-Tour                   → 'hin'
--   * leer bei ABA/ABC oder passt zu keinem → „manuell prüfen" (bleibt NULL)
-- Es wird NUR der Slot gesetzt. Text des Zusatzes und Rechnungen bleiben
-- unverändert — auch bei Zusätzen auf erstellten Rechnungen.
--
-- Ergebnis:
--   1) Liste je Zusatz mit Vorschlag
--   2) Zusammenfassung
--   3) Gegenprobe: was nach dem (testweisen) Schreiben gesetzt wäre
--      und dass sich an Text/Rechnungen nichts geändert hat

begin;

-- 1) Liste
select t.tour_id                                   as tour_nr,
       t.tourenart,
       z.kategorie,
       z.kennzeichen                               as zusatz_kennzeichen,
       t.kennzeichen[1]                            as kennzeichen_hin,
       t.kennzeichen[2]                            as kennzeichen_rueck,
       coalesce(public.zusatz_slot_ermitteln(t.kennzeichen, t.tourenart, z.kennzeichen), 'manuell prüfen') as vorschlag,
       public.zusatz_abgerechnet(z.id)              as abgerechnet,
       z.id                                        as zusatz_id
  from public.tour_zusaetze z
  join public.touren t on t.id = z.tour_id
 where z.kennzeichen_slot is null
 order by (public.zusatz_slot_ermitteln(t.kennzeichen, t.tourenart, z.kennzeichen) is null) desc, t.tour_id, z.created_at;

-- 2) Zusammenfassung
select coalesce(public.zusatz_slot_ermitteln(t.kennzeichen, t.tourenart, z.kennzeichen), 'manuell prüfen') as vorschlag,
       count(*) as anzahl,
       count(*) filter (where public.zusatz_abgerechnet(z.id)) as davon_abgerechnet
  from public.tour_zusaetze z join public.touren t on t.id = z.tour_id
 where z.kennzeichen_slot is null
 group by 1 order by 1;

-- 3) Testweise schreiben (wie zusatz_slot_121_ausfuehren.sql) + Gegenprobe
create temporary table _vorher on commit drop as
  select z.id, z.kennzeichen, z.betrag, z.anzahl from public.tour_zusaetze z;
create temporary table _rp_vorher on commit drop as
  select md5(coalesce(string_agg(to_jsonb(rp)::text, '|' order by rp.id), '')) as h from public.rechnungspositionen rp;

select set_config('maja.zusatz_slot_nur_setzen', '1', true);
with v as (
  select z.id, public.zusatz_slot_ermitteln(t.kennzeichen, t.tourenart, z.kennzeichen) as slot
    from public.tour_zusaetze z join public.touren t on t.id = z.tour_id
   where z.kennzeichen_slot is null
)
update public.tour_zusaetze z set kennzeichen_slot = v.slot
  from v where v.id = z.id and v.slot is not null;
select set_config('maja.zusatz_slot_nur_setzen', '', true);

select 'nach dem Schreiben' as stand,
       count(*) filter (where kennzeichen_slot = 'hin')   as hin,
       count(*) filter (where kennzeichen_slot = 'rueck') as rueck,
       count(*) filter (where kennzeichen_slot is null)   as manuell_pruefen,
       (select count(*) from public.tour_zusaetze z join _vorher v on v.id = z.id
         where z.kennzeichen is distinct from v.kennzeichen or z.betrag is distinct from v.betrag or z.anzahl is distinct from v.anzahl) as text_oder_betrag_geaendert,
       (select md5(coalesce(string_agg(to_jsonb(rp)::text, '|' order by rp.id), '')) from public.rechnungspositionen rp)
         = (select h from _rp_vorher) as rechnungspositionen_unveraendert
  from public.tour_zusaetze;

rollback;
