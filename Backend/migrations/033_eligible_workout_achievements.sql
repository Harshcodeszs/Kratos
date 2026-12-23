-- Owner-applied after 032. Read-only discovery; publishing remains authoritative.
begin;

create index workout_log_completion_cursor on public.workout_log(completed_at desc,log_id desc);

create function public.list_eligible_workout_achievements(
  p_user_id uuid,p_limit integer default 10,
  p_cursor_at timestamptz default null,p_cursor_id uuid default null
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_items jsonb; v_cursor jsonb;
begin
  if (select auth.role()) is distinct from 'service_role' or not exists(
    select 1 from public.app_user where user_id=p_user_id and account_status='active'
  ) then raise sqlstate 'PT403' using message='Access denied'; end if;
  if p_limit is null or p_limit not between 1 and 20
    or (p_cursor_at is null)<>(p_cursor_id is null)
    or (p_cursor_at is not null and not isfinite(p_cursor_at)) then
    raise sqlstate 'PT422' using message='Invalid workout cursor or limit';
  end if;
  with candidates as materialized (
    select l.log_id,l.completed_at
    from public.workout_log l
    join public.workout_schedule s using(schedule_id)
    join public.workout_plan p using(workout_plan_id)
    join public.fitness_assessment a using(assessment_id)
    join public.routine_day d on d.routine_day_id=s.routine_day_id
    where a.user_id=p_user_id and s.status='completed' and s.schedule_type='workout'
      and not exists(select 1 from public.post posted where posted.workout_log_id=l.log_id)
      and (p_cursor_at is null or (l.completed_at,l.log_id)<(p_cursor_at,p_cursor_id))
    order by l.completed_at desc,l.log_id desc limit p_limit+1
  ), page as materialized (
    select * from candidates order by completed_at desc,log_id desc limit p_limit
  )
  select coalesce(jsonb_agg(
      jsonb_build_object('logId',log_id,
        'summary',public.read_workout_achievement(p_user_id,log_id)->'summary')
      order by completed_at desc,log_id desc),'[]'::jsonb),
    case when (select count(*) from candidates)>p_limit then (
      select jsonb_build_object('completedAt',completed_at,'id',log_id)
      from page order by completed_at,log_id limit 1
    ) end into v_items,v_cursor from page;
  return jsonb_build_object('items',v_items,'nextCursor',v_cursor);
end $$;
revoke all on function public.list_eligible_workout_achievements(uuid,integer,timestamptz,uuid)
  from public,anon,authenticated;
grant execute on function public.list_eligible_workout_achievements(uuid,integer,timestamptz,uuid)
  to service_role;
commit;
