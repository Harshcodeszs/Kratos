-- Supersedes the unapplied 026 draft. Requires the profile fields from 014 and
-- the visible-post author index from 025. Does not change the 027/028 policies.
begin;

do $$
begin
    if to_regprocedure('public.get_community_member_profile(uuid)') is not null then
        revoke execute on function public.get_community_member_profile(uuid)
            from public, anon, authenticated;
    end if;
end;
$$;

create function public.read_community_member_profile(
    p_viewer_id uuid,
    p_member_id uuid,
    p_cursor_at timestamptz default null,
    p_cursor_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
    v_profile jsonb;
    v_posts jsonb;
    v_next_cursor jsonb;
begin
    if not exists (
        select 1 from public.app_user
        where user_id = p_viewer_id and account_status = 'active'
    ) then
        raise exception 'Access denied' using errcode = '42501';
    end if;

    if (p_cursor_at is null) <> (p_cursor_id is null) then
        raise exception 'Invalid member post cursor' using errcode = '22023';
    end if;

    select jsonb_build_object(
        'id', u.user_id,
        'name', coalesce(nullif(btrim(u.full_name), ''), 'Kratos member'),
        'avatarPath', u.avatar_path,
        'bio', u.bio,
        'coverBg', u.cover_preset,
        'trainingSince', to_char(u.training_since, 'YYYY-MM'),
        'postCount', (
            select count(*) from public.post p
            where p.user_id = u.user_id and p.moderation_status = 'visible'
        )
    ) into v_profile
    from public.app_user u
    where u.user_id = p_member_id and u.account_status = 'active';

    if v_profile is null then
        raise exception 'Member unavailable' using errcode = 'P0002';
    end if;

    with candidates as materialized (
        select p.post_id, p.user_id, p.caption, p.image_path, p.created_at,
               p.updated_at > p.created_at as edited, p.streak_count
        from public.post p
        where p.user_id = p_member_id and p.moderation_status = 'visible'
          and (p_cursor_at is null or (p.created_at, p.post_id) < (p_cursor_at, p_cursor_id))
        order by p.created_at desc, p.post_id desc
        limit 11
    ), page as (
        select * from candidates order by created_at desc, post_id desc limit 10
    )
    select
        coalesce(jsonb_agg(jsonb_build_object(
            'id', post_id, 'authorId', user_id, 'caption', caption, 'imagePath', image_path,
            'createdAt', created_at, 'edited', edited, 'streak', streak_count
        ) order by created_at desc, post_id desc), '[]'::jsonb),
        case when (select count(*) from candidates) > 10 then (
            select jsonb_build_object('id', post_id, 'createdAt', created_at)
            from page order by created_at, post_id limit 1
        ) end
    into v_posts, v_next_cursor
    from page;

    return jsonb_build_object('profile', v_profile, 'posts', v_posts, 'nextCursor', v_next_cursor);
end;
$$;

revoke all on function public.read_community_member_profile(uuid, uuid, timestamptz, uuid)
    from public, anon, authenticated;
grant execute on function public.read_community_member_profile(uuid, uuid, timestamptz, uuid)
    to service_role;

commit;
