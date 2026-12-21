"""Regeneration transaction checks on a new disposable database only."""
from concurrent.futures import ThreadPoolExecutor
import json
from uuid import uuid4

from test_member_profile_029_local import BACKEND, BOOTSTRAP, VIEWER, local_sql


def test_workout_regeneration_preserves_nutrition_and_schedule_until_success():
    database = f"kratos_workout_regen_{uuid4().hex[:8]}"
    local_sql(f'CREATE DATABASE "{database}";', database="postgres")

    def sql(text, **kwargs):
        return local_sql(text, database=database, **kwargs).strip()

    def rpc(text, **kwargs):
        return sql("SET request.jwt.claim.role = 'service_role';\n" + text, **kwargs).removeprefix("SET").strip()

    try:
        sql(BOOTSTRAP)
        for migration in sorted((BACKEND / "migrations").glob("*.sql")):
            if int(migration.name.split("_")[0]) <= 31:
                sql(migration.read_text(encoding="utf-8"))
        assessment = str(uuid4())
        sql(f"""
            INSERT INTO auth.users VALUES ('{VIEWER}', 'regen@example.test', '{{}}');
            INSERT INTO public.fitness_assessment (
                assessment_id, user_id, age, sex, weight, height, activity_level, fitness_goal,
                experience_level, preferred_duration, preferred_workout_time, available_days,
                available_equipment, physical_limitations
            ) VALUES ('{assessment}', '{VIEWER}', 32, 'female', 70, 170, 'moderate', 'maintenance',
                'beginner', 45, '18:00', '["mon","wed","fri"]', '{{"equipment":"bodyweight"}}', ARRAY[]::text[]);
        """)
        exercise, muscle = sql("""
            SELECT exercise_id, muscle_groups[1] FROM public.exercise
            WHERE difficulty_level = 'beginner' AND cardinality(required_equipment) = 0
              AND cardinality(muscle_groups) > 0 ORDER BY exercise_id LIMIT 1;
        """).split("|")
        days = json.dumps([{"day_order": 1, "title": "Training day", "target_minutes": 30,
                            "target_muscle_groups": [muscle], "exercises": [{
                                "exercise_id": exercise, "exercise_order": 1, "sets": 2,
                                "repetitions": "10", "rest_seconds": 60,
                            }]}])
        assessment_days = days.replace('"target_minutes": 30', '"target_minutes": 45')
        initial = rpc(f"SELECT (public.begin_plan_generation('{VIEWER}', '{assessment}', '{uuid4()}', 1)).generation_id;")
        nutrition = rpc(f"""SELECT (public.save_generation_nutrition('{VIEWER}', '{initial}',
            1450, 2250, 2250, 125, 240, 70, 'Original nutrition')).nutrition_id;""")
        old_plan = rpc(f"SELECT (public.save_generation_workout('{VIEWER}', '{initial}', 'Original routine', '{assessment_days}')).workout_plan_id;")
        rpc(f"SELECT (public.activate_plan_generation('{VIEWER}', '{initial}')).generation_id;")
        sql(f"""INSERT INTO public.schedule_preference (workout_plan_id,available_days,session_minutes)
            VALUES ('{old_plan}', '["mon","wed","fri"]', 30);
            INSERT INTO public.workout_schedule (workout_plan_id, routine_day_id, schedule_type, workout_duration,
                scheduled_date, original_date)
            SELECT '{old_plan}', routine_day_id, 'workout', 30, current_date + offset_days,
              current_date + offset_days
            FROM public.routine_day CROSS JOIN (VALUES (0), (2)) offsets(offset_days)
            WHERE workout_plan_id = '{old_plan}';
            INSERT INTO public.plan_exercise (schedule_id, exercise_id, sets, repetitions, rest_seconds, exercise_order)
            SELECT schedule_id, '{exercise}', 2, '10', 60, 1 FROM public.workout_schedule
              WHERE workout_plan_id = '{old_plan}' AND scheduled_date = current_date;""")
        completed = sql(f"SELECT schedule_id FROM public.workout_schedule WHERE workout_plan_id = '{old_plan}' AND scheduled_date = current_date;")
        rpc(f"SELECT public.complete_workout_occurrence('{VIEWER}', '{old_plan}', current_date, '{completed}', 1, 27::smallint);")
        sql(f"""SET ROLE authenticated;
            SELECT public.workout_regeneration_status('{VIEWER}');""", success=False)
        nutrition_before = sql("SELECT to_jsonb(n) FROM public.nutrition_plan n;")
        schedule_snapshot = "SELECT to_jsonb(s) FROM public.workout_schedule s ORDER BY scheduled_date;"
        schedule_before = sql(schedule_snapshot)
        log_before = sql("SELECT to_jsonb(l) FROM public.workout_log l;")

        def begin(request):
            return json.loads(rpc(f"""SELECT public.begin_workout_regeneration(
                '{VIEWER}', '{request}', 'refresh', 1, '{old_plan}');"""))

        def finish(request, **kwargs):
            return rpc(f"""SELECT public.finish_workout_regeneration(
                '{VIEWER}', '{request}', 'Replacement routine', '{days}');""", **kwargs)

        request, other = uuid4(), uuid4()
        with ThreadPoolExecutor(max_workers=2) as pool:
            states = list(pool.map(begin, (request, other)))
        assert {result["state"] for result in states} == {"started", "busy"}
        running = request if states[0]["state"] == "started" else other
        assert begin(running)["state"] == "in_progress"
        assert sql(schedule_snapshot) == schedule_before
        sql(f"UPDATE public.workout_regeneration_attempt SET lease_until = now() - interval '1 second' WHERE request_id = '{running}';")
        finish(running, success=False)
        assert begin(uuid4())["state"] == "cooldown"
        assert json.loads(rpc(f"SELECT public.workout_regeneration_status('{VIEWER}');"))["remaining"] == 1
        sql("UPDATE public.workout_regeneration_attempt SET lease_until = now() - interval '61 seconds';")
        second = uuid4()
        assert begin(second)["state"] == "started"
        sql("""CREATE FUNCTION public.fixture_reject_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION 'test schedule write fails'; END; $$;
            CREATE TRIGGER fixture_reject_schedule BEFORE INSERT ON public.workout_schedule
            FOR EACH ROW EXECUTE FUNCTION public.fixture_reject_schedule();""")
        finish(second, success=False)
        assert sql(schedule_snapshot) == schedule_before
        assert sql("SELECT count(*) FROM public.plan_generation;") == "1"
        assert json.loads(rpc(f"SELECT public.fail_workout_regeneration('{VIEWER}', '{second}');"))["remaining"] == 1
        assert begin(uuid4())["state"] == "cooldown"
        sql("""DROP TRIGGER fixture_reject_schedule ON public.workout_schedule;
            UPDATE public.workout_regeneration_attempt SET finished_at = now() - interval '61 seconds';""")

        third = uuid4()
        assert begin(third)["state"] == "started"
        success = json.loads(finish(third))
        assert success["availability"]["remaining"] == 0
        new_plan = success["workoutPlanId"]
        assert new_plan != old_plan
        assert sql("SELECT to_jsonb(n) FROM public.nutrition_plan n;") == nutrition_before
        assert sql("SELECT nutrition_id FROM public.plan_generation WHERE state = 'active';") == nutrition
        assert sql(f"SELECT target_minutes FROM public.routine_day WHERE workout_plan_id = '{new_plan}';") == "30"
        assert sql(f"SELECT status FROM public.workout_schedule WHERE workout_plan_id = '{old_plan}' ORDER BY scheduled_date;") == "completed\ncancelled"
        assert sql("SELECT to_jsonb(l) FROM public.workout_log l;") == log_before
        assert sql(f"SELECT schedule_type FROM public.workout_schedule WHERE workout_plan_id = '{new_plan}' AND scheduled_date = current_date;") == "rest"
        assert int(sql(f"SELECT count(*) FROM public.workout_schedule WHERE workout_plan_id = '{new_plan}';")) >= 8
        assert begin(third)["workoutPlanId"] == new_plan
        assert json.loads(finish(third))["workoutPlanId"] == new_plan
        assert json.loads(rpc(f"""SELECT public.begin_workout_regeneration(
            '{VIEWER}', '{uuid4()}', 'refresh', 1, '{new_plan}');"""))["state"] == "daily_limit"

        sql("UPDATE public.workout_regeneration_attempt SET success_day = success_day - 2 WHERE success_day IS NOT NULL;")
        following_day = uuid4()
        assert json.loads(rpc(f"""SELECT public.begin_workout_regeneration(
            '{VIEWER}', '{following_day}', 'refresh', 1, '{new_plan}');"""))["state"] == "started"
        new_plan = json.loads(finish(following_day))["workoutPlanId"]
        assert sql("SELECT nutrition_id FROM public.plan_generation WHERE state = 'active';") == nutrition
        assert sql("SELECT to_jsonb(n) FROM public.nutrition_plan n;") == nutrition_before
        sql(f"UPDATE public.workout_regeneration_attempt SET success_day = success_day - 1 WHERE request_id = '{following_day}';")
        stale = uuid4()
        assert json.loads(rpc(f"""SELECT public.begin_workout_regeneration(
            '{VIEWER}', '{stale}', 'refresh', 1, '{new_plan}');"""))["state"] == "started"
        sql(f"UPDATE public.fitness_assessment SET weight = 71 WHERE user_id = '{VIEWER}';")
        finish(stale, success=False)
        assert json.loads(rpc(f"SELECT public.workout_regeneration_status('{VIEWER}');"))["remaining"] == 1
        assert sql("SELECT count(*) FROM public.plan_generation;") == "3"
        paired = rpc(f"SELECT (public.begin_plan_generation('{VIEWER}', '{assessment}', '{uuid4()}', 2)).generation_id;")
        rpc(f"""SELECT (public.save_generation_nutrition('{VIEWER}', '{paired}',
            1450, 2250, 2250, 125, 240, 70, 'Assessment changed')).nutrition_id;""")
        rpc(f"SELECT (public.save_generation_workout('{VIEWER}', '{paired}', 'Paired routine', '{assessment_days}')).workout_plan_id;")
        assert rpc(f"SELECT (public.activate_plan_generation('{VIEWER}', '{paired}')).state;") == "active"
    finally:
        local_sql(f'DROP DATABASE "{database}" WITH (FORCE);', database="postgres")
