-- ============================================================
-- Maja-Logistik Business-Portal — 129: Touren und Zusätze manuell als
-- berechnet markieren (Zuordnung zu einer Rechnung)
-- ------------------------------------------------------------
-- Manchmal steht eine Tour/Auslage als MANUELLE Position auf einer
-- Rechnung (ohne tour_id/zusatz_id). Diese Zuordnung hält das fest.
--
-- * Eigene Tabelle statt Änderung an rechnungspositionen: die Sperr-
--   Trigger der E-Rechnung (116) greifen nicht, am Beleg (Positionen,
--   Beträge, PDF, Archiv) ändert sich nichts. Setzen/Entfernen ist auch
--   bei gesperrten E-Rechnungen möglich.
-- * rechnung_id leer = extern berechnet (Rechnung aus einem anderen
--   System) — dann ist extern_nummer Pflicht.
-- * Nur Admin schreibt; Admin/Test-Konto lesen; Fahrer/Auftraggeber nichts.
-- * Protokoll (wer/wann/welche Rechnung) per Trigger.
-- * abrechnung_belege: EINE Sicht über echte Positionen UND Zuordnungen;
--   gilt = Rechnung nicht storniert (bzw. extern). Funktionen
--   tour_ist_berechnet / zusatz_ist_berechnet und die bisherigen SQL-
--   Stellen (Tour-Split-Sperre 106, Niederlassungs-Sperre 118,
--   zusatz_abgerechnet/Kennzeichen-Vorschau 121) nutzen sie.
-- * Rechnung storniert → Zuordnung gilt nicht mehr (wie Positionen);
--   Rechnung gelöscht (nur Entwurf) → Zuordnung wird mitgelöscht.
--
-- Idempotent, rein additiv. Keine bestehenden Daten werden geändert.
-- ============================================================

create table if not exists public.abrechnung_zuordnungen (
  id                    uuid primary key default gen_random_uuid(),
  tour_id               uuid references public.touren(id) on delete cascade,
  zusatz_id             uuid references public.tour_zusaetze(id) on delete cascade,
  rechnung_id           uuid references public.rechnungen(id) on delete cascade,
  rechnungsposition_id  uuid references public.rechnungspositionen(id) on delete set null,
  extern_nummer         text,
  notiz                 text,
  erstellt_am           timestamptz not null default now(),
  erstellt_von          uuid,
  erstellt_von_name     text,
  constraint abrechnung_zuordnungen_ziel check ((tour_id is null) <> (zusatz_id is null)),
  constraint abrechnung_zuordnungen_beleg check (rechnung_id is not null or length(btrim(coalesce(extern_nummer, ''))) > 0)
);
create unique index if not exists uq_az_tour_rechnung on public.abrechnung_zuordnungen (tour_id, rechnung_id)
  where tour_id is not null and rechnung_id is not null;
create unique index if not exists uq_az_zusatz_rechnung on public.abrechnung_zuordnungen (zusatz_id, rechnung_id)
  where zusatz_id is not null and rechnung_id is not null;
create index if not exists idx_az_tour on public.abrechnung_zuordnungen (tour_id) where tour_id is not null;
create index if not exists idx_az_zusatz on public.abrechnung_zuordnungen (zusatz_id) where zusatz_id is not null;
create index if not exists idx_az_rechnung on public.abrechnung_zuordnungen (rechnung_id) where rechnung_id is not null;
comment on table public.abrechnung_zuordnungen is
  'Manuelle Zuordnung Tour/Zusatz → Rechnung (z.B. manuelle Position) oder extern berechnet. Ändert keinen Beleg.';

create table if not exists public.abrechnung_zuordnungen_protokoll (
  id             uuid primary key default gen_random_uuid(),
  zuordnung_id   uuid,
  tour_id        uuid,
  zusatz_id      uuid,
  aktion         text not null check (aktion in ('gesetzt', 'entfernt')),
  rechnung_id    uuid,
  rechnungsnummer text,
  extern_nummer  text,
  notiz          text,
  grund          text,
  wer            uuid,
  wer_name       text,
  wann           timestamptz not null default now()
);
create index if not exists idx_azp_tour on public.abrechnung_zuordnungen_protokoll (tour_id, wann desc);
create index if not exists idx_azp_zusatz on public.abrechnung_zuordnungen_protokoll (zusatz_id, wann desc);

