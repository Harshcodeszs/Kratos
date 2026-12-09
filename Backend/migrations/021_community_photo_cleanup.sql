begin;

-- Remove the unsafe cleanup function.
drop function public.claim_expired_community_photo(uuid);

-- Retrieve expired, unattached photos.
create function public.get_expired_community_photos()
returns table (
    photo_id uuid,
    image_path text
)
language sql
security definer
set search_path = ''
as $$
    select p.photo_id, p.image_path
    from public.community_photo_upload p
    where p.post_id is null
      and p.expires_at <= now()
    order by p.expires_at
    limit 100;
$$;

-- Remove tracking only after storage deletion.
create function public.finalize_community_photo_cleanup(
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
      and expires_at <= now();

    return found;
end;
$$;

-- Restrict cleanup to the trusted backend.
revoke all on function
    public.get_expired_community_photos()
from public, anon, authenticated;

revoke all on function
    public.finalize_community_photo_cleanup(uuid)
from public, anon, authenticated;

grant execute on function
    public.get_expired_community_photos()
to service_role;

grant execute on function
    public.finalize_community_photo_cleanup(uuid)
to service_role;

commit;