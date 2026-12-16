-- ============================================================
-- 130: Leerfahrt reaktivieren — neue Tour mit Bezug zur Leerfahrt
-- ============================================================
-- Eine als Leerfahrt markierte Tour (114/120) wird zu einem neuen Datum
-- erneut gefahren. Die Leerfahrt bleibt UNVERÄNDERT stehen (Nachweis,
-- ggf. abgerechnet); es entsteht eine neue Tour.
--
-- Muster wie beim Tour-Split (106):
--   * touren.reaktiviert_von_id — Verweis der neuen Tour auf die Leerfahrt
--     (wie aufgeteilt_von_id).
--   * tour_reaktivierungen — Nachweis (nur Admin lesbar, wie
--     tour_aufteilungen): Tour-Nummern, wer/wann, Grund, Rücknahme.
--     Die Leerfahrt selbst bekommt KEINE neue Spalte und wird nicht
--     geändert; ihr Hinweis „Reaktiviert als …" kommt aus dieser Tabelle.
--   * tour_leerfahrt_reaktivieren() — legt die neue Tour atomar an
--     (Stammdaten des Auftrags übernehmen, Ergebnis der Fahrt nicht).
--   * tour_reaktivierung_zuruecknehmen() — nur solange die neue Tour
--     unberührt ist (kein Formular, keine Zusätze, keine Rechnung …).
--   * tour_reaktivierung_kette() — ganze Kette T-1 → T-2 → T-3.
--   * Änderungsprotokoll beider Touren: Quelle 'reaktivierung'
--     (Prüfregel wird ERWEITERT, vorhandene Werte bleiben erlaubt).
--
-- Tour-ID der neuen Tour: bestehende Vergabe (Trigger assign_tour_id).
-- Auftraggeber-/Fahrer-Sicht: Leerfahrt-Bezug ist nur für Admins lesbar;
-- die Kundensicht (touren_kundensicht_rows) liefert die neue Spalte nicht.
--
-- Bestehende Touren, Zusätze, Protokolle, Rechnungen und E-Rechnungen
-- werden NICHT verändert. Idempotent.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Verweis + Nachweis
-- ------------------------------------------------------------
alter table public.touren
  add column if not exists reaktiviert_von_id uuid references public.touren(id) on delete set null;
comment on column public.touren.reaktiviert_von_id is
  'Bei einer reaktivierten Leerfahrt (neue Tour): die Leerfahrt, die erneut gefahren wird (Migration 130).';
create index if not exists idx_touren_reaktiviert_von on public.touren(reaktiviert_von_id) where reaktiviert_von_id is not null;

create table if not exists public.tour_reaktivierungen (
  id                    uuid primary key default gen_random_uuid(),
  leerfahrt_id          uuid references public.touren(id) on delete set null,
  neue_tour_id          uuid references public.touren(id) on delete set null,
  leerfahrt_nr          text,
  neue_tour_nr          text,
  leerfahrt_datum       date,
  grund                 text,           -- Leerfahrt-Grund als Text (wie in der internen Info)
  reaktiviert_am        timestamptz not null default now(),
  reaktiviert_von       uuid,
  reaktiviert_von_name  text,
  rueckgaengig_am       timestamptz,
  rueckgaengig_von      uuid,
  rueckgaengig_von_name text
);
create index if not exists idx_tour_reakt_leerfahrt on public.tour_reaktivierungen(leerfahrt_id);
create index if not exists idx_tour_reakt_neu on public.tour_reaktivierungen(neue_tour_id);

alter table public.tour_reaktivierungen enable row level security;
drop policy if exists tour_reakt_admin_read on public.tour_reaktivierungen;
create policy tour_reakt_admin_read on public.tour_reaktivierungen for select using (public.is_admin());
drop policy if exists tour_reakt_test_read on public.tour_reaktivierungen;
create policy tour_reakt_test_read on public.tour_reaktivierungen for select using (public.is_test());
-- Geschrieben wird ausschließlich von den Funktionen unten.
revoke all on public.tour_reaktivierungen from authenticated;
grant select on public.tour_reaktivierungen to authenticated;

-- Änderungsprotokoll: Quelle 'reaktivierung' ERGÄNZEN (Liste aus der
-- bestehenden Prüfregel + vorhandenen Werten, nie überschreiben).
do $$
declare
  v_def text;
  v_liste text;
