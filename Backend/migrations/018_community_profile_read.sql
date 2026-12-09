
-- 018_community_profile_read.sql
-- Read-only RPC for the authenticated member's own community posts.

begin;

create or replace function public.get_my_community_profile_posts(
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_status text;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

 if p_limit is null or p_limit < 1 or p_limit > 100 then
  raise exception 'Invalid page limit';
end if;

  select u.account_status
    into v_status
  from public.app_user u
  where u.user_id = v_user_id;

  if v_status is distinct from 'active' then
    raise exception 'Account unavailable';
  end if;

  with visible_posts as (
    select p.*
    from public.post p
    where p.user_id = v_user_id
      and p.moderation_status = 'visible'
  ),
  post_data as (
    select
      p.post_id,
      p.caption,
      p.image_path,
      p.created_at,
      p.updated_at,
      p.streak_count,

      (select count(*)::integer
       from public.post_like l
       where l.post_id = p.post_id) as likes,

      exists (
        select 1
        from public.post_like l
        where l.post_id = p.post_id
          and l.user_id = v_user_id
      ) as liked,

      coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', c.comment_id,
            'authorId', case
              when u.account_status = 'active' then c.user_id
              else null
            end,
            'author', case
              when u.account_status = 'active'
                then coalesce(nullif(btrim(u.full_name), ''), 'Kratos member')
              else 'Former member'
            end,
            'text', c.comment_text,
            'createdAt', c.created_at
          )
          order by c.created_at asc
        )
        from public.comment c
        left join public.app_user u on u.user_id = c.user_id
        where c.post_id = p.post_id
      ), '[]'::jsonb) as comments

    from visible_posts p
    order by p.created_at desc
    limit p_limit
  )
  select jsonb_build_object(
    'postCount', (
      select count(*)::integer
      from visible_posts
    ),
    'posts', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', post_id,
          'caption', caption,
          'imagePath', image_path,
          'createdAt', created_at,
          'edited', updated_at > created_at,
          'streak', streak_count,
          'likes', likes,
          'liked', liked,
          'comments', comments
        )
        order by created_at desc
      )
      from post_data
    ), '[]'::jsonb)
  )
  into v_result;

  return v_result;
end;
$$;

-- Only authenticated callers may execute this function.
revoke all on function public.get_my_community_profile_posts(integer)
  from public, anon, authenticated;

grant execute on function public.get_my_community_profile_posts(integer)
  to authenticated;

commit;
