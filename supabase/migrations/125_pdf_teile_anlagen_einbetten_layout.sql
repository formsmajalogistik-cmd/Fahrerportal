-- ============================================================
-- Maja-Logistik Business-Portal — 125: Einzel-PDFs, Anlagen in der
-- E-Rechnung, Rechnungs-Layout mit Netto/Brutto je Position
-- ------------------------------------------------------------
-- Teil 1 — ausgefuellte_formulare.pdf_teile
--   Welche Datei welcher Teil eines Formulars ist (Protokoll, Belege …):
--   [{teil, pdf_ids, filename, onedrive_path, sha256, bytes, erzeugt_am}].
--   Gesetzt bei jeder künftigen PDF-Erzeugung; kein Nachlauf für Bestand.
--
-- Teil 2 — Anlagen zur Rechnung
--   auftraggeber.anlagen_modus  keine | separat | einbetten (NULL = wie
--     bisher aus anlagen_mit_rechnung: an → separat, aus → keine)
--   auftraggeber.anlagen_grenze_mb  Warngrenze der Rechnungsdatei (NULL = 10 MB)
--   rechnung_anlagen.art  separat (Prompt 131) | eingebettet (in der
--     Rechnungsdatei); Bestand = separat
--
-- Teil 3 — Layout-Version der Belege
--   rechnungen.pdf_layout / gutschriften.pdf_layout: NULL = bisheriges
--   Layout (alle bestehenden Belege, auch bei „PDF neu generieren"),
--   2 = mit Netto und Brutto je Position. Neue Belege bekommen 2.
--   Gesperrte/stornierte Belege: die Sperre (116) schützt die Spalte.
--
-- Idempotent. Keine bestehenden Werte werden geändert.
-- ============================================================

-- Teil 1
alter table public.ausgefuellte_formulare add column if not exists pdf_teile jsonb;
comment on column public.ausgefuellte_formulare.pdf_teile is
  'Einzel-PDFs neben der Gesamt-PDF: [{teil (protokoll|belege|fotos|sonstiges), pdf_ids, filename, onedrive_path, sha256, bytes, erzeugt_am}]';

-- Teil 2
alter table public.auftraggeber add column if not exists anlagen_modus text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'auftraggeber_anlagen_modus_check') then
    alter table public.auftraggeber add constraint auftraggeber_anlagen_modus_check
      check (anlagen_modus is null or anlagen_modus in ('keine', 'separat', 'einbetten'));
  end if;
end $$;
alter table public.auftraggeber add column if not exists anlagen_grenze_mb numeric(6,1);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'auftraggeber_anlagen_grenze_check') then
    alter table public.auftraggeber add constraint auftraggeber_anlagen_grenze_check
      check (anlagen_grenze_mb is null or anlagen_grenze_mb > 0);
  end if;
end $$;
comment on column public.auftraggeber.anlagen_modus is
  'Anlagen zur Rechnung: keine | separat (eigene PDF in der Mail) | einbetten (in die Rechnungsdatei). NULL = aus anlagen_mit_rechnung.';

do $$ begin
  if to_regclass('public.rechnung_anlagen') is not null then
    alter table public.rechnung_anlagen add column if not exists art text not null default 'separat';
    if not exists (select 1 from pg_constraint where conname = 'rechnung_anlagen_art_check') then
      alter table public.rechnung_anlagen add constraint rechnung_anlagen_art_check check (art in ('separat', 'eingebettet'));
    end if;
  else
    raise notice 'rechnung_anlagen fehlt (Migration 123) — Spalte art wird beim nächsten Lauf nach 123 ergänzt.';
  end if;
end $$;

-- Teil 3: erst ohne Default (Bestand bleibt NULL = altes Layout), dann Default für neue Zeilen.
alter table public.rechnungen add column if not exists pdf_layout smallint;
alter table public.rechnungen alter column pdf_layout set default 2;
alter table public.gutschriften add column if not exists pdf_layout smallint;
alter table public.gutschriften alter column pdf_layout set default 2;
comment on column public.rechnungen.pdf_layout is 'NULL = bisheriges PDF-Layout, 2 = Netto und Brutto je Position';
comment on column public.gutschriften.pdf_layout is 'NULL = bisheriges PDF-Layout, 2 = Netto und Brutto je Position';

notify pgrst, 'reload schema';
