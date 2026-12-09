-- Owner-applied Phase 6 scheduling foundation; requires 006_workout_routines.sql.
-- Do not apply automatically. Existing dated history is never backfilled or erased.
begin;

-- Fail closed if another implementation already populated dated history: assigning
-- an undated source to an existing occurrence would require owner review.
do $$
begin
  if to_regclass('public.routine_day') is null
     or to_regclass('public.routine_exercise') is null
     or to_regprocedure('public.save_workout_routine(uuid,uuid,timestamptz,text,jsonb)') is null then
    raise exception 'Apply and verify migration 006 before scheduling';
  end if;
  if exists (select 1 from public.workout_schedule) then
    raise exception 'Existing dated workouts require a separate history-preserving migration';
  end if;
end;
$$;

create table public.schedule_preference (
  workout_plan_id uuid primary key references public.workout_plan(workout_plan_id) on delete restrict,
  available_days jsonb not null check (public.valid_weekdays(available_days)),
  session_minutes smallint not null check (session_minutes in (30,45,60,75)),
  revision bigint not null default 1 check (revision > 0)
);

alter table public.workout_schedule
  add column routine_day_id uuid references public.routine_day(routine_day_id) on delete restrict,
  add column rescheduled_from_id uuid references public.workout_schedule(schedule_id) on delete restrict,
  add constraint schedule_routine_kind check (
    (schedule_type = 'workout' and routine_day_id is not null)
    or (schedule_type = 'rest' and routine_day_id is null)
  );

create function public.check_schedule_source() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.routine_day_id is not null and not exists (
    select 1 from public.routine_day d
    where d.routine_day_id = new.routine_day_id and d.workout_plan_id = new.workout_plan_id
  ) then
    raise exception 'Routine day does not belong to the schedule plan';
  end if;
  if new.rescheduled_from_id is not null and not exists (
    select 1 from public.workout_schedule s
    where s.schedule_id = new.rescheduled_from_id and s.workout_plan_id = new.workout_plan_id
      and s.schedule_id is distinct from new.schedule_id
  ) then
    raise exception 'Rescheduled source does not belong to the schedule plan';
  end if;
  return new;
end;
$$;
create trigger check_schedule_source
before insert or update of workout_plan_id, routine_day_id, rescheduled_from_id
on public.workout_schedule for each row execute function public.check_schedule_source();

create function public.protect_occurrence_source() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.routine_day_id is distinct from old.routine_day_id
     or new.rescheduled_from_id is distinct from old.rescheduled_from_id then
    raise exception 'Occurrence source cannot change';
  end if;
  if old.status = 'completed'
     and new.workout_duration is distinct from old.workout_duration then
    raise exception 'Completed workout duration cannot change';
  end if;
  return new;
end;
$$;
create trigger protect_occurrence_source
before update of routine_day_id, rescheduled_from_id, workout_duration
on public.workout_schedule for each row execute function public.protect_occurrence_source();

create function public.protect_completed_snapshot() returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_old_id uuid;
  v_new_id uuid;
begin
  if tg_op <> 'INSERT' then v_old_id := old.schedule_id; end if;
  if tg_op <> 'DELETE' then v_new_id := new.schedule_id; end if;
  if exists (
    select 1 from public.workout_schedule s
    where s.schedule_id in (v_old_id, v_new_id)
      and s.status = 'completed'
    for share
  ) then
    raise exception 'Completed exercise snapshots cannot change';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
create trigger protect_completed_snapshot
before insert or update or delete on public.plan_exercise
for each row execute function public.protect_completed_snapshot();

