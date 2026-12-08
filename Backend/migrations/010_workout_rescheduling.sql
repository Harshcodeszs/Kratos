-- Owner-applied only after 009. Keep existing tables, occurrences and history.
begin;

do $$
begin
  if to_regprocedure('public.shorten_workout_occurrence(uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer)') is null
     or to_regprocedure('public.adjust_workout_schedule(uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean)') is null
     or to_regprocedure('public.adjust_workout_schedule_legacy(uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean)') is not null then
    raise exception 'Verify migration 009 and do not reapply 010';
  end if;
end $$;

-- Preserve 009's proven placement rules. The wrapper adds a true no-op for
-- unchanged preferences, so a manual move cannot be undone by an identical PUT.
alter function public.adjust_workout_schedule(
  uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean
) rename to adjust_workout_schedule_legacy;
revoke all on function public.adjust_workout_schedule_legacy(
  uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean
) from public,anon,authenticated,service_role;

create or replace function public.adjust_workout_schedule(
  p_user_id uuid, p_plan_id uuid, p_today date, p_expected_revision bigint,
  p_existing jsonb, p_days jsonb, p_minutes smallint,
  p_proposed jsonb, p_fallback boolean
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_zone text;
  v_pref public.schedule_preference%rowtype;
  v_end date;
  v_rows jsonb;
  v_proposed jsonb;
  v_count integer;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message='Trusted backend required';
  end if;
  select u.timezone into v_zone from public.workout_plan p
    join public.fitness_assessment a on a.assessment_id=p.assessment_id
    join public.app_user u on u.user_id=a.user_id
    where p.workout_plan_id=p_plan_id and a.user_id=p_user_id
      and u.account_status='active' for update of p;
  if not found then raise sqlstate 'PT403' using message='Workout plan unavailable'; end if;
  if p_today is distinct from timezone(v_zone, now())::date then
    raise sqlstate 'PT409' using message='Local day changed';
  end if;
  select * into v_pref from public.schedule_preference
    where workout_plan_id=p_plan_id for update;
  if not found or v_pref.revision is distinct from p_expected_revision then
    raise sqlstate 'PT409' using message='Schedule revision changed';
  end if;
  if p_days is null or not public.valid_weekdays(p_days)
     or p_minutes is null or p_minutes not in (30,45,60,75) then
    raise sqlstate 'PT422' using message='Invalid availability';
  end if;
  if v_pref.session_minutes=p_minutes
     and v_pref.available_days @> p_days and p_days @> v_pref.available_days then
    v_end := p_today-(extract(isodow from p_today)::int-1)+13;
    perform 1 from public.workout_schedule s
      where s.workout_plan_id=p_plan_id and s.status<>'cancelled'
        and s.scheduled_date between p_today and v_end for update;
    select count(*),
      coalesce(jsonb_agg(jsonb_build_object(
        'schedule_id',s.schedule_id,'scheduled_date',s.scheduled_date,
        'routine_day_id',s.routine_day_id,'status',s.status,
        'workout_duration',s.workout_duration) order by s.scheduled_date),'[]'::jsonb),
      coalesce(jsonb_agg(jsonb_build_object(
        'scheduled_date',s.scheduled_date,'routine_day_id',s.routine_day_id)
        order by s.scheduled_date),'[]'::jsonb)
      into v_count,v_rows,v_proposed
    from public.workout_schedule s
    where s.workout_plan_id=p_plan_id and s.status<>'cancelled'
      and s.scheduled_date between p_today and v_end;
    if v_count<>(v_end-p_today+1) or v_rows is distinct from p_existing
       or v_proposed is distinct from p_proposed or p_fallback is distinct from false then
      raise sqlstate 'PT409' using message='Schedule rows changed';
    end if;
    return jsonb_build_object('workout_plan_id',p_plan_id,
                              'revision',v_pref.revision,'changed',false);
  end if;
  return public.adjust_workout_schedule_legacy(
    p_user_id,p_plan_id,p_today,p_expected_revision,p_existing,
    p_days,p_minutes,p_proposed,p_fallback);
end $$;
revoke all on function public.adjust_workout_schedule(
  uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean
) from public,anon,authenticated;
grant execute on function public.adjust_workout_schedule(
  uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean
) to service_role;

create function public.reschedule_workout_occurrence(
  p_user_id uuid, p_plan_id uuid, p_today date,
  p_source_id uuid, p_source_date date, p_target_id uuid, p_target_date date,
  p_expected_revision bigint, p_source_snapshot jsonb,
  p_ack_outside_availability boolean
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_zone text;
  v_pref public.schedule_preference%rowtype;
  v_source public.workout_schedule%rowtype;
  v_target public.workout_schedule%rowtype;
  v_snapshot jsonb;
  v_start date;
  v_end date;
  v_weekday text;
  v_recovery boolean;
  v_new uuid;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message='Trusted backend required';
  end if;
  select u.timezone into v_zone from public.workout_plan p
    join public.fitness_assessment a on a.assessment_id=p.assessment_id
    join public.app_user u on u.user_id=a.user_id
    where p.workout_plan_id=p_plan_id and a.user_id=p_user_id
      and u.account_status='active' for update of p;
  if not found then raise sqlstate 'PT403' using message='Workout plan unavailable'; end if;
  if p_today is distinct from timezone(v_zone, now())::date then
    raise sqlstate 'PT409' using message='Local day changed';
  end if;
  select * into v_pref from public.schedule_preference
    where workout_plan_id=p_plan_id for update;
  if not found or v_pref.revision is distinct from p_expected_revision then
    raise sqlstate 'PT409' using message='Schedule revision changed';
  end if;
  if p_source_id is null or p_target_id is null or p_source_id=p_target_id
     or p_source_date is null or p_target_date is null
     or p_source_date=p_target_date then
    raise sqlstate 'PT422' using message='Invalid dates or occurrences';
  end if;
  v_start := p_today-(extract(isodow from p_today)::int-1);
  v_end := v_start+13;
  v_recovery := p_source_date<p_today;
  if p_source_date<v_start or p_source_date>v_end
     or p_target_date<p_today or p_target_date>v_end
     or p_source_date-(extract(isodow from p_source_date)::int-1)
        <>p_target_date-(extract(isodow from p_target_date)::int-1) then
    raise sqlstate 'PT422' using message='Dates must be in the same eligible week';
  end if;
  v_weekday := (array['mon','tue','wed','thu','fri','sat','sun'])
    [extract(isodow from p_target_date)::int];
  if not exists (select 1 from jsonb_array_elements_text(v_pref.available_days) as day(value)
                 where day.value=v_weekday)
     and p_ack_outside_availability is distinct from true then
    raise sqlstate 'PT422' using message='Confirm the date outside availability';
  end if;
  perform 1 from public.workout_schedule s
    where s.schedule_id in (p_source_id,p_target_id)
      and s.workout_plan_id=p_plan_id order by s.schedule_id for update;
  select * into v_source from public.workout_schedule s
    where s.schedule_id=p_source_id and s.workout_plan_id=p_plan_id;
  select * into v_target from public.workout_schedule s
    where s.schedule_id=p_target_id and s.workout_plan_id=p_plan_id;
  if v_source.schedule_id is null or v_target.schedule_id is null
     or v_source.scheduled_date is distinct from p_source_date
     or v_target.scheduled_date is distinct from p_target_date
     or v_source.schedule_type<>'workout' or v_source.routine_day_id is null
     or v_target.schedule_type<>'rest' or v_target.status<>'planned'
     or (v_recovery and v_source.status not in ('planned','missed'))
     or (not v_recovery and v_source.status<>'planned')
     or exists (select 1 from public.workout_log l
                where l.schedule_id in (p_source_id,p_target_id)) then
    raise sqlstate 'PT409' using message='Workout or rest day changed';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'schedule_id',e.schedule_id,'exercise_id',e.exercise_id,
    'exercise_order',e.exercise_order,'sets',e.sets,
    'repetitions',e.repetitions,'rest_seconds',e.rest_seconds)
    order by e.exercise_order),'[]'::jsonb) into v_snapshot
    from public.plan_exercise e where e.schedule_id=p_source_id;
  if v_snapshot='[]'::jsonb or v_snapshot is distinct from p_source_snapshot
     or exists (select 1 from public.plan_exercise e where e.schedule_id=p_target_id) then
    raise sqlstate 'PT409' using message='Exercise snapshot changed';
  end if;
  if v_recovery then
    update public.workout_schedule set status='missed'
      where schedule_id=p_source_id and status='planned';
  else
    update public.workout_schedule set status='cancelled',rescheduled_at=now()
      where schedule_id=p_source_id;
    insert into public.workout_schedule (
      workout_plan_id,schedule_type,workout_duration,scheduled_date,original_date,
      rescheduled_from_id,rescheduled_at
    ) values (p_plan_id,'rest',null,p_source_date,p_source_date,p_source_id,now());
  end if;
  update public.workout_schedule set status='cancelled',rescheduled_at=now()
    where schedule_id=p_target_id;
  insert into public.workout_schedule (
    workout_plan_id,routine_day_id,schedule_type,workout_duration,
    scheduled_date,original_date,rescheduled_from_id,rescheduled_at,
    shortened_from_id,shortened_at
  ) values (
    p_plan_id,v_source.routine_day_id,'workout',v_source.workout_duration,
    p_target_date,v_source.original_date,p_source_id,now(),
    v_source.shortened_from_id,v_source.shortened_at
  ) returning schedule_id into v_new;
  insert into public.plan_exercise (
    schedule_id,exercise_id,exercise_order,sets,repetitions,rest_seconds
  ) select v_new,e.exercise_id,e.exercise_order,e.sets,e.repetitions,e.rest_seconds
    from public.plan_exercise e where e.schedule_id=p_source_id;
  update public.schedule_preference set revision=revision+1
    where workout_plan_id=p_plan_id returning * into v_pref;
  return jsonb_build_object('schedule_id',v_new,'revision',v_pref.revision);
end $$;
revoke all on function public.reschedule_workout_occurrence(
  uuid,uuid,date,uuid,date,uuid,date,bigint,jsonb,boolean
) from public,anon,authenticated;
grant execute on function public.reschedule_workout_occurrence(
  uuid,uuid,date,uuid,date,uuid,date,bigint,jsonb,boolean
) to service_role;

commit;