-- Wer/wann; Position gehört zur Rechnung; Protokoll.
create or replace function public.abrechnung_zuordnungen_stempel()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.erstellt_am := now();
    new.erstellt_von := auth.uid();
    new.erstellt_von_name := public.app_user_name(auth.uid());
    if new.rechnungsposition_id is not null and not exists (
         select 1 from rechnungspositionen p where p.id = new.rechnungsposition_id and p.rechnung_id = new.rechnung_id) then
      raise exception 'ZUORDNUNG_POSITION_FREMD: Die Position gehört nicht zu dieser Rechnung.' using errcode = '23514';
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' then
    -- Nur die Position darf (durch Löschen einer Entwurfs-Position) leer werden.
    if (new.tour_id, new.zusatz_id, new.rechnung_id, new.extern_nummer, new.notiz, new.erstellt_am, new.erstellt_von)
       is distinct from (old.tour_id, old.zusatz_id, old.rechnung_id, old.extern_nummer, old.notiz, old.erstellt_am, old.erstellt_von)
       or (new.rechnungsposition_id is not null and new.rechnungsposition_id is distinct from old.rechnungsposition_id) then
      raise exception 'Zuordnungen sind unveränderlich — entfernen und neu setzen.' using errcode = '42501';
    end if;
    return new;
  end if;
  return old;
end;
$$;
drop trigger if exists abrechnung_zuordnungen_stempel on public.abrechnung_zuordnungen;
create trigger abrechnung_zuordnungen_stempel
  before insert or update on public.abrechnung_zuordnungen
  for each row execute function public.abrechnung_zuordnungen_stempel();

create or replace function public.abrechnung_zuordnungen_protokollieren()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  z      public.abrechnung_zuordnungen%rowtype;
  v_nr   text;
  v_tour uuid;
  v_grund text;
begin
  if tg_op = 'INSERT' then z := new; else z := old; end if;
  select r.rechnungsnummer into v_nr from rechnungen r where r.id = z.rechnung_id;
  if z.rechnung_id is not null and v_nr is null and tg_op = 'DELETE'
     and not exists (select 1 from rechnungen r where r.id = z.rechnung_id) then
    v_grund := 'Rechnung gelöscht';
  end if;
  v_tour := coalesce(z.tour_id, (select tz.tour_id from tour_zusaetze tz where tz.id = z.zusatz_id));
  insert into abrechnung_zuordnungen_protokoll (zuordnung_id, tour_id, zusatz_id, aktion, rechnung_id, rechnungsnummer, extern_nummer, notiz, grund, wer, wer_name)
  values (z.id, v_tour, z.zusatz_id, case when tg_op = 'INSERT' then 'gesetzt' else 'entfernt' end,
          z.rechnung_id, coalesce(v_nr, case when z.rechnung_id is not null then 'Entwurf' end), z.extern_nummer, z.notiz, v_grund,
          auth.uid(), public.app_user_name(auth.uid()));
  return null;
end;
$$;
drop trigger if exists abrechnung_zuordnungen_protokollieren on public.abrechnung_zuordnungen;
create trigger abrechnung_zuordnungen_protokollieren
  after insert or delete on public.abrechnung_zuordnungen
  for each row execute function public.abrechnung_zuordnungen_protokollieren();

alter table public.abrechnung_zuordnungen enable row level security;
alter table public.abrechnung_zuordnungen_protokoll enable row level security;
drop policy if exists az_lesen on public.abrechnung_zuordnungen;
create policy az_lesen on public.abrechnung_zuordnungen for select using (public.is_admin() or public.is_test());
drop policy if exists az_eintragen on public.abrechnung_zuordnungen;
create policy az_eintragen on public.abrechnung_zuordnungen for insert with check (public.is_admin() and not public.is_test());
drop policy if exists az_entfernen on public.abrechnung_zuordnungen;
create policy az_entfernen on public.abrechnung_zuordnungen for delete using (public.is_admin() and not public.is_test());
drop policy if exists azp_lesen on public.abrechnung_zuordnungen_protokoll;
create policy azp_lesen on public.abrechnung_zuordnungen_protokoll for select using (public.is_admin() or public.is_test());
grant select, insert, delete on public.abrechnung_zuordnungen to authenticated;
revoke update on public.abrechnung_zuordnungen from authenticated;
grant select on public.abrechnung_zuordnungen_protokoll to authenticated;
revoke insert, update, delete on public.abrechnung_zuordnungen_protokoll from authenticated;

