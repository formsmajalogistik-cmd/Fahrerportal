-- ============================================================
-- Maja-Logistik Business-Portal — 121: Zusätze folgen dem Kennzeichen
-- ------------------------------------------------------------
-- Bisher speichert ein Zusatz das Kennzeichen nur als Text-Kopie
-- (tour_zusaetze.kennzeichen, Migration 043). Wird das Kennzeichen der
-- Tour später eingetragen oder korrigiert, blieb der Zusatz falsch.
--
-- Neu: tour_zusaetze.kennzeichen_slot
--   'hin'   — Kennzeichen Hin der Tour (touren.kennzeichen[1]; bei AB das einzige)
--   'rueck' — Kennzeichen Rück (touren.kennzeichen[2], nur ABA/ABC)
--   'frei'  — bewusst anderes Kennzeichen (freier Text, wird nie angepasst)
--   NULL    — noch nicht zugeordnet (Bestand vor 121, siehe Skripte)
--
-- Die Text-Spalte bleibt und wird mitgeführt — Filter, Export, Belege,
-- Auslagen-Prüfung und „Keine Auslagen" lesen sie weiter unverändert.
--
--   * Zusatz anlegen/Slot wählen: Text = Kennzeichen der Tour in diesem Slot.
--     Ohne Slot (ältere Oberfläche): Slot aus dem Text ermittelt (tolerant:
--     Leerzeichen, Bindestriche, Groß/Klein); leer bei AB → 'hin'.
--   * Kennzeichen der Tour geändert: Zusätze des Slots bekommen den neuen
--     Text — AUSSER sie stehen auf einer erstellten, nicht stornierten
--     Rechnung (Rechnung/E-Rechnung und deren Snapshot bleiben, wie sie
--     sind). Protokoll: „3 Zusätze auf Kennzeichen HH-AB 1234 aktualisiert"
--     bzw. „2 Zusätze sind bereits abgerechnet und werden nicht angepasst".
--     Ein Kennzeichen, das gelöscht wird, löscht den Text der Zusätze nicht.
--   * Tour-Split (106): Zusätze mit Slot 'rueck' werden in Tour 2 zu 'hin';
--     „Rückgängig" ordnet sie in Tour 1 wieder 'rueck' zu.
--   * tour_kennzeichen_vorschau(): Was passiert, wenn das Kennzeichen so
--     geändert wird? (Hinweise in der Oberfläche, inkl. Rechnungen mit
--     Belege-PDF, die ggf. neu erzeugt werden müssen.)
--
-- Bestand: Slot bleibt NULL. Zuordnung über
--   supabase/scripts/zusatz_slot_121_probelauf.sql (nur Bericht, rollback)
--   supabase/scripts/zusatz_slot_121_ausfuehren.sql (erst nach Bestätigung)
-- Dabei wird nur der Slot gesetzt, kein Text und keine Rechnung geändert.
--
-- Idempotent. Bestehende Zusätze, Rechnungen und E-Rechnungen werden durch
-- die Migration selbst NICHT verändert.
-- ============================================================

alter table public.tour_zusaetze add column if not exists kennzeichen_slot text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tour_zusaetze_kennzeichen_slot_check') then
    alter table public.tour_zusaetze add constraint tour_zusaetze_kennzeichen_slot_check
      check (kennzeichen_slot is null or kennzeichen_slot in ('hin', 'rueck', 'frei'));
  end if;
end $$;
comment on column public.tour_zusaetze.kennzeichen_slot is
  'hin/rueck = folgt touren.kennzeichen[1]/[2]; frei = eigener Text (nie angepasst); NULL = Bestand vor 121, nicht zugeordnet.';

-- ---- Steht der Zusatz auf einer erstellten (nicht stornierten) Rechnung?
create or replace function public.zusatz_abgerechnet(p_zusatz_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from rechnungspositionen rp join rechnungen r on r.id = rp.rechnung_id
     where rp.zusatz_id = p_zusatz_id and r.status <> 'entwurf' and r.storniert_am is null);
$$;

-- ---- Slot aus Text + Tour ermitteln (tolerant). NULL = nicht eindeutig.
create or replace function public.zusatz_slot_ermitteln(p_kennzeichen text[], p_tourenart text, p_text text)
returns text
language sql
immutable
as $$
  select case
    when nullif(btrim(coalesce(p_text, '')), '') is null then
      case when coalesce(p_tourenart, 'AB') in ('ABA', 'ABC') then null else 'hin' end
    when nullif(btrim(coalesce(p_kennzeichen[1], '')), '') is not null
         and public.kz_norm(p_text) = public.kz_norm(p_kennzeichen[1]) then 'hin'
    when coalesce(p_tourenart, 'AB') in ('ABA', 'ABC')
         and nullif(btrim(coalesce(p_kennzeichen[2], '')), '') is not null
         and public.kz_norm(p_text) = public.kz_norm(p_kennzeichen[2]) then 'rueck'
    else null
  end;
$$;