alter table public.schedule_preference enable row level security;
revoke all on public.schedule_preference from anon, authenticated;
grant select on public.schedule_preference to authenticated;
create policy schedule_preference_read_self on public.schedule_preference
for select to authenticated using (exists (
  select 1 from public.workout_plan p
  join public.fitness_assessment a on a.assessment_id = p.assessment_id
  join public.app_user u on u.user_id = a.user_id
  where p.workout_plan_id = schedule_preference.workout_plan_id
    and u.user_id = (select auth.uid()) and u.account_status = 'active'
));
create policy schedule_read_active on public.workout_schedule
as restrictive for select to authenticated using (exists (
  select 1 from public.workout_plan p
  join public.fitness_assessment a on a.assessment_id = p.assessment_id
  join public.app_user u on u.user_id = a.user_id
  where p.workout_plan_id = workout_schedule.workout_plan_id
    and u.user_id = (select auth.uid()) and u.account_status = 'active'
));
create policy plan_exercise_read_active on public.plan_exercise
as restrictive for select to authenticated using (exists (
  select 1 from public.workout_schedule s
  join public.workout_plan p on p.workout_plan_id = s.workout_plan_id
  join public.fitness_assessment a on a.assessment_id = p.assessment_id
  join public.app_user u on u.user_id = a.user_id
  where s.schedule_id = plan_exercise.schedule_id
    and u.user_id = (select auth.uid()) and u.account_status = 'active'
));
create policy workout_log_read_active on public.workout_log
as restrictive for select to authenticated using (exists (
  select 1 from public.workout_schedule s
  join public.workout_plan p on p.workout_plan_id = s.workout_plan_id
  join public.fitness_assessment a on a.assessment_id = p.assessment_id
  join public.app_user u on u.user_id = a.user_id
  where s.schedule_id = workout_log.schedule_id
    and u.user_id = (select auth.uid()) and u.account_status = 'active'
));

-- PostgreSQL already has the IANA timezone names approved for app_user.
-- Keep date conversion there so Windows Python needs no timezone dependency.
create function public.schedule_local_today(p_user_id uuid) returns date
language plpgsql security definer set search_path = ''
as $$
declare
  v_today date;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  select timezone(u.timezone, now())::date into v_today
  from public.app_user u where u.user_id = p_user_id and u.account_status = 'active';
  if not found then
    raise sqlstate 'PT403' using message = 'Account unavailable';
  end if;
  return v_today;
end;
$$;
revoke all on function public.schedule_local_today(uuid) from public, anon, authenticated;
grant execute on function public.schedule_local_today(uuid) to service_role;

