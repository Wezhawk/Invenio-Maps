create extension if not exists pgcrypto;

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);

create table if not exists public.areas (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  description text not null default '' check (char_length(description) <= 500),
  created_at timestamptz not null default now()
);

create table if not exists public.panoramas (
  id uuid primary key default gen_random_uuid(),
  area_id uuid not null references public.areas (id) on delete cascade,
  title text not null,
  image_path text not null unique,
  latitude double precision,
  longitude double precision,
  heading_degrees double precision not null default 0,
  camera_pitch_degrees double precision,
  altitude_m double precision,
  created_at timestamptz not null default now(),
  constraint panoramas_latitude_range check (latitude is null or latitude between -90 and 90),
  constraint panoramas_longitude_range check (longitude is null or longitude between -180 and 180),
  constraint panoramas_camera_pitch_range check (camera_pitch_degrees is null or camera_pitch_degrees between -90 and 90)
);

alter table public.areas
  add column if not exists default_panorama_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'areas_default_panorama_id_fkey'
      and conrelid = 'public.areas'::regclass
  ) then
    alter table public.areas
      add constraint areas_default_panorama_id_fkey
      foreign key (default_panorama_id)
      references public.panoramas (id)
      on delete set null;
  end if;
end $$;

alter table public.panoramas
  add column if not exists camera_pitch_degrees double precision;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'panoramas_camera_pitch_range'
      and conrelid = 'public.panoramas'::regclass
  ) then
    alter table public.panoramas
      add constraint panoramas_camera_pitch_range
      check (camera_pitch_degrees is null or camera_pitch_degrees between -90 and 90);
  end if;
end $$;

create index if not exists panoramas_area_id_idx on public.panoramas (area_id);

alter table public.admin_users enable row level security;
alter table public.areas enable row level security;
alter table public.panoramas enable row level security;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.admin_users
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_admin() from public, anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;

drop policy if exists "Anyone can read areas" on public.areas;
create policy "Anyone can read areas"
  on public.areas for select
  to anon, authenticated
  using (true);

drop policy if exists "Admins can create areas" on public.areas;
create policy "Admins can create areas"
  on public.areas for insert
  to authenticated
  with check ((select public.is_admin()));

drop policy if exists "Admins can update areas" on public.areas;
create policy "Admins can update areas"
  on public.areas for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Admins can delete areas" on public.areas;
create policy "Admins can delete areas"
  on public.areas for delete
  to authenticated
  using ((select public.is_admin()));

drop policy if exists "Anyone can read panoramas" on public.panoramas;
create policy "Anyone can read panoramas"
  on public.panoramas for select
  to anon, authenticated
  using (true);

drop policy if exists "Admins can create panoramas" on public.panoramas;
create policy "Admins can create panoramas"
  on public.panoramas for insert
  to authenticated
  with check ((select public.is_admin()));

drop policy if exists "Admins can update panoramas" on public.panoramas;
create policy "Admins can update panoramas"
  on public.panoramas for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "Admins can delete panoramas" on public.panoramas;
create policy "Admins can delete panoramas"
  on public.panoramas for delete
  to authenticated
  using ((select public.is_admin()));

grant select on public.areas, public.panoramas to anon, authenticated;
grant insert, update, delete on public.areas, public.panoramas to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'panoramas',
  'panoramas',
  true,
  52428800,
  array['image/jpeg', 'image/png']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Anyone can view panorama images" on storage.objects;
create policy "Anyone can view panorama images"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'panoramas');

drop policy if exists "Admins can upload panorama images" on storage.objects;
create policy "Admins can upload panorama images"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'panoramas' and (select public.is_admin()));

drop policy if exists "Admins can update panorama images" on storage.objects;
create policy "Admins can update panorama images"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'panoramas' and (select public.is_admin()))
  with check (bucket_id = 'panoramas' and (select public.is_admin()));

drop policy if exists "Admins can delete panorama images" on storage.objects;
create policy "Admins can delete panorama images"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'panoramas' and (select public.is_admin()));
