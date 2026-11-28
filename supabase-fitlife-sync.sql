-- FitLife AI cloud sync table
-- Run once in Supabase SQL Editor. RLS restricts every row to its owner.
create table if not exists public.fitlife_user_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.fitlife_user_data enable row level security;
drop policy if exists "Users can read their FitLife data" on public.fitlife_user_data;
drop policy if exists "Users can insert their FitLife data" on public.fitlife_user_data;
drop policy if exists "Users can update their FitLife data" on public.fitlife_user_data;
create policy "Users can read their FitLife data"
  on public.fitlife_user_data for select to authenticated
  using (auth.uid() = user_id);
create policy "Users can insert their FitLife data"
  on public.fitlife_user_data for insert to authenticated
  with check (auth.uid() = user_id);
create policy "Users can update their FitLife data"
  on public.fitlife_user_data for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update on public.fitlife_user_data to authenticated;
