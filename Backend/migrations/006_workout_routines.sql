-- Owner-applied Phase 5 migration. Run after 005_nutrition_role_check.sql.
-- No dated schedules, logs, or nutrition targets are created or changed.
begin;

alter table public.fitness_assessment add column physical_limitations text[];
create function public.valid_workout_limitations(items text[]) returns boolean
language sql immutable set search_path = ''
as $$
  select items is null or (
    cardinality(items) <= 4 and array_position(items, null) is null
    and items <@ array['avoid_impact', 'avoid_overhead', 'avoid_deep_knee_bend', 'avoid_floor']::text[]
    and cardinality(items) = (select count(distinct item) from unnest(items) as item)
  );
$$;
alter table public.fitness_assessment add constraint assessment_limitations_valid check (
  public.valid_workout_limitations(physical_limitations)
);
grant update (physical_limitations) on public.fitness_assessment to authenticated;

-- Existing nutrition records remain valid. Only a limitations-only edit, before
-- a workout exists, may pass the existing assessment edit guard.
create or replace function public.reject_assessment_edits_with_plans()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.workout_plan where assessment_id = old.assessment_id)
     or (
       exists (select 1 from public.nutrition_plan where assessment_id = old.assessment_id)
       and not (
         new.physical_limitations is distinct from old.physical_limitations
         and to_jsonb(new) - 'physical_limitations' - 'updated_at'
             = to_jsonb(old) - 'physical_limitations' - 'updated_at'
       )
     ) then
    raise sqlstate 'PT409' using message = 'Plans exist; assessment edits require regeneration';
  end if;
  return new;
end;
$$;

alter table public.exercise add column required_equipment text[] not null default '{}';
alter table public.exercise add column muscle_groups text[] not null default '{}';
alter table public.exercise add column movement_flags text[] not null default '{}';
alter table public.exercise add constraint exercise_equipment_valid check (
  array_position(required_equipment, null) is null
  and required_equipment <@ array[
    'mat', 'dumbbells', 'bench', 'barbell', 'cable', 'rack', 'pullup', 'bike', 'treadmill'
  ]::text[]
);
alter table public.exercise add constraint exercise_muscles_valid check (
  array_position(muscle_groups, null) is null
  and muscle_groups <@ array[
    'chest', 'back', 'shoulders', 'arms', 'legs', 'glutes', 'calves', 'core', 'cardio'
  ]::text[]
);
alter table public.exercise add constraint exercise_flags_valid check (
  public.valid_workout_limitations(movement_flags)
);

create table public.routine_day (
  routine_day_id uuid primary key default gen_random_uuid(),
  workout_plan_id uuid not null references public.workout_plan(workout_plan_id) on delete restrict,
  day_order smallint not null check (day_order between 1 and 5),
  title varchar(100) not null check (length(btrim(title)) >= 3),
  target_muscle_groups text[] not null check (
    cardinality(target_muscle_groups) between 1 and 5
    and array_position(target_muscle_groups, null) is null
    and target_muscle_groups <@ array[
      'chest', 'back', 'shoulders', 'arms', 'legs', 'glutes', 'calves', 'core', 'cardio'
    ]::text[]
  ),
  target_minutes smallint not null check (target_minutes in (30, 45, 60, 75)),
  unique (workout_plan_id, day_order)
);
create index routine_day_plan on public.routine_day(workout_plan_id);

create table public.routine_exercise (
  routine_exercise_id uuid primary key default gen_random_uuid(),
  routine_day_id uuid not null references public.routine_day(routine_day_id) on delete restrict,
  exercise_id uuid not null references public.exercise(exercise_id) on delete restrict,
  exercise_order smallint not null check (exercise_order between 1 and 10),
  sets smallint not null check (sets between 1 and 4),
  repetitions varchar(30) not null check (
    repetitions ~ '^([6-9]|1[0-9]|20)( / side)?$|^([2-5][0-9]|60) sec$'
  ),
  rest_seconds smallint not null check (rest_seconds between 30 and 120),
  unique (routine_day_id, exercise_order),
  unique (routine_day_id, exercise_id)
);
create index routine_exercise_day on public.routine_exercise(routine_day_id);

