-- Owner-applied only after 008. Retain prior occurrences and snapshots.
begin;

do $$
begin
  if to_regprocedure('public.adjust_workout_schedule(uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean)') is null then
    raise exception 'Verify migration 008 before shortening';
  end if;
end $$;

alter table public.workout_schedule
  add column shortened_from_id uuid references public.workout_schedule(schedule_id) on delete restrict,
  add column shortened_at timestamptz,
  add constraint schedule_shortening_pair check (
    (shortened_from_id is null) = (shortened_at is null)
    and (shortened_from_id is null or (schedule_type = 'workout' and routine_day_id is not null))
  );

create function public.check_shortening_source() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.shortened_from_id is distinct from old.shortened_from_id
       or new.shortened_at is distinct from old.shortened_at) then
    raise exception 'Shortening provenance cannot change';
  end if;
  if new.shortened_from_id is not null and not exists (
    select 1 from public.workout_schedule s
    where s.schedule_id = new.shortened_from_id and s.workout_plan_id = new.workout_plan_id
      and s.routine_day_id = new.routine_day_id and s.status = 'cancelled'
      and s.shortened_from_id is null
  ) then
    raise exception 'Invalid shortening source';
  end if;
  return new;
end $$;
create trigger check_shortening_source
before insert or update of shortened_from_id, shortened_at, workout_plan_id, routine_day_id
on public.workout_schedule for each row execute function public.check_shortening_source();
revoke all on function public.check_shortening_source() from public, anon, authenticated;

