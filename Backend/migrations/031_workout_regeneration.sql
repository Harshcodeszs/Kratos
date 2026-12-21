-- 030 is reserved for the avatar permission correction. This migration
-- builds on 017 and the current schedule initializer (027).
begin;

alter table public.nutrition_plan
  add constraint nutrition_plan_origin_assessment_unique
    unique (generation_id, assessment_id, nutrition_id);

alter table public.plan_generation
  add column regenerated_from uuid,
  add column nutrition_origin_id uuid,
  add column nutrition_owner_generation_id uuid
    generated always as (coalesce(nutrition_origin_id, generation_id)) stored,
  add constraint generation_regeneration_source_fk
    foreign key (regenerated_from, assessment_id)
    references public.plan_generation(generation_id, assessment_id),
  add constraint generation_carry_forward_check
    check ((regenerated_from is null and nutrition_origin_id is null)
      or (regenerated_from is not null and nutrition_origin_id is not null and nutrition_id is not null)),
  drop constraint generation_nutrition_fk,
  add constraint generation_nutrition_fk
    foreign key (nutrition_owner_generation_id, assessment_id, nutrition_id)
    references public.nutrition_plan(generation_id, assessment_id, nutrition_id)
    on delete restrict deferrable initially deferred;

create function public.guard_workout_nutrition_carry_forward() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.regenerated_from is distinct from old.regenerated_from
       or new.nutrition_origin_id is distinct from old.nutrition_origin_id
       or (old.regenerated_from is not null and new.nutrition_id is distinct from old.nutrition_id) then
      raise sqlstate 'PT409' using message = 'Carried nutrition cannot be changed';
    end if;
  elsif new.regenerated_from is not null and not exists (
    select 1 from public.plan_generation g
    where g.generation_id = new.regenerated_from
      and g.assessment_id = new.assessment_id and g.state = 'active'
      and g.assessment_revision = new.assessment_revision
      and g.nutrition_id = new.nutrition_id
      and g.nutrition_owner_generation_id = new.nutrition_origin_id
  ) then
    raise sqlstate 'PT409' using message = 'Carried nutrition is not current';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_workout_nutrition_carry_forward() from public, anon, authenticated;
create trigger guard_workout_nutrition_carry_forward
  before insert or update on public.plan_generation
  for each row execute function public.guard_workout_nutrition_carry_forward();

create table public.workout_regeneration_attempt (
  user_id uuid not null references public.app_user(user_id) on delete restrict,
  request_id uuid not null,
  base_generation_id uuid not null references public.plan_generation(generation_id),
  mode text not null check (mode in ('fresh', 'split', 'refresh')),
  lease_until timestamptz not null,
  finished_at timestamptz,
  success_day date,
  result_plan_id uuid references public.workout_plan(workout_plan_id),
  primary key (user_id, request_id),
  unique (user_id, success_day),
  check ((success_day is null and result_plan_id is null)
    or (success_day is not null and result_plan_id is not null and finished_at is not null))
);
create unique index workout_regeneration_one_running
  on public.workout_regeneration_attempt(user_id) where finished_at is null;
alter table public.workout_regeneration_attempt enable row level security;
revoke all on public.workout_regeneration_attempt from public, anon, authenticated, service_role;

