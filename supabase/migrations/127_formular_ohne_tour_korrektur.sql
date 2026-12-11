-- ============================================================
-- Maja-Logistik Business-Portal — 127: Formular „ohne Tour erledigt"
-- und nachträgliche Korrektur von Adressen / Kundenname
-- ------------------------------------------------------------
-- Teil 1 — ohne Tour erledigt
--   formular_ohne_tour            Markierung je Formular (eigene Tabelle,
--                                 keine Schein-Tour; Fahrer/Auftraggeber
--                                 sehen sie nicht — RLS nur Admin/Test)
--   formular_ohne_tour_protokoll  wer/wann/Notiz: erledigt | entfernt |
--                                 verknuepft (Markierung beim Verknüpfen
--                                 automatisch entfernt — Trigger an touren)
--   RPCs formular_ohne_tour_setzen(ids[], notiz) / _entfernen(id)
--   Markieren setzt gesehen_am (verschwindet aus dem Eingänge-Zähler).
--
-- Teil 2 — Korrektur abgeschickter Formulare
--   formular_feld_korrigierbar(schema, feld)  Serverseitige Regel: nur
--     Felder vom Typ text/address; NIE Unterschrift, Fotos, Schadens-
--     diagramm, Stempel, Kennzeichen, FIN, km, Datum/Uhrzeit — auch wenn
--     im Template „korrigierbar" gesetzt ist. Ohne Angabe: Adressfelder
--     und Kundenname = ja, sonst nein.
--   formular_korrekturen   je Korrektur eine unveränderliche Version
--     (Feld, alt, neu, Grund, Einverständnis, wer, wann)
--   ausgefuellte_formulare.daten_original  der Stand VOR der ersten
--     Korrektur — wird einmal gesetzt und ist danach unveränderlich
--   RPC formular_korrigieren(...)  nur Admin (nicht Test), nur
--     abgeschickte Formulare, nur korrigierbare Felder.
--
-- Idempotent, rein additiv. Bestehende Formulare/Templates unverändert.
-- ============================================================

-- ------------------------------------------------------------ Teil 1
create table if not exists public.formular_ohne_tour (
  formular_id     uuid primary key references public.ausgefuellte_formulare(id) on delete cascade,
  notiz           text,
  gesetzt_am      timestamptz not null default now(),
  gesetzt_von     uuid,
  gesetzt_von_name text
);
comment on table public.formular_ohne_tour is
  'Formular gehört zu keiner Tour (Test, Sonderfall) — „ohne Tour erledigt". Beim Verknüpfen automatisch entfernt.';

create table if not exists public.formular_ohne_tour_protokoll (
  id           uuid primary key default gen_random_uuid(),
  formular_id  uuid not null references public.ausgefuellte_formulare(id) on delete cascade,
  aktion       text not null check (aktion in ('erledigt', 'entfernt', 'verknuepft')),
  notiz        text,
  tour_id      uuid,
  wer          uuid,
  wer_name     text,
  wann         timestamptz not null default now()
);
create index if not exists idx_fotp_formular on public.formular_ohne_tour_protokoll(formular_id, wann desc);