alter table public.routine_day enable row level security;
alter table public.routine_exercise enable row level security;
revoke all on public.routine_day, public.routine_exercise from anon, authenticated;
grant select on public.routine_day, public.routine_exercise to authenticated;
create policy workout_read_active on public.workout_plan
  as restrictive for select to authenticated using (exists (
    select 1 from public.fitness_assessment a
    join public.app_user u on u.user_id = a.user_id
    where a.assessment_id = workout_plan.assessment_id
      and u.user_id = (select auth.uid()) and u.account_status = 'active'
  ));
create policy routine_day_read_self on public.routine_day
  for select to authenticated using (exists (
    select 1 from public.workout_plan p
    join public.fitness_assessment a on a.assessment_id = p.assessment_id
    join public.app_user u on u.user_id = a.user_id
    where p.workout_plan_id = routine_day.workout_plan_id
      and u.user_id = (select auth.uid()) and u.account_status = 'active'
  ));
create policy routine_exercise_read_self on public.routine_exercise
  for select to authenticated using (exists (
    select 1 from public.routine_day d
    join public.workout_plan p on p.workout_plan_id = d.workout_plan_id
    join public.fitness_assessment a on a.assessment_id = p.assessment_id
    join public.app_user u on u.user_id = a.user_id
    where d.routine_day_id = routine_exercise.routine_day_id
      and u.user_id = (select auth.uid()) and u.account_status = 'active'
  ));

