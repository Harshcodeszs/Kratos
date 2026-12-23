"""033 upgrade and eligibility checks in a newly created/dropped LOCAL database."""
import json
from uuid import uuid4

import pytest

from test_workout_achievement_local import lab
from test_member_profile_029_local import BACKEND, VIEWER, MEMBER


@pytest.fixture(scope="module")
def eligible_lab(lab):
    sql, rpc, plan, schedule, item, assessment = lab
    before = sql("SELECT jsonb_agg(to_jsonb(l) ORDER BY log_id) FROM public.workout_log l;")
    sql((BACKEND / "migrations/033_eligible_workout_achievements.sql").read_text(encoding="utf-8"))
    assert sql("SELECT jsonb_agg(to_jsonb(l) ORDER BY log_id) FROM public.workout_log l;") == before
    # Equal microsecond timestamps exercise the UUID tie breaker and cursor precision.
    sql(f"""
        INSERT INTO public.workout_schedule(workout_plan_id,routine_day_id,schedule_type,
          workout_duration,scheduled_date,original_date)
          SELECT '{plan}',routine_day_id,'workout',45,current_date-n,current_date-n
          FROM public.routine_day CROSS JOIN generate_series(2,13) n WHERE workout_plan_id='{plan}';
        INSERT INTO public.plan_exercise(schedule_id,exercise_id,sets,repetitions,rest_seconds,exercise_order)
          SELECT s.schedule_id,e.exercise_id,3,'10',60,1 FROM public.workout_schedule s
          CROSS JOIN public.plan_exercise e WHERE e.plan_exercise_id='{item}'
            AND s.scheduled_date<current_date-1;
        UPDATE public.workout_schedule SET status='completed' WHERE scheduled_date<current_date-1;
        INSERT INTO public.workout_log(schedule_id,completed_at,duration)
          SELECT schedule_id,'2026-01-01T10:00:00.123456+00',42 FROM public.workout_schedule
          WHERE scheduled_date<current_date-1;
    """)
    yield lab


def test_eligible_page_excludes_visible_and_deleted_posts_preserves_historical_unknowns(eligible_lab):
    sql, rpc, _, _, _, assessment = eligible_lab
    logs = sql("SELECT log_id FROM public.workout_log ORDER BY log_id LIMIT 2;").splitlines()
    for index, log in enumerate(logs):
        published = json.loads(rpc(f"SELECT public.publish_workout_achievement('{VIEWER}','{log}','perf','');"))
        if index:
            sql(f"SET ROLE authenticated; SET request.jwt.claim.sub='{VIEWER}'; SELECT public.delete_community_post('{published['postId']}');")
    sql(f"UPDATE public.fitness_assessment SET weight=71 WHERE assessment_id='{assessment}';")
    ids, cursor = [], None
    while True:
        args = "" if cursor is None else f",'{cursor['completedAt']}','{cursor['id']}'"
        page = json.loads(rpc(f"SELECT public.list_eligible_workout_achievements('{VIEWER}',3{args});"))
        assert len(page["items"]) <= 3
        for item in page["items"]:
            ids.append(item["logId"])
            assert item["summary"]["durationMinutes"] == 42
            assert item["summary"]["durationSeconds"] is None
            assert item["summary"]["exercisesDone"] is None
        cursor = page["nextCursor"]
        if cursor is None:
            break
        assert cursor["id"] == page["items"][-1]["logId"]
    assert len(ids) == len(set(ids)) == 11
    assert not set(ids) & set(logs)
    foreign = json.loads(rpc(f"SELECT public.list_eligible_workout_achievements('{MEMBER}');"))
    assert foreign == {"items": [], "nextCursor": None}


def test_eligible_rpc_permissions_limits_and_cursor_pairs(eligible_lab):
    sql, rpc, *_ = eligible_lab
    name = "public.list_eligible_workout_achievements(uuid,integer,timestamptz,uuid)"
    assert sql(f"SELECT has_function_privilege('authenticated','{name}','EXECUTE');") == "f"
    sql(f"SET ROLE authenticated; SELECT public.list_eligible_workout_achievements('{VIEWER}');", success=False)
    for tail in [",0", ",21", ",null", f",10,now(),null", f",10,null,'{uuid4()}'"]:
        rpc(f"SELECT public.list_eligible_workout_achievements('{VIEWER}'{tail});", success=False)
    sql(f"UPDATE public.app_user SET account_status='disabled' WHERE user_id='{MEMBER}';")
    rpc(f"SELECT public.list_eligible_workout_achievements('{MEMBER}');", success=False)
