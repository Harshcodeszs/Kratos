-- Owner-applied only, after 007. No client write privileges are added.
begin;

create function public.adjust_workout_schedule(
  p_user_id uuid, p_plan_id uuid, p_today date, p_expected_revision bigint,
  p_existing jsonb, p_days jsonb, p_minutes smallint,
  p_proposed jsonb, p_fallback boolean
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_pref public.schedule_preference%rowtype;
  v_zone text;
  v_start date;
  v_end date;
  v_date date;
  v_old public.workout_schedule%rowtype;
  v_current jsonb;
  v_expected jsonb := '[]'::jsonb;
  v_routine uuid[];
  v_outstanding uuid[];
  v_slots integer := 0;
  v_position integer := 0;
  v_next_position integer := 0;
  v_target uuid;
  v_source public.workout_schedule%rowtype;
  v_new_id uuid;
  v_day_name text;
  v_changed boolean := false;
  v_fallback boolean;
  v_count integer;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  -- Same plan lock as initialization: no partial view or competing confirmation.
  select u.timezone into v_zone
  from public.workout_plan p
  join public.fitness_assessment a on a.assessment_id = p.assessment_id
  join public.app_user u on u.user_id = a.user_id
  where p.workout_plan_id = p_plan_id and a.user_id = p_user_id
    and u.account_status = 'active'
  for update of p;
  if not found then
    raise sqlstate 'PT403' using message = 'Workout plan unavailable';
  end if;
  if p_today is distinct from timezone(v_zone, now())::date then
    raise sqlstate 'PT409' using message = 'Local day changed';
  end if;
  select * into v_pref from public.schedule_preference
  where workout_plan_id = p_plan_id for update;
  if not found or v_pref.revision is distinct from p_expected_revision then
    raise sqlstate 'PT409' using message = 'Schedule revision changed';
  end if;
  select array_agg(d.routine_day_id order by d.day_order) into v_routine
  from public.routine_day d where d.workout_plan_id = p_plan_id;
  if coalesce(array_length(v_routine, 1), 0) not between 1 and 5
     or p_days is null or not public.valid_weekdays(p_days)
     or jsonb_array_length(p_days) < array_length(v_routine, 1)
     or p_minutes not in (30, 45, 60, 75)
     or p_minutes is null then
    raise sqlstate 'PT422' using message = 'Invalid availability';
  end if;
  v_start := p_today - (extract(isodow from p_today)::integer - 1);
  v_end := v_start + 13;
  -- Lock all active rows before comparing snapshots. Cancelled history stays untouched.
  perform 1 from public.workout_schedule s
  where s.workout_plan_id = p_plan_id and s.status <> 'cancelled'
    and s.scheduled_date between p_today and v_end
  for update;
  select count(*), coalesce(jsonb_agg(jsonb_build_object(
    'schedule_id', s.schedule_id, 'scheduled_date', s.scheduled_date,
    'routine_day_id', s.routine_day_id, 'status', s.status,
    'workout_duration', s.workout_duration) order by s.scheduled_date), '[]'::jsonb)
    into v_count, v_current
  from public.workout_schedule s
  where s.workout_plan_id = p_plan_id and s.status <> 'cancelled'
    and s.scheduled_date between p_today and v_end;
  if v_count <> (v_end - p_today + 1) or v_current is distinct from p_existing then
    raise sqlstate 'PT409' using message = 'Schedule rows changed';
  end if;
  select array_agg(s.routine_day_id order by s.scheduled_date) into v_outstanding
  from public.workout_schedule s
  where s.workout_plan_id = p_plan_id and s.status = 'planned'
    and s.schedule_type = 'workout'
    and s.scheduled_date > p_today and s.scheduled_date <= v_start + 6;
  for v_date in select generate_series(p_today + 1, v_start + 6, interval '1 day')::date loop
    v_day_name := (array['mon','tue','wed','thu','fri','sat','sun'])
      [extract(isodow from v_date)::integer];
    if exists (select 1 from jsonb_array_elements_text(p_days) as choice(value)
               where choice.value = v_day_name)
       and exists (select 1 from public.workout_schedule s
                   where s.workout_plan_id = p_plan_id and s.scheduled_date = v_date
                     and s.status = 'planned') then
      v_slots := v_slots + 1;
    end if;
  end loop;
  v_fallback := v_slots < coalesce(array_length(v_outstanding, 1), 0);
  if v_fallback is distinct from p_fallback then
    raise sqlstate 'PT409' using message = 'Availability preview changed';
  end if;
  for v_date in select generate_series(p_today, v_end, interval '1 day')::date loop
    select * into v_old from public.workout_schedule s
    where s.workout_plan_id = p_plan_id and s.scheduled_date = v_date
      and s.status <> 'cancelled';
    if not found then
      raise sqlstate 'PT409' using message = 'Schedule date changed';
    end if;
    v_target := null;
    if v_date = p_today or (v_date <= v_start + 6 and
         (v_fallback or v_old.status <> 'planned')) then
      v_target := v_old.routine_day_id;
    else
      v_day_name := (array['mon','tue','wed','thu','fri','sat','sun'])
        [extract(isodow from v_date)::integer];
      if exists (select 1 from jsonb_array_elements_text(p_days) as choice(value)
                 where choice.value = v_day_name) then
        if v_date <= v_start + 6 then
          v_position := v_position + 1;
          if v_position <= coalesce(array_length(v_outstanding, 1), 0) then
            v_target := v_outstanding[v_position];
          end if;
        else
          v_next_position := v_next_position + 1;
          if v_next_position <= array_length(v_routine, 1) then
            v_target := v_routine[v_next_position];
          end if;
        end if;
      end if;
    end if;
    v_expected := v_expected || jsonb_build_array(jsonb_build_object(
      'scheduled_date', v_date, 'routine_day_id', v_target));
    if v_date > p_today and v_old.status <> 'planned'
       and v_target is distinct from v_old.routine_day_id then
      raise sqlstate 'PT409' using message = 'Protected workout changed';
    end if;
  end loop;
  if v_expected is distinct from p_proposed then
    raise sqlstate 'PT409' using message = 'Availability preview changed';
  end if;
  -- No-op, including reordered weekday choices, leaves the revision untouched.
  if v_pref.session_minutes = p_minutes
     and v_pref.available_days @> p_days and p_days @> v_pref.available_days
     and not exists (
       select 1 from jsonb_array_elements(v_expected) as item(value)
       join public.workout_schedule s
         on s.workout_plan_id = p_plan_id
        and s.scheduled_date = (item.value->>'scheduled_date')::date
        and s.status <> 'cancelled'
       where s.routine_day_id is distinct from (item.value->>'routine_day_id')::uuid
     ) then
    return jsonb_build_object('workout_plan_id', p_plan_id,
                              'revision', v_pref.revision, 'changed', false);
  end if;
  -- Cancel only changed, planned future rows. Do not delete snapshots or logs.
  for v_date in select generate_series(p_today + 1, v_end, interval '1 day')::date loop
    select * into v_old from public.workout_schedule s
    where s.workout_plan_id = p_plan_id and s.scheduled_date = v_date
      and s.status <> 'cancelled';
    select (item.value->>'routine_day_id')::uuid into v_target
    from jsonb_array_elements(v_expected) as item(value)
    where item.value->>'scheduled_date' = v_date::text;
    if v_old.routine_day_id is not distinct from v_target then
      continue;
    end if;
    if v_old.status <> 'planned' then
      raise sqlstate 'PT409' using message = 'Protected workout changed';
    end if;
    v_source := null;
    if v_target is not null then
      select * into v_source from public.workout_schedule s
      where s.workout_plan_id = p_plan_id and s.routine_day_id = v_target
        and s.scheduled_date between v_start and
          case when v_date <= v_start + 6 then v_start + 6 else v_end end
        and s.scheduled_date >= case when v_date <= v_start + 6 then p_today else v_start + 7 end
      order by (s.status = 'cancelled'), s.scheduled_date limit 1;
    end if;
    update public.workout_schedule set status = 'cancelled',
      rescheduled_at = now() where schedule_id = v_old.schedule_id;
    insert into public.workout_schedule (
      workout_plan_id, routine_day_id, schedule_type, workout_duration,
      scheduled_date, original_date, rescheduled_from_id, rescheduled_at
    ) values (
      p_plan_id, v_target, case when v_target is null then 'rest' else 'workout' end,
      case when v_target is null then null else
        coalesce(v_source.workout_duration,
          (select target_minutes from public.routine_day where routine_day_id = v_target)) end,
      v_date, case when v_target is null then v_date
                    else coalesce(v_source.original_date, v_date) end,
      coalesce(v_source.schedule_id, v_old.schedule_id), now()
    ) returning schedule_id into v_new_id;
    if v_target is not null then
      insert into public.plan_exercise (
        schedule_id, exercise_id, sets, repetitions, rest_seconds, exercise_order
      ) select v_new_id, r.exercise_id, r.sets, r.repetitions,
               r.rest_seconds, r.exercise_order
        from public.routine_exercise r where r.routine_day_id = v_target;
    end if;
    v_changed := true;
  end loop;
  update public.schedule_preference set available_days = p_days,
    session_minutes = p_minutes, revision = revision + 1
    where workout_plan_id = p_plan_id returning * into v_pref;
  return jsonb_build_object('workout_plan_id', p_plan_id,
                            'revision', v_pref.revision, 'changed', true);
end;
$$;
revoke all on function public.adjust_workout_schedule(
  uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean
) from public, anon, authenticated;
grant execute on function public.adjust_workout_schedule(
  uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean
) to service_role;

commit;