create or replace function public.app_user_name(p_uid uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select nullif(btrim(coalesce(vorname, '') || ' ' || coalesce(nachname, '')), '') from public.app_users where id = p_uid;
$$;

create or replace function public.formular_ohne_tour_setzen(p_ids uuid[], p_notiz text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer := 0;
  v_id uuid;
  v_notiz text := nullif(btrim(coalesce(p_notiz, '')), '');
begin
  if not public.is_admin() or public.is_test() then
    raise exception 'Nur Admins dürfen Formulare ohne Tour erledigen.' using errcode = '42501';
  end if;
  foreach v_id in array coalesce(p_ids, '{}'::uuid[]) loop
    -- nur eingereichte, (noch) nicht verknüpfte, nicht schon markierte Formulare
    if exists (select 1 from public.ausgefuellte_formulare where id = v_id and status = 'submitted')
       and not exists (select 1 from public.touren where eingang_id = v_id or eingang_id_bc = v_id)
       and not exists (select 1 from public.formular_ohne_tour where formular_id = v_id) then
      insert into public.formular_ohne_tour (formular_id, notiz, gesetzt_von, gesetzt_von_name)
      values (v_id, left(v_notiz, 500), auth.uid(), public.app_user_name(auth.uid()));
      insert into public.formular_ohne_tour_protokoll (formular_id, aktion, notiz, wer, wer_name)
      values (v_id, 'erledigt', left(v_notiz, 500), auth.uid(), public.app_user_name(auth.uid()));
      update public.ausgefuellte_formulare set gesehen_am = coalesce(gesehen_am, now()) where id = v_id;
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end;
$$;

create or replace function public.formular_ohne_tour_entfernen(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() or public.is_test() then
    raise exception 'Nur Admins dürfen die Markierung entfernen.' using errcode = '42501';
  end if;
  delete from public.formular_ohne_tour where formular_id = p_id;
  if not found then return false; end if;
  insert into public.formular_ohne_tour_protokoll (formular_id, aktion, wer, wer_name)
  values (p_id, 'entfernt', auth.uid(), public.app_user_name(auth.uid()));
  return true;
end;
$$;

-- Später doch verknüpft → Markierung automatisch weg (mit Protokoll).
create or replace function public.touren_ohne_tour_aufheben()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  with weg as (
    delete from public.formular_ohne_tour
     where formular_id in (new.eingang_id, new.eingang_id_bc)
    returning formular_id
  )
  insert into public.formular_ohne_tour_protokoll (formular_id, aktion, tour_id, wer, wer_name)
  select formular_id, 'verknuepft', new.id, auth.uid(), public.app_user_name(auth.uid()) from weg;
  return null;
end;
$$;
drop trigger if exists touren_ohne_tour_aufheben on public.touren;
create trigger touren_ohne_tour_aufheben
  after insert or update of eingang_id, eingang_id_bc on public.touren
  for each row when (new.eingang_id is not null or new.eingang_id_bc is not null)
  execute function public.touren_ohne_tour_aufheben();

alter table public.formular_ohne_tour enable row level security;
alter table public.formular_ohne_tour_protokoll enable row level security;
drop policy if exists fot_lesen on public.formular_ohne_tour;
create policy fot_lesen on public.formular_ohne_tour for select using (public.is_admin() or public.is_test());
drop policy if exists fotp_lesen on public.formular_ohne_tour_protokoll;
create policy fotp_lesen on public.formular_ohne_tour_protokoll for select using (public.is_admin() or public.is_test());
-- Schreiben nur über die RPCs / den Trigger (security definer).
revoke insert, update, delete on public.formular_ohne_tour, public.formular_ohne_tour_protokoll from authenticated;
grant select on public.formular_ohne_tour, public.formular_ohne_tour_protokoll to authenticated;
revoke all on function public.formular_ohne_tour_setzen(uuid[], text) from public;
revoke all on function public.formular_ohne_tour_entfernen(uuid) from public;
grant execute on function public.formular_ohne_tour_setzen(uuid[], text) to authenticated;
grant execute on function public.formular_ohne_tour_entfernen(uuid) to authenticated;

-- ------------------------------------------------------------ Teil 2
create or replace function public.formular_feld_korrigierbar(p_schema jsonb, p_feld text)
returns boolean
language plpgsql
immutable
set search_path = public
as $$
declare
  f jsonb;
  v_typ text;
  v_txt text;
begin
  select x into f
    from jsonb_array_elements(coalesce(p_schema->'sections', '[]'::jsonb)) s,
         jsonb_array_elements(coalesce(s->'fields', '[]'::jsonb)) x
   where x->>'id' = p_feld
   limit 1;
  if f is null then return false; end if;
  v_typ := f->>'type';
  -- Nur Text und Adresse. Unterschrift (inkl. „verweigert"), Fotos,
  -- Schadensdiagramm, Stempel, Datum, Zahlen, Checklisten: nie.
  if v_typ is null or v_typ not in ('text', 'address') then return false; end if;
  v_txt := lower(coalesce(f->>'id', '') || ' ' || coalesce(f->>'label', ''));
  -- Gesperrte Angaben nach Name — auch wenn „korrigierbar" gesetzt ist.
  if v_txt ~ '(kennzeichen|fahrgestell|kilometer|km-stand|kmstand|tacho|datum|uhrzeit|zeit|unterschrift|signatur)'
     or v_txt ~ '(^|[^a-zäöüß])(fin|vin|km)([^a-zäöüß]|$)' then
    return false;
  end if;
  if f ? 'korrigierbar' and jsonb_typeof(f->'korrigierbar') = 'boolean' then
    return (f->>'korrigierbar')::boolean;
  end if;
  if v_typ = 'address' then return true; end if;
  return v_txt ~ '(kunde|adresse|anschrift|abholort|zielort|strasse|straße|plz)';
end;
$$;
grant execute on function public.formular_feld_korrigierbar(jsonb, text) to authenticated;

alter table public.ausgefuellte_formulare add column if not exists daten_original jsonb;
comment on column public.ausgefuellte_formulare.daten_original is
  'Formularwerte vor der ersten nachträglichen Korrektur (Migration 127) — unveränderlich, NULL = nie korrigiert.';

create table if not exists public.formular_korrekturen (
  id                     uuid primary key default gen_random_uuid(),
  formular_id            uuid not null references public.ausgefuellte_formulare(id) on delete cascade,
  version                integer not null check (version >= 1),
  aenderungen            jsonb not null,
  felder                 text[] not null,
  grund                  text not null check (length(btrim(grund)) > 0),
  einverstaendnis_von    text not null check (length(btrim(einverstaendnis_von)) > 0),
  einverstaendnis_datum  date not null,
  rueckgaengig_von       integer,
  erzeugt_am             timestamptz not null default now(),
  erzeugt_von            uuid,
  erzeugt_von_name       text,
  unique (formular_id, version)
);
create index if not exists idx_fk_formular on public.formular_korrekturen(formular_id, version desc);
comment on table public.formular_korrekturen is
  'Nachträgliche Korrekturen (Adressen, Kundenname) je Formular: aenderungen = [{feld, label, alt, neu}] — unveränderlich.';

create or replace function public.formular_korrekturen_stempel()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(current_setting('app.formular_korrektur', true), '') <> 'an' then
      raise exception 'Korrekturen nur über formular_korrigieren().' using errcode = '42501';
    end if;
    new.erzeugt_am := now();
    new.erzeugt_von := auth.uid();
    return new;
  end if;
  if tg_op = 'DELETE' and not exists (select 1 from ausgefuellte_formulare a where a.id = old.formular_id) then
    return old;
  end if;
  raise exception 'Korrekturen sind unveränderlich (Rückgängig = neue Korrektur).' using errcode = 'P0001';
end;
$$;
drop trigger if exists formular_korrekturen_stempel on public.formular_korrekturen;
create trigger formular_korrekturen_stempel
  before insert or update or delete on public.formular_korrekturen
  for each row execute function public.formular_korrekturen_stempel();

-- Original: einmal gesetzt (nur durch formular_korrigieren), danach fest.
create or replace function public.af_daten_original_schuetzen()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.daten_original is distinct from old.daten_original then
    if old.daten_original is not null then
      raise exception 'Das Original eines korrigierten Formulars ist unveränderlich.' using errcode = '42501';
    end if;
    if coalesce(current_setting('app.formular_korrektur', true), '') <> 'an' then
      raise exception 'daten_original wird nur von formular_korrigieren() gesetzt.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists af_daten_original_schuetzen on public.ausgefuellte_formulare;
create trigger af_daten_original_schuetzen
  before update of daten_original on public.ausgefuellte_formulare
  for each row execute function public.af_daten_original_schuetzen();

create or replace function public.formular_korrigieren(
  p_formular_id uuid,
  p_werte jsonb,
  p_grund text,
  p_einverstaendnis_von text,
  p_einverstaendnis_datum date,
  p_rueckgaengig_von integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_af public.ausgefuellte_formulare%rowtype;
  v_schema jsonb;
  v_key text;
  v_neu jsonb;
  v_alt jsonb;
  v_label text;
  v_aend jsonb := '[]'::jsonb;
  v_felder text[] := '{}';
  v_patch jsonb := '{}'::jsonb;
  v_version integer;
  k text;
begin
  if not public.is_admin() or public.is_test() then
    raise exception 'Nur Admins dürfen Formulare korrigieren.' using errcode = '42501';
  end if;
  if p_werte is null or jsonb_typeof(p_werte) <> 'object' then raise exception 'Ungültige Korrektur.'; end if;
  if length(btrim(coalesce(p_grund, ''))) = 0 then raise exception 'KORREKTUR_GRUND_FEHLT: Grund angeben.'; end if;
  if length(btrim(coalesce(p_einverstaendnis_von, ''))) = 0 then raise exception 'KORREKTUR_EINVERSTAENDNIS_FEHLT: Einverständnis von wem?'; end if;
  if p_einverstaendnis_datum is null or p_einverstaendnis_datum > current_date then
    raise exception 'KORREKTUR_DATUM: Datum des Einverständnisses fehlt oder liegt in der Zukunft.';
  end if;

  select * into v_af from public.ausgefuellte_formulare where id = p_formular_id for update;
  if not found then raise exception 'Formular nicht gefunden.'; end if;
  if v_af.status <> 'submitted' then raise exception 'KORREKTUR_NUR_ABGESCHICKT: Nur abgeschickte Formulare sind korrigierbar.'; end if;
  select schema into v_schema from public.formular_templates where id = v_af.template_id;

  for v_key, v_neu in select * from jsonb_each(p_werte) loop
    if not public.formular_feld_korrigierbar(v_schema, v_key) then
      raise exception 'FELD_NICHT_KORRIGIERBAR: %', v_key using errcode = '42501';
    end if;
    -- Wertform prüfen: Text = Zeichenkette, Adresse = {strasse, plz, stadt}
    if jsonb_typeof(v_neu) = 'object' then
      for k in select jsonb_object_keys(v_neu) loop
        if k not in ('strasse', 'plz', 'stadt') or jsonb_typeof(v_neu->k) not in ('string', 'null') then
          raise exception 'KORREKTUR_WERT: Adresse % ungültig.', v_key;
        end if;
      end loop;
    elsif jsonb_typeof(v_neu) not in ('string', 'null') then
      raise exception 'KORREKTUR_WERT: % muss Text sein.', v_key;
    end if;
    if length(v_neu::text) > 600 then raise exception 'KORREKTUR_WERT: % zu lang.', v_key; end if;
    v_alt := v_af.daten->v_key;
    if v_alt is not distinct from v_neu then continue; end if;
    select x->>'label' into v_label
      from jsonb_array_elements(coalesce(v_schema->'sections', '[]'::jsonb)) s, jsonb_array_elements(coalesce(s->'fields', '[]'::jsonb)) x
     where x->>'id' = v_key limit 1;
    v_aend := v_aend || jsonb_build_array(jsonb_build_object('feld', v_key, 'label', coalesce(v_label, v_key), 'alt', v_alt, 'neu', v_neu));
    v_felder := v_felder || v_key;
    v_patch := v_patch || jsonb_build_object(v_key, v_neu);
  end loop;
  if jsonb_array_length(v_aend) = 0 then raise exception 'KORREKTUR_KEINE_AENDERUNG: Keine Angabe geändert.'; end if;

  select coalesce(max(version), 0) + 1 into v_version from public.formular_korrekturen where formular_id = v_af.id;
  perform set_config('app.formular_korrektur', 'an', true);
  insert into public.formular_korrekturen (formular_id, version, aenderungen, felder, grund, einverstaendnis_von, einverstaendnis_datum, rueckgaengig_von, erzeugt_von_name)
  values (v_af.id, v_version, v_aend, v_felder, left(btrim(p_grund), 1000), left(btrim(p_einverstaendnis_von), 500), p_einverstaendnis_datum, p_rueckgaengig_von,
          public.app_user_name(auth.uid()));
  update public.ausgefuellte_formulare
     set daten_original = coalesce(daten_original, v_af.daten),
         daten = coalesce(daten, '{}'::jsonb) || v_patch,
         daten_vorgang = 'admin_korrektur',
         daten_app_modus = 'admin',
         daten_client_stand = now()
   where id = v_af.id;
  perform set_config('app.formular_korrektur', '', true);
  return jsonb_build_object('version', v_version, 'aenderungen', v_aend);
end;
$$;
revoke all on function public.formular_korrigieren(uuid, jsonb, text, text, date, integer) from public;
grant execute on function public.formular_korrigieren(uuid, jsonb, text, text, date, integer) to authenticated;

alter table public.formular_korrekturen enable row level security;
drop policy if exists fk_lesen on public.formular_korrekturen;
create policy fk_lesen on public.formular_korrekturen for select using (public.is_admin() or public.is_test());
revoke insert, update, delete on public.formular_korrekturen from authenticated;
grant select on public.formular_korrekturen to authenticated;

-- Tour-Änderungsprotokoll: Quelle „formular_korrektur" (Übernahme einer
-- Formular-Korrektur in die verknüpfte Tour — nur mit Haken).
-- Die Liste wird NICHT neu vorgegeben, sondern ERWEITERT: alle bisher
-- erlaubten Werte (aus der bestehenden Prüfregel, z.B. 112/114/120/121)
-- und alle bereits vorhandenen Werte bleiben erlaubt. Gibt es keine
-- Prüfregel, wird keine angelegt (dann ist ohnehin alles erlaubt).
do $$
declare
  v_def text;
  v_liste text;
begin
  if to_regclass('public.tour_aenderungen') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tour_aenderungen' and column_name = 'quelle') then
    return;
  end if;
  select pg_get_constraintdef(c.oid) into v_def
    from pg_constraint c
   where c.conname = 'tour_aenderungen_quelle_check' and c.conrelid = 'public.tour_aenderungen'::regclass;
  if v_def is null then return; end if;
  if v_def like '%''formular_korrektur''%' then return; end if;   -- schon erweitert
  select string_agg(quote_literal(w), ', ' order by w) into v_liste
    from (
      select (regexp_matches(v_def, '''([^'']+)''', 'g'))[1] as w
      union
      select distinct quelle from public.tour_aenderungen where quelle is not null
      union
      select 'formular_korrektur'
    ) x;
  alter table public.tour_aenderungen drop constraint tour_aenderungen_quelle_check;
  execute format('alter table public.tour_aenderungen add constraint tour_aenderungen_quelle_check check (quelle in (%s))', v_liste);
end $$;

notify pgrst, 'reload schema';
