"""Achievement transactions in a new disposable LOCAL database, never the retained DB."""
from concurrent.futures import ThreadPoolExecutor
import json
from uuid import uuid4

import pytest

from test_member_profile_029_local import BACKEND, BOOTSTRAP, VIEWER, MEMBER, local_sql


@pytest.fixture(scope="module")
def lab():
    database = f"kratos_achievement_{uuid4().hex[:8]}"
    local_sql(f'CREATE DATABASE "{database}";', database="postgres")

    def sql(text, **kwargs):
        return local_sql(text, database=database, **kwargs).strip()

    def rpc(text, **kwargs):
        return sql("SET request.jwt.claim.role = 'service_role';\n" + text, **kwargs).splitlines()[-1]

    try:
        sql(BOOTSTRAP)
        for migration in sorted((BACKEND / "migrations").glob("*.sql")):
            if int(migration.name.split("_")[0]) <= 31:
                sql(migration.read_text(encoding="utf-8"))
        # Seed an original completion BEFORE the migration to prove legacy compatibility.
        assessment = uuid4()
        sql(f"""
            INSERT INTO auth.users VALUES ('{VIEWER}', 'achievement@example.test', '{{}}'),
              ('{MEMBER}', 'other@example.test', '{{}}');
            INSERT INTO public.fitness_assessment (
              assessment_id,user_id,age,sex,weight,height,activity_level,fitness_goal,
              experience_level,preferred_duration,preferred_workout_time,available_days,
              available_equipment,physical_limitations
            ) VALUES ('{assessment}','{VIEWER}',32,'female',70,170,'moderate','maintenance',
              'beginner',45,'18:00','["mon","wed","fri"]','{{"equipment":"bodyweight"}}',ARRAY[]::text[]);
        """)
        exercise, muscle = sql("""SELECT exercise_id,muscle_groups[1] FROM public.exercise
            WHERE difficulty_level='beginner' AND cardinality(required_equipment)=0
              AND cardinality(muscle_groups)>0 ORDER BY exercise_id LIMIT 1;""").split("|")
        days = json.dumps([{"day_order": 1, "title": "Full Body", "target_minutes": 45,
                            "target_muscle_groups": [muscle], "exercises": [{
                                "exercise_id": exercise, "exercise_order": 1, "sets": 3,
                                "repetitions": "10", "rest_seconds": 60}]}])
        gen = rpc(f"SELECT (public.begin_plan_generation('{VIEWER}','{assessment}','{uuid4()}',1)).generation_id;")
        rpc(f"SELECT public.save_generation_nutrition('{VIEWER}','{gen}',1450,2250,2250,125,240,70,'Saved');")
        plan = rpc(f"SELECT (public.save_generation_workout('{VIEWER}','{gen}','Routine','{days}')).workout_plan_id;")
        rpc(f"SELECT public.activate_plan_generation('{VIEWER}','{gen}');")
        sql(f"""
            INSERT INTO public.schedule_preference(workout_plan_id,available_days,session_minutes)
              VALUES ('{plan}','["mon","wed","fri"]',45);
            INSERT INTO public.workout_schedule(workout_plan_id,routine_day_id,schedule_type,
              workout_duration,scheduled_date,original_date)
              SELECT '{plan}',routine_day_id,'workout',45,current_date,current_date
              FROM public.routine_day WHERE workout_plan_id='{plan}';
            INSERT INTO public.plan_exercise(schedule_id,exercise_id,sets,repetitions,rest_seconds,exercise_order)
              SELECT schedule_id,'{exercise}',3,'10',60,1 FROM public.workout_schedule WHERE workout_plan_id='{plan}';
        """)
        schedule, item = sql("""SELECT s.schedule_id,e.plan_exercise_id
            FROM public.workout_schedule s JOIN public.plan_exercise e USING(schedule_id);""").split("|")
        legacy = str(uuid4())
        sql(f"""
            INSERT INTO public.workout_schedule(schedule_id,workout_plan_id,routine_day_id,schedule_type,
              workout_duration,scheduled_date,original_date)
              SELECT '{legacy}','{plan}',routine_day_id,'workout',45,current_date-1,current_date-1
              FROM public.routine_day WHERE workout_plan_id='{plan}';
            INSERT INTO public.plan_exercise(schedule_id,exercise_id,sets,repetitions,rest_seconds,exercise_order)
              VALUES ('{legacy}','{exercise}',3,'10',60,1);
            UPDATE public.workout_schedule SET status='completed' WHERE schedule_id='{legacy}';
            INSERT INTO public.workout_log(schedule_id,completed_at,duration)
              VALUES ('{legacy}',now()-interval '1 day',42);
        """)
        legacy_before = sql(f"SELECT to_jsonb(l) FROM public.workout_log l WHERE schedule_id='{legacy}';")
        migration = BACKEND / "migrations/032_workout_achievement_sharing.sql"
        sql(migration.read_text(encoding="utf-8"))
        assert json.loads(sql(f"SELECT to_jsonb(l)-'achievement_summary' FROM public.workout_log l WHERE schedule_id='{legacy}';")) == json.loads(legacy_before)
        yield sql, rpc, plan, schedule, item, assessment
    finally:
        local_sql(f'DROP DATABASE "{database}" WITH (FORCE);', database="postgres")