-- ---- Protokoll (Quelle 'kennzeichen', direkt gesehen)
alter table public.tour_aenderungen drop constraint if exists tour_aenderungen_quelle_check;
alter table public.tour_aenderungen
  add constraint tour_aenderungen_quelle_check
  check (quelle in ('auftraggeber', 'verknuepfung', 'aufteilung', 'zuweisung', 'auslagen', 'leerfahrt', 'intern', 'kennzeichen'));

create or replace function public.kennzeichen_protokoll(p_tour_id uuid, p_alt text, p_neu text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from touren where id = p_tour_id) then return; end if;
  insert into tour_aenderungen (tour_id, geaendert_von, feld, wert_alt, wert_neu, quelle, gesehen_am, gesehen_von)
  values (p_tour_id, auth.uid(), 'zusaetze_kennzeichen', p_alt, p_neu, 'kennzeichen', now(), auth.uid());
end;
$$;
revoke all on function public.kennzeichen_protokoll(uuid, text, text) from public;

-- ---- Zusatz: Text aus dem Slot bzw. Slot aus dem Text
create or replace function public.zusatz_kennzeichen_slot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_t   touren%rowtype;
  v_kz  text;
begin
  -- Eigene Folgeänderung (Kennzeichen der Tour geändert): nichts weiter tun.
  if coalesce(current_setting('maja.zusatz_kz_folgen', true), '') = '1' then return new; end if;
  if tg_op = 'UPDATE' and new.kennzeichen_slot is not distinct from old.kennzeichen_slot
     and new.kennzeichen is not distinct from old.kennzeichen then
    return new;
  end if;
  select * into v_t from touren where id = new.tour_id;
  if not found then return new; end if;

  if new.kennzeichen_slot in ('hin', 'rueck')
     and (tg_op = 'INSERT' or new.kennzeichen_slot is distinct from old.kennzeichen_slot) then
    -- Bestand zuordnen (Skript): nur den Slot setzen, Text bleibt.
    if coalesce(current_setting('maja.zusatz_slot_nur_setzen', true), '') = '1' then return new; end if;
    -- Abgerechnete Zusätze: Text bleibt, wie er auf der Rechnung steht.
    if tg_op = 'UPDATE' and public.zusatz_abgerechnet(new.id) then return new; end if;
    v_kz := nullif(btrim(coalesce(v_t.kennzeichen[case new.kennzeichen_slot when 'hin' then 1 else 2 end], '')), '');
    if v_kz is not null then new.kennzeichen := v_kz; end if;
    return new;
  end if;

  if new.kennzeichen_slot is null
     or (tg_op = 'UPDATE' and new.kennzeichen_slot is not distinct from old.kennzeichen_slot
         and new.kennzeichen_slot <> 'frei' and new.kennzeichen is distinct from old.kennzeichen) then
    -- Kein Slot angegeben (ältere Oberfläche) bzw. nur der Text geändert:
    -- Slot aus dem Text; passt er zu keinem Kennzeichen der Tour → 'frei'.
    new.kennzeichen_slot := coalesce(
      public.zusatz_slot_ermitteln(v_t.kennzeichen, v_t.tourenart, new.kennzeichen),
      case when nullif(btrim(coalesce(new.kennzeichen, '')), '') is null then null else 'frei' end);
  end if;
  return new;
end;
$$;

drop trigger if exists tour_zusaetze_kennzeichen_slot on public.tour_zusaetze;
create trigger tour_zusaetze_kennzeichen_slot
  before insert or update of kennzeichen, kennzeichen_slot on public.tour_zusaetze
  for each row execute function public.zusatz_kennzeichen_slot();

-- ---- Kennzeichen der Tour geändert → Zusätze des Slots folgen
create or replace function public.zusaetze_kennzeichen_folgen()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  i      int;
  v_slot text;
  v_alt  text;
  v_neu  text;
  v_n    int;
  v_ab   int;
begin
  for i in 1..2 loop
    v_slot := case i when 1 then 'hin' else 'rueck' end;
    v_alt := nullif(btrim(coalesce(old.kennzeichen[i], '')), '');
    v_neu := nullif(btrim(coalesce(new.kennzeichen[i], '')), '');
    -- Gelöscht oder unverändert: Zusätze bleiben, wie sie sind.
    continue when v_neu is null or v_alt is not distinct from v_neu;

    perform set_config('maja.zusatz_kz_folgen', '1', true);
    with upd as (
      update tour_zusaetze z set kennzeichen = v_neu
       where z.tour_id = new.id
         and z.kennzeichen_slot = v_slot
         and z.kennzeichen is distinct from v_neu
         and not public.zusatz_abgerechnet(z.id)
         -- nur Zusätze, die das bisherige Kennzeichen (oder keins) zeigten
         and (nullif(btrim(coalesce(z.kennzeichen, '')), '') is null or v_alt is null
              or public.kz_norm(z.kennzeichen) = public.kz_norm(v_alt))
      returning 1)
    select count(*) into v_n from upd;
    perform set_config('maja.zusatz_kz_folgen', '', true);

    select count(*) into v_ab from tour_zusaetze z
     where z.tour_id = new.id and z.kennzeichen_slot = v_slot and public.zusatz_abgerechnet(z.id)
       and public.kz_norm(z.kennzeichen) is distinct from public.kz_norm(v_neu);

    if v_n > 0 then
      perform kennzeichen_protokoll(new.id, v_alt,
        v_n || case when v_n = 1 then ' Zusatz' else ' Zusätze' end || ' auf Kennzeichen ' || v_neu || ' aktualisiert');
    end if;
    if v_ab > 0 then
      perform kennzeichen_protokoll(new.id, v_alt,
        v_ab || case when v_ab = 1 then ' Zusatz ist' else ' Zusätze sind' end
        || ' bereits abgerechnet und ' || case when v_ab = 1 then 'wird' else 'werden' end || ' nicht angepasst (' || v_neu || ')');
    end if;
  end loop;
  return null;
