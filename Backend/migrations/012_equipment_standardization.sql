-- Owner review required. Run only after 011; do not apply automatically.
-- Adds equipment choices without rewriting saved assessments, plans or schedule history.
begin;

create or replace function public.valid_equipment(answer jsonb) returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  choice text;
  picked jsonb;
  item_count integer;
  distinct_count integer;
  invalid_count integer;
begin
  if jsonb_typeof(answer) is distinct from 'object' then return false; end if;
  if exists (select 1 from jsonb_object_keys(answer) as k(key)
             where key not in ('equipment', 'equipmentCustom', 'equipmentMajor',
                               'equipmentMajorCustom', 'dumbbellMax')) then
    return false;
  end if;
  if jsonb_typeof(answer->'equipment') is distinct from 'string' then return false; end if;
  choice := answer->>'equipment';
  if choice not in ('full-gym', 'limited', 'dumbbells-mat', 'bodyweight', 'custom') then
    return false;
  end if;
  if choice = 'custom' then
    if jsonb_typeof(answer->'equipmentCustom') is distinct from 'string'
       or length(btrim(answer->>'equipmentCustom')) not between 3 and 200 then
      return false;
    end if;
  elsif answer ? 'equipmentCustom' then return false; end if;

  if choice in ('limited', 'custom', 'full-gym') and answer ? 'equipmentMajor' then
    picked := answer->'equipmentMajor';
    if jsonb_typeof(picked) is distinct from 'array' then return false; end if;
    select count(*), count(distinct item),
      count(*) filter (where item is null or item not in (
        'dumbbells', 'barbell', 'kettlebell', 'bench', 'rack', 'cable',
        'leg_press', 'smith_machine', 'pullup', 'dip_bars', 'mat',
        'resistance_bands', 'stability_ball', 'treadmill', 'bike',
        'rowing_machine', 'jump_rope', 'custom', 'none'))
      into item_count, distinct_count, invalid_count
      from jsonb_array_elements_text(picked) as major(item);
    if item_count not between 1 and 18 or distinct_count <> item_count or invalid_count <> 0
       or (picked ? 'none' and item_count <> 1) then return false; end if;
    if choice = 'full-gym' and exists (
      select 1 from jsonb_array_elements_text(picked) as major(item)
      where item not in ('kettlebell', 'leg_press', 'smith_machine', 'dip_bars',
                         'resistance_bands', 'stability_ball', 'rowing_machine',
                         'jump_rope', 'custom', 'none')
    ) then return false; end if;
  elsif choice in ('limited', 'custom') or answer ? 'equipmentMajor' then return false; end if;
  if picked ? 'custom' then
    if jsonb_typeof(answer->'equipmentMajorCustom') is distinct from 'string'
       or length(btrim(answer->>'equipmentMajorCustom')) not between 3 and 200 then
      return false;
    end if;
  elsif answer ? 'equipmentMajorCustom' then return false; end if;
  if choice = 'dumbbells-mat' or picked ? 'dumbbells' then
    if jsonb_typeof(answer->'dumbbellMax') is distinct from 'string'
       or answer->>'dumbbellMax' not in
         ('kg-10', 'kg-20', 'kg-30', 'kg-30-plus', 'adjustable') then
      return false;
    end if;
  elsif answer ? 'dumbbellMax' then return false; end if;
  return true;
end;
$$;

alter table public.exercise drop constraint exercise_equipment_valid;
alter table public.exercise add constraint exercise_equipment_valid check (
  array_position(required_equipment, null) is null
  and required_equipment <@ array[
    'dumbbells', 'barbell', 'kettlebell', 'bench', 'rack', 'cable',
    'leg_press', 'smith_machine', 'pullup', 'dip_bars', 'mat',
    'resistance_bands', 'stability_ball', 'treadmill', 'bike',
    'rowing_machine', 'jump_rope'
  ]::text[]
);