def test_completion_atomic_persisted_counts_retry_and_validation(lab):
    sql, rpc, plan, schedule, item, _ = lab
    progress = json.dumps([{"id": item, "setsDone": 2, "skipped": False}])
    call = lambda seconds, rows: f"""SELECT public.complete_workout_achievement(
        '{VIEWER}','{plan}',current_date,'{schedule}',1,42::smallint,{seconds},'{rows}');"""
    rpc(call(2538, progress.replace('"setsDone": 2', '"setsDone": 8')), success=False)
    assert sql(f"SELECT count(*) FROM public.workout_log WHERE schedule_id='{schedule}';") == "0"
    # Force insert failure: status and revision must also roll back.
    sql("""CREATE FUNCTION public.fixture_no_log() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'fixture'; END $$;
        CREATE TRIGGER fixture_no_log BEFORE INSERT ON public.workout_log
        FOR EACH ROW EXECUTE FUNCTION public.fixture_no_log();""")
    rpc(call(2538, progress), success=False)
    assert sql(f"SELECT status FROM public.workout_schedule WHERE schedule_id='{schedule}';") == "planned"
    assert sql("SELECT revision FROM public.schedule_preference;") == "1"
    sql("DROP TRIGGER fixture_no_log ON public.workout_log;")
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: json.loads(rpc(call(2538, progress))), range(2)))
    assert {r["created"] for r in results} == {True, False}
    assert results[0]["summary"] == results[1]["summary"]
    summary = results[0]["summary"]
    assert summary["durationSeconds"] == 2538
    assert summary["exercisesDone"] == 0 and summary["exercisesTotal"] == 1
    assert summary["setsDone"] == 2 and summary["setsTotal"] == 3
    assert summary["streak"] == 2 and summary["title"] == "Full Body"
    assert json.loads(rpc(call(12, "[]")))["summary"] == summary
    old_retry = json.loads(rpc(f"""SELECT public.complete_workout_occurrence(
        '{VIEWER}','{plan}',current_date,'{schedule}',1,5::smallint);"""))
    assert old_retry["summary"] == summary and old_retry["created"] is False
    assert sql(f"SELECT count(*) FROM public.workout_log WHERE schedule_id='{schedule}';") == "1"
    sql("UPDATE public.workout_log SET duration=99;", success=False)