-- Only the trusted backend may atomically save the prevalidated JSON.
create function public.save_workout_routine(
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
    v_equipment := array['mat','dumbbells','bench','barbell','cable','rack','pullup','bike','treadmill'];
  elsif v_assessment.available_equipment->>'equipment' = 'dumbbells-mat' then
    v_equipment := array['mat','dumbbells'];
  else
    v_equipment := array(
      select value from jsonb_array_elements_text(
        coalesce(v_assessment.available_equipment->'equipmentMajor','[]'::jsonb)
      ) as value where value = any(array['dumbbells','barbell','bench','cable','rack','pullup'])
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

-- A reviewed, small starter catalog. Existing same-name rows are left untouched
-- for owner review; they are not automatically eligible without metadata.
insert into public.exercise (
  exercise_name, description, muscle_group, equipment, difficulty_level,
  instructions, safety_tips, required_equipment, muscle_groups, movement_flags
) values
('Wall push-up','Standing wall press','chest','Bodyweight','beginner','Hands on wall; press steadily.','Stop if painful.','{}','{chest,arms}','{}'),
('Incline push-up','Elevated press','chest','Bench','beginner','Hands on a stable bench; press steadily.','Use a fixed, stable bench.','{bench}','{chest,arms}','{}'),
('Push-up','Floor press','chest','Bodyweight','some','Press from a stable plank.','Stop if wrists or shoulders hurt.','{}','{chest,arms,core}','{avoid_floor}'),
('Standing hip hinge','Unloaded hip hinge','glutes','Bodyweight','beginner','Hinge at hips with a neutral back.','Use a small comfortable range.','{}','{glutes,legs}','{}'),
('Reverse lunge','Single-leg step','legs','Bodyweight','some','Step back slowly; return upright.','Avoid if balance or knee movement is painful.','{}','{legs,glutes}','{avoid_deep_knee_bend}'),
('Glute bridge','Floor hip extension','glutes','Bodyweight','beginner','Lie on floor and raise hips slowly.','Avoid arching your lower back.','{}','{glutes,core}','{avoid_floor}'),
('Standing calf raise','Ankle extension','calves','Bodyweight','beginner','Rise to toes and lower slowly.','Hold a stable support if needed.','{}','{calves}','{}'),
('Bird dog','Quadruped stability','core','Bodyweight','beginner','Extend opposite arm and leg slowly.','Keep a comfortable neutral spine.','{}','{core,back}','{avoid_floor}'),
('Dead bug','Supine core stability','core','Bodyweight','beginner','Move opposite arm and leg with control.','Keep back comfortable against floor.','{}','{core}','{avoid_floor}'),
('Plank','Floor stability','core','Bodyweight','some','Hold a comfortable stable plank.','Stop if shoulders or back hurt.','{}','{core}','{avoid_floor}'),
('Marching in place','Low-impact conditioning','cardio','Bodyweight','beginner','March at a comfortable pace.','Slow down if dizzy or breathless.','{}','{cardio,legs}','{}'),
('Standing scapular squeeze','Gentle upper-back movement','back','Bodyweight','beginner','Draw shoulder blades together gently, then release.','Do not force the motion.','{}','{back,shoulders}','{}'),
('Standing side step','Low-impact leg movement','legs','Bodyweight','beginner','Step to either side with control.','Keep a comfortable range.','{}','{legs,glutes,cardio}','{}'),
('Standing knee raise','Low-impact knee lift','core','Bodyweight','beginner','Lift one knee at a time slowly.','Hold a stable support if balance is difficult.','{}','{core,legs}','{}'),
('Dumbbell floor press','Floor chest press','chest','Dumbbells + mat','beginner','Press dumbbells from floor with control.','Use a manageable load.','{dumbbells,mat}','{chest,arms}','{avoid_floor}'),
('One-arm dumbbell row','Supported back pull','back','Dumbbells + bench','beginner','Support on bench and pull toward hip.','Do not twist your back.','{dumbbells,bench}','{back,arms}','{}'),
('Bent-over dumbbell row','Unsupported back pull','back','Dumbbells','beginner','Hinge gently and pull dumbbells toward hips.','Keep back neutral; use light weights.','{dumbbells}','{back,arms}','{}'),
('Goblet squat','Weighted squat','legs','Dumbbells','some','Hold one dumbbell and squat comfortably.','Do not force knee depth.','{dumbbells}','{legs,glutes}','{avoid_deep_knee_bend}'),
('Dumbbell Romanian deadlift','Hip hinge','glutes','Dumbbells','beginner','Hinge at hips, weights close to legs.','Keep a neutral back; start light.','{dumbbells}','{glutes,legs}','{}'),
('Dumbbell overhead press','Standing shoulder press','shoulders','Dumbbells','some','Press upward under control.','Avoid if overhead motion hurts.','{dumbbells}','{shoulders,arms}','{avoid_overhead}'),
('Dumbbell biceps curl','Arm curl','arms','Dumbbells','beginner','Curl with elbows near torso.','Avoid swinging the weights.','{dumbbells}','{arms}','{}'),
('Dumbbell triceps kickback','Arm extension','arms','Dumbbells','beginner','Extend elbow slowly while hinged.','Avoid shoulder pain.','{dumbbells}','{arms}','{}'),
('Dumbbell lateral raise','Shoulder raise','shoulders','Dumbbells','some','Raise arms to a comfortable height.','Use light weights; avoid pain.','{dumbbells}','{shoulders}','{}'),
('Barbell bench press','Bench chest press','chest','Barbell + bench','experienced','Press from a stable bench.','Use a spotter when lifting heavy.','{barbell,bench}','{chest,arms}','{}'),
('Seated cable row','Cable back pull','back','Cable','beginner','Pull cable toward torso with control.','Keep your back steady.','{cable}','{back,arms}','{}'),
('Lat pulldown','Overhead back pull','back','Cable','beginner','Pull bar toward upper chest.','Avoid if overhead motion hurts.','{cable}','{back,arms}','{avoid_overhead}'),
('Rack squat','Barbell squat','legs','Barbell + rack','experienced','Squat under control inside rack.','Use safety bars and suitable load.','{barbell,rack}','{legs,glutes}','{avoid_deep_knee_bend}'),
('Leg press','Machine leg press','legs','Full gym','beginner','Press in a comfortable range.','Do not lock knees forcefully.','{rack}','{legs,glutes}','{avoid_deep_knee_bend}'),
('Seated cable chest press','Cable chest press','chest','Cable','beginner','Press cable handles forward slowly.','Use a comfortable range.','{cable}','{chest,arms}','{}'),
('Stationary bike','Low-impact cycling','cardio','Bike','beginner','Cycle at a sustainable effort.','Stop if dizzy or painful.','{bike}','{cardio,legs}','{}'),
('Treadmill walk','Indoor walking','cardio','Treadmill','beginner','Walk at a comfortable pace.','Use safety stop and avoid excessive incline.','{treadmill}','{cardio,legs}','{}')
on conflict (exercise_name) do nothing;

commit;