create function public.initialize_workout_schedule(
  p_user_id uuid, p_plan_id uuid, p_today date, p_days jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_assessment public.fitness_assessment%rowtype;
  v_pref public.schedule_preference%rowtype;
  v_zone text;
  v_ids uuid[];
  v_start date;
  v_date date;
  v_expected_id uuid;
  v_item jsonb;
  v_day_name text;
  v_available boolean;
  v_current_exists boolean;
  v_next_exists boolean;
  v_slot integer := 0;
  v_offset integer;
  v_index integer := 0;
  v_schedule_id uuid;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  -- Serialize initialization, including competing requests from the same owner.
  select a.* into v_assessment
  from public.workout_plan p
  join public.fitness_assessment a on a.assessment_id = p.assessment_id
  join public.app_user u on u.user_id = a.user_id
  where p.workout_plan_id = p_plan_id and a.user_id = p_user_id
    and u.account_status = 'active'
  for update of p;
  if not found then
    raise sqlstate 'PT403' using message = 'Workout plan unavailable';
  end if;
  select u.timezone into v_zone from public.app_user u
  where u.user_id = p_user_id and u.account_status = 'active';
  if not found then
    raise sqlstate 'PT403' using message = 'Account unavailable';
  end if;
  if p_today is distinct from timezone(v_zone, now())::date then
    raise sqlstate 'PT409' using message = 'Local day changed; retry initialization';
  end if;
  select * into v_pref from public.schedule_preference where workout_plan_id = p_plan_id;
  if not found then
    insert into public.schedule_preference (workout_plan_id, available_days, session_minutes)
      values (p_plan_id, v_assessment.available_days, v_assessment.preferred_duration)
      returning * into v_pref;
  end if;
  select array_agg(d.routine_day_id order by d.day_order) into v_ids
  from public.routine_day d where d.workout_plan_id = p_plan_id;
  if coalesce(array_length(v_ids, 1), 0) not between 1 and 5
     or jsonb_array_length(v_pref.available_days) < array_length(v_ids, 1)
     or jsonb_typeof(p_days) is distinct from 'array' then
    raise sqlstate 'PT422' using message = 'Invalid original routine or availability';
  end if;
  v_start := p_today - (extract(isodow from p_today)::integer - 1);
  if jsonb_array_length(p_days) <> 15 - extract(isodow from p_today)::integer then
    raise sqlstate 'PT422' using message = 'Invalid scheduling horizon';
  end if;
  select exists (
    select 1 from public.workout_schedule s
    where s.workout_plan_id = p_plan_id
      and s.scheduled_date between v_start and v_start + 6
  ) into v_current_exists;
  select exists (
    select 1 from public.workout_schedule s
    where s.workout_plan_id = p_plan_id
      and s.scheduled_date between v_start + 7 and v_start + 13
  ) into v_next_exists;
  if (v_current_exists and (
      select count(*) from public.workout_schedule s
      where s.workout_plan_id = p_plan_id and s.status <> 'cancelled'
        and s.scheduled_date between p_today and v_start + 6
    ) <> 8 - extract(isodow from p_today)::integer)
    or (v_next_exists and (
      select count(*) from public.workout_schedule s
      where s.workout_plan_id = p_plan_id and s.status <> 'cancelled'
        and s.scheduled_date between v_start + 7 and v_start + 13
    ) <> 7) then
    raise sqlstate 'PT409' using message = 'Partial scheduling week requires review';
  end if;

  for v_offset in (extract(isodow from p_today)::integer - 1)..13 loop
    if v_offset = 7 then v_index := 0; end if;
    v_date := v_start + v_offset;
    v_day_name := (array['mon','tue','wed','thu','fri','sat','sun'])
      [extract(isodow from v_date)::integer];
    select exists (
      select 1 from jsonb_array_elements_text(v_pref.available_days) as choice(value)
      where choice.value = v_day_name
    ) into v_available;
    if v_available then v_index := v_index + 1; end if;
    v_expected_id := case when v_available and v_index <= array_length(v_ids, 1)
                          then v_ids[v_index] else null end;
    v_item := p_days -> v_slot;
    if jsonb_typeof(v_item) is distinct from 'object'
       or (v_item - 'scheduled_date' - 'routine_day_id') <> '{}'::jsonb
       or (v_item->>'scheduled_date') is distinct from v_date::text
       or (v_item->>'routine_day_id') is distinct from v_expected_id::text then
      raise sqlstate 'PT422' using message = 'Invalid deterministic schedule';
    end if;
    v_slot := v_slot + 1;
    if (v_offset < 7 and not v_current_exists)
       or (v_offset >= 7 and not v_next_exists) then
      insert into public.workout_schedule (
        workout_plan_id, routine_day_id, schedule_type, workout_duration,
        scheduled_date, original_date
      ) values (
        p_plan_id, v_expected_id,
        case when v_expected_id is null then 'rest' else 'workout' end,
        case when v_expected_id is null then null else v_pref.session_minutes end,
        v_date, v_date
      ) returning schedule_id into v_schedule_id;
      if v_expected_id is not null then
        insert into public.plan_exercise (
          schedule_id, exercise_id, sets, repetitions, rest_seconds, exercise_order
        )
        select v_schedule_id, r.exercise_id, r.sets, r.repetitions,
               r.rest_seconds, r.exercise_order
        from public.routine_exercise r where r.routine_day_id = v_expected_id;
      end if;
    end if;
  end loop;
  return jsonb_build_object('workout_plan_id', p_plan_id);
end;
$$;
revoke all on function public.initialize_workout_schedule(uuid,uuid,date,jsonb)
  from public, anon, authenticated;
grant execute on function public.initialize_workout_schedule(uuid,uuid,date,jsonb)
  to service_role;

commit;
