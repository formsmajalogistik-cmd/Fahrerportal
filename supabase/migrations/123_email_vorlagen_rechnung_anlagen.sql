-- ============================================================
-- Maja-Logistik Business-Portal — 123: E-Mail-Vorlagen (Änderungs-
-- vermerk) + Anlagen-PDF zur Rechnung
-- ------------------------------------------------------------
-- Teil A — E-Mail-Vorlagen „zuletzt geändert am/von"
--   * app_settings: Spalte geaendert_von; ein Trigger stempelt bei jedem
--     Schreiben updated_at = now() und geaendert_von = angemeldeter
--     Benutzer (bisher blieb updated_at nach dem ersten Speichern stehen).
--   * formular_templates: email_config_geaendert_am/_von — gestempelt nur,
--     wenn sich email_config tatsächlich ändert.
--   Werte (Texte) werden NICHT angefasst.
--
-- Teil B — Anlagen (Protokoll + Belege) als separate PDF zur Rechnung
--   * auftraggeber.anlagen_mit_rechnung (Standard aus) + anlagen_umfang
--     (welche Dokumente). Niederlassungen erben vom Auftraggeber.
--   * rechnung_anlagen_wahl: Abweichung je Rechnung (an/ab). Eigene
--     Tabelle, damit rechnungen (und deren Sperre) unberührt bleibt.
--   * rechnung_anlagen: je erzeugter Anlagen-PDF eine Zeile (Version,
--     Pfad, SHA-256, Größe, Quelldateien mit Pfad + SHA-256, ausgelassene
--     Dokumente). Unveränderlich: kein UPDATE, kein DELETE (außer die
--     Rechnung selbst wird gelöscht). Nicht Teil von erechnung_dokumente,
--     keine E-Rechnungs-Sperre.
--
-- Nur Admins schreiben; das Test-Konto liest. Idempotent. Bestehende
-- Rechnungen, Nummern, Beträge, PDFs und E-Rechnungen bleiben unverändert.
-- ============================================================

-- ---------------------------------------------------------------- Teil A
alter table public.app_settings add column if not exists geaendert_von uuid;

create or replace function public.app_settings_stempel()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.value is not distinct from old.value then
    -- Unverändert gespeichert: Vermerk bleibt stehen.
    new.updated_at := old.updated_at;
    new.geaendert_von := old.geaendert_von;
    return new;
  end if;
  new.updated_at := now();
  new.geaendert_von := coalesce(auth.uid(), new.geaendert_von);
  return new;
end;
$$;
drop trigger if exists app_settings_stempel on public.app_settings;
create trigger app_settings_stempel
  before insert or update on public.app_settings
  for each row execute function public.app_settings_stempel();

alter table public.formular_templates add column if not exists email_config_geaendert_am timestamptz;
alter table public.formular_templates add column if not exists email_config_geaendert_von uuid;

create or replace function public.formular_templates_mail_stempel()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' or new.email_config is distinct from old.email_config then
    new.email_config_geaendert_am := now();
    new.email_config_geaendert_von := auth.uid();
  else
    new.email_config_geaendert_am := old.email_config_geaendert_am;
    new.email_config_geaendert_von := old.email_config_geaendert_von;
  end if;
  return new;
end;
$$;
drop trigger if exists formular_templates_mail_stempel on public.formular_templates;
create trigger formular_templates_mail_stempel
  before insert or update on public.formular_templates
  for each row execute function public.formular_templates_mail_stempel();

-- ---------------------------------------------------------------- Teil B
alter table public.auftraggeber add column if not exists anlagen_mit_rechnung boolean not null default false;
alter table public.auftraggeber add column if not exists anlagen_umfang jsonb not null
  default '{"protokoll": true, "belege": true, "weitere": false}'::jsonb;
comment on column public.auftraggeber.anlagen_mit_rechnung is
  'Anlagen (Protokoll/Belege) als separate PDF mit der Rechnungs-Mail senden (Standard aus). Niederlassungen erben.';
comment on column public.auftraggeber.anlagen_umfang is
  'Welche Dokumente in die Anlagen-PDF kommen: {"protokoll":bool,"belege":bool,"weitere":bool}.';