-- Same owner checks, locks, and transactional save as 006; only equipment projection changes.
create or replace function public.save_workout_routine(
  p_user_id uuid, p_assessment_id uuid, p_assessment_updated_at timestamptz,
  p_plan_name text, p_days jsonb
) returns public.workout_plan
language plpgsql security definer set search_path = ''
as $$
declare
  v_assessment public.fitness_assessment%rowtype;
  v_plan public.workout_plan%rowtype;
  v_day jsonb;
  v_entry jsonb;
  v_day_id uuid;
  v_exercise public.exercise%rowtype;
  v_equipment text[];
  v_targets text[];
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  select a.* into v_assessment
    from public.fitness_assessment a
    join public.app_user u on u.user_id = a.user_id
    where a.assessment_id = p_assessment_id and a.user_id = p_user_id
      and u.account_status = 'active'
    for update of a;
  if not found then
    raise sqlstate 'PT403' using message = 'Assessment unavailable';
  end if;
  if v_assessment.updated_at is distinct from p_assessment_updated_at then
    raise sqlstate 'PT409' using message = 'Assessment changed; retry generation';
  end if;
  select * into v_plan from public.workout_plan where assessment_id = p_assessment_id;
  if found then return v_plan; end if;
  if v_assessment.age < 18 or v_assessment.physical_limitations is null
     or p_plan_name is null or length(btrim(p_plan_name)) not between 3 and 100
     or jsonb_typeof(p_days) is distinct from 'array'
     or jsonb_array_length(p_days) < 1
     or jsonb_array_length(p_days) > least(5, jsonb_array_length(v_assessment.available_days)) then
    raise sqlstate 'PT422' using message = 'Invalid workout assessment or routine';
  end if;
  if v_assessment.available_equipment->>'equipment' = 'full-gym' then
    v_equipment := array['mat','dumbbells','bench','barbell','cable','rack','pullup','bike','treadmill']
      || array(select value from jsonb_array_elements_text(
        coalesce(v_assessment.available_equipment->'equipmentMajor','[]'::jsonb)
      ) as value where value = any(array[
        'kettlebell','leg_press','smith_machine','dip_bars',
        'resistance_bands','stability_ball','rowing_machine','jump_rope'
      ]));
  elsif v_assessment.available_equipment->>'equipment' = 'dumbbells-mat' then
    v_equipment := array['mat','dumbbells'];
  elsif v_assessment.available_equipment->>'equipment' = 'bodyweight' then
    v_equipment := array[]::text[];
  else
    v_equipment := array(
      select value from jsonb_array_elements_text(
        coalesce(v_assessment.available_equipment->'equipmentMajor','[]'::jsonb)
      ) as value where value = any(array[
        'dumbbells','barbell','kettlebell','bench','rack','cable',
        'leg_press','smith_machine','pullup','dip_bars','mat',
        'resistance_bands','stability_ball','treadmill','bike',
        'rowing_machine','jump_rope'
      ])
    );
  end if;
  insert into public.workout_plan (assessment_id, plan_name, fitness_goal, experience_level)
    values (p_assessment_id, btrim(p_plan_name), v_assessment.fitness_goal, v_assessment.experience_level)
    returning * into v_plan;
  for v_day in select value from jsonb_array_elements(p_days) loop
    if (v_day->>'target_minutes')::integer is distinct from v_assessment.preferred_duration
       or jsonb_typeof(v_day->'exercises') is distinct from 'array'
       or jsonb_array_length(v_day->'exercises') not between 1 and 10 then
      raise sqlstate 'PT422' using message = 'Invalid workout day';
    end if;
    insert into public.routine_day (workout_plan_id, day_order, title, target_muscle_groups, target_minutes)
      values (v_plan.workout_plan_id, (v_day->>'day_order')::smallint, v_day->>'title',
        array(select jsonb_array_elements_text(v_day->'target_muscle_groups')),
        (v_day->>'target_minutes')::smallint)
      returning routine_day_id into v_day_id;
    v_targets := array(select jsonb_array_elements_text(v_day->'target_muscle_groups'));
    for v_entry in select value from jsonb_array_elements(v_day->'exercises') loop
      select * into v_exercise from public.exercise
        where exercise_id = (v_entry->>'exercise_id')::uuid for share;
      if not found or cardinality(v_exercise.muscle_groups) = 0
         or v_exercise.movement_flags && v_assessment.physical_limitations
         or not v_exercise.required_equipment <@ v_equipment
         or (v_assessment.experience_level = 'beginner' and v_exercise.difficulty_level <> 'beginner') then
        raise sqlstate 'PT422' using message = 'Invalid catalog exercise';
      end if;
      insert into public.routine_exercise (
        routine_day_id, exercise_id, exercise_order, sets, repetitions, rest_seconds
      ) values (
        v_day_id, v_exercise.exercise_id, (v_entry->>'exercise_order')::smallint,
        (v_entry->>'sets')::smallint, v_entry->>'repetitions',
        (v_entry->>'rest_seconds')::smallint
      );
    end loop;
    if not v_targets <@ array(
      select distinct unnest(e.muscle_groups) from public.routine_exercise r
      join public.exercise e on e.exercise_id = r.exercise_id
      where r.routine_day_id = v_day_id
    ) then
      raise sqlstate 'PT422' using message = 'Workout focus is not covered';
    end if;
  end loop;
  return v_plan;
end;
$$;
revoke all on function public.save_workout_routine(uuid,uuid,timestamptz,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.save_workout_routine(uuid,uuid,timestamptz,text,jsonb)
  to service_role;
commit;
