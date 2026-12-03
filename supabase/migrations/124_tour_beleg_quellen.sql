-- ============================================================
-- Maja-Logistik Business-Portal — 124: Belege je Tour (gesammelt senden)
-- ------------------------------------------------------------
-- Bei ABA/ABC kommen die Belege oft je Fahrzeug in einer eigenen Mail.
-- Damit „Belege senden" alle Belege der Tour in EINER Mail verschicken
-- kann (aus dem Zusätze-Dialog, dem Tour-Detail oder Eingänge), merkt
-- sich die App, welche Mail-Anhänge zur Tour gehören:
--
--   tour_beleg_quellen   je Beleg eine Zeile (Postfach, Nachricht, Anhang,
--                        Herkunft, Kennzeichen-Platz hin/rueck). Die Datei
--                        selbst bleibt in der Mail (keine Kopie).
--                        quelle = <messageId>/<attachmentId> wie in
--                        tour_belege_versand.quellen („schon versendet").
--   tour_belege_vermerk  „Belege noch nicht versendet" (Später senden).
--                        Ein Versand der Tour (tour_belege_versand) löscht
--                        den Vermerk serverseitig.
--
-- Nur Admins (Test-Konto lesend). Idempotent. Keine bestehenden Daten
-- werden verändert.
-- ============================================================

create table if not exists public.tour_beleg_quellen (
  id                   uuid primary key default gen_random_uuid(),
  tour_id              uuid not null references public.touren(id) on delete cascade,
  quelle               text not null,
  mailbox              text not null,
  message_id           text not null,
  attachment_id        text not null,
  internet_message_id  text,
  name                 text not null,
  content_type         text not null,
  groesse              bigint not null default 0,
  mail_datum           timestamptz,
  absender             text,
  betreff              text,
  slot                 text check (slot in ('hin', 'rueck')),
  erfasst_am           timestamptz not null default now(),
  erfasst_von          uuid,
  unique (tour_id, quelle)
);
create index if not exists idx_tour_beleg_quellen_tour on public.tour_beleg_quellen(tour_id);
comment on table public.tour_beleg_quellen is
  'Belege (Mail-Anhänge) je Tour für „Belege senden" (nur Admin). quelle = <messageId>/<attachmentId> der ersten Erfassung.';

create table if not exists public.tour_belege_vermerk (
  tour_id     uuid primary key references public.touren(id) on delete cascade,
  gesetzt_am  timestamptz not null default now(),
  gesetzt_von uuid,
  hinweis     text
);
comment on table public.tour_belege_vermerk is
  '„Belege noch nicht versendet" (Später senden). Wird beim Versand der Belege der Tour automatisch entfernt.';

create or replace function public.tour_beleg_quellen_wer()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.erfasst_von := auth.uid();
    new.erfasst_am := now();
  else
    -- Herkunft und Schlüssel bleiben; änderbar sind Kennzeichen-Platz und
    -- die (nach Verschieben der Mail) neu ermittelte Nachricht/Anhang.
    new.tour_id := old.tour_id; new.quelle := old.quelle; new.erfasst_von := old.erfasst_von; new.erfasst_am := old.erfasst_am;
  end if;
  return new;
end;
$$;
drop trigger if exists tour_beleg_quellen_wer on public.tour_beleg_quellen;
create trigger tour_beleg_quellen_wer
  before insert or update on public.tour_beleg_quellen
  for each row execute function public.tour_beleg_quellen_wer();

create or replace function public.tour_belege_vermerk_wer()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.gesetzt_von := auth.uid();
  new.gesetzt_am := now();
  return new;
end;
$$;
drop trigger if exists tour_belege_vermerk_wer on public.tour_belege_vermerk;
create trigger tour_belege_vermerk_wer
  before insert or update on public.tour_belege_vermerk
  for each row execute function public.tour_belege_vermerk_wer();

-- Versand der Belege → Vermerk weg (auch wenn der Client es vergisst).
create or replace function public.tour_belege_versand_vermerk_weg()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from tour_belege_vermerk where tour_id = new.tour_id;
  return new;
end;
$$;
do $$ begin
  if to_regclass('public.tour_belege_versand') is not null then
    drop trigger if exists tour_belege_versand_vermerk_weg on public.tour_belege_versand;
    create trigger tour_belege_versand_vermerk_weg
      after insert on public.tour_belege_versand
      for each row execute function public.tour_belege_versand_vermerk_weg();
  else
    raise notice 'tour_belege_versand fehlt (Migration 122) — Vermerk wird erst nach 122 automatisch entfernt.';
  end if;
end $$;

alter table public.tour_beleg_quellen enable row level security;
alter table public.tour_belege_vermerk enable row level security;

drop policy if exists tbq_lesen on public.tour_beleg_quellen;
create policy tbq_lesen on public.tour_beleg_quellen for select using (public.is_admin() or public.is_test());
drop policy if exists tbq_schreiben on public.tour_beleg_quellen;
create policy tbq_schreiben on public.tour_beleg_quellen for all
  using (public.is_admin() and not public.is_test()) with check (public.is_admin() and not public.is_test());

drop policy if exists tbvm_lesen on public.tour_belege_vermerk;
create policy tbvm_lesen on public.tour_belege_vermerk for select using (public.is_admin() or public.is_test());
drop policy if exists tbvm_schreiben on public.tour_belege_vermerk;
create policy tbvm_schreiben on public.tour_belege_vermerk for all
  using (public.is_admin() and not public.is_test()) with check (public.is_admin() and not public.is_test());

grant select, insert, update, delete on public.tour_beleg_quellen to authenticated;
grant select, insert, update, delete on public.tour_belege_vermerk to authenticated;

notify pgrst, 'reload schema';
