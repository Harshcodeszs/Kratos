BEGIN;

CREATE FUNCTION public.update_community_post(
    p_post_id uuid,
    p_caption text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_caption text := btrim(coalesce(p_caption, ''));
BEGIN
    IF v_user_id IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.app_user
        WHERE user_id = v_user_id
          AND account_status = 'active'
    ) THEN
        RAISE EXCEPTION 'Access denied'
            USING ERRCODE = '42501';
    END IF;

    IF char_length(v_caption) > 500 THEN
        RAISE EXCEPTION 'Caption exceeds 500 characters'
            USING ERRCODE = '22023';
    END IF;

    UPDATE public.post
    SET caption = v_caption,
        updated_at = clock_timestamp()
    WHERE post_id = p_post_id
      AND user_id = v_user_id
      AND moderation_status = 'visible'
      AND (v_caption <> '' OR image_path IS NOT NULL)
      AND caption IS DISTINCT FROM v_caption;

    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION
    public.update_community_post(uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.update_community_post(uuid, text)
TO authenticated;

CREATE FUNCTION public.delete_community_post(
    p_post_id uuid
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
        SELECT 1
        FROM public.app_user
        WHERE user_id = v_user_id
          AND account_status = 'active'
    ) THEN
        RAISE EXCEPTION 'Access denied'
            USING ERRCODE = '42501';
    END IF;

    UPDATE public.post
    SET moderation_status = 'removed',
        updated_at = clock_timestamp()
    WHERE post_id = p_post_id
      AND user_id = v_user_id
      AND moderation_status = 'visible';

    RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION
    public.delete_community_post(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.delete_community_post(uuid)
TO authenticated;
COMMIT;