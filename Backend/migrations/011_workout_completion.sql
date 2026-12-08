-- Owner-applied after migration 010. Reuse the existing occurrence and log.
begin;

do $$
begin
  if to_regprocedure('public.reschedule_workout_occurrence(uuid,uuid,date,uuid,date,uuid,date,bigint,jsonb,boolean)') is null
     or to_regprocedure('public.complete_workout_occurrence(uuid,uuid,date,uuid,bigint,smallint)') is not null then
    raise exception 'Verify migration 010 and do not reapply 011';
  end if;
end $$;

create function public.complete_workout_occurrence(
  p_user_id uuid, p_plan_id uuid, p_today date, p_schedule_id uuid,
  p_expected_revision bigint, p_duration_minutes smallint
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_zone text;
  v_pref public.schedule_preference%rowtype;
  v_day public.workout_schedule%rowtype;
  v_log public.workout_log%rowtype;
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
  select * into v_pref from public.schedule_preference
    where workout_plan_id=p_plan_id for update;
  if not found then raise sqlstate 'PT409' using message='Schedule unavailable'; end if;
  select * into v_day from public.workout_schedule
    where schedule_id=p_schedule_id and workout_plan_id=p_plan_id for update;
  if not found then raise sqlstate 'PT404' using message='Workout not found'; end if;
  select * into v_log from public.workout_log where schedule_id=p_schedule_id;
  if found then
    if v_day.status<>'completed' or v_day.schedule_type<>'workout' then
      raise sqlstate 'PT409' using message='Completion history changed';
    end if;
    return jsonb_build_object('schedule_id',p_schedule_id,'completed_at',v_log.completed_at,
      'duration_minutes',v_log.duration,'revision',v_pref.revision,'created',false);
  end if;
  if p_today is distinct from timezone(v_zone,now())::date
     or v_pref.revision is distinct from p_expected_revision then
    raise sqlstate 'PT409' using message='Schedule or local day changed';
  end if;
  if p_duration_minutes is not null and p_duration_minutes not between 1 and 600 then
    raise sqlstate 'PT422' using message='Invalid duration';
  end if;
  if v_day.scheduled_date<>p_today or v_day.status<>'planned'
     or v_day.schedule_type<>'workout' or v_day.routine_day_id is null
     or not exists (select 1 from public.plan_exercise e
                    where e.schedule_id=p_schedule_id) then
    raise sqlstate 'PT409' using message='Workout unavailable for completion';
  end if;
  update public.workout_schedule set status='completed' where schedule_id=p_schedule_id;
  insert into public.workout_log(schedule_id,completed_at,duration,status)
    values (p_schedule_id,now(),p_duration_minutes,'completed')
    returning * into v_log;
  update public.schedule_preference set revision=revision+1
    where workout_plan_id=p_plan_id returning * into v_pref;
  return jsonb_build_object('schedule_id',p_schedule_id,'completed_at',v_log.completed_at,
    'duration_minutes',v_log.duration,'revision',v_pref.revision,'created',true);
end $$;
revoke all on function public.complete_workout_occurrence(
  uuid,uuid,date,uuid,bigint,smallint
) from public,anon,authenticated;
grant execute on function public.complete_workout_occurrence(
  uuid,uuid,date,uuid,bigint,smallint
) to service_role;

commit;