-- The owner-checked caller supplies only a deterministic proposal; verify its
-- subset, provenance, source and estimated duration again under the plan lock.
create function public.replace_shortened_occurrence(
  p_user_id uuid, p_plan_id uuid, p_today date, p_schedule_id uuid,
  p_expected_revision bigint, p_source jsonb, p_proposed jsonb,
  p_minutes integer, p_restore boolean
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_zone text;
  v_pref public.schedule_preference%rowtype;
  v_old public.workout_schedule%rowtype;
  v_snapshot jsonb;
  v_original jsonb;
  v_new uuid;
  v_seconds integer;
  v_covered text[];
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  select u.timezone into v_zone from public.workout_plan p
    join public.fitness_assessment a on a.assessment_id=p.assessment_id
    join public.app_user u on u.user_id=a.user_id
    where p.workout_plan_id=p_plan_id and a.user_id=p_user_id
      and u.account_status='active' for update of p;
  if not found then raise sqlstate 'PT403' using message='Workout plan unavailable'; end if;
  if p_today is distinct from timezone(v_zone,now())::date then
    raise sqlstate 'PT409' using message='Local day changed';
  end if;
  select * into v_pref from public.schedule_preference
    where workout_plan_id=p_plan_id for update;
  if not found or v_pref.revision is distinct from p_expected_revision then
    raise sqlstate 'PT409' using message='Schedule revision changed';
  end if;
  select * into v_old from public.workout_schedule
    where schedule_id=p_schedule_id and workout_plan_id=p_plan_id for update;
  if not found or v_old.status <> 'planned' or v_old.schedule_type <> 'workout'
     or v_old.scheduled_date < p_today
     or exists (select 1 from public.workout_log where schedule_id=p_schedule_id)
     or (p_restore and v_old.shortened_from_id is null)
     or (not p_restore and v_old.shortened_from_id is not null) then
    raise sqlstate 'PT409' using message='Workout no longer eligible';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'schedule_id',e.schedule_id,'exercise_id',e.exercise_id,
    'exercise_order',e.exercise_order,'sets',e.sets,
    'repetitions',e.repetitions,'rest_seconds',e.rest_seconds)
    order by e.exercise_order), '[]'::jsonb) into v_snapshot
  from public.plan_exercise e where e.schedule_id=p_schedule_id;
  if v_snapshot='[]'::jsonb or v_snapshot is distinct from p_source then
    raise sqlstate 'PT409' using message='Exercise snapshot changed';
  end if;
  if jsonb_typeof(p_proposed) is distinct from 'array'
     or jsonb_array_length(p_proposed) not between 1 and 10
     or p_minutes is null or p_minutes <= 0 then
    raise sqlstate 'PT422' using message='Invalid workout alternative';
  end if;
  if p_restore then
    select coalesce(jsonb_agg(jsonb_build_object(
      'routine_day_id',r.routine_day_id,'exercise_id',r.exercise_id,
      'exercise_order',r.exercise_order,'sets',r.sets,
      'repetitions',r.repetitions,'rest_seconds',r.rest_seconds)
      order by r.exercise_order), '[]'::jsonb) into v_original
    from public.routine_exercise r where r.routine_day_id=v_old.routine_day_id;
    if v_original is distinct from p_proposed
       or p_minutes is distinct from (select target_minutes from public.routine_day
                                      where routine_day_id=v_old.routine_day_id) then
      raise sqlstate 'PT409' using message='Original routine changed';
    end if;
  else
    if p_minutes >= v_old.workout_duration
       or exists (
         select 1 from jsonb_array_elements(p_proposed) as item(value)
         where item.value - 'exercise_id' - 'exercise_order' - 'sets'
               - 'repetitions' - 'rest_seconds' <> '{}'::jsonb
           or jsonb_typeof(item.value) <> 'object'
           or not exists (
             select 1 from public.plan_exercise e where e.schedule_id=p_schedule_id
               and e.exercise_id=(item.value->>'exercise_id')::uuid
               and e.exercise_order=(item.value->>'exercise_order')::int
               and e.repetitions=item.value->>'repetitions'
               and (item.value->>'sets')::int between least(e.sets,2) and e.sets
               and (item.value->>'rest_seconds')::int between 30 and e.rest_seconds
           )
       ) or (select count(distinct item.value->>'exercise_id')
             from jsonb_array_elements(p_proposed) as item(value))
             <> jsonb_array_length(p_proposed) then
      raise sqlstate 'PT422' using message='Unsafe shortened snapshot';
    end if;
    select array_agg(distinct muscle) into v_covered
    from jsonb_array_elements(p_proposed) as item(value)
      join public.exercise x on x.exercise_id=(item.value->>'exercise_id')::uuid
      cross join lateral unnest(x.muscle_groups) as muscle;
    if not (select target_muscle_groups <@ coalesce(v_covered,'{}'::text[])
            from public.routine_day where routine_day_id=v_old.routine_day_id) then
      raise sqlstate 'PT422' using message='Target muscles not covered';
    end if;
    select 480 + sum(45 + (item.value->>'sets')::int *
      (case when item.value->>'repetitions' like '% / side'
         then split_part(item.value->>'repetitions',' ',1)::int * 6
       when item.value->>'repetitions' like '% sec'
         then split_part(item.value->>'repetitions',' ',1)::int
       else (item.value->>'repetitions')::int * 3 end)
       + ((item.value->>'sets')::int - 1) * (item.value->>'rest_seconds')::int)
      into v_seconds from jsonb_array_elements(p_proposed) as item(value);
    if (v_seconds + 59) / 60 <> p_minutes then
      raise sqlstate 'PT422' using message='Workout estimate mismatch';
    end if;
  end if;
  update public.workout_schedule set status='cancelled', rescheduled_at=now()
    where schedule_id=p_schedule_id;
  insert into public.workout_schedule (
    workout_plan_id,routine_day_id,schedule_type,workout_duration,scheduled_date,
    original_date,rescheduled_from_id,rescheduled_at,shortened_from_id,shortened_at
  ) values (p_plan_id,v_old.routine_day_id,'workout',p_minutes,v_old.scheduled_date,
    v_old.original_date,p_schedule_id,now(),
    case when p_restore then null else p_schedule_id end,
    case when p_restore then null else now() end) returning schedule_id into v_new;
  insert into public.plan_exercise (
    schedule_id,exercise_id,exercise_order,sets,repetitions,rest_seconds
  ) select v_new,(item.value->>'exercise_id')::uuid,
      (item.value->>'exercise_order')::int,(item.value->>'sets')::int,
      item.value->>'repetitions',(item.value->>'rest_seconds')::int
    from jsonb_array_elements(p_proposed) as item(value);
  update public.schedule_preference set revision=revision+1
    where workout_plan_id=p_plan_id returning * into v_pref;
  return jsonb_build_object('schedule_id',v_new,'revision',v_pref.revision);
end $$;
revoke all on function public.replace_shortened_occurrence(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer,boolean
) from public,anon,authenticated;

create function public.shorten_workout_occurrence(
  p_user_id uuid,p_plan_id uuid,p_today date,p_schedule_id uuid,
  p_expected_revision bigint,p_source jsonb,p_proposed jsonb,p_minutes integer
) returns jsonb language sql security definer set search_path = ''
as $$ select public.replace_shortened_occurrence(
  p_user_id,p_plan_id,p_today,p_schedule_id,p_expected_revision,p_source,
  p_proposed,p_minutes,false) $$;
revoke all on function public.shorten_workout_occurrence(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer
) from public,anon,authenticated;
grant execute on function public.shorten_workout_occurrence(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer
) to service_role;

create function public.restore_workout_occurrence(
  p_user_id uuid,p_plan_id uuid,p_today date,p_schedule_id uuid,
  p_expected_revision bigint,p_source jsonb,p_original jsonb,p_minutes integer
) returns jsonb language sql security definer set search_path = ''
as $$ select public.replace_shortened_occurrence(
  p_user_id,p_plan_id,p_today,p_schedule_id,p_expected_revision,p_source,
  p_original,p_minutes,true) $$;
