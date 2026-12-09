begin;

alter table public.community_photo_upload
    add column cleanup_claimed_at timestamptz;

alter table public.community_photo_upload
    add constraint community_photo_cleanup_unattached
    check (cleanup_claimed_at is null or post_id is null);

-- Prevent attaching expired or claimed photos.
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
    for update;

    if not found then
        raise exception 'Photo unavailable';
    end if;

    if v_photo.cleanup_claimed_at is not null
       or v_photo.expires_at <= clock_timestamp() then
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

-- Atomically claim expired photos before storage deletion.
create or replace function public.get_expired_community_photos()
returns table (
    photo_id uuid,
    image_path text
)
language sql
security definer
set search_path = ''
as $$
    with candidates as (
        select p.photo_id
        from public.community_photo_upload p
        where p.post_id is null
          and p.expires_at <= clock_timestamp()
        order by p.expires_at
        limit 100
        for update skip locked
    )
    update public.community_photo_upload p
    set cleanup_claimed_at = coalesce(
        p.cleanup_claimed_at,
        clock_timestamp()
    )
    from candidates c
    where p.photo_id = c.photo_id
      and p.post_id is null
    returning p.photo_id, p.image_path;
$$;

-- Finalize only previously claimed photos.
create or replace function public.finalize_community_photo_cleanup(
    p_photo_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
    delete from public.community_photo_upload
    where photo_id = p_photo_id
      and post_id is null
      and cleanup_claimed_at is not null;

    return found;
end;
$$;

commit;