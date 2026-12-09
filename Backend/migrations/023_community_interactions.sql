BEGIN;

CREATE FUNCTION public.set_community_post_like(
    p_post_id uuid,
    p_on boolean
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_count integer;
BEGIN
    IF v_user_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.app_user
        WHERE user_id = v_user_id
          AND account_status = 'active'
    ) THEN
        RAISE EXCEPTION 'Access denied'
            USING ERRCODE = '42501';
    END IF;

    IF p_on IS NULL THEN
        RAISE EXCEPTION 'Invalid like state'
            USING ERRCODE = '22023';
    END IF;

    PERFORM 1 FROM public.post
    WHERE post_id = p_post_id
      AND moderation_status = 'visible'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Post unavailable'
            USING ERRCODE = 'P0002';
    END IF;

    IF p_on THEN
        INSERT INTO public.post_like (post_id, user_id)
        VALUES (p_post_id, v_user_id)
        ON CONFLICT (post_id, user_id) DO NOTHING;
    ELSE
        DELETE FROM public.post_like
        WHERE post_id = p_post_id
          AND user_id = v_user_id;
    END IF;

    SELECT count(*) INTO v_count
    FROM public.post_like
    WHERE post_id = p_post_id;

    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION
    public.set_community_post_like(uuid, boolean)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.set_community_post_like(uuid, boolean)
TO authenticated;


CREATE FUNCTION public.add_community_comment(
    p_post_id uuid,
    p_text text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_text text := btrim(coalesce(p_text, ''));
    v_comment_id uuid;
BEGIN
    IF v_user_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.app_user
        WHERE user_id = v_user_id
          AND account_status = 'active'
    ) THEN
        RAISE EXCEPTION 'Access denied'
            USING ERRCODE = '42501';
    END IF;

    IF char_length(v_text) NOT BETWEEN 1 AND 300 THEN
        RAISE EXCEPTION 'Invalid comment length'
            USING ERRCODE = '22023';
    END IF;

    PERFORM 1 FROM public.post
    WHERE post_id = p_post_id
      AND moderation_status = 'visible'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Post unavailable'
            USING ERRCODE = 'P0002';
    END IF;

    INSERT INTO public.comment (
        post_id, user_id, comment_text
    )
    VALUES (
        p_post_id, v_user_id, v_text
    )
    RETURNING comment_id INTO v_comment_id;

    RETURN v_comment_id;
END;
$$;

REVOKE ALL ON FUNCTION
    public.add_community_comment(uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.add_community_comment(uuid, text)
TO authenticated;

CREATE FUNCTION public.delete_community_comment(
    p_comment_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
BEGIN
    IF v_user_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.app_user
        WHERE user_id = v_user_id
          AND account_status = 'active'
    ) THEN
        RAISE EXCEPTION 'Access denied'
            USING ERRCODE = '42501';
    END IF;

    DELETE FROM public.comment
    WHERE comment_id = p_comment_id
      AND user_id = v_user_id;

    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION
    public.delete_community_comment(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.delete_community_comment(uuid)
TO authenticated;

COMMIT;