-- Draft: apply only after 016 and a coordinated backend cutover.
-- All changes are atomic; do not run while assessment/plan/schedule writes continue.
begin;
set local lock_timeout = '5s';

do $preflight$
begin
  if to_regprocedure('public.invalidate_supplement_recommendations()') is null
     or to_regprocedure('public.complete_workout_occurrence(uuid,uuid,date,uuid,bigint,smallint)') is null
     or to_regprocedure('public.save_workout_routine(uuid,uuid,timestamptz,text,jsonb)') is null
     or to_regclass('public.plan_generation') is not null then
    raise exception 'Expected migrations 001-016 and no prior regeneration migration';
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.nutrition_plan'::regclass
      and conname = 'nutrition_plan_assessment_id_key' and contype = 'u')
     or not exists (select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.workout_plan'::regclass
      and conname = 'workout_plan_assessment_id_key' and contype = 'u') then
    raise exception 'Legacy one-plan constraints differ; review live schema';
  end if;
  if to_regprocedure('public.initialize_workout_schedule(uuid,uuid,date,jsonb)') is null
     or to_regprocedure('public.adjust_workout_schedule(uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean)') is null
     or to_regprocedure('public.shorten_workout_occurrence(uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer)') is null
     or to_regprocedure('public.restore_workout_occurrence(uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer)') is null
     or to_regprocedure('public.reschedule_workout_occurrence(uuid,uuid,date,uuid,date,uuid,date,bigint,jsonb,boolean)') is null
     or to_regprocedure('public.adjust_workout_schedule_legacy(uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean)') is null
     or to_regprocedure('public.replace_shortened_occurrence(uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer,boolean)') is null then
    raise exception 'Schedule RPC or internal helper signatures differ';
  end if;
  if exists (
    select 1 from unnest(array[
      'public.initialize_workout_schedule(uuid,uuid,date,jsonb)',
      'public.adjust_workout_schedule(uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean)',
      'public.shorten_workout_occurrence(uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer)',
      'public.restore_workout_occurrence(uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer)',
      'public.reschedule_workout_occurrence(uuid,uuid,date,uuid,date,uuid,date,bigint,jsonb,boolean)',
      'public.complete_workout_occurrence(uuid,uuid,date,uuid,bigint,smallint)',
      'public.adjust_workout_schedule_legacy(uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean)',
      'public.replace_shortened_occurrence(uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer,boolean)'
    ]) as rpc(signature)
    where not has_function_privilege(current_user, rpc.signature, 'EXECUTE')
  ) then
    raise exception 'Migration owner cannot execute reviewed schedule helpers';
  end if;
  if exists (
    select 1 from (values
      ('public.initialize_workout_schedule(uuid,uuid,date,jsonb)',
        array['p_user_id','p_plan_id','p_today','p_days']),
      ('public.adjust_workout_schedule(uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean)',
        array['p_user_id','p_plan_id','p_today','p_expected_revision','p_existing',
              'p_days','p_minutes','p_proposed','p_fallback']),
      ('public.shorten_workout_occurrence(uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer)',
        array['p_user_id','p_plan_id','p_today','p_schedule_id','p_expected_revision',
              'p_source','p_proposed','p_minutes']),
      ('public.restore_workout_occurrence(uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer)',
        array['p_user_id','p_plan_id','p_today','p_schedule_id','p_expected_revision',
              'p_source','p_original','p_minutes']),
      ('public.reschedule_workout_occurrence(uuid,uuid,date,uuid,date,uuid,date,bigint,jsonb,boolean)',
        array['p_user_id','p_plan_id','p_today','p_source_id','p_source_date',
              'p_target_id','p_target_date','p_expected_revision','p_source_snapshot',
              'p_ack_outside_availability']),
      ('public.complete_workout_occurrence(uuid,uuid,date,uuid,bigint,smallint)',
        array['p_user_id','p_plan_id','p_today','p_schedule_id','p_expected_revision',
              'p_duration_minutes'])
    ) as expected(signature, arguments)
    join pg_catalog.pg_proc p on p.oid = to_regprocedure(expected.signature)
    where p.proargnames is distinct from expected.arguments
  ) then
    raise exception 'Existing schedule RPC argument names differ';
  end if;
end $preflight$;

lock table public.fitness_assessment, public.nutrition_plan, public.workout_plan,
  public.workout_schedule, public.schedule_preference in share row exclusive mode;

alter table public.fitness_assessment
  add column revision bigint not null default 1 check (revision > 0);

create or replace function public.touch_assessment_updated_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create table public.plan_generation (
  generation_id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.fitness_assessment(assessment_id) on delete restrict,
  version bigint not null check (version > 0),
  request_id uuid,
  state text not null check (state in (
    'draft', 'active', 'stale', 'superseded', 'abandoned', 'legacy_incomplete'
  )),
  assessment_revision bigint not null check (assessment_revision > 0),
  assessment_snapshot jsonb not null,
  workout_payload jsonb,
  nutrition_id uuid,
  workout_plan_id uuid,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  unique (assessment_id, version),
  unique (assessment_id, request_id),
  unique (generation_id, assessment_id),
  check (state <> 'active' or (nutrition_id is not null and workout_plan_id is not null))
);
create unique index plan_generation_one_active
  on public.plan_generation(assessment_id) where state = 'active';
create unique index plan_generation_one_draft
  on public.plan_generation(assessment_id) where state = 'draft';

-- Internal transaction marker: only the migration owner can open the narrow
-- cancellation window; a service-role caller cannot manufacture it with a GUC.
create table public.plan_activation_context (
  assessment_id uuid primary key references public.fitness_assessment(assessment_id),
  generation_id uuid not null references public.plan_generation(generation_id),
  transaction_id bigint not null
);
alter table public.plan_activation_context enable row level security;
revoke all on public.plan_activation_context from public, anon, authenticated, service_role;

