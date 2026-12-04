-- Review against docs/ERD.md before applying manually in the Supabase SQL editor.
-- public.app_user represents the ERD's USER (avoids the SQL keyword USER).
begin;

-- The assessment uses seven distinct weekday keys, not an arbitrary JSON array.
create function public.valid_weekdays(days jsonb) returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  item_count integer;
  distinct_count integer;
  invalid_count integer;
begin
  if jsonb_typeof(days) is distinct from 'array' then
    return false;
  end if;
  select count(*), count(distinct day),
    count(*) filter (where day is null or day not in ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'))
    into item_count, distinct_count, invalid_count
    from jsonb_array_elements_text(days) as chosen(day);
  return item_count between 1 and 7 and item_count = distinct_count and invalid_count = 0;
end;
$$;

-- Stored equipment mirrors the assessment's primary choice and conditional answers.
-- Example: {"equipment":"limited","equipmentMajor":["dumbbells"],"dumbbellMax":"kg-20"}
create function public.valid_equipment(answer jsonb) returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  choice text;
  picked jsonb;
  item_count integer;
  distinct_count integer;
  invalid_count integer;
begin
  if jsonb_typeof(answer) is distinct from 'object' then
    return false;
  end if;
  if exists (select 1 from jsonb_object_keys(answer) as k(key)
             where key not in ('equipment', 'equipmentCustom', 'equipmentMajor',
                               'equipmentMajorCustom', 'dumbbellMax')) then
    return false;
  end if;
  if jsonb_typeof(answer->'equipment') is distinct from 'string' then
    return false;
  end if;
  choice := answer->>'equipment';
  if choice not in ('full-gym', 'limited', 'dumbbells-mat', 'bodyweight', 'custom') then
    return false;
  end if;
  if choice = 'custom' then
    if jsonb_typeof(answer->'equipmentCustom') is distinct from 'string'
       or length(btrim(answer->>'equipmentCustom')) not between 3 and 200 then
      return false;
    end if;
  elsif answer ? 'equipmentCustom' then
    return false;
  end if;

  if choice in ('limited', 'custom') then
    picked := answer->'equipmentMajor';
    if jsonb_typeof(picked) is distinct from 'array' then
      return false;
    end if;
    select count(*), count(distinct item),
      count(*) filter (where item is null or item not in
        ('dumbbells', 'barbell', 'bench', 'cable', 'rack', 'pullup', 'custom', 'none'))
      into item_count, distinct_count, invalid_count
      from jsonb_array_elements_text(picked) as major(item);
    if item_count not between 1 and 8 or distinct_count <> item_count or invalid_count <> 0
       or (picked ? 'none' and item_count <> 1) then
      return false;
    end if;
  elsif answer ? 'equipmentMajor' then
    return false;
  end if;

  if picked ? 'custom' then
    if jsonb_typeof(answer->'equipmentMajorCustom') is distinct from 'string'
       or length(btrim(answer->>'equipmentMajorCustom')) not between 3 and 200 then
      return false;
    end if;
  elsif answer ? 'equipmentMajorCustom' then
    return false;
  end if;
  if choice = 'dumbbells-mat' or picked ? 'dumbbells' then
    if jsonb_typeof(answer->'dumbbellMax') is distinct from 'string'
       or answer->>'dumbbellMax' not in
         ('kg-10', 'kg-20', 'kg-30', 'kg-30-plus', 'adjustable') then
      return false;
    end if;
  elsif answer ? 'dumbbellMax' then
    return false;
  end if;
  return true;
end;
$$;

-- Only IANA-style names exposed by PostgreSQL's timezone catalog are accepted.
create function public.valid_iana_timezone(zone text) returns boolean
language sql stable set search_path = ''
as $$
  select zone = 'UTC' or (
    zone ~ '^([A-Za-z0-9_+.-]+/)+[A-Za-z0-9_+.-]+$'
    and exists (select 1 from pg_catalog.pg_timezone_names where name = zone)
  );
$$;

create table public.app_user (
  user_id uuid primary key references auth.users(id) on delete restrict,
  email varchar(255) not null unique,
  full_name varchar(100),
  avatar_path text,
  role varchar(20) not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now(),
  notifications_enabled boolean not null default true,
  timezone varchar(64) not null default 'UTC' check (public.valid_iana_timezone(timezone)),
  account_status varchar(20) not null default 'active' check (account_status in ('active', 'disabled'))
);

create table public.fitness_assessment (
  assessment_id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.app_user(user_id) on delete restrict,
  age integer not null check (age between 16 and 90),
  sex varchar(20) not null check (sex in ('male', 'female')),
  weight numeric(5,2) not null check (weight > 0),
  height numeric(5,2) not null check (height > 0),
  activity_level varchar(30) not null check (activity_level in ('sedentary', 'light', 'moderate', 'very')),
  fitness_goal varchar(30) not null check (fitness_goal in ('lean-bulk', 'cutting', 'conditioning', 'maintenance')),
  experience_level varchar(30) not null check (experience_level in ('beginner', 'some', 'experienced')),
  preferred_duration integer not null check (preferred_duration in (30, 45, 60, 75)),
  preferred_workout_time time not null,
  available_days jsonb not null check (public.valid_weekdays(available_days)),
  available_equipment jsonb not null check (public.valid_equipment(available_equipment)),
  updated_at timestamptz not null default now()
);

create table public.nutrition_plan (
  nutrition_id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null unique references public.fitness_assessment(assessment_id) on delete restrict,
  bmr numeric(10,2) not null check (bmr > 0),
  tdee numeric(10,2) not null check (tdee > 0),
  daily_calories numeric(10,2) not null check (daily_calories > 0),
  protein numeric(10,2) not null check (protein >= 0),
  carbohydrates numeric(10,2) not null check (carbohydrates >= 0),
  fat numeric(10,2) not null check (fat >= 0),
  updated_at timestamptz not null default now(),
  explanation text
);

create table public.workout_plan (
  workout_plan_id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null unique references public.fitness_assessment(assessment_id) on delete restrict,
  plan_name varchar(100) not null,
  fitness_goal varchar(30) not null check (fitness_goal in ('lean-bulk', 'cutting', 'conditioning', 'maintenance')),
  experience_level varchar(30) not null check (experience_level in ('beginner', 'some', 'experienced')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.exercise (
  exercise_id uuid primary key default gen_random_uuid(),
  exercise_name varchar(100) not null unique,
  description text,
  muscle_group varchar(50),
  equipment varchar(100),
  difficulty_level varchar(30),
  instructions text,
  safety_tips text
);

create table public.workout_schedule (
  schedule_id uuid primary key default gen_random_uuid(),
  workout_plan_id uuid not null references public.workout_plan(workout_plan_id) on delete restrict,
  schedule_type varchar(20) not null check (schedule_type in ('workout', 'rest')),
  workout_duration integer check (workout_duration > 0),
  scheduled_date date not null,
  original_date date not null,
  status varchar(20) not null default 'planned' check (status in ('planned', 'completed', 'missed', 'cancelled')),
  rescheduled_at timestamptz,
  check ((schedule_type = 'rest' and workout_duration is null and status <> 'completed')
      or (schedule_type = 'workout' and workout_duration is not null))
);
create unique index workout_schedule_active_day
  on public.workout_schedule(workout_plan_id, scheduled_date)
  where status <> 'cancelled';
create index workout_schedule_plan_date on public.workout_schedule(workout_plan_id, scheduled_date);

create table public.plan_exercise (
  plan_exercise_id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.workout_schedule(schedule_id) on delete restrict,
  exercise_id uuid not null references public.exercise(exercise_id) on delete restrict,
  sets integer not null check (sets > 0),
  repetitions varchar(30) not null check (length(btrim(repetitions)) > 0),
  rest_seconds integer check (rest_seconds >= 0),
  exercise_order integer not null check (exercise_order > 0),
  unique (schedule_id, exercise_order)
);
create index plan_exercise_exercise on public.plan_exercise(exercise_id);

create table public.workout_log (
  log_id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null unique references public.workout_schedule(schedule_id) on delete restrict,
  completed_at timestamptz not null,
  duration integer check (duration > 0),
  status varchar(20) not null default 'completed' check (status = 'completed')
);

create table public.supplement (
  supplement_id uuid primary key default gen_random_uuid(),
  supplement_name varchar(100) not null unique,
  description text,
  benefits text,
  safety_precautions text,
  goal_tags jsonb not null default '[]'::jsonb check (jsonb_typeof(goal_tags) = 'array'),
  common_use text
);

create table public.supplement_recommendation (
  recommendation_id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.fitness_assessment(assessment_id) on delete restrict,
  supplement_id uuid not null references public.supplement(supplement_id) on delete restrict,
  recommendation_reason text,
  created_at timestamptz not null default now(),
  unique (assessment_id, supplement_id)
);
create index supplement_recommendation_supplement on public.supplement_recommendation(supplement_id);

create table public.post (
  post_id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_user(user_id) on delete restrict,
  image_path text,
  caption text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  streak_count integer check (streak_count >= 0),
  moderation_status varchar(20) not null default 'visible' check (moderation_status in ('visible', 'removed')),
  check (image_path is not null or length(btrim(coalesce(caption, ''))) > 0 or streak_count is not null)
);
create index post_user_created on public.post(user_id, created_at desc);

create table public.post_like (
  like_id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.post(post_id) on delete restrict,
  user_id uuid not null references public.app_user(user_id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (post_id, user_id)
);
create index post_like_user on public.post_like(user_id);

create table public.comment (
  comment_id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.post(post_id) on delete restrict,
  user_id uuid not null references public.app_user(user_id) on delete restrict,
  comment_text text not null check (length(btrim(comment_text)) > 0),
  created_at timestamptz not null default now()
);
create index comment_post_created on public.comment(post_id, created_at);
create index comment_user on public.comment(user_id);

create table public.post_report (
  report_id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.post(post_id) on delete restrict,
  reporter_id uuid not null references public.app_user(user_id) on delete restrict,
  reason text not null check (length(btrim(reason)) > 0),
  status varchar(20) not null default 'pending' check (status in ('pending', 'dismissed', 'actioned')),
  reviewed_by uuid references public.app_user(user_id) on delete restrict,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((status = 'pending' and reviewed_by is null and reviewed_at is null)
      or (status <> 'pending' and reviewed_by is not null and reviewed_at is not null))
);
create unique index post_report_pending_unique on public.post_report(reporter_id, post_id)
  where status = 'pending';
create index post_report_post on public.post_report(post_id);
create index post_report_reviewer on public.post_report(reviewed_by);

create function public.reject_rest_day_exercise() returns trigger
language plpgsql set search_path = ''
as $$
begin
  perform 1 from public.workout_schedule s
    where s.schedule_id = new.schedule_id and s.schedule_type = 'workout'
    for share;
  if not found then
    raise exception 'Exercises require a scheduled workout';
  end if;
  return new;
end;
$$;
create trigger reject_rest_day_exercise
before insert or update of schedule_id on public.plan_exercise
for each row execute function public.reject_rest_day_exercise();

create function public.reject_invalid_workout_log() returns trigger
language plpgsql set search_path = ''
as $$
begin
  perform 1 from public.workout_schedule s
    where s.schedule_id = new.schedule_id and s.schedule_type = 'workout'
      and s.status = 'completed'
    for share;
  if not found then
    raise exception 'Logs require a completed scheduled workout';
  end if;
  return new;
end;
$$;
create trigger reject_invalid_workout_log
before insert or update of schedule_id on public.workout_log
for each row execute function public.reject_invalid_workout_log();

-- Child checks alone are insufficient: the parent could otherwise change later.
create function public.protect_scheduled_workout() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.workout_plan_id is distinct from old.workout_plan_id
     or new.original_date is distinct from old.original_date then
    raise exception 'Schedule ownership and original date cannot change';
  end if;
  if old.status = 'completed'
     and (new.status is distinct from old.status
          or new.scheduled_date is distinct from old.scheduled_date
          or new.schedule_type is distinct from old.schedule_type) then
    raise exception 'Completed workouts cannot be rescheduled or changed';
  end if;
  if new.schedule_type = 'rest' and exists (
    select 1 from public.plan_exercise e where e.schedule_id = new.schedule_id
  ) then
    raise exception 'Rest days cannot have exercises';
  end if;
  if (new.schedule_type <> 'workout' or new.status <> 'completed') and exists (
    select 1 from public.workout_log l where l.schedule_id = new.schedule_id
  ) then
    raise exception 'A logged workout must remain completed';
  end if;
  return new;
end;
$$;
create trigger protect_scheduled_workout
before update of schedule_type, status, scheduled_date, original_date, workout_plan_id
on public.workout_schedule for each row execute function public.protect_scheduled_workout();

-- Email-only signup: the trigger never trusts user metadata for role/status.
create function public.create_app_user() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.email is null then
    raise exception 'Kratos requires email signup';
  end if;
  insert into public.app_user(user_id, email)
  values (new.id, new.email);
  return new;
end;
$$;
create trigger create_app_user_after_signup
after insert on auth.users for each row execute function public.create_app_user();

create function public.sync_app_user_email() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.email is null then
    raise exception 'Kratos requires an email';
  end if;
  update public.app_user set email = new.email where user_id = new.id;
  return new;
end;
$$;
create trigger sync_app_user_email_after_update
after update of email on auth.users for each row
when (old.email is distinct from new.email)
execute function public.sync_app_user_email();

revoke all on function public.create_app_user() from public, anon, authenticated;
revoke all on function public.sync_app_user_email() from public, anon, authenticated;
revoke all on function public.reject_rest_day_exercise() from public, anon, authenticated;
revoke all on function public.reject_invalid_workout_log() from public, anon, authenticated;
revoke all on function public.protect_scheduled_workout() from public, anon, authenticated;

-- Provision, lock down, and authorize in ONE transaction: no publicly visible
-- tables exist without their RLS and grants at commit time.
alter table public.app_user enable row level security;
alter table public.fitness_assessment enable row level security;
alter table public.nutrition_plan enable row level security;
alter table public.workout_plan enable row level security;
alter table public.exercise enable row level security;
alter table public.workout_schedule enable row level security;
alter table public.plan_exercise enable row level security;
alter table public.workout_log enable row level security;
alter table public.supplement enable row level security;
alter table public.supplement_recommendation enable row level security;
alter table public.post enable row level security;
alter table public.post_like enable row level security;
alter table public.comment enable row level security;
alter table public.post_report enable row level security;

-- Touch only Kratos tables; do not revoke access on unrelated public objects.
revoke all on public.app_user, public.fitness_assessment, public.nutrition_plan,
  public.workout_plan, public.exercise, public.workout_schedule,
  public.plan_exercise, public.workout_log, public.supplement,
  public.supplement_recommendation, public.post, public.post_like,
  public.comment, public.post_report from anon, authenticated;
grant select on public.app_user, public.fitness_assessment, public.nutrition_plan,
  public.workout_plan, public.exercise, public.workout_schedule,
  public.plan_exercise, public.workout_log to authenticated;
grant update (full_name, avatar_path, notifications_enabled, timezone)
  on public.app_user to authenticated;

create policy app_user_read_self on public.app_user
  for select to authenticated using (user_id = (select auth.uid()) and account_status = 'active');
create policy app_user_update_self on public.app_user
  for update to authenticated
  using (user_id = (select auth.uid()) and account_status = 'active')
  with check (user_id = (select auth.uid()) and account_status = 'active');
create policy assessment_read_self on public.fitness_assessment
  for select to authenticated using (
    user_id = (select auth.uid())
    and exists (select 1 from public.app_user u
      where u.user_id = (select auth.uid()) and u.account_status = 'active')
  );
create policy nutrition_read_self on public.nutrition_plan
  for select to authenticated using (exists (
    select 1 from public.fitness_assessment a
    where a.assessment_id = nutrition_plan.assessment_id and a.user_id = (select auth.uid())
  ));
create policy workout_read_self on public.workout_plan
  for select to authenticated using (exists (
    select 1 from public.fitness_assessment a
    where a.assessment_id = workout_plan.assessment_id and a.user_id = (select auth.uid())
  ));
create policy exercise_read_authenticated on public.exercise
  for select to authenticated using (exists (
    select 1 from public.app_user u
    where u.user_id = (select auth.uid()) and u.account_status = 'active'
  ));
create policy schedule_read_self on public.workout_schedule
  for select to authenticated using (exists (
    select 1 from public.workout_plan p join public.fitness_assessment a
      on a.assessment_id = p.assessment_id
    where p.workout_plan_id = workout_schedule.workout_plan_id
      and a.user_id = (select auth.uid())
  ));
create policy plan_exercise_read_self on public.plan_exercise
  for select to authenticated using (exists (
    select 1 from public.workout_schedule s
    where s.schedule_id = plan_exercise.schedule_id
  ));
create policy workout_log_read_self on public.workout_log
  for select to authenticated using (exists (
    select 1 from public.workout_schedule s
    where s.schedule_id = workout_log.schedule_id
  ));

-- Deferred supplement and community tables receive neither client grants nor policies.

commit;
