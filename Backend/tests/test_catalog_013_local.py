"""Rollback-only checks against local kratos-schedule-lab; no Cloud connection."""
import json
from pathlib import Path
import subprocess
from uuid import uuid4

import pytest

MIGRATION = Path(__file__).parents[1] / "migrations" / "013_exercise_catalog.sql"
CONTAINER = "supabase_db_kratos-schedule-lab"
SCRATCH_DB = f"kratos_catalog_013_{uuid4().hex[:8]}"


def local_sql(
    sql: str,
    *,
    success: bool = True,
    database: str = SCRATCH_DB,
) -> str:
    result = subprocess.run(
        [
            "docker", "exec", "-i", CONTAINER,
            "psql", "-U", "postgres",
            "-d", database,
            "-X", "-A", "-t",
            "-v", "ON_ERROR_STOP=1",
        ],
         input=sql,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=60,
    )

    if success:
        assert result.returncode == 0, result.stderr[-2500:]
    else:
        assert result.returncode != 0, result.stdout[-1000:]

    return result.stdout

@pytest.fixture(scope="module", autouse=True)
def catalog_database():
    local_sql(
        f'CREATE DATABASE "{SCRATCH_DB}";',
        database="postgres",
    )

    try:
        local_sql("""
            CREATE SCHEMA auth;

            CREATE TABLE auth.users (
                id uuid PRIMARY KEY,
                email text,
                raw_user_meta_data jsonb DEFAULT '{}'::jsonb
            );

            CREATE FUNCTION auth.uid()
            RETURNS uuid
            LANGUAGE sql STABLE
            AS $$
                SELECT nullif(
                    current_setting('request.jwt.claim.sub', true),
                    ''
                )::uuid;
            $$;

            CREATE FUNCTION auth.role()
            RETURNS text
            LANGUAGE sql STABLE
            AS $$
                SELECT nullif(
                    current_setting('request.jwt.claim.role', true),
                    ''
                );
            $$;
        """)

        for migration in sorted(MIGRATION.parent.glob("*.sql")):
            if int(migration.name.split("_")[0]) > 12:
                break

            local_sql(migration.read_text(encoding="utf-8"))

        assert local_sql(
            "SELECT count(*) FROM public.exercise;"
        ).strip() == "31"

        local_sql("""
            INSERT INTO auth.users (
                id, email, raw_user_meta_data
            ) VALUES (
                '00000000-0000-4000-8000-000000000001',
                'catalog-test@example.com',
                '{"full_name":"Catalog Test"}'::jsonb
            );

            INSERT INTO public.fitness_assessment (
                assessment_id, user_id, age, sex,
                weight, height, activity_level,
                fitness_goal, experience_level,
                preferred_duration, preferred_workout_time,
                available_days, available_equipment,
                physical_limitations
            ) VALUES (
                '00000000-0000-4000-8000-000000000002',
                '00000000-0000-4000-8000-000000000001',
                30, 'female', 70, 170, 'moderate',
                'maintenance', 'beginner', 30, '18:00',
                '["mon","wed"]'::jsonb,
                '{"equipment":"bodyweight"}'::jsonb,
                ARRAY[]::text[]
            );
        """)

        yield

    finally:
        local_sql(
            f'DROP DATABASE "{SCRATCH_DB}" WITH (FORCE);',
            database="postgres",
        )


def migration_body() -> str:
    sql = MIGRATION.read_text(encoding="utf-8")
    # Migration owns BEGIN/COMMIT; tests instead own BEGIN/ROLLBACK.
    assert sql.count("\nbegin;") == sql.count("\ncommit;") == 1
    assert sql.rstrip().endswith("commit;")
    return sql.replace("\nbegin;", "\n", 1).rsplit("\ncommit;", 1)[0]


def fingerprints() -> dict[str, str]:
    names = local_sql("""
        select tablename from pg_tables where schemaname='public'
        order by tablename;
    """).splitlines()
    assert "exercise" in names and len(names) >= 17
    result = local_sql("\n".join(
        f"select '{name}|' || md5(coalesce(string_agg(to_jsonb(t)::text,"
        f" ',' order by to_jsonb(t)::text),'')) from public.{name} t;"
        for name in names
    ))
    return dict(line.split("|", 1) for line in result.splitlines())