alter table public.nutrition_plan add column generation_id uuid;
alter table public.workout_plan add column generation_id uuid;

insert into public.plan_generation (
  assessment_id, version, state, assessment_revision, assessment_snapshot
)
select a.assessment_id, 1, 'legacy_incomplete', a.revision, to_jsonb(a)
from public.fitness_assessment a
left join public.nutrition_plan n on n.assessment_id = a.assessment_id
left join public.workout_plan w on w.assessment_id = a.assessment_id
where n.nutrition_id is not null or w.workout_plan_id is not null;

update public.nutrition_plan n set generation_id = g.generation_id
  from public.plan_generation g where g.assessment_id = n.assessment_id;
update public.workout_plan w set generation_id = g.generation_id
  from public.plan_generation g where g.assessment_id = w.assessment_id;
update public.plan_generation g set
  nutrition_id = (select n.nutrition_id from public.nutrition_plan n
    where n.generation_id = g.generation_id),
  workout_plan_id = (select w.workout_plan_id from public.workout_plan w
    where w.generation_id = g.generation_id);
update public.plan_generation
  set state = 'active', activated_at = now()
  where nutrition_id is not null and workout_plan_id is not null;

do $verify$
begin
  if exists (select 1 from public.nutrition_plan where generation_id is null)
     or exists (select 1 from public.workout_plan where generation_id is null)
     or exists (select 1 from public.plan_generation g
       where g.state = 'active' and (g.nutrition_id is null or g.workout_plan_id is null))
     or (select count(*) from public.plan_generation) <>
       (select count(*) from (
         select assessment_id from public.nutrition_plan
         union select assessment_id from public.workout_plan
       ) owned) then
    raise exception 'Backfill did not preserve one generation per legacy assessment';
  end if;
end $verify$;

alter table public.nutrition_plan
  alter column generation_id set not null,
  drop constraint nutrition_plan_assessment_id_key,
  add constraint nutrition_plan_generation_unique unique (generation_id),
  add constraint nutrition_plan_generation_assessment_unique unique (generation_id, assessment_id),
  add constraint nutrition_plan_generation_fk foreign key (generation_id, assessment_id)
    references public.plan_generation(generation_id, assessment_id) on delete restrict;
alter table public.workout_plan
  alter column generation_id set not null,
  drop constraint workout_plan_assessment_id_key,
  add constraint workout_plan_generation_unique unique (generation_id),
  add constraint workout_plan_generation_assessment_unique unique (generation_id, assessment_id),
  add constraint workout_plan_generation_fk foreign key (generation_id, assessment_id)
    references public.plan_generation(generation_id, assessment_id) on delete restrict;
alter table public.nutrition_plan
  add constraint nutrition_plan_generation_id_unique unique (generation_id, nutrition_id);
alter table public.workout_plan
  add constraint workout_plan_generation_id_unique unique (generation_id, workout_plan_id);
alter table public.plan_generation
  add constraint generation_nutrition_fk foreign key (generation_id, nutrition_id)
    references public.nutrition_plan(generation_id, nutrition_id)
    on delete restrict deferrable initially deferred,
  add constraint generation_workout_fk foreign key (generation_id, workout_plan_id)
    references public.workout_plan(generation_id, workout_plan_id)
    on delete restrict deferrable initially deferred;

alter table public.plan_generation enable row level security;
revoke all on public.plan_generation from public, anon, authenticated;
grant select on public.plan_generation to authenticated;
create policy plan_generation_read_self on public.plan_generation
  for select to authenticated using (exists (
    select 1 from public.fitness_assessment a
    join public.app_user u on u.user_id = a.user_id
    where a.assessment_id = plan_generation.assessment_id
      and a.user_id = (select auth.uid()) and u.account_status = 'active'
  ));

-- The existing assessment UPDATE RLS and 016 supplement invalidation stay in force.
-- The old plan-existence guard must not block a versioned assessment edit.
create or replace function public.reject_assessment_edits_with_plans()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.assessment_id is distinct from old.assessment_id
     or new.user_id is distinct from old.user_id then
    raise sqlstate 'PT403' using message = 'Assessment ownership cannot change';
  end if;
  return new;
end;
$$;

create function public.stale_plan_generations_on_assessment_edit()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.plan_generation
    set state = case when state = 'active' then 'stale' else 'superseded' end
    where assessment_id = new.assessment_id and state in ('active', 'draft');
  return null;
end;
$$;
revoke all on function public.stale_plan_generations_on_assessment_edit()
  from public, anon, authenticated;
create trigger stale_plan_generations_on_assessment_edit
  after update on public.fitness_assessment for each row
  execute function public.stale_plan_generations_on_assessment_edit();

create function public.protect_plan_generation() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_assessment public.fitness_assessment%rowtype;
begin
  if tg_op = 'DELETE' then
    raise sqlstate 'PT409' using message = 'Generation history cannot be deleted';
  end if;
  if new.generation_id is distinct from old.generation_id
     or new.assessment_id is distinct from old.assessment_id
     or new.version is distinct from old.version
     or new.request_id is distinct from old.request_id
     or new.assessment_revision is distinct from old.assessment_revision
     or new.assessment_snapshot is distinct from old.assessment_snapshot
     or new.created_at is distinct from old.created_at
     or (old.state <> 'draft' and (
       new.nutrition_id is distinct from old.nutrition_id
       or new.workout_plan_id is distinct from old.workout_plan_id
       or new.workout_payload is distinct from old.workout_payload)) then
    raise sqlstate 'PT409' using message = 'Generation history is immutable';
  end if;
  if old.state = 'draft' and new.state in ('active','abandoned','superseded') then
    if new.state = 'active' then
      select * into v_assessment from public.fitness_assessment
        where assessment_id = new.assessment_id;
      if new.assessment_revision <> v_assessment.revision
         or new.assessment_snapshot is distinct from to_jsonb(v_assessment)
         or new.nutrition_id is null or new.workout_plan_id is null then
        raise sqlstate 'PT409' using message = 'Generation is not ready';
      end if;
    end if;
  elsif old.state = 'active' and new.state = 'stale' then
    null;
  elsif new.state is distinct from old.state then
    raise sqlstate 'PT409' using message = 'Invalid generation transition';
  end if;
  return new;
