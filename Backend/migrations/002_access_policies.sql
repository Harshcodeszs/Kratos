-- Read-only audit after the atomic 001_schema.sql migration.
-- This file grants nothing and is safe to inspect separately.
do $$
declare
  expected_tables text[] := array[
    'app_user', 'fitness_assessment', 'nutrition_plan', 'workout_plan',
    'exercise', 'workout_schedule', 'plan_exercise', 'workout_log',
    'supplement', 'supplement_recommendation', 'post', 'post_like',
    'comment', 'post_report'
  ];
  actual_count integer;
begin
  select count(*) into actual_count
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = any(expected_tables) and c.relkind = 'r'
    and c.relrowsecurity;
  if actual_count <> 14 then
    raise exception 'Expected 14 application tables with RLS enabled; found %', actual_count;
  end if;

  if exists (
    select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = any(expected_tables)
      and (pg_catalog.has_table_privilege('anon', c.oid, 'SELECT')
        or pg_catalog.has_table_privilege('anon', c.oid, 'INSERT')
        or pg_catalog.has_table_privilege('anon', c.oid, 'UPDATE')
        or pg_catalog.has_table_privilege('anon', c.oid, 'DELETE'))
  ) then
    raise exception 'Anonymous access to an application table was detected';
  end if;

  if exists (
    select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in ('supplement', 'supplement_recommendation', 'post', 'post_like', 'comment', 'post_report')
      and (pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT')
        or pg_catalog.has_table_privilege('authenticated', c.oid, 'INSERT')
        or pg_catalog.has_table_privilege('authenticated', c.oid, 'UPDATE')
        or pg_catalog.has_table_privilege('authenticated', c.oid, 'DELETE'))
  ) then
    raise exception 'Deferred feature table grants were detected';
  end if;
end;
$$;
