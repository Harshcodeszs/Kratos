begin;

insert into storage.buckets (
    id, name, public, file_size_limit, allowed_mime_types
)
values (
    'community-photos',
    'community-photos',
    false,
    5242880,
    array['image/webp']
)
on conflict (id) do nothing;

-- Verify bucket configuration.
do $$
begin
    if not exists (
        select 1 from storage.buckets
        where id = 'community-photos'
          and public = false
          and file_size_limit = 5242880
          and allowed_mime_types = array['image/webp']::text[]
    ) then
        raise exception 'community-photos bucket settings do not match';
    end if;
end $$;

-- Prevent direct client access.
create policy community_photo_no_direct_select
    on storage.objects
    as restrictive for select to anon, authenticated
    using (bucket_id <> 'community-photos');

create policy community_photo_no_direct_insert
    on storage.objects
    as restrictive for insert to anon, authenticated
    with check (bucket_id <> 'community-photos');

create policy community_photo_no_direct_update
    on storage.objects
    as restrictive for update to anon, authenticated
    using (bucket_id <> 'community-photos')
    with check (bucket_id <> 'community-photos');

create policy community_photo_no_direct_delete
    on storage.objects
    as restrictive for delete to anon, authenticated
    using (bucket_id <> 'community-photos');

create table public.community_photo_upload (
    photo_id uuid primary key default gen_random_uuid(),

    user_id uuid not null
        references public.app_user(user_id) on delete restrict,

    image_path text not null unique,

    post_id uuid unique
        references public.post(post_id) on delete restrict,

    created_at timestamptz not null default now(),

    expires_at timestamptz not null
        default (now() + interval '1 hour'),

    constraint community_photo_owned_path
        check (
            image_path = user_id::text || '/' ||
                         photo_id::text || '.webp'
        ),

    constraint community_photo_valid_expiry
        check (expires_at > created_at)
);

alter table public.community_photo_upload
    enable row level security;

revoke all on public.community_photo_upload
    from public, anon, authenticated;

grant select, insert, update, delete
    on public.community_photo_upload to service_role;

create index community_photo_pending_expiry_idx
    on public.community_photo_upload(expires_at)
    where post_id is null;

create or replace function public.create_community_photo_post(
    p_user_id uuid,
    p_photo_id uuid,
    p_caption text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_photo public.community_photo_upload%rowtype;
    v_post_id uuid;
    v_caption text := btrim(coalesce(p_caption, ''));
begin
    perform 1
    from public.app_user
    where user_id = p_user_id
      and account_status = 'active'
    for update;

    if not found then
        raise exception 'Account unavailable';
    end if;

    if char_length(v_caption) > 500 then
        raise exception 'Invalid caption';
    end if;

    select *
    into v_photo
    from public.community_photo_upload
    where photo_id = p_photo_id
      and user_id = p_user_id
      and post_id is null
      and expires_at > now()
    for update;

    if not found then
        raise exception 'Photo unavailable';
    end if;

    insert into public.post (
        user_id,
        caption,
        image_path
    )
    values (
        p_user_id,
        nullif(v_caption, ''),
        v_photo.image_path
    )
    returning post_id into v_post_id;

    update public.community_photo_upload
    set post_id = v_post_id
    where photo_id = p_photo_id;

    return v_post_id;
end;
$$;

revoke all on function
    public.create_community_photo_post(uuid, uuid, text)
    from public, anon, authenticated;

grant execute on function
    public.create_community_photo_post(uuid, uuid, text)
    to service_role;

create or replace function public.claim_expired_community_photo(
    p_photo_id uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_path text;
begin
    delete from public.community_photo_upload
    where photo_id = p_photo_id
      and post_id is null
      and expires_at <= now()
    returning image_path into v_path;

    return v_path;
end;
$$;

revoke all on function
    public.claim_expired_community_photo(uuid)
    from public, anon, authenticated;

grant execute on function
    public.claim_expired_community_photo(uuid)
   to service_role;

do $$
begin
    if not exists (
        select 1
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'storage'
          and c.relname = 'objects'
          and c.relrowsecurity
    ) then
        raise exception 'Storage RLS must be enabled';
    end if;

    if has_table_privilege(
        'authenticated',
        'public.community_photo_upload',
        'SELECT, INSERT, UPDATE, DELETE'
    ) or has_table_privilege(
        'anon',
        'public.community_photo_upload',
        'SELECT, INSERT, UPDATE, DELETE'
    ) then
        raise exception 'Direct photo table access must be denied';
    end if;
end $$;

commit;