revoke all on function public.restore_workout_occurrence(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer
) from public,anon,authenticated;
grant execute on function public.restore_workout_occurrence(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer
) to service_role;

-- Migration 008's routine-day placement must use the exact active occurrence
-- from before any writes. Never infer a variant from another week's routine.
create or replace function public.adjust_workout_schedule(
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
  v_sources jsonb;
  v_source_id uuid;
  v_matches integer;
  v_new_id uuid;
  v_day_name text;
  v_changed boolean := false;
  v_fallback boolean;
  v_count integer;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  select u.timezone into v_zone from public.workout_plan p
    join public.fitness_assessment a on a.assessment_id=p.assessment_id
    join public.app_user u on u.user_id=a.user_id
    where p.workout_plan_id=p_plan_id and a.user_id=p_user_id
      and u.account_status='active' for update of p;
  if not found then raise sqlstate 'PT403' using message='Workout plan unavailable'; end if;
  if p_today is distinct from timezone(v_zone,now())::date then
    raise sqlstate 'PT409' using message='Local day changed';
  end if;
  select * into v_pref from public.schedule_preference
    where workout_plan_id=p_plan_id for update;
  if not found or v_pref.revision is distinct from p_expected_revision then
    raise sqlstate 'PT409' using message='Schedule revision changed';
  end if;
  select array_agg(routine_day_id order by day_order) into v_routine
    from public.routine_day where workout_plan_id=p_plan_id;
  if coalesce(array_length(v_routine,1),0) not between 1 and 5
     or p_days is null or not public.valid_weekdays(p_days)
     or jsonb_array_length(p_days) < array_length(v_routine,1)
     or p_minutes not in (30,45,60,75) or p_minutes is null then
    raise sqlstate 'PT422' using message='Invalid availability';
  end if;
  v_start := p_today - (extract(isodow from p_today)::int-1);
  v_end := v_start+13;
  perform 1 from public.workout_schedule s
    where s.workout_plan_id=p_plan_id and s.status<>'cancelled'
      and s.scheduled_date between p_today and v_end for update;
  select count(*),coalesce(jsonb_agg(jsonb_build_object(
    'schedule_id',s.schedule_id,'scheduled_date',s.scheduled_date,
    'routine_day_id',s.routine_day_id,'status',s.status,
    'workout_duration',s.workout_duration) order by s.scheduled_date),'[]'::jsonb)
    into v_count,v_current from public.workout_schedule s
    where s.workout_plan_id=p_plan_id and s.status<>'cancelled'
      and s.scheduled_date between p_today and v_end;
  if v_count<>(v_end-p_today+1) or v_current is distinct from p_existing then
    raise sqlstate 'PT409' using message='Schedule rows changed';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'week',case when s.scheduled_date<v_start+7 then 0 else 1 end,
    'routine_day_id',s.routine_day_id,'schedule_id',s.schedule_id)),'[]'::jsonb)
    into v_sources from public.workout_schedule s
    where s.workout_plan_id=p_plan_id and s.status='planned'
      and s.schedule_type='workout' and s.scheduled_date between p_today and v_end;
  select array_agg(s.routine_day_id order by s.scheduled_date) into v_outstanding
    from public.workout_schedule s where s.workout_plan_id=p_plan_id
      and s.status='planned' and s.schedule_type='workout'
      and s.scheduled_date>p_today and s.scheduled_date<=v_start+6;
  for v_date in select generate_series(p_today+1,v_start+6,interval '1 day')::date loop
    v_day_name := (array['mon','tue','wed','thu','fri','sat','sun'])
      [extract(isodow from v_date)::int];
    if exists (select 1 from jsonb_array_elements_text(p_days) as choice(value)
               where choice.value=v_day_name)
       and exists (select 1 from public.workout_schedule s
                   where s.workout_plan_id=p_plan_id and s.scheduled_date=v_date
                     and s.status='planned') then v_slots := v_slots+1; end if;
  end loop;
  v_fallback := v_slots < coalesce(array_length(v_outstanding,1),0);
  if v_fallback is distinct from p_fallback then
    raise sqlstate 'PT409' using message='Availability preview changed';
  end if;
  for v_date in select generate_series(p_today,v_end,interval '1 day')::date loop
    select * into v_old from public.workout_schedule s
      where s.workout_plan_id=p_plan_id and s.scheduled_date=v_date
        and s.status<>'cancelled';
    if not found then raise sqlstate 'PT409' using message='Schedule date changed'; end if;
    v_target := null;
    if v_date=p_today or (v_date<=v_start+6 and
       (v_fallback or v_old.status<>'planned')) then
      v_target := v_old.routine_day_id;
    else
      v_day_name := (array['mon','tue','wed','thu','fri','sat','sun'])
        [extract(isodow from v_date)::int];
      if exists (select 1 from jsonb_array_elements_text(p_days) as choice(value)
                 where choice.value=v_day_name) then
        if v_date<=v_start+6 then
          v_position := v_position+1;
          if v_position<=coalesce(array_length(v_outstanding,1),0) then
            v_target := v_outstanding[v_position]; end if;
        else
          v_next_position := v_next_position+1;
          if v_next_position<=array_length(v_routine,1) then
            v_target := v_routine[v_next_position]; end if;
        end if;
      end if;
    end if;
    v_expected := v_expected || jsonb_build_array(jsonb_build_object(
      'scheduled_date',v_date,'routine_day_id',v_target));
    if v_date>p_today and v_old.status<>'planned'
       and v_target is distinct from v_old.routine_day_id then
      raise sqlstate 'PT409' using message='Protected workout changed';
    end if;
  end loop;
  if v_expected is distinct from p_proposed then
    raise sqlstate 'PT409' using message='Availability preview changed';
  end if;
  if v_pref.session_minutes=p_minutes
     and v_pref.available_days @> p_days and p_days @> v_pref.available_days
     and not exists (
       select 1 from jsonb_array_elements(v_expected) as item(value)
       join public.workout_schedule s on s.workout_plan_id=p_plan_id
         and s.scheduled_date=(item.value->>'scheduled_date')::date
         and s.status<>'cancelled'
       where s.routine_day_id is distinct from (item.value->>'routine_day_id')::uuid
     ) then
    return jsonb_build_object('workout_plan_id',p_plan_id,
                              'revision',v_pref.revision,'changed',false);
  end if;
  for v_date in select generate_series(p_today+1,v_end,interval '1 day')::date loop
    select * into v_old from public.workout_schedule s where s.workout_plan_id=p_plan_id
      and s.scheduled_date=v_date and s.status<>'cancelled';
    select (item.value->>'routine_day_id')::uuid into v_target
      from jsonb_array_elements(v_expected) as item(value)
      where item.value->>'scheduled_date'=v_date::text;
    if v_old.routine_day_id is not distinct from v_target then continue; end if;
    if v_old.status<>'planned' then
      raise sqlstate 'PT409' using message='Protected workout changed'; end if;
    v_source := null;
    if v_target is not null then
      select count(*),min(item.value->>'schedule_id')::uuid
        into v_matches,v_source_id from jsonb_array_elements(v_sources) as item(value)
        where (item.value->>'week')::int=case when v_date<v_start+7 then 0 else 1 end
          and (item.value->>'routine_day_id')::uuid=v_target;
      if v_matches<>1 then
        raise sqlstate 'PT409' using message='Workout source ambiguous'; end if;
      select * into v_source from public.workout_schedule
        where schedule_id=v_source_id and workout_plan_id=p_plan_id;
      if not found or v_source.routine_day_id is distinct from v_target then
        raise sqlstate 'PT409' using message='Workout source unavailable'; end if;
    end if;
    update public.workout_schedule set status='cancelled',rescheduled_at=now()
      where schedule_id=v_old.schedule_id;
    insert into public.workout_schedule (
      workout_plan_id,routine_day_id,schedule_type,workout_duration,
      scheduled_date,original_date,rescheduled_from_id,rescheduled_at,
      shortened_from_id,shortened_at
    ) values (
      p_plan_id,v_target,case when v_target is null then 'rest' else 'workout' end,
      case when v_target is null then null else v_source.workout_duration end,
      v_date,case when v_target is null then v_date else v_source.original_date end,
      coalesce(v_source.schedule_id,v_old.schedule_id),now(),
      v_source.shortened_from_id,v_source.shortened_at
    ) returning schedule_id into v_new_id;
    if v_target is not null then
      insert into public.plan_exercise (
        schedule_id,exercise_id,sets,repetitions,rest_seconds,exercise_order
      ) select v_new_id,e.exercise_id,e.sets,e.repetitions,e.rest_seconds,e.exercise_order
        from public.plan_exercise e where e.schedule_id=v_source.schedule_id;
      if not found then
        raise sqlstate 'PT409' using message='Workout snapshot unavailable'; end if;
    end if;
    v_changed := true;
  end loop;
  update public.schedule_preference set available_days=p_days,
    session_minutes=p_minutes,revision=revision+1 where workout_plan_id=p_plan_id
    returning * into v_pref;
  return jsonb_build_object('workout_plan_id',p_plan_id,
                            'revision',v_pref.revision,'changed',true);
end $$;

commit;
