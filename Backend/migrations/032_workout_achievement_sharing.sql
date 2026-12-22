-- Owner-applied after 031. No historical logs are rewritten.
begin;

alter table public.workout_log add column achievement_summary jsonb;
alter table public.post
  add column workout_log_id uuid unique references public.workout_log(log_id) on delete restrict,
  add column achievement jsonb,
  add constraint post_achievement_pair check (
    (workout_log_id is null and achievement is null) or
    (workout_log_id is not null and achievement is not null and
     jsonb_typeof(achievement) = 'object' and achievement->>'version' = '1'
     and achievement->>'template' in ('perf','min','streak'))
  );
-- Keep the original content constraint for ordinary posts, allow a card-only post.
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid='public.post'::regclass
    and contype='c' and pg_get_constraintdef(oid) like '%image_path%caption%streak_count%'
  loop execute format('alter table public.post drop constraint %I',c.conname); end loop;
end $$;
alter table public.post add constraint post_has_content check (
  image_path is not null or length(btrim(coalesce(caption,''))) > 0
  or streak_count is not null or workout_log_id is not null
);

-- Mirror completion_rules.streak: deduplicate dates across generations, completed
-- beats rest/missed, rest is neutral, missing/past unfinished days break a run.
create function public.achievement_streak(p_user_id uuid,p_date date) returns integer
language sql stable security definer set search_path='' as $$
  with days as (
    select distinct on (s.scheduled_date) s.scheduled_date,s.schedule_type,s.status
    from public.workout_schedule s
    join public.workout_plan p using(workout_plan_id)
    join public.fitness_assessment a using(assessment_id)
    where a.user_id=p_user_id and s.status<>'cancelled' and s.scheduled_date<=p_date
    order by s.scheduled_date,(s.status='completed') desc,
      (s.schedule_type='workout') desc,(s.status='missed') desc
  ), calendar as (
    select d::date as day from generate_series(
      (select min(scheduled_date) from days),p_date,interval '1 day') d
  ), breaks as (
    select max(c.day) as day from calendar c left join days d on d.scheduled_date=c.day
    where d.scheduled_date is null or d.status='missed'
      or (c.day<p_date and d.schedule_type='workout' and d.status<>'completed')
  )
  select count(*)::integer from days
  where status='completed' and schedule_type='workout'
    and scheduled_date>coalesce((select day from breaks),'-infinity'::date);
$$;
revoke all on function public.achievement_streak(uuid,date) from public,anon,authenticated,service_role;

