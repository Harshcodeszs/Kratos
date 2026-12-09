begin;

-- Indexes for cursor-based pagination.
create index if not exists community_feed_idx
    on public.post (created_at desc, post_id desc)
    where moderation_status = 'visible';

create index if not exists community_author_feed_idx
    on public.post (user_id, created_at desc, post_id desc)
    where moderation_status = 'visible';

-- Shared post response.
create function public.community_post_data(
    p_post_id uuid,
    p_viewer_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select jsonb_build_object(
        'id', p.post_id,
        'authorId', p.user_id,
        'author', coalesce(
            nullif(btrim(u.full_name), ''),
            'Kratos member'
        ),
        'authorAvatarPath', u.avatar_path,
        'trainingSince', u.training_since,
        'caption', p.caption,
        'imagePath', p.image_path,
        'createdAt', p.created_at,
        'edited', p.updated_at > p.created_at,
        'streak', p.streak_count,
        'mine', p.user_id = p_viewer_id,

        'likes', (
            select count(*)::integer
            from public.post_like l
            where l.post_id = p.post_id
        ),

        'liked', exists (
            select 1
            from public.post_like l
            where l.post_id = p.post_id
              and l.user_id = p_viewer_id
        ),

        'comments', coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'id', c.comment_id,
                    'authorId', case
                        when cu.account_status = 'active'
                        then c.user_id
                        else null
                    end,
                    'author', case
                        when cu.account_status = 'active'
                        then coalesce(
                            nullif(btrim(cu.full_name), ''),
                            'Kratos member'
                        )
                        else 'Former member'
                    end,
                    'authorAvatarPath', case
                        when cu.account_status = 'active'
                        then cu.avatar_path
                        else null
                    end,
                    'text', c.comment_text,
                    'createdAt', c.created_at,
                    'mine', c.user_id = p_viewer_id
                )
                order by c.created_at, c.comment_id
            )
            from public.comment c
            left join public.app_user cu
                on cu.user_id = c.user_id
            where c.post_id = p.post_id
        ), '[]'::jsonb)
    )
    from public.post p
    join public.app_user u on u.user_id = p.user_id
    where p.post_id = p_post_id
      and p.moderation_status = 'visible'
      and u.account_status = 'active';
$$;

-- Internal helper: never callable directly by clients.
revoke all on function
    public.community_post_data(uuid, uuid)
    from public, anon, authenticated;

-- Community feed.
create function public.get_community_feed(
    p_tab text default 'foryou',
    p_limit integer default 10,
    p_cursor_at timestamptz default null,
    p_cursor_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_result jsonb;
begin
    if v_user_id is null or not exists (
        select 1
        from public.app_user
        where user_id = v_user_id
          and account_status = 'active'
    ) then
        raise exception 'Access denied'
            using errcode = '42501';
    end if;

    if p_tab is null or p_tab not in ('foryou', 'mine')
       or p_limit is null or p_limit not between 1 and 50
       or (p_cursor_at is null) <> (p_cursor_id is null)
    then
        raise exception 'Invalid feed parameters'
            using errcode = '22023';
    end if;

    with candidates as (
        select p.post_id, p.created_at
        from public.post p
        join public.app_user u on u.user_id = p.user_id
        where p.moderation_status = 'visible'
          and u.account_status = 'active'
          and (p_tab = 'foryou' or p.user_id = v_user_id)
          and (
              p_cursor_at is null
              or (p.created_at, p.post_id)
                 < (p_cursor_at, p_cursor_id)
          )
        order by p.created_at desc, p.post_id desc
        limit p_limit + 1
    ),
    page as (
        select *
        from candidates
        order by created_at desc, post_id desc
        limit p_limit
    )
    select jsonb_build_object(
        'posts', coalesce((
            select jsonb_agg(
                public.community_post_data(
                    p.post_id, v_user_id
                )
                order by p.created_at desc, p.post_id desc
            )
            from page p
        ), '[]'::jsonb),

        'nextCursor', case
            when (select count(*) from candidates) > p_limit
            then (
                select jsonb_build_object(
                    'createdAt', created_at,
                    'id', post_id
                )
                from page
                order by created_at asc, post_id asc
                limit 1
            )
            else null
        end,

        'summary', case
            when p_tab = 'mine' then jsonb_build_object(
                'posts', (
                    select count(*)
                    from public.post p
                    where p.user_id = v_user_id
                      and p.moderation_status = 'visible'
                ),
                'likes', (
                    select count(*)
                    from public.post_like l
                    join public.post p on p.post_id = l.post_id
                    where p.user_id = v_user_id
                      and p.moderation_status = 'visible'
                )
            )
            else null
        end
    )
    into v_result;

    return v_result;
end;
$$;

-- Individual post and full comments view.
create function public.get_community_post(
    p_post_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_post jsonb;
begin
    if v_user_id is null or not exists (
        select 1
        from public.app_user
        where user_id = v_user_id
          and account_status = 'active'
    ) then
        raise exception 'Access denied'
            using errcode = '42501';
    end if;

    v_post := public.community_post_data(
        p_post_id, v_user_id
    );

    if v_post is null then
        raise exception 'Post unavailable'
            using errcode = 'P0002';
    end if;

    return jsonb_build_object('post', v_post);
end;
$$;

revoke all on function
    public.get_community_feed(text, integer, timestamptz, uuid)
    from public, anon, authenticated;

revoke all on function
    public.get_community_post(uuid)
    from public, anon, authenticated;

grant execute on function
    public.get_community_feed(text, integer, timestamptz, uuid)
    to authenticated;

grant execute on function
    public.get_community_post(uuid)
    to authenticated;

commit;