end;
$$;
revoke all on function public.protect_plan_generation()
  from public, anon, authenticated;
create trigger protect_plan_generation
  before update or delete on public.plan_generation
  for each row execute function public.protect_plan_generation();

create function public.protect_saved_plan() returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise sqlstate 'PT409' using message = 'Saved plan history is immutable';
end;
$$;
revoke all on function public.protect_saved_plan()
  from public, anon, authenticated;
create trigger protect_saved_nutrition
  before update or delete on public.nutrition_plan
  for each row execute function public.protect_saved_plan();
create trigger protect_saved_workout
  before update or delete on public.workout_plan
  for each row execute function public.protect_saved_plan();

create function public.protect_versioned_routine() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_plan_id uuid;
begin
  if tg_table_name = 'routine_day' then
    v_plan_id := case when tg_op = 'DELETE' then old.workout_plan_id
      else new.workout_plan_id end;
  else
    select d.workout_plan_id into v_plan_id from public.routine_day d
      where d.routine_day_id = case when tg_op = 'DELETE' then old.routine_day_id
        else new.routine_day_id end;
  end if;
  if exists (
    select 1 from public.workout_plan p
    join public.plan_generation g on g.generation_id = p.generation_id
    where p.workout_plan_id = v_plan_id and g.state <> 'draft'
  ) or (tg_op = 'UPDATE' and exists (
    select 1 from public.routine_day d
    join public.workout_plan p on p.workout_plan_id = d.workout_plan_id
    join public.plan_generation g on g.generation_id = p.generation_id
    where d.routine_day_id = old.routine_day_id and g.state <> 'draft'
  )) then
    raise sqlstate 'PT409' using message = 'Historical routine is immutable';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.protect_versioned_routine()
  from public, anon, authenticated;
create trigger protect_versioned_day
  before insert or update or delete on public.routine_day
  for each row execute function public.protect_versioned_routine();
create trigger protect_versioned_exercise
  before insert or update or delete on public.routine_exercise
  for each row execute function public.protect_versioned_routine();

-- No direct client writes to versions or their plans. All transitions lock the
-- assessment first, so competing requests for the same person serialize.
create function public.begin_plan_generation(
  p_user_id uuid, p_assessment_id uuid, p_request_id uuid, p_revision bigint
) returns public.plan_generation
language plpgsql security definer set search_path = ''
as $$
declare
  v_assessment public.fitness_assessment%rowtype;
  v_generation public.plan_generation%rowtype;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  if p_request_id is null or p_revision is null then
    raise sqlstate 'PT422' using message = 'Request and revision required';
  end if;
  select a.* into v_assessment from public.fitness_assessment a
  join public.app_user u on u.user_id = a.user_id
  where a.assessment_id = p_assessment_id and a.user_id = p_user_id
    and u.account_status = 'active' for update of a;
  if not found then raise sqlstate 'PT403' using message = 'Assessment unavailable'; end if;
  select * into v_generation from public.plan_generation
    where assessment_id = p_assessment_id and request_id = p_request_id;
  if found then
    if v_generation.assessment_revision <> p_revision
       or v_generation.assessment_snapshot is distinct from to_jsonb(v_assessment)
       or v_generation.state not in ('draft','active') then
      raise sqlstate 'PT409' using message = 'Generation request is no longer current';
    end if;
    return v_generation;
  end if;
  if v_assessment.revision <> p_revision or v_assessment.age < 18 then
    raise sqlstate 'PT409' using message = 'Assessment changed or is ineligible';
  end if;
  if exists (select 1 from public.plan_generation
      where assessment_id = p_assessment_id and state = 'draft') then
    raise sqlstate 'PT409' using message = 'A generation is already in progress';
  end if;
  insert into public.plan_generation (
    assessment_id, version, request_id, state, assessment_revision, assessment_snapshot
  ) values (
    p_assessment_id,
    coalesce((select max(version) from public.plan_generation
      where assessment_id = p_assessment_id), 0) + 1,
    p_request_id, 'draft', p_revision, to_jsonb(v_assessment)
  ) returning * into v_generation;
  return v_generation;
end;
$$;
revoke all on function public.begin_plan_generation(uuid,uuid,uuid,bigint)
  from public, anon, authenticated;
grant execute on function public.begin_plan_generation(uuid,uuid,uuid,bigint)
  to service_role;

create function public.abandon_plan_generation(
  p_user_id uuid, p_generation_id uuid
) returns public.plan_generation
language plpgsql security definer set search_path = ''
as $$
declare
  v_assessment_id uuid;
  v_generation public.plan_generation%rowtype;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  select g.assessment_id into v_assessment_id
    from public.plan_generation g where g.generation_id = p_generation_id;
  if not found then raise sqlstate 'PT404' using message = 'Generation unavailable'; end if;
  perform 1 from public.fitness_assessment a
    join public.app_user u on u.user_id = a.user_id
    where a.assessment_id = v_assessment_id and a.user_id = p_user_id
      and u.account_status = 'active' for update of a;
  if not found then raise sqlstate 'PT403' using message = 'Generation unavailable'; end if;
  select * into v_generation from public.plan_generation
    where generation_id = p_generation_id for update;
  if v_generation.state = 'abandoned' then return v_generation; end if;
  if v_generation.state <> 'draft' then
    raise sqlstate 'PT409' using message = 'Only a draft can be abandoned';
  end if;
  update public.plan_generation set state = 'abandoned'
    where generation_id = p_generation_id returning * into v_generation;
  return v_generation;