create function public.complete_workout_achievement(
  p_user_id uuid,p_plan_id uuid,p_today date,p_schedule_id uuid,
  p_expected_revision bigint,p_duration_minutes smallint,
  p_duration_seconds integer default null,p_progress jsonb default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_zone text; v_title text; v_pref public.schedule_preference%rowtype;
  v_day public.workout_schedule%rowtype; v_log public.workout_log%rowtype;
  v_total integer; v_sets integer; v_done integer; v_sets_done integer; v_skipped integer;
  v_summary jsonb; v_item jsonb;
begin
  perform public.assert_active_workout_plan(p_user_id,p_plan_id,p_schedule_id);
  select u.timezone into v_zone from public.workout_plan p
    join public.fitness_assessment a using(assessment_id)
    join public.app_user u using(user_id)
    where p.workout_plan_id=p_plan_id and a.user_id=p_user_id
      and u.account_status='active' for update of p;
  if not found then raise sqlstate 'PT403' using message='Workout unavailable'; end if;
  select * into v_pref from public.schedule_preference where workout_plan_id=p_plan_id for update;
  if not found then raise sqlstate 'PT409' using message='Schedule unavailable'; end if;
  select * into v_day from public.workout_schedule
    where schedule_id=p_schedule_id and workout_plan_id=p_plan_id for update;
  if not found then raise sqlstate 'PT404' using message='Workout not found'; end if;
  select * into v_log from public.workout_log where schedule_id=p_schedule_id;
  if found then
    if v_day.status<>'completed' or v_day.schedule_type<>'workout' then
      raise sqlstate 'PT409' using message='Completion history changed';
    end if;
    return jsonb_build_object('log_id',v_log.log_id,'schedule_id',p_schedule_id,
      'completed_at',v_log.completed_at,'duration_minutes',v_log.duration,
      'summary',v_log.achievement_summary,'revision',v_pref.revision,'created',false);
  end if;
  if p_today is distinct from timezone(v_zone,now())::date
    or v_pref.revision is distinct from p_expected_revision then
    raise sqlstate 'PT409' using message='Schedule or local day changed';
  end if;
  if (p_duration_minutes is not null and p_duration_minutes not between 1 and 600)
    or (p_duration_seconds is not null and (p_duration_seconds not between 0 and 36000
      or p_duration_minutes is distinct from greatest(1,round(p_duration_seconds/60.0)::integer))) then
    raise sqlstate 'PT422' using message='Invalid duration';
  end if;
  if v_day.scheduled_date<>p_today or v_day.status<>'planned'
    or v_day.schedule_type<>'workout' or v_day.routine_day_id is null then
    raise sqlstate 'PT409' using message='Workout unavailable for completion';
  end if;
  select count(*),sum(sets) into v_total,v_sets from public.plan_exercise where schedule_id=p_schedule_id;
  if v_total=0 then raise sqlstate 'PT409' using message='Exercise snapshot unavailable'; end if;
  if p_progress is not null then
    if jsonb_typeof(p_progress)<>'array' or jsonb_array_length(p_progress)<>v_total or v_total>100 then
      raise sqlstate 'PT422' using message='Invalid exercise progress';
    end if;
    for v_item in select value from jsonb_array_elements(p_progress) loop
      if jsonb_typeof(v_item)<>'object'
        or (select count(*) from jsonb_object_keys(v_item))<>3
        or not (v_item ?& array['id','setsDone','skipped'])
        or jsonb_typeof(v_item->'id')<>'string'
        or coalesce(v_item->>'setsDone','') !~ '^[0-9]{1,4}$'
        or jsonb_typeof(v_item->'setsDone')<>'number'
        or jsonb_typeof(v_item->'skipped')<>'boolean' then
        raise sqlstate 'PT422' using message='Invalid exercise progress';
      end if;
    end loop;
    if (select count(distinct value->>'id') from jsonb_array_elements(p_progress))<>v_total
      or exists (
        select 1 from jsonb_array_elements(p_progress) r
        left join public.plan_exercise e on e.schedule_id=p_schedule_id and e.plan_exercise_id::text=r->>'id'
        where e.plan_exercise_id is null or (r->>'setsDone')::integer>e.sets
          or ((r->>'skipped')::boolean and (r->>'setsDone')::integer=e.sets)
      ) then raise sqlstate 'PT422' using message='Progress does not match workout'; end if;
    select count(*) filter (where (r->>'setsDone')::integer=e.sets),
      sum((r->>'setsDone')::integer),count(*) filter (where (r->>'skipped')::boolean)
      into v_done,v_sets_done,v_skipped
      from jsonb_array_elements(p_progress) r
      join public.plan_exercise e on e.plan_exercise_id::text=r->>'id' and e.schedule_id=p_schedule_id;
  end if;
  select title into v_title from public.routine_day where routine_day_id=v_day.routine_day_id;
  update public.workout_schedule set status='completed' where schedule_id=p_schedule_id;
  v_summary := jsonb_build_object('version',1,'title',v_title,'date',v_day.scheduled_date,
    'timeZone',v_zone,'completedAt',now(),'durationMinutes',p_duration_minutes,
    'durationSeconds',p_duration_seconds,'exercisesTotal',v_total,'setsTotal',v_sets,
    'exercisesDone',v_done,'setsDone',v_sets_done,'skipped',v_skipped,
    'streak',public.achievement_streak(p_user_id,p_today));
  insert into public.workout_log(schedule_id,completed_at,duration,status,achievement_summary)
    values(p_schedule_id,now(),p_duration_minutes,'completed',v_summary) returning * into v_log;
  update public.schedule_preference set revision=revision+1 where workout_plan_id=p_plan_id returning * into v_pref;
  return jsonb_build_object('log_id',v_log.log_id,'schedule_id',p_schedule_id,
    'completed_at',v_log.completed_at,'duration_minutes',v_log.duration,
    'summary',v_summary,'revision',v_pref.revision,'created',true);
end $$;
revoke all on function public.complete_workout_achievement(uuid,uuid,date,uuid,bigint,smallint,integer,jsonb)
  from public,anon,authenticated;
grant execute on function public.complete_workout_achievement(uuid,uuid,date,uuid,bigint,smallint,integer,jsonb)
  to service_role;
-- Old callers keep the same arguments/behavior and now receive a summary with
-- unknown reported counts. No post-completion UPDATE bypass of log immutability.
create or replace function public.complete_workout_occurrence(
  p_user_id uuid,p_plan_id uuid,p_today date,p_schedule_id uuid,
  p_expected_revision bigint,p_duration_minutes smallint
) returns jsonb language sql security definer set search_path='' as $$
  select public.complete_workout_achievement(p_user_id,p_plan_id,p_today,p_schedule_id,
    p_expected_revision,p_duration_minutes,null,null);
$$;

create function public.read_workout_achievement(p_user_id uuid,p_log_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_summary jsonb; v_post public.post%rowtype;
begin
  if (select auth.role()) is distinct from 'service_role' or not exists(
    select 1 from public.app_user where user_id=p_user_id and account_status='active'
  ) then raise sqlstate 'PT403' using message='Access denied'; end if;
  select coalesce(l.achievement_summary,jsonb_build_object(
    'version',1,'title',d.title,'date',s.scheduled_date,'completedAt',l.completed_at,
    'timeZone',null,'durationMinutes',l.duration,'durationSeconds',null,
    'exercisesDone',null,'setsDone',null,'skipped',null,'streak',null,
    'exercisesTotal',(select count(*) from public.plan_exercise e where e.schedule_id=s.schedule_id),
    'setsTotal',(select sum(sets) from public.plan_exercise e where e.schedule_id=s.schedule_id)
  )) into v_summary from public.workout_log l
    join public.workout_schedule s using(schedule_id)
    join public.workout_plan p using(workout_plan_id)
    join public.fitness_assessment a using(assessment_id)
    join public.routine_day d on d.routine_day_id=s.routine_day_id
    where l.log_id=p_log_id and a.user_id=p_user_id and s.status='completed';
  if not found then raise sqlstate 'PT404' using message='Workout unavailable'; end if;
  select * into v_post from public.post where workout_log_id=p_log_id;
  return jsonb_build_object('logId',p_log_id,'summary',v_summary,
    'publication',jsonb_build_object('state',case when not found then 'unshared'
      when v_post.moderation_status='visible' then 'visible' else 'removed' end,
      'postId',case when v_post.moderation_status='visible' then v_post.post_id end));
end $$;
revoke all on function public.read_workout_achievement(uuid,uuid) from public,anon,authenticated;
grant execute on function public.read_workout_achievement(uuid,uuid) to service_role;

create function public.publish_workout_achievement(
  p_user_id uuid,p_log_id uuid,p_template text,p_caption text,p_photo_id uuid default null,
  p_x numeric default 50,p_y numeric default 50,p_zoom numeric default 1
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_data jsonb; v_photo public.community_photo_upload%rowtype; v_post uuid;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message='Trusted backend required';
  end if;
  perform 1 from public.app_user where user_id=p_user_id and account_status='active' for update;
  if not found then raise sqlstate 'PT403' using message='Account unavailable'; end if;
  v_data:=public.read_workout_achievement(p_user_id,p_log_id);
  -- Resolve retries BEFORE checking a photo that is now already attached/expired.
  if v_data->'publication'->>'state'<>'unshared' then
    return (v_data->'publication') || jsonb_build_object('created',false);
  end if;
  if p_template is null or p_template not in ('perf','min','streak')
    or length(coalesce(p_caption,''))>500
    or p_x is null or p_y is null or p_zoom is null
    or not (p_x between 0 and 100 and p_y between 0 and 100 and p_zoom between 1 and 2.5) then
    raise sqlstate 'PT422' using message='Invalid achievement settings';
  end if;
  if p_photo_id is not null then
    select * into v_photo from public.community_photo_upload where photo_id=p_photo_id
      and user_id=p_user_id and post_id is null for update;
    if not found then raise sqlstate 'PT409' using message='Photo unavailable'; end if;
    if v_photo.cleanup_claimed_at is not null or v_photo.expires_at<=clock_timestamp() then
      raise sqlstate 'PT409' using message='Photo unavailable';
    end if;
  else p_x:=50; p_y:=50; p_zoom:=1;
  end if;
  insert into public.post(user_id,caption,image_path,workout_log_id,achievement)
    values(p_user_id,nullif(btrim(p_caption),''),v_photo.image_path,p_log_id,
      jsonb_build_object('version',1,'template',p_template,'summary',v_data->'summary',
        'photo',jsonb_build_object('x',p_x,'y',p_y,'zoom',p_zoom))) returning post_id into v_post;
  if p_photo_id is not null then
    update public.community_photo_upload set post_id=v_post where photo_id=p_photo_id;
  end if;
  return jsonb_build_object('postId',v_post,'state','visible','created',true);
end $$;
revoke all on function public.publish_workout_achievement(uuid,uuid,text,text,uuid,numeric,numeric,numeric)
  from public,anon,authenticated;
grant execute on function public.publish_workout_achievement(uuid,uuid,text,text,uuid,numeric,numeric,numeric)
  to service_role;

create function public.guard_achievement_post() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' and new.workout_log_id is not null and
    (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message='Trusted publishing required';
  elsif tg_op='UPDATE' and (old.workout_log_id is distinct from new.workout_log_id
    or old.achievement is distinct from new.achievement
    or (old.workout_log_id is not null and (old.user_id is distinct from new.user_id
      or old.image_path is distinct from new.image_path))) then
    raise sqlstate 'PT409' using message='Achievement is immutable';
  elsif tg_op='DELETE' and old.workout_log_id is not null then
    raise sqlstate 'PT409' using message='Achievement publication history is retained';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.guard_achievement_post() from public,anon,authenticated;
create trigger guard_achievement_post before insert or update or delete on public.post
  for each row execute function public.guard_achievement_post();

-- Extend serializers without replacing their reviewed visibility/pagination logic.
alter function public.community_post_data(uuid,uuid) rename to community_post_data_pre032;
create function public.community_post_data(p_post_id uuid,p_viewer_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select public.community_post_data_pre032(p_post_id,p_viewer_id) ||
    jsonb_build_object('achievement',p.achievement) from public.post p where p.post_id=p_post_id;
$$;
revoke all on function public.community_post_data(uuid,uuid) from public,anon,authenticated,service_role;

alter function public.get_my_community_profile_posts(integer) rename to get_my_community_profile_posts_pre032;
create function public.get_my_community_profile_posts(p_limit integer default 100) returns jsonb
language sql stable security definer set search_path='' as $$
  select v.data || jsonb_build_object('posts',coalesce((
    select jsonb_agg(item || jsonb_build_object('achievement',p.achievement) order by ord)
    from jsonb_array_elements(v.data->'posts') with ordinality r(item,ord)
    join public.post p on p.post_id=(item->>'id')::uuid
  ),'[]'::jsonb)) from (select public.get_my_community_profile_posts_pre032(p_limit) data) v;
$$;
revoke all on function public.get_my_community_profile_posts(integer) from public,anon,authenticated;
grant execute on function public.get_my_community_profile_posts(integer) to authenticated;
revoke all on function public.get_my_community_profile_posts_pre032(integer) from public,anon,authenticated;

alter function public.read_community_member_profile(uuid,uuid,timestamptz,uuid)
  rename to read_community_member_profile_pre032;
create function public.read_community_member_profile(
  p_viewer_id uuid,p_member_id uuid,p_cursor_at timestamptz default null,p_cursor_id uuid default null
) returns jsonb language sql stable security definer set search_path='' as $$
  select v.data || jsonb_build_object('posts',coalesce((
    select jsonb_agg(item || jsonb_build_object('achievement',p.achievement) order by ord)
    from jsonb_array_elements(v.data->'posts') with ordinality r(item,ord)
    join public.post p on p.post_id=(item->>'id')::uuid
  ),'[]'::jsonb)) from (
    select public.read_community_member_profile_pre032(p_viewer_id,p_member_id,p_cursor_at,p_cursor_id) data
  ) v;
$$;
revoke all on function public.read_community_member_profile(uuid,uuid,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.read_community_member_profile(uuid,uuid,timestamptz,uuid) to service_role;
revoke all on function public.read_community_member_profile_pre032(uuid,uuid,timestamptz,uuid) from public,anon,authenticated,service_role;

create or replace function public.update_community_post(p_post_id uuid,p_caption text) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_caption text:=btrim(coalesce(p_caption,''));
begin
  if auth.uid() is null or not exists(select 1 from public.app_user
    where user_id=auth.uid() and account_status='active') then
    raise exception 'Access denied' using errcode='42501';
  end if;
  if length(v_caption)>500 then raise exception 'Caption exceeds 500 characters' using errcode='22023'; end if;
  update public.post set caption=v_caption,updated_at=clock_timestamp()
    where post_id=p_post_id and user_id=auth.uid() and moderation_status='visible'
      and (v_caption<>'' or image_path is not null or workout_log_id is not null)
      and caption is distinct from v_caption;
  return found;
end $$;
commit;