-- ------------------------------------------------------------
-- Zentrale Sicht: echte Positionen UND manuelle Zuordnungen.
-- security_invoker: es gelten die Rechte der Abfragenden (RLS).
-- gilt = Rechnung nicht storniert (extern: immer).
-- ------------------------------------------------------------
create or replace view public.abrechnung_belege with (security_invoker = true) as
  select 'position'::text as quelle, rp.id as quelle_id, rp.tour_id, rp.zusatz_id,
         r.id as rechnung_id, r.rechnungsnummer, r.status, r.ist_auslagen_rechnung, r.datum,
         r.auftraggeber_id, r.niederlassung_id, null::text as extern_nummer, null::uuid as rechnungsposition_id,
         (r.status <> 'storniert' and r.storniert_am is null) as gilt
    from public.rechnungspositionen rp
    join public.rechnungen r on r.id = rp.rechnung_id
   where rp.tour_id is not null or rp.zusatz_id is not null
  union all
  select case when z.rechnung_id is null then 'extern' else 'manuell' end, z.id, z.tour_id, z.zusatz_id,
         r.id, coalesce(r.rechnungsnummer, z.extern_nummer), r.status, coalesce(r.ist_auslagen_rechnung, false),
         coalesce(r.datum, z.erstellt_am::date), r.auftraggeber_id, r.niederlassung_id, z.extern_nummer, z.rechnungsposition_id,
         (z.rechnung_id is null or (r.status <> 'storniert' and r.storniert_am is null))
    from public.abrechnung_zuordnungen z
    left join public.rechnungen r on r.id = z.rechnung_id;
comment on view public.abrechnung_belege is
  'Ist berechnet? Echte Rechnungspositionen (tour_id/zusatz_id) + manuelle Zuordnungen (Migration 129). gilt = nicht storniert.';
grant select on public.abrechnung_belege to authenticated;

create or replace function public.tour_ist_berechnet(p_tour_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from abrechnung_belege b where b.tour_id = p_tour_id and b.gilt);
$$;
create or replace function public.zusatz_ist_berechnet(p_zusatz_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from abrechnung_belege b where b.zusatz_id = p_zusatz_id and b.gilt);
$$;
-- Nur intern (andere Funktionen); die Oberfläche liest die Sicht mit RLS.
revoke all on function public.tour_ist_berechnet(uuid) from public;
revoke all on function public.zusatz_ist_berechnet(uuid) from public;
revoke all on function public.tour_ist_berechnet(uuid) from authenticated;
revoke all on function public.zusatz_ist_berechnet(uuid) from authenticated;