end;
$$;
revoke all on function public.abandon_plan_generation(uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.abandon_plan_generation(uuid,uuid)
  to service_role;

-- Existing save RPCs assume uniqueness by assessment and would select an
-- arbitrary version after the unique constraints above are removed.
revoke execute on function public.save_nutrition_plan(
  uuid,uuid,timestamptz,numeric,numeric,numeric,numeric,numeric,numeric,text
) from service_role;
revoke execute on function public.save_workout_routine(
  uuid,uuid,timestamptz,text,jsonb
) from service_role;

create function public.save_generation_nutrition(
  p_user_id uuid, p_generation_id uuid, p_bmr numeric, p_tdee numeric,
  p_daily_calories numeric, p_protein numeric, p_carbohydrates numeric,
  p_fat numeric, p_explanation text
) returns public.nutrition_plan
language plpgsql security definer set search_path = ''
as $$
declare
  v_assessment public.fitness_assessment%rowtype;
  v_generation public.plan_generation%rowtype;
  v_plan public.nutrition_plan%rowtype;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  select a.* into v_assessment from public.plan_generation g
    join public.fitness_assessment a on a.assessment_id = g.assessment_id
    join public.app_user u on u.user_id = a.user_id
    where g.generation_id = p_generation_id and a.user_id = p_user_id
      and u.account_status = 'active' for update of a;
  if not found then raise sqlstate 'PT403' using message = 'Assessment unavailable'; end if;
  select * into v_generation from public.plan_generation
    where generation_id = p_generation_id for update;
  if v_generation.state <> 'draft'
     or v_generation.assessment_revision <> v_assessment.revision
     or v_generation.assessment_snapshot is distinct from to_jsonb(v_assessment) then
    raise sqlstate 'PT409' using message = 'Generation is stale';
  end if;
  if v_assessment.age < 18 or p_bmr is null or p_tdee is null
     or p_daily_calories is null or p_protein is null or p_carbohydrates is null
     or p_fat is null or p_bmr <= 0 or p_tdee <= 0
     or p_daily_calories not between 1200 and 5000 or p_protein <= 0
     or p_carbohydrates < 130 or p_fat <= 0 or p_explanation is null
     or length(p_explanation) > 2000 then
    raise sqlstate 'PT422' using message = 'Invalid nutrition targets';
  end if;
  select * into v_plan from public.nutrition_plan
    where generation_id = p_generation_id;
  if found then
    if (v_plan.bmr, v_plan.tdee, v_plan.daily_calories, v_plan.protein,
        v_plan.carbohydrates, v_plan.fat, v_plan.explanation)
       is distinct from (p_bmr, p_tdee, p_daily_calories, p_protein,
         p_carbohydrates, p_fat, p_explanation) then
      raise sqlstate 'PT409' using message = 'Generation nutrition already saved';
    end if;
    return v_plan;
  end if;
  insert into public.nutrition_plan (
    assessment_id, generation_id, bmr, tdee, daily_calories, protein,
    carbohydrates, fat, explanation
  ) values (
    v_assessment.assessment_id, p_generation_id, p_bmr, p_tdee, p_daily_calories,
    p_protein, p_carbohydrates, p_fat, p_explanation
  ) returning * into v_plan;
  update public.plan_generation set nutrition_id = v_plan.nutrition_id
    where generation_id = p_generation_id;
  return v_plan;
end;
$$;
revoke all on function public.save_generation_nutrition(
  uuid,uuid,numeric,numeric,numeric,numeric,numeric,numeric,text
) from public, anon, authenticated;
grant execute on function public.save_generation_nutrition(
  uuid,uuid,numeric,numeric,numeric,numeric,numeric,numeric,text
) to service_role;

-- This is migration 013's reviewed exercise/equipment/limitation validation,
-- with only the generation lock and insert destination changed.
create function public.save_generation_workout(
  p_user_id uuid, p_generation_id uuid, p_plan_name text, p_days jsonb
) returns public.workout_plan
language plpgsql security definer set search_path = ''
as $$
declare
  v_assessment public.fitness_assessment%rowtype;
  v_generation public.plan_generation%rowtype;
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
  select a.* into v_assessment from public.plan_generation g
    join public.fitness_assessment a on a.assessment_id = g.assessment_id
    join public.app_user u on u.user_id = a.user_id
    where g.generation_id = p_generation_id and a.user_id = p_user_id
      and u.account_status = 'active' for update of a;
  if not found then raise sqlstate 'PT403' using message = 'Assessment unavailable'; end if;
  select * into v_generation from public.plan_generation
    where generation_id = p_generation_id for update;
  if v_generation.state <> 'draft'
     or v_generation.assessment_revision <> v_assessment.revision
     or v_generation.assessment_snapshot is distinct from to_jsonb(v_assessment) then
    raise sqlstate 'PT409' using message = 'Generation is stale';
  end if;
  select * into v_plan from public.workout_plan
    where generation_id = p_generation_id;
  if found then
    -- A retry must identify the same saved plan; a new payload requires a
    -- new generation. The source routine is persisted only once.
    if v_plan.plan_name is distinct from btrim(p_plan_name)
       or v_generation.workout_payload is distinct from p_days then
      raise sqlstate 'PT409' using message = 'Generation workout already saved';
    end if;
    return v_plan;
  end if;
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
  insert into public.workout_plan (
    assessment_id, generation_id, plan_name, fitness_goal, experience_level
  ) values (
    v_assessment.assessment_id, p_generation_id, btrim(p_plan_name),
    v_assessment.fitness_goal, v_assessment.experience_level
  ) returning * into v_plan;
  for v_day in select value from jsonb_array_elements(p_days) loop
    if (v_day->>'target_minutes')::integer is distinct from v_assessment.preferred_duration
       or jsonb_typeof(v_day->'exercises') is distinct from 'array'
       or jsonb_array_length(v_day->'exercises') not between 1 and 10 then
      raise sqlstate 'PT422' using message = 'Invalid workout day';
    end if;
    insert into public.routine_day (
      workout_plan_id, day_order, title, target_muscle_groups, target_minutes
    ) values (
      v_plan.workout_plan_id, (v_day->>'day_order')::smallint, v_day->>'title',
      array(select jsonb_array_elements_text(v_day->'target_muscle_groups')),
      (v_day->>'target_minutes')::smallint
    ) returning routine_day_id into v_day_id;
    v_targets := array(select jsonb_array_elements_text(v_day->'target_muscle_groups'));
    for v_entry in select value from jsonb_array_elements(v_day->'exercises') loop
      select * into v_exercise from public.exercise
        where exercise_id = (v_entry->>'exercise_id')::uuid for share;
      if not found or cardinality(v_exercise.muscle_groups) = 0
         or v_exercise.movement_flags && v_assessment.physical_limitations
         or not v_exercise.required_equipment <@ v_equipment
         or (v_assessment.experience_level = 'beginner'
             and v_exercise.difficulty_level <> 'beginner')
         or (v_assessment.experience_level = 'some'
             and v_exercise.difficulty_level = 'experienced') then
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
  update public.plan_generation
    set workout_plan_id = v_plan.workout_plan_id, workout_payload = p_days
    where generation_id = p_generation_id;
  return v_plan;
end;
$$;
revoke all on function public.save_generation_workout(uuid,uuid,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.save_generation_workout(uuid,uuid,text,jsonb)
  to service_role;

create function public.activate_plan_generation(
  p_user_id uuid, p_generation_id uuid
) returns public.plan_generation
language plpgsql security definer set search_path = ''
as $$
declare
  v_assessment public.fitness_assessment%rowtype;
  v_generation public.plan_generation%rowtype;
  v_zone text;
  v_today date;
  v_plan_id uuid;
  v_result public.plan_generation%rowtype;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  select a.* into v_assessment from public.plan_generation g
    join public.fitness_assessment a on a.assessment_id = g.assessment_id
    join public.app_user u on u.user_id = a.user_id
    where g.generation_id = p_generation_id and a.user_id = p_user_id
      and u.account_status = 'active' for update of a;
  if not found then raise sqlstate 'PT403' using message = 'Assessment unavailable'; end if;
  select u.timezone into v_zone from public.app_user u
    where u.user_id = p_user_id and u.account_status = 'active';
  v_today := timezone(v_zone, now())::date;
  select * into v_generation from public.plan_generation
    where generation_id = p_generation_id for update;
  if v_generation.state = 'active'
     and v_generation.assessment_revision = v_assessment.revision
     and v_generation.assessment_snapshot = to_jsonb(v_assessment) then
    return v_generation;
  end if;
  if v_generation.state <> 'draft'
     or v_generation.assessment_revision <> v_assessment.revision
     or v_generation.assessment_snapshot is distinct from to_jsonb(v_assessment)
     or v_generation.nutrition_id is null or v_generation.workout_plan_id is null
     or not exists (select 1 from public.nutrition_plan n
       where n.generation_id = p_generation_id and n.nutrition_id = v_generation.nutrition_id)
     or not exists (select 1 from public.workout_plan p
       where p.generation_id = p_generation_id and p.workout_plan_id = v_generation.workout_plan_id)
     or not exists (select 1 from public.routine_day d
       where d.workout_plan_id = v_generation.workout_plan_id) then
    raise sqlstate 'PT409' using message = 'Generation is not ready';
  end if;

  -- Same plan -> preference -> occurrence lock order as completion and
  -- schedule changes. Lock old plan rows even if the assessment edit already
  -- made their generation stale.
  for v_plan_id in
    select p.workout_plan_id from public.workout_plan p
    join public.plan_generation g on g.generation_id = p.generation_id
    where g.assessment_id = v_assessment.assessment_id
      and g.generation_id <> p_generation_id
    order by p.workout_plan_id
  loop
    perform 1 from public.workout_plan p
      where p.workout_plan_id = v_plan_id for update;
    perform 1 from public.schedule_preference pref
      where pref.workout_plan_id = v_plan_id for update;
    perform 1 from public.workout_schedule s
      where s.workout_plan_id = v_plan_id
        and s.status = 'planned' and s.scheduled_date >= v_today
      order by s.schedule_id for update;
  end loop;
  insert into public.plan_activation_context (assessment_id, generation_id, transaction_id)
    values (v_assessment.assessment_id, p_generation_id, txid_current());
  update public.workout_schedule s set status = 'cancelled'
  from public.workout_plan p
  join public.plan_generation g on g.generation_id = p.generation_id
  where s.workout_plan_id = p.workout_plan_id
    and g.assessment_id = v_assessment.assessment_id
    and g.generation_id <> p_generation_id
    and s.status = 'planned' and s.scheduled_date >= v_today
    and not exists (select 1 from public.workout_log l where l.schedule_id = s.schedule_id);
  delete from public.plan_activation_context
    where assessment_id = v_assessment.assessment_id
      and generation_id = p_generation_id and transaction_id = txid_current();
  update public.plan_generation set state = 'stale'
    where assessment_id = v_assessment.assessment_id and state = 'active'
      and generation_id <> p_generation_id;
  update public.plan_generation set state = 'active', activated_at = now()
    where generation_id = p_generation_id returning * into v_result;
  return v_result;
end;
$$;
revoke all on function public.activate_plan_generation(uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.activate_plan_generation(uuid,uuid)
  to service_role;

-- Schedule RPCs retain their validation and idempotency (initialization
-- additionally handles a completed day from a prior generation). A database
-- boundary prevents stale mutations; only the activation transaction may
-- cancel an unlogged planned occurrence on a stale plan.
create function public.guard_versioned_schedule() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_plan uuid;
  v_assessment uuid;
  v_state text;
  v_revision bigint;
  v_current_revision bigint;
  v_today date;
begin
  if tg_op = 'DELETE' then
    raise sqlstate 'PT409' using message = 'Schedule history cannot be deleted';
  end if;
  v_plan := new.workout_plan_id;
  select g.assessment_id, g.state, g.assessment_revision, a.revision
    into v_assessment, v_state, v_revision, v_current_revision
    from public.workout_plan p
    join public.plan_generation g on g.generation_id = p.generation_id
    join public.fitness_assessment a on a.assessment_id = g.assessment_id
    where p.workout_plan_id = v_plan;
  select timezone(u.timezone, now())::date into v_today
    from public.fitness_assessment a
    join public.app_user u on u.user_id = a.user_id
    where a.assessment_id = v_assessment;
  if v_state is distinct from 'active' or v_revision is distinct from v_current_revision then
    if tg_op = 'UPDATE' and old.status = 'planned'
       and new.status = 'cancelled'
       and (to_jsonb(new) - 'status') = (to_jsonb(old) - 'status')
       and old.scheduled_date >= v_today
       and (select auth.role()) = 'service_role'
       and exists (
         select 1 from public.plan_activation_context ctx
         join public.plan_generation target
           on target.generation_id = ctx.generation_id
         where ctx.assessment_id = v_assessment
           and ctx.transaction_id = txid_current()
           and target.assessment_id = v_assessment and target.state = 'draft'
            and target.generation_id <> (
              select source.generation_id from public.workout_plan source
              where source.workout_plan_id = old.workout_plan_id
            )
       )
       and not exists (select 1 from public.workout_log l
          where l.schedule_id = old.schedule_id) then
      return new;
    end if;
    raise sqlstate 'PT409' using message = 'Workout generation is not active';
  end if;
  if tg_op = 'UPDATE' and old.status <> 'completed'
     and new.status = 'completed' and new.schedule_type = 'workout'
     and exists (
       select 1 from public.workout_schedule previous
       join public.workout_plan pp on pp.workout_plan_id = previous.workout_plan_id
       join public.plan_generation pg on pg.generation_id = pp.generation_id
       where pg.assessment_id = v_assessment
         and previous.schedule_id <> old.schedule_id
         and previous.scheduled_date = new.scheduled_date
         and previous.status = 'completed'
     ) then
    raise sqlstate 'PT409' using message = 'Workout already completed on this day';
  end if;
  if tg_op = 'INSERT' and new.schedule_type = 'workout'
     and exists (
       select 1 from public.workout_schedule prior
       join public.workout_plan op on op.workout_plan_id = prior.workout_plan_id
       join public.plan_generation og on og.generation_id = op.generation_id
       where og.assessment_id = v_assessment and prior.status = 'completed'
         and prior.scheduled_date = new.scheduled_date
     ) then
    raise sqlstate 'PT409' using message = 'Workout already completed on this day';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_versioned_schedule()
  from public, anon, authenticated;
create trigger guard_versioned_schedule
  before insert or update or delete on public.workout_schedule
  for each row execute function public.guard_versioned_schedule();

create function public.guard_versioned_preference() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or not exists (
    select 1 from public.workout_plan p
    join public.plan_generation g on g.generation_id = p.generation_id
    join public.fitness_assessment a on a.assessment_id = g.assessment_id
    where p.workout_plan_id = new.workout_plan_id and g.state = 'active'
      and g.assessment_revision = a.revision
  ) then
    raise sqlstate 'PT409' using message = 'Workout generation is not active';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_versioned_preference()
  from public, anon, authenticated;
create trigger guard_versioned_preference
  before insert or update or delete on public.schedule_preference
  for each row execute function public.guard_versioned_preference();

create function public.guard_versioned_exercise_snapshot() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_schedule_id uuid;
begin
  v_schedule_id := case when tg_op = 'DELETE' then old.schedule_id else new.schedule_id end;
  if not exists (
    select 1 from public.workout_schedule s
    join public.workout_plan p on p.workout_plan_id = s.workout_plan_id
    join public.plan_generation g on g.generation_id = p.generation_id
    join public.fitness_assessment a on a.assessment_id = g.assessment_id
    where s.schedule_id = v_schedule_id and g.state = 'active'
      and g.assessment_revision = a.revision
  ) then
    raise sqlstate 'PT409' using message = 'Historical exercise snapshot is immutable';
  end if;
  if tg_op = 'UPDATE' and old.schedule_id is distinct from new.schedule_id then
    raise sqlstate 'PT409' using message = 'Exercise snapshot ownership cannot change';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.guard_versioned_exercise_snapshot()
  from public, anon, authenticated;
create trigger guard_versioned_exercise_snapshot
  before insert or update or delete on public.plan_exercise
  for each row execute function public.guard_versioned_exercise_snapshot();

create function public.guard_versioned_log() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op <> 'INSERT' or not exists (
    select 1 from public.workout_schedule s
    join public.workout_plan p on p.workout_plan_id = s.workout_plan_id
    join public.plan_generation g on g.generation_id = p.generation_id
    join public.fitness_assessment a on a.assessment_id = g.assessment_id
    where s.schedule_id = new.schedule_id and g.state = 'active'
      and g.assessment_revision = a.revision
  ) then
    raise sqlstate 'PT409' using message = 'Workout log history is immutable';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_versioned_log()
  from public, anon, authenticated;
create trigger guard_versioned_log
  before insert or update or delete on public.workout_log
  for each row execute function public.guard_versioned_log();

create function public.assert_active_workout_plan(
  p_user_id uuid, p_plan_id uuid, p_completed_schedule_id uuid default null
)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_generation public.plan_generation%rowtype;
  v_revision bigint;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  select a.revision into v_revision from public.workout_plan p
    join public.plan_generation g on g.generation_id = p.generation_id
    join public.fitness_assessment a on a.assessment_id = g.assessment_id
    join public.app_user u on u.user_id = a.user_id
    where p.workout_plan_id = p_plan_id and a.user_id = p_user_id
      and u.account_status = 'active' for update of a;
  if not found then raise sqlstate 'PT403' using message = 'Workout unavailable'; end if;
  select g.* into v_generation from public.workout_plan p
    join public.plan_generation g on g.generation_id = p.generation_id
    where p.workout_plan_id = p_plan_id;
  if v_generation.state <> 'active' or v_generation.assessment_revision <> v_revision then
    if p_completed_schedule_id is null or not exists (
      select 1 from public.workout_schedule s
      join public.workout_log l on l.schedule_id = s.schedule_id
      where s.schedule_id = p_completed_schedule_id
        and s.workout_plan_id = p_plan_id
        and s.schedule_type = 'workout' and s.status = 'completed'
    ) then
      raise sqlstate 'PT409' using message = 'Workout generation is not active';
    end if;
  end if;
end;
$$;
revoke all on function public.assert_active_workout_plan(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;

-- Rename the reviewed implementations. Except for the initializer's
-- completed-today adjustment below, the bodies remain unchanged. Public
-- signatures reject stale IDs even on no-op/idempotent branches.
alter function public.initialize_workout_schedule(uuid,uuid,date,jsonb)
  rename to initialize_workout_schedule_pre017;
alter function public.adjust_workout_schedule(
  uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean
) rename to adjust_workout_schedule_pre017;
alter function public.shorten_workout_occurrence(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer
) rename to shorten_workout_occurrence_pre017;
alter function public.restore_workout_occurrence(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer
) rename to restore_workout_occurrence_pre017;
alter function public.reschedule_workout_occurrence(
  uuid,uuid,date,uuid,date,uuid,date,bigint,jsonb,boolean
) rename to reschedule_workout_occurrence_pre017;
alter function public.complete_workout_occurrence(
  uuid,uuid,date,uuid,bigint,smallint
) rename to complete_workout_occurrence_pre017;

revoke all on function public.initialize_workout_schedule_pre017(uuid,uuid,date,jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.adjust_workout_schedule_pre017(
  uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean
) from public, anon, authenticated, service_role;
revoke all on function public.shorten_workout_occurrence_pre017(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer
) from public, anon, authenticated, service_role;
revoke all on function public.restore_workout_occurrence_pre017(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer
) from public, anon, authenticated, service_role;
revoke all on function public.reschedule_workout_occurrence_pre017(
  uuid,uuid,date,uuid,date,uuid,date,bigint,jsonb,boolean
) from public, anon, authenticated, service_role;
revoke all on function public.complete_workout_occurrence_pre017(
  uuid,uuid,date,uuid,bigint,smallint
) from public, anon, authenticated, service_role;
revoke all on function public.adjust_workout_schedule_legacy(
  uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean
) from public, anon, authenticated, service_role;
revoke all on function public.replace_shortened_occurrence(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer,boolean
) from public, anon, authenticated, service_role;

-- Keep 007's horizon and caller-proposal validation. When another version
-- already completed today, the new version records a rest day today and
-- starts its first routine on the next available date; the caller's original
-- deterministic proposal is still checked before that one-day adjustment.
create or replace function public.initialize_workout_schedule_pre017(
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
  v_candidate_id uuid;
  v_expected_id uuid;
  v_item jsonb;
  v_day_name text;
  v_available boolean;
  v_current_exists boolean;
  v_next_exists boolean;
  v_completed_today boolean;
  v_slot integer := 0;
  v_offset integer;
  v_original_index integer := 0;
  v_actual_index integer := 0;
  v_schedule_id uuid;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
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
    select * into v_pref
  from public.schedule_preference
  where workout_plan_id = p_plan_id;

  if not found then
    select pref.* into v_pref
    from public.schedule_preference pref
    join public.plan_generation g
      on g.workout_plan_id = pref.workout_plan_id
    where g.assessment_id = v_assessment.assessment_id
      and g.workout_plan_id <> p_plan_id
    order by g.version desc
    limit 1;

    insert into public.schedule_preference (
      workout_plan_id, available_days, session_minutes
    )
    values (
    p_plan_id,
     case
    when jsonb_array_length(v_pref.available_days) >= (
    select count(*)
    from public.routine_day
    where workout_plan_id = p_plan_id
  )
  then v_pref.available_days
  else v_assessment.available_days
 end,
      v_assessment.preferred_duration
    )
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
  select exists (
    select 1 from public.workout_schedule prior
    join public.workout_plan p on p.workout_plan_id = prior.workout_plan_id
    join public.plan_generation g on g.generation_id = p.generation_id
    where g.assessment_id = v_assessment.assessment_id
      and prior.workout_plan_id <> p_plan_id
      and prior.scheduled_date = p_today
      and prior.schedule_type = 'workout' and prior.status = 'completed'
  ) into v_completed_today;

  for v_offset in (extract(isodow from p_today)::integer - 1)..13 loop
    if v_offset = 7 then
      v_original_index := 0;
      v_actual_index := 0;
    end if;
    v_date := v_start + v_offset;
    v_day_name := (array['mon','tue','wed','thu','fri','sat','sun'])
      [extract(isodow from v_date)::integer];
    select exists (
      select 1 from jsonb_array_elements_text(v_pref.available_days) as choice(value)
      where choice.value = v_day_name
    ) into v_available;
    if v_available then v_original_index := v_original_index + 1; end if;
    v_candidate_id := case when v_available and v_original_index <= array_length(v_ids, 1)
                           then v_ids[v_original_index] else null end;
    v_item := p_days -> v_slot;
    if jsonb_typeof(v_item) is distinct from 'object'
       or (v_item - 'scheduled_date' - 'routine_day_id') <> '{}'::jsonb
       or (v_item->>'scheduled_date') is distinct from v_date::text
       or (v_item->>'routine_day_id') is distinct from v_candidate_id::text then
      raise sqlstate 'PT422' using message = 'Invalid deterministic schedule';
    end if;
    v_slot := v_slot + 1;
    if v_available and not (v_completed_today and v_date = p_today) then
      v_actual_index := v_actual_index + 1;
    end if;
    v_expected_id := case when v_available and v_actual_index between 1 and array_length(v_ids, 1)
                           and not (v_completed_today and v_date = p_today)
                           then v_ids[v_actual_index] else null end;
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

create function public.initialize_workout_schedule(
  p_user_id uuid, p_plan_id uuid, p_today date, p_days jsonb
) returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform public.assert_active_workout_plan(p_user_id,p_plan_id);
  return public.initialize_workout_schedule_pre017(p_user_id,p_plan_id,p_today,p_days);
end;
$$;
revoke all on function public.initialize_workout_schedule(uuid,uuid,date,jsonb)
  from public, anon, authenticated;
grant execute on function public.initialize_workout_schedule(uuid,uuid,date,jsonb)
  to service_role;

create function public.adjust_workout_schedule(
  p_user_id uuid, p_plan_id uuid, p_today date, p_expected_revision bigint,
  p_existing jsonb, p_days jsonb, p_minutes smallint,
  p_proposed jsonb, p_fallback boolean
) returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform public.assert_active_workout_plan(p_user_id,p_plan_id);
  return public.adjust_workout_schedule_pre017(
    p_user_id,p_plan_id,p_today,p_expected_revision,p_existing,p_days,
    p_minutes,p_proposed,p_fallback);
end;
$$;
revoke all on function public.adjust_workout_schedule(
  uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean
) from public, anon, authenticated;
grant execute on function public.adjust_workout_schedule(
  uuid,uuid,date,bigint,jsonb,jsonb,smallint,jsonb,boolean
) to service_role;

create function public.shorten_workout_occurrence(
  p_user_id uuid,p_plan_id uuid,p_today date,p_schedule_id uuid,
  p_expected_revision bigint,p_source jsonb,p_proposed jsonb,p_minutes integer
) returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform public.assert_active_workout_plan(p_user_id,p_plan_id);
  return public.shorten_workout_occurrence_pre017(
    p_user_id,p_plan_id,p_today,p_schedule_id,p_expected_revision,p_source,
    p_proposed,p_minutes);
end;
$$;
revoke all on function public.shorten_workout_occurrence(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer
) from public, anon, authenticated;
grant execute on function public.shorten_workout_occurrence(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer
) to service_role;

create function public.restore_workout_occurrence(
  p_user_id uuid,p_plan_id uuid,p_today date,p_schedule_id uuid,
  p_expected_revision bigint,p_source jsonb,p_original jsonb,p_minutes integer
) returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform public.assert_active_workout_plan(p_user_id,p_plan_id);
  return public.restore_workout_occurrence_pre017(
    p_user_id,p_plan_id,p_today,p_schedule_id,p_expected_revision,p_source,
    p_original,p_minutes);
end;
$$;
revoke all on function public.restore_workout_occurrence(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer
) from public, anon, authenticated;
grant execute on function public.restore_workout_occurrence(
  uuid,uuid,date,uuid,bigint,jsonb,jsonb,integer
) to service_role;

create function public.reschedule_workout_occurrence(
  p_user_id uuid, p_plan_id uuid, p_today date,
  p_source_id uuid, p_source_date date, p_target_id uuid, p_target_date date,
  p_expected_revision bigint, p_source_snapshot jsonb,
  p_ack_outside_availability boolean
) returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform public.assert_active_workout_plan(p_user_id,p_plan_id);
  return public.reschedule_workout_occurrence_pre017(
    p_user_id,p_plan_id,p_today,p_source_id,p_source_date,p_target_id,p_target_date,
    p_expected_revision,p_source_snapshot,p_ack_outside_availability);
end;
$$;
revoke all on function public.reschedule_workout_occurrence(
  uuid,uuid,date,uuid,date,uuid,date,bigint,jsonb,boolean
) from public, anon, authenticated;
grant execute on function public.reschedule_workout_occurrence(
  uuid,uuid,date,uuid,date,uuid,date,bigint,jsonb,boolean
) to service_role;

create function public.complete_workout_occurrence(
  p_user_id uuid, p_plan_id uuid, p_today date, p_schedule_id uuid,
  p_expected_revision bigint, p_duration_minutes smallint
) returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform public.assert_active_workout_plan(p_user_id,p_plan_id,p_schedule_id);
  return public.complete_workout_occurrence_pre017(
    p_user_id,p_plan_id,p_today,p_schedule_id,p_expected_revision,p_duration_minutes);
end;
$$;
revoke all on function public.complete_workout_occurrence(
  uuid,uuid,date,uuid,bigint,smallint
) from public, anon, authenticated;
grant execute on function public.complete_workout_occurrence(
  uuid,uuid,date,uuid,bigint,smallint
) to service_role;

-- The API must select active versions and must not call legacy saves. Old
-- read-by-assessment code will fail once multiple history rows exist.
commit;