begin
  if to_regclass('public.tour_aenderungen') is null then return; end if;
  select pg_get_constraintdef(c.oid) into v_def
    from pg_constraint c
   where c.conname = 'tour_aenderungen_quelle_check' and c.conrelid = 'public.tour_aenderungen'::regclass;
  if v_def is null then return; end if;
  if v_def like '%''reaktivierung''%' then return; end if;   -- schon erweitert
  select string_agg(quote_literal(w), ', ' order by w) into v_liste
    from (
      select (regexp_matches(v_def, '''([^'']+)''', 'g'))[1] as w
      union
      select distinct quelle from public.tour_aenderungen where quelle is not null
      union
      select 'reaktivierung'
    ) x;
  alter table public.tour_aenderungen drop constraint tour_aenderungen_quelle_check;
  execute format('alter table public.tour_aenderungen add constraint tour_aenderungen_quelle_check check (quelle in (%s))', v_liste);
end $$;

-- ------------------------------------------------------------
-- 2. Reaktivieren
-- ------------------------------------------------------------
-- p_optionen:
--   startdatum, enddatum   Pflicht (YYYY-MM-DD), Ende ≥ Start
--   zeit_start, zeit_ziel, zeit_rueckfuehrung   optional (fehlt der Schlüssel: wie Leerfahrt)
--   fahrer_id              optional (fehlt der Schlüssel: wie Leerfahrt; '' = kein Fahrer)
--   verguetung             optional (Zahl ≥ 0 oder null)
--   info_zeile             Pflicht: Zeile für die interne Info der neuen Tour (einzeilig)
--   grund                  optional: Leerfahrt-Grund als Text (für den Nachweis)
--   trotzdem               true = auch wenn die Leerfahrt schon reaktiviert wurde
create or replace function public.tour_leerfahrt_reaktivieren(p_tour_id uuid, p_optionen jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_t       public.touren%rowtype;
  v_o       jsonb := coalesce(p_optionen, '{}'::jsonb);
  v_start   date;
  v_ende    date;
  v_verg    numeric;
  v_zeile   text := nullif(btrim(coalesce(v_o ->> 'info_zeile', '')), '');
  v_neu_id  uuid := gen_random_uuid();
  v_neu_nr  text;
  v_bisher  text;
  v_reakt   uuid;
  v_wer     text := public.app_user_name(auth.uid());
  v_datum   text := to_char(now() at time zone 'Europe/Berlin', 'DD.MM.YYYY');
begin
  if not public.is_admin() or public.is_test() then
    raise exception 'NUR_ADMIN: Nur ein Admin darf eine Leerfahrt reaktivieren.' using errcode = '42501';
  end if;
  select * into v_t from public.touren where id = p_tour_id for update;
  if not found then raise exception 'Tour nicht gefunden.'; end if;
  if not exists (select 1 from public.tour_leerfahrt where tour_id = p_tour_id) then
    raise exception 'KEINE_LEERFAHRT: Nur Touren mit Leerfahrt-Markierung können reaktiviert werden.' using errcode = '23514';
  end if;
  select string_agg(coalesce(r.neue_tour_nr, '—'), ', ' order by r.reaktiviert_am) into v_bisher
    from public.tour_reaktivierungen r
   where r.leerfahrt_id = p_tour_id and r.rueckgaengig_am is null;
  if v_bisher is not null and not coalesce((v_o ->> 'trotzdem')::boolean, false) then
    raise exception 'BEREITS_REAKTIVIERT: Bereits reaktiviert als % — trotzdem eine weitere Tour anlegen?', v_bisher using errcode = '23514';
  end if;
  begin
    v_start := nullif(v_o ->> 'startdatum', '')::date;
    v_ende  := nullif(v_o ->> 'enddatum', '')::date;
  exception when others then
    raise exception 'DATUM_UNGUELTIG: Start- oder Enddatum ist ungültig.' using errcode = '23514';
  end;
  if v_start is null or v_ende is null then
    raise exception 'DATUM_FEHLT: Bitte neues Start- und Enddatum angeben.' using errcode = '23514';
  end if;
  if v_ende < v_start then
    raise exception 'DATUM_UNGUELTIG: Das Enddatum liegt vor dem Startdatum.' using errcode = '23514';
  end if;
  if v_o ? 'verguetung' and jsonb_typeof(v_o -> 'verguetung') <> 'null' then
    v_verg := (v_o ->> 'verguetung')::numeric;
    if v_verg < 0 then raise exception 'PREIS_UNGUELTIG: Der Preis darf nicht negativ sein.' using errcode = '23514'; end if;
  end if;
  if v_zeile is null or position(E'\n' in v_zeile) > 0 then
    raise exception 'ZEILE_UNGUELTIG: Eintrag für die interne Info fehlt.' using errcode = '23514';
  end if;

  -- ---- Neue Tour: nur Stammdaten des Auftrags (Positivliste) ----
  insert into public.touren (
    id, start_stadt, ziel_stadt, rueckfuehrung_stadt,
    adresse_start, adresse_ziel, adresse_rueckfuehrung,
    strasse_start, strasse_ziel, strasse_rueckfuehrung, plz_start, plz_ziel, plz_rueckfuehrung,
    kontakt_start, kontakt_ziel, kontakt_rueckfuehrung, kontakt_id,
    km_hin, km_rueck, km_gesamt, aba_gesamt_km_berechnen,
    kundenname, auftraggeber_id, niederlassung_id, tourenart,
    sondervereinbarung, ist_sondervereinbarung, kennzeichen, fin, fin_rueck,
    fahrzeugmodell, fahrzeugmodell_rueck, ist_e_fahrzeug, info, app_notiz,
    protokoll_art, schriftliches_protokoll_id, vorgefuellte_daten,
    zeit_start, zeit_ziel, zeit_rueckfuehrung,
    fahrer_id, startdatum, enddatum, verguetung,
    status, bestaetigt, erstellt_von, erstellt_von_rolle, reaktiviert_von_id
  ) values (
    v_neu_id, v_t.start_stadt, v_t.ziel_stadt, v_t.rueckfuehrung_stadt,
    v_t.adresse_start, v_t.adresse_ziel, v_t.adresse_rueckfuehrung,
    v_t.strasse_start, v_t.strasse_ziel, v_t.strasse_rueckfuehrung, v_t.plz_start, v_t.plz_ziel, v_t.plz_rueckfuehrung,
    v_t.kontakt_start, v_t.kontakt_ziel, v_t.kontakt_rueckfuehrung, v_t.kontakt_id,
    v_t.km_hin, v_t.km_rueck, v_t.km_gesamt, coalesce(v_t.aba_gesamt_km_berechnen, false),
    v_t.kundenname, v_t.auftraggeber_id, v_t.niederlassung_id, v_t.tourenart,
    v_t.sondervereinbarung, coalesce(v_t.ist_sondervereinbarung, false), coalesce(v_t.kennzeichen, '{}'), v_t.fin, v_t.fin_rueck,
    v_t.fahrzeugmodell, v_t.fahrzeugmodell_rueck, coalesce(v_t.ist_e_fahrzeug, false), v_t.info, v_t.app_notiz,
    v_t.protokoll_art, v_t.schriftliches_protokoll_id, v_t.vorgefuellte_daten,
    case when v_o ? 'zeit_start' then nullif(btrim(v_o ->> 'zeit_start'), '') else v_t.zeit_start end,
    case when v_o ? 'zeit_ziel' then nullif(btrim(v_o ->> 'zeit_ziel'), '') else v_t.zeit_ziel end,
    case when v_o ? 'zeit_rueckfuehrung' then nullif(btrim(v_o ->> 'zeit_rueckfuehrung'), '') else v_t.zeit_rueckfuehrung end,
    case when v_o ? 'fahrer_id' then nullif(v_o ->> 'fahrer_id', '')::uuid else v_t.fahrer_id end,
    v_start, v_ende, v_verg,
    'geplant', true, auth.uid(), 'admin', v_t.id
  );
  select tour_id into v_neu_nr from public.touren where id = v_neu_id;

  -- Ansprechpartner der Stationen und Protokoll-Vorgaben (welches Formular)
  insert into public.tour_ansprechpartner (tour_id, station, name, telefon, email, sortierung)
  select v_neu_id, a.station, a.name, a.telefon, a.email, a.sortierung
    from public.tour_ansprechpartner a where a.tour_id = p_tour_id;
  insert into public.tour_protokoll_zuweisungen (tour_id, template_id, vorgefuellte_daten, sort_order)
  select v_neu_id, z.template_id, z.vorgefuellte_daten, z.sort_order
    from public.tour_protokoll_zuweisungen z where z.tour_id = p_tour_id;

  -- Interne Info (nur Admin): nicht kopieren, nur der Hinweis auf die Leerfahrt
  insert into public.touren_admin_info (tour_id, interne_info) values (v_neu_id, v_zeile)
  on conflict (tour_id) do nothing;

  insert into public.tour_reaktivierungen
    (leerfahrt_id, neue_tour_id, leerfahrt_nr, neue_tour_nr, leerfahrt_datum, grund, reaktiviert_von, reaktiviert_von_name)
  values
    (p_tour_id, v_neu_id, v_t.tour_id, v_neu_nr, coalesce(v_t.startdatum, v_t.enddatum),
     nullif(btrim(coalesce(v_o ->> 'grund', '')), ''), auth.uid(), v_wer)
  returning id into v_reakt;

  insert into public.tour_aenderungen (tour_id, geaendert_von, feld, wert_alt, wert_neu, quelle, gesehen_am, gesehen_von)
  values
    (p_tour_id, auth.uid(), 'reaktivierung', null,
     format('Leerfahrt reaktiviert am %s — neue Tour %s (%s)', v_datum, coalesce(v_neu_nr, '—'), to_char(v_start, 'DD.MM.YYYY')),
     'reaktivierung', now(), auth.uid()),
    (v_neu_id, auth.uid(), 'reaktivierung', null,
     format('Angelegt am %s als Reaktivierung der Leerfahrt %s', v_datum, coalesce(v_t.tour_id, '—')),
     'reaktivierung', now(), auth.uid());

  return jsonb_build_object('ok', true, 'reaktivierung_id', v_reakt,
    'leerfahrt_id', p_tour_id, 'leerfahrt_nr', v_t.tour_id, 'neue_tour_id', v_neu_id, 'neue_tour_nr', v_neu_nr);
end;
$$;
revoke all on function public.tour_leerfahrt_reaktivieren(uuid, jsonb) from public;
grant execute on function public.tour_leerfahrt_reaktivieren(uuid, jsonb) to authenticated;

-- ------------------------------------------------------------
-- 3. Zurücknehmen (nur solange die neue Tour unberührt ist)
-- ------------------------------------------------------------
-- Liefert NULL, wenn zurückgenommen werden darf, sonst den Grund.
create or replace function public.tour_reaktivierung_sperrgrund(p_reaktivierung_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_r  public.tour_reaktivierungen%rowtype;
  v_t  public.touren%rowtype;
  v_l  text[] := '{}';
begin
  if not public.is_admin() then return 'Nur für Admins.'; end if;
  select * into v_r from public.tour_reaktivierungen where id = p_reaktivierung_id;
  if not found then return 'Reaktivierung nicht gefunden.'; end if;
  if v_r.rueckgaengig_am is not null then return 'Bereits zurückgenommen.'; end if;
  if v_r.neue_tour_id is null then return 'Die neue Tour gibt es nicht mehr.'; end if;
  select * into v_t from public.touren where id = v_r.neue_tour_id;
  if not found then return 'Die neue Tour gibt es nicht mehr.'; end if;
  if v_t.eingang_id is not null or v_t.eingang_id_bc is not null then v_l := v_l || 'ein Formular ist verknüpft'::text; end if;
  if exists (select 1 from public.ausgefuellte_formulare f where f.daten ->> '_tour_id' = v_t.id::text) then v_l := v_l || 'es gibt ein Formular/einen Entwurf zur Tour'::text; end if;
  if exists (select 1 from public.tour_zusaetze z where z.tour_id = v_t.id) then v_l := v_l || 'Zusätze sind erfasst'::text; end if;
  if exists (select 1 from public.tour_dokumente d where d.tour_id = v_t.id) then v_l := v_l || 'Dokumente sind hochgeladen'::text; end if;
  if exists (select 1 from public.rechnungspositionen p where p.tour_id = v_t.id) then v_l := v_l || 'die Tour steht auf einer Rechnung'::text; end if;
  if exists (select 1 from public.gutschriftspositionen p where p.tour_id = v_t.id) then v_l := v_l || 'die Tour steht auf einer Gutschrift'::text; end if;
  if to_regclass('public.abrechnung_zuordnungen') is not null
     and exists (select 1 from public.abrechnung_zuordnungen a where a.tour_id = v_t.id) then v_l := v_l || 'die Tour ist als berechnet markiert'::text; end if;
  if to_regclass('public.tour_belege_versand') is not null
     and exists (select 1 from public.tour_belege_versand b where b.tour_id = v_t.id) then v_l := v_l || 'Belege wurden versendet'::text; end if;
  if exists (select 1 from public.tour_leerfahrt l where l.tour_id = v_t.id) then v_l := v_l || 'die Tour ist selbst als Leerfahrt markiert'::text; end if;
  if exists (select 1 from public.tour_reaktivierungen r where r.leerfahrt_id = v_t.id and r.rueckgaengig_am is null) then v_l := v_l || 'die Tour wurde selbst reaktiviert'::text; end if;
  if exists (select 1 from public.tour_aufteilungen a where (a.tour_id = v_t.id or a.neue_tour_id = v_t.id) and a.rueckgaengig_am is null) then v_l := v_l || 'die Tour wurde aufgeteilt'::text; end if;
  if v_t.auftrag_versendet_am is not null then v_l := v_l || 'der Auftrag wurde an den Fahrer gesendet'::text; end if;
  if array_length(v_l, 1) is null then return null; end if;
  return format('Zurücknehmen nicht möglich: %s.', array_to_string(v_l, ', '));
end;
$$;
revoke all on function public.tour_reaktivierung_sperrgrund(uuid) from public;
grant execute on function public.tour_reaktivierung_sperrgrund(uuid) to authenticated;

create or replace function public.tour_reaktivierung_zuruecknehmen(p_reaktivierung_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r      public.tour_reaktivierungen%rowtype;
  v_grund  text;
  v_wer    text := public.app_user_name(auth.uid());
begin
  if not public.is_admin() or public.is_test() then
    raise exception 'NUR_ADMIN: Nur ein Admin darf eine Reaktivierung zurücknehmen.' using errcode = '42501';
  end if;
  select * into v_r from public.tour_reaktivierungen where id = p_reaktivierung_id for update;
  if not found then raise exception 'Reaktivierung nicht gefunden.'; end if;
  perform 1 from public.touren where id = v_r.neue_tour_id for update;
  v_grund := public.tour_reaktivierung_sperrgrund(p_reaktivierung_id);
  if v_grund is not null then
    raise exception 'GESPERRT: %', v_grund using errcode = '23514';
  end if;
  delete from public.touren where id = v_r.neue_tour_id;
  update public.tour_reaktivierungen
     set rueckgaengig_am = now(), rueckgaengig_von = auth.uid(), rueckgaengig_von_name = v_wer
   where id = p_reaktivierung_id;
  if v_r.leerfahrt_id is not null then
    insert into public.tour_aenderungen (tour_id, geaendert_von, feld, wert_alt, wert_neu, quelle, gesehen_am, gesehen_von)
    values (v_r.leerfahrt_id, auth.uid(), 'reaktivierung', v_r.neue_tour_nr,
            format('Reaktivierung zurückgenommen — Tour %s gelöscht', coalesce(v_r.neue_tour_nr, '—')),
            'reaktivierung', now(), auth.uid());
  end if;
  return jsonb_build_object('ok', true, 'leerfahrt_id', v_r.leerfahrt_id, 'geloeschte_tour_nr', v_r.neue_tour_nr);
end;
$$;
revoke all on function public.tour_reaktivierung_zuruecknehmen(uuid) from public;
grant execute on function public.tour_reaktivierung_zuruecknehmen(uuid) to authenticated;

-- ------------------------------------------------------------
-- 4. Kette (T-1 Leerfahrt → T-2 Leerfahrt → T-3), nur Admin
-- ------------------------------------------------------------
-- Vom Anfang der Kette (älteste Leerfahrt) alle Reaktivierungen abwärts.
-- tiefe 0 = Anfang; vorgaenger_id = Leerfahrt, aus der die Tour entstand.
create or replace function public.tour_reaktivierung_kette(p_tour_id uuid)
returns table (tour_id uuid, tour_nr text, startdatum date, enddatum date, ist_leerfahrt boolean,
               vorgaenger_id uuid, reaktivierung_id uuid, tiefe int)
language sql
stable
security definer
set search_path = public
as $$
  with recursive hoch as (
    select t.id, t.reaktiviert_von_id, 0 as n from public.touren t where t.id = p_tour_id and public.is_admin()
    union all
    select t.id, t.reaktiviert_von_id, h.n + 1 from public.touren t join hoch h on t.id = h.reaktiviert_von_id where h.n < 50
  ),
  anfang as (select id from hoch order by n desc limit 1),
  runter as (
    select a.id, null::uuid as vorg, null::uuid as rid, 0 as tiefe from anfang a
    union all
    select r.neue_tour_id, r.leerfahrt_id, r.id, d.tiefe + 1
      from public.tour_reaktivierungen r join runter d on r.leerfahrt_id = d.id
     where r.rueckgaengig_am is null and r.neue_tour_id is not null and d.tiefe < 50
  )
  select t.id, t.tour_id, t.startdatum, t.enddatum,
         exists (select 1 from public.tour_leerfahrt l where l.tour_id = t.id), d.vorg, d.rid, d.tiefe
    from runter d join public.touren t on t.id = d.id
   order by d.tiefe, t.startdatum nulls last, t.tour_id;
$$;
revoke all on function public.tour_reaktivierung_kette(uuid) from public;
grant execute on function public.tour_reaktivierung_kette(uuid) to authenticated;

notify pgrst, 'reload schema';