end;
$$;

drop trigger if exists touren_zusaetze_kennzeichen_folgen on public.touren;
create trigger touren_zusaetze_kennzeichen_folgen
  after update of kennzeichen on public.touren
  for each row execute function public.zusaetze_kennzeichen_folgen();

-- ---- Vorschau für die Oberfläche
create or replace function public.tour_kennzeichen_vorschau(p_tour_id uuid, p_kennzeichen text[])
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_t     touren%rowtype;
  i       int;
  v_slot  text;
  v_alt   text;
  v_neu   text;
  v_n     int := 0;
  v_ab    int := 0;
  v_x     int;
  v_y     int;
  v_belege text[];
begin
  if not public.is_admin() or public.is_test() then
    raise exception 'NUR_ADMIN' using errcode = '42501';
  end if;
  select * into v_t from touren where id = p_tour_id;
  if not found then return null; end if;
  for i in 1..2 loop
    v_slot := case i when 1 then 'hin' else 'rueck' end;
    v_alt := nullif(btrim(coalesce(v_t.kennzeichen[i], '')), '');
    v_neu := nullif(btrim(coalesce(p_kennzeichen[i], '')), '');
    continue when v_neu is null or v_alt is not distinct from v_neu;
    select count(*) filter (where not public.zusatz_abgerechnet(z.id)
                              and z.kennzeichen is distinct from v_neu
                              and (nullif(btrim(coalesce(z.kennzeichen, '')), '') is null or v_alt is null
                                   or public.kz_norm(z.kennzeichen) = public.kz_norm(v_alt))),
           count(*) filter (where public.zusatz_abgerechnet(z.id)
                              and public.kz_norm(z.kennzeichen) is distinct from public.kz_norm(v_neu))
      into v_x, v_y
      from tour_zusaetze z where z.tour_id = p_tour_id and z.kennzeichen_slot = v_slot;
    v_n := v_n + v_x; v_ab := v_ab + v_y;
  end loop;
  select array_agg(distinct coalesce(r.rechnungsnummer, 'Entwurf')) into v_belege
    from rechnungspositionen rp join rechnungen r on r.id = rp.rechnung_id
   where rp.tour_id = p_tour_id and r.belege_pdf_url is not null;
  return jsonb_build_object(
    'anpassen', v_n,
    'abgerechnet', v_ab,
    'ohne_slot', (select count(*) from tour_zusaetze where tour_id = p_tour_id and kennzeichen_slot is null),
    'rechnungen_mit_belege_pdf', coalesce(to_jsonb(v_belege), '[]'::jsonb));
end;
$$;
revoke all on function public.tour_kennzeichen_vorschau(uuid, text[]) from public;
grant execute on function public.tour_kennzeichen_vorschau(uuid, text[]) to authenticated;

-- ---- Tour-Split (106): Rück-Zusätze werden in Tour 2 zu Hin …
create or replace function public.zusatz_slot_bei_aufteilung()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_t1 touren%rowtype;
begin
  if tg_op = 'INSERT' and new.neue_tour_id is not null then
    update tour_zusaetze set kennzeichen_slot = 'hin'
     where tour_id = new.neue_tour_id and kennzeichen_slot = 'rueck';
  elsif tg_op = 'UPDATE' and old.rueckgaengig_am is null and new.rueckgaengig_am is not null and new.tour_id is not null then
    -- … und nach „Rückgängig" in Tour 1 wieder Rück (am Text erkennbar).
    select * into v_t1 from touren where id = new.tour_id;
    if found and nullif(btrim(coalesce(v_t1.kennzeichen[2], '')), '') is not null then
      update tour_zusaetze set kennzeichen_slot = 'rueck'
       where tour_id = new.tour_id and kennzeichen_slot = 'hin'
         and public.kz_norm(kennzeichen) = public.kz_norm(v_t1.kennzeichen[2])
         and public.kz_norm(kennzeichen) is distinct from public.kz_norm(v_t1.kennzeichen[1]);
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists zusatz_slot_aufteilung on public.tour_aufteilungen;
create trigger zusatz_slot_aufteilung
  after insert or update of rueckgaengig_am on public.tour_aufteilungen
  for each row execute function public.zusatz_slot_bei_aufteilung();

notify pgrst, 'reload schema';
