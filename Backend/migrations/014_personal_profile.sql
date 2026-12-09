-- Owner review only. Do not apply without authorization.
begin;

alter table public.app_user
  add column bio varchar(160) not null default '',
  add column cover_preset varchar(32) not null default 'crimson-glow'
    check (cover_preset in ('crimson-glow', 'ember', 'night', 'steel-red')),
  add column training_since date
    check (training_since is null or extract(day from training_since) = 1);

-- Only FastAPI may attach a validated avatar. The owner confirmed there
-- are no existing non-null avatar paths in the local database.
revoke update (avatar_path) on public.app_user from authenticated;

-- Fail rather than proceed if another table/column grant still permits
-- direct PostgREST avatar writes (including inherited table-wide UPDATE).
do $$
begin
  if has_column_privilege('authenticated', 'public.app_user', 'avatar_path', 'UPDATE')
    or has_column_privilege('anon', 'public.app_user', 'avatar_path', 'UPDATE')
  then
    raise exception 'Direct avatar_path updates must be denied';
  end if;
end $$;

-- This also guards paths written by trusted backend code.
alter table public.app_user
  add constraint app_user_avatar_owned
  check (avatar_path is null or avatar_path ~
    ('^' || user_id::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.]webp$'));

grant update (bio, cover_preset, training_since)
  on public.app_user to authenticated;

-- Private, user-scoped avatar objects; backend service-role uploads only.
-- Existing bucket settings must match.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-avatars', 'profile-avatars', false, 1048576, array['image/webp'])
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from storage.buckets
    where id = 'profile-avatars' and public = false
      and file_size_limit = 1048576
      and allowed_mime_types = array['image/webp']::text[]
  ) then
    raise exception 'profile-avatars bucket settings do not match';
  end if;
  if not exists (
    select 1 from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'storage' and c.relname = 'objects' and c.relrowsecurity
  ) then
    raise exception 'Storage object RLS must be enabled';
  end if;
end $$;

create policy profile_avatar_select_self on storage.objects
  for select to authenticated
  using (bucket_id = 'profile-avatars'
    and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f-]{36}[.]webp$')
    and exists (select 1 from public.app_user u
      where u.user_id = (select auth.uid()) and u.account_status = 'active'));

-- Preserve owner-only reads even if another project policy allows SELECT.
create policy profile_avatar_read_boundary on storage.objects
  as restrictive for select to anon, authenticated
  using (bucket_id <> 'profile-avatars' or (
    name ~ ('^' || (select auth.uid())::text || '/[0-9a-f-]{36}[.]webp$')
    and exists (select 1 from public.app_user u
      where u.user_id = (select auth.uid()) and u.account_status = 'active')));

-- Restrictive policies AND with any other permissive Storage policy:
-- neither a broad INSERT nor an UPSERT/UPDATE can bypass image validation.
create policy profile_avatar_no_direct_insert on storage.objects
  as restrictive for insert to anon, authenticated
  with check (bucket_id <> 'profile-avatars');

create policy profile_avatar_no_direct_update on storage.objects
  as restrictive for update to anon, authenticated
  using (bucket_id <> 'profile-avatars')
  with check (bucket_id <> 'profile-avatars');

create policy profile_avatar_delete_self on storage.objects
  for delete to authenticated
  using (bucket_id = 'profile-avatars'
    and name ~ ('^' || (select auth.uid())::text || '/[0-9a-f-]{36}[.]webp$')
    and exists (select 1 from public.app_user u
      where u.user_id = (select auth.uid()) and u.account_status = 'active'));

create policy profile_avatar_delete_boundary on storage.objects
  as restrictive for delete to anon, authenticated
  using (bucket_id <> 'profile-avatars' or (
    name ~ ('^' || (select auth.uid())::text || '/[0-9a-f-]{36}[.]webp$')
    and exists (select 1 from public.app_user u
      where u.user_id = (select auth.uid()) and u.account_status = 'active')));

commit;
