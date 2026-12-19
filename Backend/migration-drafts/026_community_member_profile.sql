-- Unapplied draft. Migration 029 supersedes this file; do not execute it.
begin;

create function public.get_community_member_profile(
    p_member_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_profile jsonb;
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

    select jsonb_build_object(
        'id', u.user_id,
        'name', coalesce(
            nullif(btrim(u.full_name), ''),
            'Kratos member'
        ),
        'avatarPath', u.avatar_path,
        'bio', u.bio,
        'coverBg', u.cover_preset,
        'trainingSince', u.training_since,
        'mine', u.user_id = v_user_id,
        'postCount', (
            select count(*)
            from public.post p
            where p.user_id = u.user_id
              and p.moderation_status = 'visible'
        ),
        'posts', coalesce((
            select jsonb_agg(
                public.community_post_data(
                    p.post_id, v_user_id
                )
                order by p.created_at desc, p.post_id desc
            )
            from (
                select post_id, created_at
                from public.post
                where user_id = u.user_id
                  and moderation_status = 'visible'
                order by created_at desc, post_id desc
                limit 50
            ) p
        ), '[]'::jsonb)
    )
    into v_profile
    from public.app_user u
    where u.user_id = p_member_id
      and u.account_status = 'active';

    if v_profile is null then
        raise exception 'Member unavailable'
            using errcode = 'P0002';
    end if;

    return jsonb_build_object('profile', v_profile);
end;
$$;

revoke all on function
    public.get_community_member_profile(uuid)
    from public, anon, authenticated;

grant execute on function
    public.get_community_member_profile(uuid)
    to authenticated;

commit;
