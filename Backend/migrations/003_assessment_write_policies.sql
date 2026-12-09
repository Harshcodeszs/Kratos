-- Owner-applied Phase 3 access extension. Run only after 001_schema.sql.
-- Existing tables and Phase 1 policies remain unchanged.
begin;

grant insert (
  user_id, age, sex, weight, height, activity_level, fitness_goal,
  experience_level, preferred_duration, preferred_workout_time,
  available_days, available_equipment
) on public.fitness_assessment to authenticated;

grant update (
  age, sex, weight, height, activity_level, fitness_goal,
  experience_level, preferred_duration, preferred_workout_time,
  available_days, available_equipment
) on public.fitness_assessment to authenticated;

create policy assessment_insert_self on public.fitness_assessment
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.app_user u
      where u.user_id = (select auth.uid()) and u.account_status = 'active'
    )
  );

create policy assessment_update_self on public.fitness_assessment
  for update to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.app_user u
      where u.user_id = (select auth.uid()) and u.account_status = 'active'
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.app_user u
      where u.user_id = (select auth.uid()) and u.account_status = 'active'
    )
  );

create function public.touch_assessment_updated_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
revoke all on function public.touch_assessment_updated_at() from public, anon, authenticated;
create trigger touch_assessment_updated_at
before update on public.fitness_assessment for each row
execute function public.touch_assessment_updated_at();

commit;
