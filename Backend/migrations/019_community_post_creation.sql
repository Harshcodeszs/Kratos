BEGIN;

CREATE OR REPLACE FUNCTION public.create_community_post(
    p_caption text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := auth.uid();
    v_post_id uuid;
    v_caption text := btrim(p_caption);
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    PERFORM 1
    FROM public.app_user
    WHERE user_id = v_user_id
      AND account_status = 'active'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Account unavailable';
    END IF;

    IF v_caption IS NULL
       OR v_caption = ''
       OR v_caption !~ '[^[:space:]]'
       OR char_length(v_caption) > 500 THEN
        RAISE EXCEPTION 'Invalid caption';
    END IF;

    INSERT INTO public.post (
        user_id,
        caption
    )
    VALUES (
        v_user_id,
        v_caption
    )
    RETURNING post_id INTO v_post_id;

    RETURN v_post_id;
END;
$$;

REVOKE ALL ON FUNCTION
    public.create_community_post(text)
    FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.create_community_post(text)
    TO authenticated;

COMMIT;