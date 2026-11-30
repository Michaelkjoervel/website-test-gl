-- =============================================================================
-- Transskribering — tabel til gemte transskriberinger
-- -----------------------------------------------------------------------------
-- Kør ÉN gang i Supabase: Dashboard → SQL Editor → New query → indsæt filen → Run.
-- Kan køres igen uden skade. Rører ikke visualiseringens tabeller.
--
-- Kun teksten gemmes — lydfilerne forlader aldrig brugerens computer (ud over
-- turen til OpenAI). Hver bruger kan KUN se og ændre sine egne transskriberinger.
-- =============================================================================

create table if not exists public.transskriberinger (
  id                 uuid primary key default gen_random_uuid(),
  created_by         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title              text not null,
  original_filename  text not null,
  file_size          bigint not null default 0,
  duration_seconds   real,
  language           text not null default 'da',
  transcription_mode text not null default 'cleaned' check (transcription_mode in ('verbatim', 'cleaned')),
  timestamp_mode     text not null default 'none' check (timestamp_mode in ('none', 'paragraph', 'interval')),
  status             text not null default 'processing' check (status in ('processing', 'completed', 'failed')),
  progress_percent   int not null default 0,
  current_step       text not null default '',
  current_chunk      int not null default 0,
  total_chunks       int not null default 0,
  error_message      text,
  raw_text           text not null default '',
  edited_text        text not null default '',
  segments           jsonb not null default '[]'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  completed_at       timestamptz
);

create index if not exists transskriberinger_owner_created
  on public.transskriberinger (created_by, created_at desc);

alter table public.transskriberinger enable row level security;

drop policy if exists "egne transskriberinger: læs" on public.transskriberinger;
drop policy if exists "egne transskriberinger: opret" on public.transskriberinger;
drop policy if exists "egne transskriberinger: ret" on public.transskriberinger;
drop policy if exists "egne transskriberinger: slet" on public.transskriberinger;
create policy "egne transskriberinger: læs" on public.transskriberinger
  for select to authenticated using (created_by = auth.uid());
create policy "egne transskriberinger: opret" on public.transskriberinger
  for insert to authenticated with check (created_by = auth.uid());
create policy "egne transskriberinger: ret" on public.transskriberinger
  for update to authenticated using (created_by = auth.uid()) with check (created_by = auth.uid());
create policy "egne transskriberinger: slet" on public.transskriberinger
  for delete to authenticated using (created_by = auth.uid());

create or replace function public.transskriberinger_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists transskriberinger_touch on public.transskriberinger;
create trigger transskriberinger_touch before update on public.transskriberinger
  for each row execute function public.transskriberinger_touch();