create function public.workout_regeneration_status(p_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_day date := timezone('Asia/Manila', v_now)::date;
  v_retry timestamptz;
  v_pending timestamptz;
  v_revision bigint;
  v_plan uuid;
begin
  if (select auth.role()) is distinct from 'service_role' or not exists (
    select 1 from public.app_user where user_id = p_user_id and account_status = 'active'
  ) then
    raise sqlstate 'PT403' using message = 'Account unavailable';
  end if;
  select max(coalesce(finished_at, lease_until)) + interval '60 seconds'
    into v_retry
    from public.workout_regeneration_attempt
    where user_id = p_user_id and result_plan_id is null
      and (finished_at is not null or lease_until <= v_now);
  select lease_until into v_pending from public.workout_regeneration_attempt
    where user_id = p_user_id and finished_at is null and lease_until > v_now;
  select a.revision, g.workout_plan_id into v_revision, v_plan
    from public.fitness_assessment a join public.plan_generation g
      on g.assessment_id = a.assessment_id and g.assessment_revision = a.revision and g.state = 'active'
    where a.user_id = p_user_id and a.age >= 18 and a.physical_limitations is not null;
  return jsonb_build_object(
    'remaining', case when exists (
      select 1 from public.workout_regeneration_attempt where user_id = p_user_id and success_day = v_day
    ) then 0 else 1 end,
    'resetsAt', (v_day + 1)::timestamp at time zone 'Asia/Manila',
    'retryAt', case when v_retry > v_now then v_retry end,
    'inProgress', v_pending is not null,
    'leaseUntil', v_pending,
    'serverTime', v_now,
    'assessmentRevision', v_revision, 'workoutPlanId', v_plan
  );
end;
$$;

create function public.begin_workout_regeneration(
  p_user_id uuid, p_request_id uuid, p_mode text, p_revision bigint, p_plan_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz;
  v_status jsonb;
  v_base public.plan_generation%rowtype;
  v_attempt public.workout_regeneration_attempt%rowtype;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;

  -- The assessment row is unique per user. Use the same first lock as the
  -- paired generation lifecycle; release it before calling the provider.
  perform 1 from public.fitness_assessment where user_id = p_user_id for update;
  v_now := clock_timestamp();
  v_status := public.workout_regeneration_status(p_user_id);
  select * into v_attempt from public.workout_regeneration_attempt
    where user_id = p_user_id and request_id = p_request_id;
  if found then
    select * into strict v_base from public.plan_generation where generation_id = v_attempt.base_generation_id;
    if v_attempt.mode is distinct from p_mode or v_base.assessment_revision is distinct from p_revision
       or v_base.workout_plan_id is distinct from p_plan_id then
      return jsonb_build_object('state', 'stale', 'availability', v_status);
    end if;
    return jsonb_build_object('state', case when v_attempt.result_plan_id is not null then 'succeeded'
      when v_attempt.finished_at is null and v_attempt.lease_until > v_now then 'in_progress'
      else 'failed' end, 'workoutPlanId', v_attempt.result_plan_id, 'availability', v_status);
  end if;
  if (v_status->>'assessmentRevision')::bigint is distinct from p_revision
     or (v_status->>'workoutPlanId')::uuid is distinct from p_plan_id or p_plan_id is null then
    return jsonb_build_object('state', 'stale', 'availability', v_status);
  end if;
  if (v_status->>'remaining')::int = 0 then
    return jsonb_build_object('state', 'daily_limit', 'availability', v_status);
  elsif (v_status->>'inProgress')::boolean then
    return jsonb_build_object('state', 'busy', 'availability', v_status);
  elsif v_status->>'retryAt' is not null then
    return jsonb_build_object('state', 'cooldown', 'availability', v_status);
  end if;
  update public.workout_regeneration_attempt set finished_at = lease_until
    where user_id = p_user_id and finished_at is null and lease_until <= v_now;
  insert into public.workout_regeneration_attempt (user_id, request_id, mode, base_generation_id, lease_until)
    select p_user_id, p_request_id, p_mode, g.generation_id, v_now + interval '120 seconds'
    from public.plan_generation g where g.workout_plan_id = p_plan_id and g.state = 'active';
  return jsonb_build_object('state', 'started', 'availability', public.workout_regeneration_status(p_user_id));
end;
$$;

create function public.fail_workout_regeneration(p_user_id uuid, p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  perform 1 from public.fitness_assessment where user_id = p_user_id for update;
  update public.workout_regeneration_attempt set finished_at = least(clock_timestamp(), lease_until)
    where user_id = p_user_id and request_id = p_request_id and finished_at is null;
  return public.workout_regeneration_status(p_user_id);
end;
$$;

create function public.finish_workout_regeneration(
  p_user_id uuid, p_request_id uuid, p_plan_name text, p_days jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_assessment public.fitness_assessment%rowtype;
  v_base public.plan_generation%rowtype;
  v_attempt public.workout_regeneration_attempt%rowtype;
  v_new_generation uuid;
  v_plan public.workout_plan%rowtype;
  v_pref public.schedule_preference%rowtype;
  v_available jsonb;
  v_minutes int;
  v_target_minutes int;
  v_zone text;
  v_today date;
  v_storage_days jsonb;
  v_calendar jsonb;
  v_finished timestamptz;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  select * into v_assessment from public.fitness_assessment where user_id = p_user_id for update;
  if not found then raise sqlstate 'PT409' using message = 'Assessment changed'; end if;
  select u.timezone into v_zone
    from public.app_user u where user_id = p_user_id and account_status = 'active' for share;
  if not found then raise sqlstate 'PT403' using message = 'Account unavailable'; end if;
  v_today := timezone(v_zone, now())::date;
  select * into v_attempt from public.workout_regeneration_attempt
    where user_id = p_user_id and request_id = p_request_id for update;
  if not found then raise sqlstate 'PT409' using message = 'Regeneration attempt expired'; end if;
  if v_attempt.result_plan_id is not null then
    return jsonb_build_object('workoutPlanId', v_attempt.result_plan_id,
      'availability', public.workout_regeneration_status(p_user_id));
  end if;
  if v_attempt.finished_at is not null or v_attempt.lease_until <= clock_timestamp() then
    raise sqlstate 'PT409' using message = 'Regeneration attempt expired';
  end if;

  select * into strict v_base from public.plan_generation where generation_id = v_attempt.base_generation_id for update;
  if v_base.state <> 'active' or v_base.assessment_id <> v_assessment.assessment_id
     or v_base.assessment_revision <> v_assessment.revision
     or v_base.assessment_snapshot is distinct from to_jsonb(v_assessment) then
    raise sqlstate 'PT409' using message = 'Assessment or workout plan changed';
  end if;

  -- Serialize with the existing plan -> preference -> occurrence update order.
  perform 1 from public.workout_plan where workout_plan_id = v_base.workout_plan_id for update;
  select * into v_pref from public.schedule_preference
    where workout_plan_id = v_base.workout_plan_id for update;
  v_available := coalesce(v_pref.available_days, v_assessment.available_days);
  v_minutes := coalesce(v_pref.session_minutes, v_assessment.preferred_duration);
  v_target_minutes := least(v_minutes, v_assessment.preferred_duration);
  if jsonb_typeof(p_days) is distinct from 'array'
     or jsonb_array_length(p_days) > jsonb_array_length(v_available) then
    raise sqlstate 'PT422' using message = 'Routine does not fit schedule availability';
  end if;
  if exists (select 1 from jsonb_array_elements(p_days) d
             where d->'target_minutes' is distinct from to_jsonb(v_target_minutes)) then
    raise sqlstate 'PT409' using message = 'Schedule session length changed';
  end if;

  insert into public.plan_generation (
    assessment_id, version, request_id, state, assessment_revision, assessment_snapshot,
    nutrition_id, nutrition_origin_id, regenerated_from
  ) values (
    v_assessment.assessment_id, (select max(version) + 1 from public.plan_generation
      where assessment_id = v_assessment.assessment_id),
    p_request_id, 'draft', v_assessment.revision, to_jsonb(v_assessment),
    v_base.nutrition_id, v_base.nutrition_owner_generation_id, v_base.generation_id
  ) returning generation_id into v_new_generation;
  if v_target_minutes = v_assessment.preferred_duration then
    v_plan := public.save_generation_workout(p_user_id, v_new_generation, p_plan_name, p_days);
  else
    -- The paired saver requires the assessment's duration. Reuse its catalog,
    -- safety and persistence checks, then record the verified shorter target
    -- while the replacement is still a draft inside this transaction.
    select jsonb_agg(jsonb_set(day, '{target_minutes}', to_jsonb(v_assessment.preferred_duration)) order by ord)
      into v_storage_days from jsonb_array_elements(p_days) with ordinality as entry(day, ord);
    v_plan := public.save_generation_workout(p_user_id, v_new_generation, p_plan_name, v_storage_days);
    update public.routine_day set target_minutes = v_target_minutes
      where workout_plan_id = v_plan.workout_plan_id;
    update public.plan_generation set workout_payload = p_days where generation_id = v_new_generation;
  end if;

  -- No plan or schedule changes leave this transaction unless the complete new
  -- schedule is initialized and the attempt is still eligible at the end.
  update public.workout_schedule s set status = 'cancelled'
    where s.workout_plan_id = v_base.workout_plan_id and s.scheduled_date >= v_today
      and s.status = 'planned'
      and not exists (select 1 from public.workout_log l where l.schedule_id = s.schedule_id);
  update public.plan_generation set state = 'stale' where generation_id = v_base.generation_id;
  update public.plan_generation set state = 'active', activated_at = clock_timestamp()
    where generation_id = v_new_generation;
  insert into public.schedule_preference (workout_plan_id, available_days, session_minutes)
    values (v_plan.workout_plan_id, v_available, v_minutes);

  -- Supply the deterministic proposal expected by the existing initializer.
  -- It validates the horizon, protects today's prior completion, and writes
  -- the dated exercise snapshots using the new routine IDs.
  with dates as (
    select v_today + n as day from generate_series(0, 14 - extract(isodow from v_today)::int) n
  ), slots as (
    select day, (array['mon','tue','wed','thu','fri','sat','sun'])[extract(isodow from day)::int]
      = any(array(select jsonb_array_elements_text(v_available))) as available from dates
  ), numbered as (
    select day, available, count(*) filter (where available) over (
      partition by day - (extract(isodow from day)::int - 1) order by day
    ) as slot from slots
  )
  select jsonb_agg(jsonb_build_object('scheduled_date', n.day, 'routine_day_id', d.routine_day_id) order by n.day)
    into v_calendar from numbered n left join public.routine_day d
      on n.available and d.workout_plan_id = v_plan.workout_plan_id and d.day_order = n.slot;
  perform public.initialize_workout_schedule(p_user_id, v_plan.workout_plan_id, v_today, v_calendar);

  v_finished := clock_timestamp();
  if v_finished >= v_attempt.lease_until then
    raise sqlstate 'PT409' using message = 'Regeneration attempt expired';
  end if;
  if v_today is distinct from timezone(v_zone, v_finished)::date then
    raise sqlstate 'PT409' using message = 'Local day changed while replacing schedule';
  end if;
  update public.workout_regeneration_attempt
    set finished_at = v_finished, success_day = timezone('Asia/Manila', v_finished)::date,
        result_plan_id = v_plan.workout_plan_id
    where user_id = p_user_id and request_id = p_request_id;
  return jsonb_build_object('workoutPlanId', v_plan.workout_plan_id,
    'availability', public.workout_regeneration_status(p_user_id));
end;
$$;

revoke all on function public.workout_regeneration_status(uuid),
    public.begin_workout_regeneration(uuid, uuid, text, bigint, uuid),
    public.fail_workout_regeneration(uuid, uuid),
    public.finish_workout_regeneration(uuid, uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.workout_regeneration_status(uuid),
    public.begin_workout_regeneration(uuid, uuid, text, bigint, uuid),
    public.fail_workout_regeneration(uuid, uuid),
    public.finish_workout_regeneration(uuid, uuid, text, jsonb)
  to service_role;

commit;
