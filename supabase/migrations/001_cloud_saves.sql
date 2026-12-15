-- Beyond The 22 Yards: Cloud Career Saves & Row Level Security
-- Run this in your Supabase SQL Editor before enabling Google OAuth cloud saves.

-- 1. Lightweight career metadata table
create table if not exists public.careers (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  manager_name text not null,
  franchise_id text,
  franchise_name text,
  current_season int not null default 2027,
  phase text not null default 'onboarding',
  storage_path text not null,
  save_hmac text not null,
  revision int not null default 1,
  updated_at timestamptz not null default now()
);

create index if not exists careers_user_id_updated_idx
  on public.careers(user_id, updated_at desc);

alter table public.careers enable row level security;

drop policy if exists "Users can only access own careers" on public.careers;
create policy "Users can only access own careers"
  on public.careers
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 2. Private Storage bucket for gzipped worldState snapshots
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'career-saves',
  'career-saves',
  false,
  15728640, -- 15 MB compressed max
  array['application/gzip', 'application/octet-stream']
)
on conflict (id) do update
set public = false,
    file_size_limit = 15728640;

drop policy if exists "Users manage own save files" on storage.objects;
create policy "Users manage own save files"
  on storage.objects
  for all
  to authenticated
  using (
    bucket_id = 'career-saves'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'career-saves'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