def test_catalog_013_rollback_preserves_ids_history_and_metadata():
    before = fingerprints()
    original_ids = dict(line.split("|", 1) for line in local_sql(
        "select exercise_name || '|' || exercise_id from public.exercise order by exercise_name;"
    ).splitlines())
    assert len(original_ids) == 31
    output = local_sql(f"""
    begin;
    {migration_body()}
    select 'CATALOG|' || json_build_object(
        'total', (select count(*) from public.exercise),
        'levels', (select json_object_agg(difficulty_level,total) from (
            select difficulty_level, count(*) total from public.exercise
            group by difficulty_level) t),
        'groups', (select json_object_agg(muscle_group,total) from (
            select muscle_group, count(*) total from public.exercise
            group by muscle_group) t),
        'id_matches', (select count(*) from public.exercise e
            join catalog_013_existing x using (exercise_name)
            where e.exercise_id = (select original_id from (
                values {','.join(f"('{name.replace(chr(39), chr(39)*2)}','{ident}'::uuid)" for name, ident in original_ids.items())}
            ) ids(name,original_id) where ids.name=e.exercise_name)),
        'leg_press', (select required_equipment from public.exercise
            where exercise_name='Leg press'),
        'sumo', (select required_equipment from public.exercise
            where exercise_name='Kettlebell sumo deadlift'),
        'bench_safeties', (select instructions like '%safeties%'
            from public.exercise where exercise_name='Barbell bench press'),
        'leg_press_stops', (select safety_tips like '%stops%'
            from public.exercise where exercise_name='Leg press')
    );
    rollback;
    """)
    row = json.loads(next(line.split("|", 1)[1] for line in output.splitlines()
                          if line.startswith("CATALOG|")))
    assert row == {
        "total": 150, "levels": {"beginner": 60, "some": 60, "experienced": 30},
        "groups": {"chest": 20, "back": 20, "shoulders": 15, "arms": 20,
                   "legs": 20, "glutes": 15, "calves": 10, "core": 20, "cardio": 10},
        "id_matches": 31, "leg_press": ["leg_press"], "sumo": ["kettlebell"],
        "bench_safeties": True, "leg_press_stops": True,
    }
    assert fingerprints() == before


def test_catalog_013_failure_rolls_back_all_changes():
    before = fingerprints()
    body = migration_body().replace(
        "Kettlebell sumo deadlift | kettlebell |",
        "Kettlebell sumo deadlift | unsupported_machine |",
        1,
    )
    assert body != migration_body()
    local_sql(f"begin;\n{body}\nrollback;", success=False)
    assert fingerprints() == before


def test_catalog_013_sql_guard_only_changes_experience_policy():
    old = (MIGRATION.parent / "012_equipment_standardization.sql").read_text(encoding="utf-8")
    new = MIGRATION.read_text(encoding="utf-8")
    start = "create or replace function public.save_workout_routine("
    original = old[old.index(start):old.rfind("commit;")]
    replacement = new[new.index(start):new.rfind("commit;")]
    addition = "\n         or (v_assessment.experience_level = 'some' and v_exercise.difficulty_level = 'experienced')"
    assert replacement.replace(addition, "").rstrip() == original.rstrip()


def test_catalog_013_trusted_save_rejects_experienced_for_some_without_history_write():
    before = fingerprints()
    output = local_sql(f"""
    begin;
    {migration_body()}
    select set_config('request.jwt.claim.role', 'service_role', true);
    do $test$
    declare
      a public.fitness_assessment%rowtype;
      advanced uuid;
      intermediate uuid;
      proposed jsonb;
    begin
      select assessment_id into a.assessment_id
      from public.fitness_assessment fa
      join public.app_user u on u.user_id = fa.user_id and u.account_status='active'
      where not exists (select 1 from public.workout_plan p
                        where p.assessment_id=fa.assessment_id)
      order by fa.assessment_id limit 1;
      if a.assessment_id is null then
        raise exception 'No unsaved local assessment for rollback-only test';
      end if;
      update public.fitness_assessment set
        experience_level='some', physical_limitations=array[]::text[],
        available_equipment='{{"equipment":"bodyweight"}}'::jsonb
      where assessment_id=a.assessment_id;
      select * into a from public.fitness_assessment
        where assessment_id=a.assessment_id;
      select exercise_id into advanced from public.exercise
        where exercise_name='Diamond push-up';
      select exercise_id into intermediate from public.exercise
        where exercise_name='Push-up';
      proposed := jsonb_build_array(jsonb_build_object(
        'day_order',1,'title','Chest','target_muscle_groups',jsonb_build_array('chest'),
        'target_minutes',a.preferred_duration,
        'exercises',jsonb_build_array(jsonb_build_object(
          'exercise_id',advanced,'exercise_order',1,'sets',2,
          'repetitions','10','rest_seconds',60))));
      begin
        perform public.save_workout_routine(
          a.user_id, a.assessment_id, a.updated_at, 'Safe test', proposed);
        raise exception 'Experienced exercise was saved for some experience';
      exception when sqlstate 'PT422' then
        if exists (select 1 from public.workout_plan
                   where assessment_id=a.assessment_id) then
          raise exception 'Rejected save left history behind';
        end if;
      end;
      proposed := jsonb_set(proposed,'{{0,exercises,0,exercise_id}}',
                            to_jsonb(intermediate::text));
      perform public.save_workout_routine(
        a.user_id, a.assessment_id, a.updated_at, 'Safe test', proposed);
      if not exists (select 1 from public.workout_plan
                     where assessment_id=a.assessment_id) then
        raise exception 'Some-experience exercise was rejected';
      end if;
    end
    $test$;
    select 'GRANTS|' ||
      has_function_privilege('service_role',
        'public.save_workout_routine(uuid,uuid,timestamptz,text,jsonb)','EXECUTE') || '|' ||
      has_function_privilege('anon',
        'public.save_workout_routine(uuid,uuid,timestamptz,text,jsonb)','EXECUTE');
    rollback;
    """)
    assert "GRANTS|true|false" in output
    assert fingerprints() == before