-- ------------------------------------------------------------
-- Bisherige SQL-Stellen berücksichtigen jetzt auch Zuordnungen
-- (Funktionstexte unverändert aus 106/118/121, nur die Abfrage ergänzt).
-- ------------------------------------------------------------
create or replace function public.tour_aufteilung_sperrgrund(p_tour_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_nr  text;
begin
  select coalesce(r.rechnungsnummer, 'ohne Nummer (Entwurf)') into v_nr
    from public.rechnungspositionen rp join public.rechnungen r on r.id = rp.rechnung_id
   where rp.tour_id = p_tour_id limit 1;
  if v_nr is not null then
    return format('Diese Tour ist auf Rechnung %s. Bitte zuerst aus der Rechnung entfernen.', v_nr);
  end if;
  -- Manuell als berechnet markiert (Migration 129, nicht stornierte Rechnung oder extern)
  select coalesce(b.rechnungsnummer, 'ohne Nummer (Entwurf)') into v_nr
    from public.abrechnung_belege b
   where b.tour_id = p_tour_id and b.quelle <> 'position' and b.gilt limit 1;
  if v_nr is not null then
    return format('Diese Tour ist manuell als berechnet markiert (%s). Bitte zuerst die Zuordnung entfernen.', v_nr);
  end if;
  -- Gutschrift (Fahrer-Abrechnung): Honorar/Barauslagen würden sonst
  -- nicht mehr zur Gutschrift passen.
  select g.gutschrift_nr into v_nr
    from public.gutschriftspositionen gp join public.gutschriften g on g.id = gp.gutschrift_id
   where gp.tour_id = p_tour_id limit 1;
  if v_nr is not null then
    return format('Diese Tour ist auf Gutschrift %s. Bitte zuerst aus der Gutschrift entfernen.', v_nr);
  end if;
  return null;
end;
$$;

create or replace function public.niederlassung_pruefen()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_n   record;
  v_neu boolean;
begin
  -- Storno/Teilgutschrift: Niederlassung der Originalrechnung übernehmen.
  -- (verschachtelt: rechnung_id/art gibt es nur in gutschriften)
  if tg_table_name = 'gutschriften' and tg_op = 'INSERT' and new.niederlassung_id is null then
    if new.rechnung_id is not null and new.art in ('storno', 'teilgutschrift') then
      select r.niederlassung_id into new.niederlassung_id from rechnungen r where r.id = new.rechnung_id;
    end if;
  end if;

  if new.niederlassung_id is not null then
    select n.auftraggeber_id, n.aktiv into v_n from auftraggeber_niederlassungen n where n.id = new.niederlassung_id;
    if new.auftraggeber_id is distinct from v_n.auftraggeber_id then
      raise exception 'NIEDERLASSUNG_FREMD: Die Niederlassung gehört nicht zu diesem Auftraggeber.'
        using errcode = '23514';
    end if;
    v_neu := tg_op = 'INSERT' or new.niederlassung_id is distinct from old.niederlassung_id;
    -- Inaktive Niederlassungen nicht neu zuweisen (Gutschriften übernehmen
    -- die Niederlassung ihrer Rechnung — dort keine Sperre).
    if v_neu and not v_n.aktiv and tg_table_name <> 'gutschriften' then
      raise exception 'NIEDERLASSUNG_INAKTIV: Diese Niederlassung ist inaktiv und kann nicht mehr zugewiesen werden.'
        using errcode = '23514';
    end if;
  end if;

  -- Touren auf einer erstellten Rechnung: Niederlassung bleibt.
  if tg_table_name = 'touren' and tg_op = 'UPDATE'
     and new.niederlassung_id is distinct from old.niederlassung_id
     and exists (select 1 from abrechnung_belege b
                  where b.tour_id = new.id and b.status in ('offen', 'bezahlt')) then
    raise exception 'NIEDERLASSUNG_ABGERECHNET: Die Tour steht auf einer erstellten Rechnung — die Niederlassung ist nicht mehr änderbar.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace function public.zusatz_abgerechnet(p_zusatz_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from rechnungspositionen rp join rechnungen r on r.id = rp.rechnung_id
     where rp.zusatz_id = p_zusatz_id and r.status <> 'entwurf' and r.storniert_am is null)
  -- Manuelle Zuordnung (Migration 129) gilt auch bei einem Entwurf als Ziel
  or exists (select 1 from abrechnung_belege b where b.zusatz_id = p_zusatz_id and b.quelle <> 'position' and b.gilt);
$$;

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
    from abrechnung_belege b join rechnungen r on r.id = b.rechnung_id
   where b.tour_id = p_tour_id and r.belege_pdf_url is not null;
  return jsonb_build_object(
    'anpassen', v_n,
    'abgerechnet', v_ab,
    'ohne_slot', (select count(*) from tour_zusaetze where tour_id = p_tour_id and kennzeichen_slot is null),
    'rechnungen_mit_belege_pdf', coalesce(to_jsonb(v_belege), '[]'::jsonb));
end;
$$;

-- Auftraggeber-Bearbeitungssperre (079) und Kundensicht-Kennzeichen „abgerechnet" (118):
-- der Auftraggeber sieht nur, DASS die Tour berechnet ist — keine Zuordnungsdetails.
create or replace function public.tour_ist_abgerechnet(p_tour_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.rechnungspositionen rp where rp.tour_id = p_tour_id
  ) or exists (
    select 1 from public.gutschriftspositionen gp where gp.tour_id = p_tour_id
  ) or exists (
    -- Migration 129: manuell als berechnet markiert (Rechnung nicht storniert bzw. extern)
    select 1 from public.abrechnung_belege b where b.tour_id = p_tour_id and b.quelle <> 'position' and b.gilt
  );
