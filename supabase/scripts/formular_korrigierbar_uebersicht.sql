-- Übersicht: Welche Template-Felder wären „nachträglich korrigierbar"? — NUR LESEN.
-- Läuft VOR und NACH Migration 127 (Regel hier nachgebildet, identisch mit
-- formular_feld_korrigierbar()). Bitte die Zuordnung je Template prüfen;
-- ändern lässt sie sich im Template-Editor („nachträglich korrigierbar").
--
-- Regel: nur Felder vom Typ text/address. Nie: Kennzeichen, FIN, km,
-- Datum/Uhrzeit, Unterschrift (auch wenn der Haken gesetzt ist).
-- Ohne Haken: Adressfelder und Kundenname (bzw. Text-Felder, deren Name
-- nach Adresse/Kunde aussieht) = ja, alles andere = nein.
with felder as (
  select t.id as template_id, t.name as template, x->>'id' as feld, x->>'label' as label, x->>'type' as typ,
         case when jsonb_typeof(x->'korrigierbar') = 'boolean' then (x->>'korrigierbar')::boolean end as haken,
         lower(coalesce(x->>'id','') || ' ' || coalesce(x->>'label','')) as txt
    from formular_templates t,
         jsonb_array_elements(coalesce(t.schema->'sections','[]'::jsonb)) s,
         jsonb_array_elements(coalesce(s->'fields','[]'::jsonb)) x
)
select template, feld, label, typ,
       case
         when typ not in ('text','address') then 'nein (Typ)'
         when txt ~ '(kennzeichen|fahrgestell|kilometer|km-stand|kmstand|tacho|datum|uhrzeit|zeit|unterschrift|signatur)'
           or txt ~ '(^|[^a-zäöüß])(fin|vin|km)([^a-zäöüß]|$)' then 'nein (gesperrt)'
         when haken is not null then case when haken then 'ja (Haken)' else 'nein (Haken)' end
         when typ = 'address' then 'ja (Adressfeld)'
         when txt ~ '(kunde|adresse|anschrift|abholort|zielort|strasse|straße|plz)' then 'ja (Name)'
         else 'nein'
       end as korrigierbar
  from felder
 where typ in ('text','address')        -- andere Typen sind ohnehin nie korrigierbar
 order by template, korrigierbar desc, feld;