create table if not exists public.rechnung_anlagen_wahl (
  rechnung_id   uuid primary key references public.rechnungen(id) on delete cascade,
  senden        boolean not null,
  geaendert_am  timestamptz not null default now(),
  geaendert_von uuid
);
comment on table public.rechnung_anlagen_wahl is
  'Abweichung je Rechnung von der Auftraggeber-Einstellung „Anlagen mit der Rechnung versenden".';

create table if not exists public.rechnung_anlagen (
  id             uuid primary key default gen_random_uuid(),
  rechnung_id    uuid not null references public.rechnungen(id) on delete cascade,
  version        integer not null check (version >= 1),
  pdf_pfad       text not null,
  pdf_sha256     text not null check (pdf_sha256 ~ '^[0-9a-f]{64}$'),
  groesse_bytes  bigint not null check (groesse_bytes > 0),
  dokumente      integer not null default 0,
  seiten         integer not null default 0,
  quellen        jsonb not null default '[]'::jsonb,
  ausgelassen    jsonb not null default '[]'::jsonb,
  erzeugt_am     timestamptz not null default now(),
  erzeugt_von    uuid,
  unique (rechnung_id, version)
);
create index if not exists idx_rechnung_anlagen_rechnung on public.rechnung_anlagen(rechnung_id, version desc);
comment on table public.rechnung_anlagen is
  'Erzeugte Anlagen-PDFs je Rechnung (unveränderlich). quellen = [{tour_id, tour_nr, art, pfad, sha256, seiten}], ausgelassen = bewusst übersprungene Dokumente.';

-- Wer/wann: serverseitig.
create or replace function public.rechnung_anlagen_stempel()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.erzeugt_am := now();
    new.erzeugt_von := auth.uid();
    return new;
  end if;
  -- Unveränderlich. Löschen nur, wenn die Rechnung selbst gelöscht wird
  -- (Entwurf; on delete cascade — die Rechnung ist dann schon weg).
  if tg_op = 'DELETE' and not exists (select 1 from rechnungen r where r.id = old.rechnung_id) then
    return old;
  end if;
  raise exception 'Anlagen-PDF-Einträge sind unveränderlich (neu erzeugen legt eine neue Version an).'
    using errcode = 'P0001';
end;
$$;
drop trigger if exists rechnung_anlagen_stempel on public.rechnung_anlagen;
create trigger rechnung_anlagen_stempel
  before insert or update or delete on public.rechnung_anlagen
  for each row execute function public.rechnung_anlagen_stempel();

create or replace function public.rechnung_anlagen_wahl_stempel()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.geaendert_am := now();
  new.geaendert_von := auth.uid();
  return new;
end;
$$;
drop trigger if exists rechnung_anlagen_wahl_stempel on public.rechnung_anlagen_wahl;
create trigger rechnung_anlagen_wahl_stempel
  before insert or update on public.rechnung_anlagen_wahl
  for each row execute function public.rechnung_anlagen_wahl_stempel();

alter table public.rechnung_anlagen enable row level security;
alter table public.rechnung_anlagen_wahl enable row level security;

drop policy if exists ra_lesen on public.rechnung_anlagen;
create policy ra_lesen on public.rechnung_anlagen
  for select using (public.is_admin() or public.is_test());
drop policy if exists ra_eintragen on public.rechnung_anlagen;
create policy ra_eintragen on public.rechnung_anlagen
  for insert with check (public.is_admin() and not public.is_test());

drop policy if exists raw_lesen on public.rechnung_anlagen_wahl;
create policy raw_lesen on public.rechnung_anlagen_wahl
  for select using (public.is_admin() or public.is_test());
drop policy if exists raw_schreiben on public.rechnung_anlagen_wahl;
create policy raw_schreiben on public.rechnung_anlagen_wahl
  for all using (public.is_admin() and not public.is_test())
  with check (public.is_admin() and not public.is_test());

grant select, insert on public.rechnung_anlagen to authenticated;
grant select, insert, update, delete on public.rechnung_anlagen_wahl to authenticated;

notify pgrst, 'reload schema';
