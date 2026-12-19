begin;

-- Preserve a no-op UPDATE's representation for PostgREST without changing
-- either housekeeping field or invalidating a generation.
create or replace function public.touch_assessment_updated_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.revision := old.revision;
  new.updated_at := old.updated_at;
  if new is distinct from old then
    new.revision := old.revision + 1;
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;

create or replace function public.stale_plan_generations_on_assessment_edit()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.revision is distinct from old.revision then
    update public.plan_generation
      set state = case when state = 'active' then 'stale' else 'superseded' end
      where assessment_id = new.assessment_id and state in ('active', 'draft');
  end if;
  return null;
end;
$$;

create or replace function public.invalidate_supplement_recommendations()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.revision is distinct from old.revision then
    delete from public.supplement_recommendation r
    where r.assessment_id = new.assessment_id;
  end if;
  return null;
end;
$$;

-- Seed the preference before calling the existing initializer. The initializer
-- still validates the proposed horizon and preserves prior completions.
create or replace function public.initialize_workout_schedule(
  p_user_id uuid, p_plan_id uuid, p_today date, p_days jsonb
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_assessment public.fitness_assessment%rowtype;
  v_previous_days jsonb;
  v_previous_assessment_days jsonb;
  v_available jsonb;
begin
  perform public.assert_active_workout_plan(p_user_id, p_plan_id);
  select a.* into strict v_assessment
  from public.workout_plan p
  join public.fitness_assessment a on a.assessment_id = p.assessment_id
  where p.workout_plan_id = p_plan_id
  for update of p;

  if not exists (select 1 from public.schedule_preference where workout_plan_id = p_plan_id) then
    select pref.available_days, g.assessment_snapshot->'available_days'
    into v_previous_days, v_previous_assessment_days
    from public.schedule_preference pref
    join public.plan_generation g on g.workout_plan_id = pref.workout_plan_id
    where g.assessment_id = v_assessment.assessment_id
      and g.workout_plan_id <> p_plan_id
    order by g.version desc
    limit 1;

    v_available := v_assessment.available_days;
    if jsonb_typeof(v_previous_assessment_days) = 'array'
       and v_previous_assessment_days @> v_available
       and v_available @> v_previous_assessment_days
       and jsonb_array_length(v_previous_days) >= (
         select count(*) from public.routine_day where workout_plan_id = p_plan_id
       ) then
      v_available := v_previous_days;
    end if;

    insert into public.schedule_preference (workout_plan_id, available_days, session_minutes)
    values (p_plan_id, v_available, v_assessment.preferred_duration);
  end if;

  return public.initialize_workout_schedule_pre017(p_user_id, p_plan_id, p_today, p_days);
end;
$$;

commit;
