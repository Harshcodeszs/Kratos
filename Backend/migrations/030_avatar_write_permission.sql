begin;

grant select on public.app_user to service_role;

grant update (avatar_path, bio, cover_preset, training_since)
on public.app_user to service_role;

commit;
