-- ============================================================
-- Maja-Logistik Business-Portal — 126: Vermerk „ohne Anlagen erstellt"
-- ------------------------------------------------------------
-- Ist beim Auftraggeber „Anlagen in die Rechnungsdatei einbetten" aktiv,
-- darf eine Rechnung nur mit Anlagen ODER nach ausdrücklicher Bestätigung
-- „Ohne Anlagen erstellen" entstehen. Diese Bestätigung wird hier
-- festgehalten (Grund + was gefehlt hat), damit die Rechnung sichtbar
-- zeigt: „Anlagen: keine — Grund: …".
--
-- Unveränderlich (wie rechnung_anlagen), wer/wann setzt der Server.
-- Nur Admin schreibt, Admin/Test-Konto lesen. Rein additiv, idempotent.
-- ============================================================

create table if not exists public.rechnung_anlagen_verzicht (
  id           uuid primary key default gen_random_uuid(),
  rechnung_id  uuid not null references public.rechnungen(id) on delete cascade,
  grund        text not null check (length(btrim(grund)) > 0),
  ausgelassen  jsonb not null default '[]'::jsonb,
  erzeugt_am   timestamptz not null default now(),
  erzeugt_von  uuid
);
create index if not exists idx_rechnung_anlagen_verzicht_rechnung on public.rechnung_anlagen_verzicht(rechnung_id, erzeugt_am desc);
comment on table public.rechnung_anlagen_verzicht is
  'Bestätigung „Ohne Anlagen erstellen" bei Auftraggeber-Option einbetten: Grund + ausgelassene Dokumente (unveränderlich).';

create or replace function public.rechnung_anlagen_verzicht_stempel()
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
  if tg_op = 'DELETE' and not exists (select 1 from rechnungen r where r.id = old.rechnung_id) then
    return old;
  end if;
  raise exception 'Vermerke „ohne Anlagen" sind unveränderlich.' using errcode = 'P0001';
end;
$$;
drop trigger if exists rechnung_anlagen_verzicht_stempel on public.rechnung_anlagen_verzicht;
create trigger rechnung_anlagen_verzicht_stempel
  before insert or update or delete on public.rechnung_anlagen_verzicht
  for each row execute function public.rechnung_anlagen_verzicht_stempel();

alter table public.rechnung_anlagen_verzicht enable row level security;
drop policy if exists rav_lesen on public.rechnung_anlagen_verzicht;
create policy rav_lesen on public.rechnung_anlagen_verzicht
  for select using (public.is_admin() or public.is_test());
drop policy if exists rav_eintragen on public.rechnung_anlagen_verzicht;
create policy rav_eintragen on public.rechnung_anlagen_verzicht
  for insert with check (public.is_admin() and not public.is_test());
grant select, insert on public.rechnung_anlagen_verzicht to authenticated;

notify pgrst, 'reload schema';
