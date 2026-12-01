-- ============================================================
-- Maja-Logistik Business-Portal — 122: Belege-Versand je Tour
-- ------------------------------------------------------------
-- „Belege senden" aus dem Dialog „Zusätze hinzufügen": je Versand eine
-- Zeile (Verlauf, nie überschrieben) — damit sichtbar ist, was schon
-- raus ist, und erneutes Senden mit Hinweis möglich bleibt.
--   quellen   — Kennung der Belege (Mail-Anhang: <messageId>/<attachmentId>);
--               daran erkennt der Dialog „noch nicht versendet"
--   pdf_pfad  — das gesendete Belege-PDF (OneDrive)
--
-- Nur Admins (und das Test-Konto lesend). Bewusst NICHT in tour_dokumente:
-- die sind auch für Auftraggeber und Fahrer der Tour lesbar.
-- Idempotent. Keine bestehenden Daten werden verändert.
-- ============================================================

create table if not exists public.tour_belege_versand (
  id                uuid primary key default gen_random_uuid(),
  tour_id           uuid not null references public.touren(id) on delete cascade,
  gesendet_am       timestamptz not null default now(),
  gesendet_von      uuid,
  gesendet_von_name text,
  an                text[] not null,
  cc                text[] not null default '{}',
  betreff           text not null,
  pdf_pfad          text,
  anzahl_belege     integer not null default 0,
  quellen           text[] not null default '{}',
  kennzeichen       text[] not null default '{}'
);
create index if not exists idx_tour_belege_versand_tour on public.tour_belege_versand(tour_id, gesendet_am desc);

comment on table public.tour_belege_versand is
  'Verlauf „Belege senden" je Tour (nur Admin). quellen = <messageId>/<attachmentId> der versendeten Belege.';

alter table public.tour_belege_versand enable row level security;
drop policy if exists tbv_lesen on public.tour_belege_versand;
create policy tbv_lesen on public.tour_belege_versand
  for select using (public.is_admin() or public.is_test());
drop policy if exists tbv_eintragen on public.tour_belege_versand;
create policy tbv_eintragen on public.tour_belege_versand
  for insert with check (public.is_admin() and not public.is_test());
grant select, insert on public.tour_belege_versand to authenticated;

-- Wer: serverseitig gesetzt, nicht vom Client.
create or replace function public.tour_belege_versand_wer()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.gesendet_von := auth.uid();
  new.gesendet_am := now();
  select coalesce(nullif(btrim(concat_ws(' ', u.vorname, u.nachname)), ''), u.email) into new.gesendet_von_name
    from app_users u where u.id = auth.uid();
  return new;
end;
$$;
drop trigger if exists tour_belege_versand_wer on public.tour_belege_versand;
create trigger tour_belege_versand_wer
  before insert on public.tour_belege_versand
  for each row execute function public.tour_belege_versand_wer();

notify pgrst, 'reload schema';
