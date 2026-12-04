-- Diagnose „Anlagen fehlen in der Rechnungsdatei" (Fix 135) — NUR LESEN.
-- Im Supabase-SQL-Editor ausführen. Vorher in JEDER Abfrage die
-- Rechnungsnummer 'RE-NUMMER' durch die betroffene Nummer ersetzen
-- (z.B. 'Re_26/2041'). Es wird nichts geändert.
--
-- Weg: Rechnung → Einstellung → Positionen → Tour → Formular → Einzel-PDFs
--      → Anlagen-Vermerk → archivierte E-Rechnung → Diagnose-Einträge.

-- 1) Rechnung + wirksame Einstellung (Auftraggeber gilt auch für Niederlassungen)
select r.rechnungsnummer, r.status, r.created_at as entwurf_angelegt, r.erechnung_format as format_an_rechnung,
       a.name as auftraggeber, a.erechnung_format as format_auftraggeber,
       a.anlagen_modus, a.anlagen_mit_rechnung, a.anlagen_umfang, r.niederlassung_id,
       w.senden as wahl_je_rechnung, w.geaendert_am as wahl_geaendert_am,
       case
         when w.senden = false then 'keine (am Entwurf abgewählt)'
         when coalesce(a.anlagen_modus, case when a.anlagen_mit_rechnung then 'separat' else 'keine' end) = 'einbetten' then 'einbetten'
         else coalesce(a.anlagen_modus, case when a.anlagen_mit_rechnung then 'separat' else 'keine' end)
       end as wirksam
  from rechnungen r
  left join auftraggeber a on a.id = r.auftraggeber_id
  left join rechnung_anlagen_wahl w on w.rechnung_id = r.id
 where r.rechnungsnummer = 'RE-NUMMER';

-- 2) Touren der Rechnung → verknüpfte Formulare → Einzel-PDFs (pdf_teile)
select p.position_nr, t.tour_id as tour, t.tourenart, t.kennzeichen,
       f.id as formular, f.status as formular_status, f.uebertragen_auf_id,
       coalesce(jsonb_array_length(f.pdf_paths), 0) as gesamt_pdfs,
       (select string_agg(e->>'teil' || ': ' || coalesce(e->>'onedrive_path', '?'), ' | ') from jsonb_array_elements(coalesce(f.pdf_teile, '[]'::jsonb)) e) as einzelteile,
       case when f.id is null then 'kein Formular verknüpft'
            when f.pdf_teile is null then 'Einzelteile fehlen → PDFs neu erzeugen'
            else 'ok' end as bewertung
  from rechnungen r
  join rechnungspositionen p on p.rechnung_id = r.id and p.tour_id is not null
  join touren t on t.id = p.tour_id
  left join lateral (select unnest(array[t.eingang_id, t.eingang_id_bc]) as fid) x on true
  left join ausgefuellte_formulare f on f.id = x.fid
 where r.rechnungsnummer = 'RE-NUMMER'
 order by p.position_nr;

-- 3) Anlagen-Vermerk (separat/eingebettet) und archivierte E-Rechnung
select 'anlagen' as was, ra.version::text as nr, ra.art, ra.dokumente::text as dokumente, ra.erzeugt_am, ra.pdf_pfad as pfad
  from rechnung_anlagen ra join rechnungen r on r.id = ra.rechnung_id where r.rechnungsnummer = 'RE-NUMMER'
union all
select 'erechnung', d.version::text, d.format, d.typ_code, d.erzeugt_am, coalesce(d.xml_pfad, d.pdf_pfad)
  from erechnung_dokumente d join rechnungen r on r.id = d.rechnung_id where r.rechnungsnummer = 'RE-NUMMER'
order by 5;
-- Erwartung bei „einbetten": eine Zeile anlagen/eingebettet VOR bzw. mit der erechnung-Zeile.
-- Fehlt sie, wurde die Datei ohne Anlagen-Prüfung erzeugt (Ursache 1 im Bericht).

-- 4) Diagnose-Einträge rund um die Erstellung (nur vorhanden, wenn mit dem Fix erstellt)
select d.created_at, d.ereignis, d.details
  from diagnose_log d
 where d.bereich in ('rechnung', 'pdf')
   and d.created_at > (select created_at - interval '1 day' from rechnungen where rechnungsnummer = 'RE-NUMMER')
   and (d.details->>'rechnung_id' = (select id::text from rechnungen where rechnungsnummer = 'RE-NUMMER') or d.ereignis like 'pdf_teile%')
 order by d.created_at
 limit 100;