$$;

create or replace function public.touren_kundensicht_rows()
returns table (
  id                   uuid,
  tour_id              text,
  start_stadt          text,
  ziel_stadt           text,
  rueckfuehrung_stadt  text,
  kundenname           text,
  auftraggeber_id      uuid,
  startdatum           date,
  enddatum             date,
  tourenart            text,
  kennzeichen          text[],
  ist_e_fahrzeug       boolean,
  fin                  text,
  fin_rueck            text,
  fahrzeugmodell       text,
  fahrzeugmodell_rueck text,
  zeit_start           text,
  zeit_ziel            text,
  zeit_rueckfuehrung   text,
  km_hin               integer,
  km_rueck             integer,
  km_gesamt            integer,
  adresse_start        text,
  adresse_ziel         text,
  adresse_rueckfuehrung text,
  strasse_start        text,
  plz_start            text,
  strasse_ziel         text,
  plz_ziel             text,
  strasse_rueckfuehrung text,
  plz_rueckfuehrung    text,
  kontakt_start        jsonb,
  kontakt_ziel         jsonb,
  kontakt_rueckfuehrung jsonb,
  protokoll_art        text,
  info                 text,
  auf_eis              boolean,
  auf_eis_notiz        text,
  auf_eis_seit         timestamptz,
  bestaetigt           boolean,
  erstellt_von         uuid,
  created_at           timestamptz,
  abgelehnt            boolean,
  ablehnungsgrund      text,
  abgelehnt_am         timestamptz,
  ablehnung_bestaetigt_am timestamptz,
  eingang_id           uuid,
  eingang_id_bc        uuid,
  abgerechnet          boolean,
  niederlassung_id     uuid
)
language sql
stable
security definer
set search_path = public
as $$
  select
    t.id, t.tour_id,
    t.start_stadt, t.ziel_stadt, t.rueckfuehrung_stadt,
    t.kundenname, t.auftraggeber_id,
    t.startdatum, t.enddatum, t.tourenart,
    t.kennzeichen, t.ist_e_fahrzeug, t.fin, t.fin_rueck,
    t.fahrzeugmodell, t.fahrzeugmodell_rueck,
    t.zeit_start, t.zeit_ziel, t.zeit_rueckfuehrung,
    t.km_hin, t.km_rueck, t.km_gesamt,
    t.adresse_start, t.adresse_ziel, t.adresse_rueckfuehrung,
    t.strasse_start, t.plz_start,
    t.strasse_ziel, t.plz_ziel,
    t.strasse_rueckfuehrung, t.plz_rueckfuehrung,
    t.kontakt_start, t.kontakt_ziel, t.kontakt_rueckfuehrung,
    t.protokoll_art, t.info,
    t.auf_eis, t.auf_eis_notiz, t.auf_eis_seit,
    t.bestaetigt, t.erstellt_von, t.created_at,
    t.abgelehnt, t.ablehnungsgrund, t.abgelehnt_am, t.ablehnung_bestaetigt_am,
    t.eingang_id, t.eingang_id_bc,
    (exists (select 1 from public.rechnungspositionen rp where rp.tour_id = t.id)
     or exists (select 1 from public.gutschriftspositionen gp where gp.tour_id = t.id)
     -- Migration 129: manuell als berechnet markiert (nur der Status, keine Details)
     or exists (select 1 from public.abrechnung_belege b where b.tour_id = t.id and b.quelle <> 'position' and b.gilt))
      as abgerechnet,
    t.niederlassung_id
  from public.touren t
  where t.auftraggeber_id is not null
    and t.auftraggeber_id = public.current_auftraggeber_id()
    and (t.bestaetigt = true or t.erstellt_von = auth.uid())
    and (
      t.abgelehnt = false
      or (
        t.ablehnung_bestaetigt_am is null
        and coalesce(t.abgelehnt_am, now()) > now() - interval '14 days'
      )
    );
$$;

notify pgrst, 'reload schema';