def test_publishing_ownership_photo_framing_atomicity_and_deleted_duplicates(lab):
    sql, rpc, _, schedule, _, _ = lab
    log = sql(f"SELECT log_id FROM public.workout_log WHERE schedule_id='{schedule}';")
    photo, foreign, expired, claimed = [str(uuid4()) for _ in range(4)]
    for photo_id, owner in [(photo, VIEWER), (foreign, MEMBER), (expired, VIEWER), (claimed, VIEWER)]:
        sql(f"""INSERT INTO public.community_photo_upload(photo_id,user_id,image_path)
            VALUES ('{photo_id}','{owner}','{owner}/{photo_id}.webp');""")
    sql(f"UPDATE public.community_photo_upload SET created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE photo_id='{expired}';")
    sql(f"UPDATE public.community_photo_upload SET cleanup_claimed_at=now() WHERE photo_id='{claimed}';")
    def publish(photo_id=photo, x=12, zoom=1.5, owner=VIEWER):
        return f"""SELECT public.publish_workout_achievement('{owner}','{log}','perf','Well done',
            '{photo_id}',{x},75,{zoom});"""
    for query in [publish(foreign), publish(expired), publish(claimed), publish(x=101),
                  publish(zoom="'NaN'"), publish(owner=MEMBER)]:
        rpc(query, success=False)
    assert sql("SELECT count(*) FROM public.post;") == "0"
    sql("""CREATE FUNCTION public.fixture_no_attach() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'fixture'; END $$;
        CREATE TRIGGER fixture_no_attach BEFORE UPDATE ON public.community_photo_upload
        FOR EACH ROW EXECUTE FUNCTION public.fixture_no_attach();""")
    rpc(publish(), success=False)
    assert sql("SELECT count(*) FROM public.post;") == "0"
    sql("DROP TRIGGER fixture_no_attach ON public.community_photo_upload;")
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: json.loads(rpc(publish())), range(2)))
    assert results[0]["postId"] == results[1]["postId"]
    assert sql("SELECT count(*) FROM public.post;") == "1"
    assert json.loads(sql("SELECT achievement FROM public.post;"))["photo"] == {"x": 12, "y": 75, "zoom": 1.5}
    assert sql(f"SELECT post_id FROM public.community_photo_upload WHERE photo_id='{photo}';") == results[0]["postId"]
    sql(f"""UPDATE public.community_photo_upload SET created_at=now()-interval '2 hours',
        expires_at=now()-interval '1 hour' WHERE photo_id='{photo}';""")
    cleanup_ids = json.loads(rpc("SELECT coalesce(jsonb_agg(t.photo_id),'[]'::jsonb) FROM public.get_expired_community_photos() t;"))
    assert photo not in cleanup_ids
    assert rpc(f"SELECT public.finalize_community_photo_cleanup('{photo}');") == "f"
    post = results[0]["postId"]
    expected = json.loads(sql("SELECT achievement FROM public.post;"))
    assert json.loads(sql(f"SELECT public.community_post_data('{post}','{MEMBER}');"))["achievement"] == expected
    own = json.loads(sql(f"SET ROLE authenticated; SET request.jwt.claim.sub='{VIEWER}'; SELECT public.get_my_community_profile_posts();").splitlines()[-1])
    assert own["posts"][0]["achievement"] == expected
    member = json.loads(sql(f"SET ROLE service_role; SELECT public.read_community_member_profile('{MEMBER}','{VIEWER}');").splitlines()[-1])
    assert member["posts"][0]["achievement"] == expected
    sql(f"UPDATE public.post SET achievement=achievement || '{{\"template\":\"min\"}}' WHERE post_id='{post}';", success=False)
    sql(f"DELETE FROM public.post WHERE post_id='{post}';", success=False)
    sql(f"SET ROLE authenticated; SET request.jwt.claim.sub='{VIEWER}'; SELECT public.delete_community_post('{results[0]['postId']}');")
    retry = json.loads(rpc(publish(foreign)))
    assert retry["state"] == "removed" and retry["postId"] is None
    assert sql("SELECT count(*) FROM public.post;") == "1"
    rpc(f"SELECT public.read_workout_achievement('{MEMBER}','{log}');", success=False)
    sql(f"SET ROLE authenticated; SELECT public.read_workout_achievement('{VIEWER}','{log}');", success=False)


def test_history_and_serializers_keep_saved_achievement_without_active_generation(lab):
    sql, rpc, plan, schedule, _, assessment = lab
    log = sql(f"SELECT log_id FROM public.workout_log WHERE schedule_id='{schedule}';")
    before = json.loads(rpc(f"SELECT public.read_workout_achievement('{VIEWER}','{log}');"))
    sql(f"UPDATE public.fitness_assessment SET weight=71 WHERE assessment_id='{assessment}';")
    after = json.loads(rpc(f"SELECT public.read_workout_achievement('{VIEWER}','{log}');"))
    assert before == after
    # Visible ordinary posts retain normal behavior; achievement metadata is nullable.
    post = sql(f"SET ROLE authenticated; SET request.jwt.claim.sub='{VIEWER}'; SELECT public.create_community_post('Normal caption');").splitlines()[-1]
    assert json.loads(sql(f"SELECT public.community_post_data('{post}','{VIEWER}');"))["achievement"] is None
    assert sql(f"SELECT has_function_privilege('authenticated','public.publish_workout_achievement(uuid,uuid,text,text,uuid,numeric,numeric,numeric)','EXECUTE');") == "f"


def test_legacy_statistics_are_not_backfilled_and_can_be_shared_after_assessment_edit(lab):
    sql, rpc, *_ = lab
    log = sql("SELECT log_id FROM public.workout_log WHERE achievement_summary IS NULL;")
    data = json.loads(rpc(f"SELECT public.read_workout_achievement('{VIEWER}','{log}');"))
    summary = data["summary"]
    assert summary["durationSeconds"] is None and summary["durationMinutes"] == 42
    assert summary["exercisesDone"] is None and summary["setsDone"] is None and summary["streak"] is None
    published = json.loads(rpc(f"SELECT public.publish_workout_achievement('{VIEWER}','{log}','min','');"))
    assert published["created"] is True
    assert json.loads(sql(f"SELECT achievement FROM public.post WHERE post_id='{published['postId']}';"))["summary"] == summary
    assert sql("SELECT count(*) FROM public.workout_log WHERE achievement_summary IS NULL;") == "1"