def test_catalog_013_normalized_duplicate_is_refused_and_rolled_back():
    before = fingerprints()
    output = local_sql(f"""
    begin;
    {migration_body()}
    do $test$
    begin
      begin
        insert into public.exercise (
          exercise_name, description, muscle_group, difficulty_level,
          instructions, safety_tips, required_equipment, muscle_groups, movement_flags
        ) select '  knee   push-UP ', description, muscle_group, difficulty_level,
                 instructions, safety_tips, required_equipment, muscle_groups, movement_flags
          from public.exercise where exercise_name='Knee push-up';
        raise exception 'Normalized duplicate was accepted';
      exception when unique_violation then
        if (select count(*) from public.exercise) <> 150 then
          raise exception 'Duplicate check changed catalog size';
        end if;
      end;
    end
    $test$;
    select 'DUPLICATE_REFUSED';
    rollback;
    """)
    assert "DUPLICATE_REFUSED" in output
    assert fingerprints() == before


def test_catalog_013_eligibility_matrix_by_mode_experience_and_limitations():
    before = fingerprints()
    output = local_sql(f"""
    begin;
    {migration_body()}
    with profiles(mode, equipment) as (values
      ('bodyweight', array[]::text[]),
      ('dumbbells-mat', array['dumbbells','mat']),
      ('full-gym', array['mat','dumbbells','bench','barbell','cable','rack',
                         'pullup','bike','treadmill']),
      ('full-gym-plus', array['mat','dumbbells','bench','barbell','cable','rack',
           'pullup','bike','treadmill','kettlebell','leg_press','smith_machine',
           'dip_bars','resistance_bands','stability_ball','rowing_machine','jump_rope']),
      ('limited-bands',array['resistance_bands']),
      ('limited-kettlebell',array['kettlebell'])
    ), experiences(level,allowed) as (values
      ('B',array['beginner']),('S',array['beginner','some']),
      ('E',array['beginner','some','experienced'])
    )
    select 'MATRIX|' || json_build_object(
      'mode',p.mode, 'experience',x.level,
      'count',count(e.exercise_id),
      'groups',count(distinct e.muscle_group),
      'avoid_floor_count',count(e.exercise_id) filter (
        where not e.movement_flags && array['avoid_floor']::text[])
    )
    from profiles p cross join experiences x
    left join public.exercise e on e.required_equipment <@ p.equipment
      and e.difficulty_level=any(x.allowed)
    group by p.mode,x.level order by p.mode,x.level;
    rollback;
    """)
    counts = {}
    for line in output.splitlines():
        if line.startswith("MATRIX|"):
            row = json.loads(line.split("|", 1)[1])
            counts[row["mode"], row["experience"]] = row
            assert row["avoid_floor_count"] <= row["count"]
    assert {mode: [counts[mode, level]["count"] for level in "BSE"] for mode in (
        "bodyweight", "dumbbells-mat", "full-gym", "full-gym-plus",
    )} == {
        "bodyweight": [25, 37, 42], "dumbbells-mat": [31, 59, 65],
        "full-gym": [51, 97, 121], "full-gym-plus": [60, 120, 150],
    }
    assert counts["bodyweight", "B"]["groups"] == 9
    assert counts["bodyweight", "S"]["groups"] == 9
    assert counts["full-gym", "B"]["groups"] == 9
    assert counts["limited-bands", "B"]["count"] > counts["bodyweight", "B"]["count"]
    assert counts["limited-kettlebell", "S"]["count"] > counts["bodyweight", "S"]["count"]
    assert fingerprints() == before

