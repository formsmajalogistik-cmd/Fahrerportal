-- Zusätze → Kennzeichen-Platz (Migration 121) — AUSFÜHREN.
--
-- ERST NACH dem Probelauf (zusatz_slot_121_probelauf.sql) und dessen
-- Bestätigung ausführen. Gleiche Regeln wie im Probelauf; es wird NUR
-- kennzeichen_slot gesetzt (Text des Zusatzes, Beträge und Rechnungen
-- bleiben unverändert). „Manuell prüfen"-Fälle bleiben ohne Slot und
-- werden in der Oberfläche beim Bearbeiten des Zusatzes zugeordnet.
-- Idempotent: ein zweiter Lauf ändert nichts mehr.

begin;

select set_config('maja.zusatz_slot_nur_setzen', '1', true);
with v as (
  select z.id, public.zusatz_slot_ermitteln(t.kennzeichen, t.tourenart, z.kennzeichen) as slot
    from public.tour_zusaetze z join public.touren t on t.id = z.tour_id
   where z.kennzeichen_slot is null
)
update public.tour_zusaetze z set kennzeichen_slot = v.slot
  from v where v.id = z.id and v.slot is not null;
select set_config('maja.zusatz_slot_nur_setzen', '', true);

select count(*) filter (where kennzeichen_slot = 'hin')   as hin,
       count(*) filter (where kennzeichen_slot = 'rueck') as rueck,
       count(*) filter (where kennzeichen_slot = 'frei')  as frei,
       count(*) filter (where kennzeichen_slot is null)   as manuell_pruefen
  from public.tour_zusaetze;

commit;
