-- Book AR — Supabase setup, made to live in a shared Supabase project next to other apps.
-- Everything it creates is prefixed: tables/function "bookar_", storage bucket "book-ar".
-- It doesn't change any existing table, user or setting.
-- Run it in the Supabase dashboard: SQL Editor → New query → paste → Run. Safe to run again.

-- ---------- who may use the admin ----------
create table if not exists public.bookar_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.bookar_admins enable row level security;
-- (no policies: nobody can read or change this table through the API)

create or replace function public.bookar_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.bookar_admins where user_id = auth.uid());
$$;

-- ---------- pages (image targets) and their media ----------
create table if not exists public.bookar_targets (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  image_path text not null,
  width integer not null,
  height integer not null,
  image_updated_at timestamptz not null default now(),
  media_path text,
  media_type text check (media_type in ('audio', 'video')),
  media_name text,
  options jsonb not null default '{"loop": true, "restartOnFound": false, "fit": "cover"}',
  created_at timestamptz not null default now()
);
alter table public.bookar_targets enable row level security;

drop policy if exists "bookar_targets readable by everyone" on public.bookar_targets;
create policy "bookar_targets readable by everyone" on public.bookar_targets
  for select to anon, authenticated using (true);

drop policy if exists "bookar_targets writable by admins" on public.bookar_targets;
create policy "bookar_targets writable by admins" on public.bookar_targets
  for all to authenticated using (public.bookar_is_admin()) with check (public.bookar_is_admin());

-- ---------- the published tracker (.mind file) ----------
create table if not exists public.bookar_app_state (
  id integer primary key default 1 check (id = 1),
  mind_path text,
  target_order uuid[] not null default '{}',
  compiled_at timestamptz
);
insert into public.bookar_app_state (id) values (1) on conflict (id) do nothing;
alter table public.bookar_app_state enable row level security;

drop policy if exists "bookar_app_state readable by everyone" on public.bookar_app_state;
create policy "bookar_app_state readable by everyone" on public.bookar_app_state
  for select to anon, authenticated using (true);

drop policy if exists "bookar_app_state writable by admins" on public.bookar_app_state;
create policy "bookar_app_state writable by admins" on public.bookar_app_state
  for update to authenticated using (public.bookar_is_admin()) with check (public.bookar_is_admin());

-- ---------- API access (Row Level Security above decides which rows) ----------
grant select on public.bookar_targets, public.bookar_app_state to anon, authenticated;
grant insert, update, delete on public.bookar_targets to authenticated;
grant update on public.bookar_app_state to authenticated;

-- ---------- file storage ----------
-- Public bucket: anyone can download files by URL (the phone needs that), only admins can upload.
insert into storage.buckets (id, name, public)
values ('book-ar', 'book-ar', true)
on conflict (id) do update set public = true;

drop policy if exists "book-ar admins read" on storage.objects;
create policy "book-ar admins read" on storage.objects
  for select to authenticated using (bucket_id = 'book-ar' and public.bookar_is_admin());

drop policy if exists "book-ar admins upload" on storage.objects;
create policy "book-ar admins upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'book-ar' and public.bookar_is_admin());

drop policy if exists "book-ar admins update" on storage.objects;
create policy "book-ar admins update" on storage.objects
  for update to authenticated using (bucket_id = 'book-ar' and public.bookar_is_admin());

drop policy if exists "book-ar admins delete" on storage.objects;
create policy "book-ar admins delete" on storage.objects
  for delete to authenticated using (bucket_id = 'book-ar' and public.bookar_is_admin());

-- ---------- make yourself admin ----------
-- Users are shared with the other apps in this project. Signing in alone gives no write access:
-- only users listed in bookar_admins can change Book AR. Run this with your email
-- (if you have no user yet: Authentication → Users → Add user first):
-- insert into public.bookar_admins (user_id) select id from auth.users where email = 'you@example.com' on conflict do nothing;
