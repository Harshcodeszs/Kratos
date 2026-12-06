from datetime import date
from uuid import uuid4

from fastapi.testclient import TestClient
import httpx
import pytest

from app import profile
from app.main import app
from app import schedule

USER = str(uuid4())
PLAN = str(uuid4())
ASSESSMENT = str(uuid4())
ROUTINE = [str(uuid4()) for _ in range(3)]


@pytest.fixture
def setup():
    state = {"calls": [], "plan": {"workout_plan_id": PLAN, "assessment_id": ASSESSMENT},
             "assessment": {"assessment_id": ASSESSMENT, "user_id": USER,
                            "available_days": ["mon", "wed", "fri"], "preferred_duration": 45},
             "preferences": [], "days": [
                 {"routine_day_id": value, "workout_plan_id": PLAN, "day_order": n}
                 for n, value in enumerate(ROUTINE, 1)
             ]}
    class Rest:
        def get(self, table, token, params):
            assert token == "user-token"
            if table == "fitness_assessment":
                return [state["assessment"]] if state["assessment"] else []
            if table == "workout_plan":
                return [state["plan"]] if state["plan"] else []
            if table == "routine_day":
                return state["days"]
            if table == "schedule_preference":
                return state["preferences"]
            raise AssertionError(table)
    class Trusted:
        def today(self, user_id):
            state["calls"].append(("today", user_id))
            return "2026-12-03"
        def initialize(self, payload):
            state["calls"].append(("initialize", payload))
            return {"workout_plan_id": PLAN}
    app.dependency_overrides[profile.current_profile] = lambda: ("user-token", USER, {"timezone": "UTC"})
    app.dependency_overrides[profile.get_rest] = lambda: Rest()
    app.dependency_overrides[schedule.get_trusted_schedule] = lambda: Trusted()
    try:
        yield TestClient(app), state
    finally:
        app.dependency_overrides.clear()


def test_initialize_plans_remaining_week_then_next_week_without_ai(setup):
    client, state = setup
    response = client.post("/api/schedule/initialize")
    assert response.status_code == 200
    assert response.json() == {"ok": True}
    assert state["calls"][0] == ("today", USER)
    payload = state["calls"][1][1]
    assert payload["p_user_id"] == USER
    assert payload["p_plan_id"] == PLAN
    assert payload["p_today"] == "2026-12-03"
    assert [(row["scheduled_date"], row["routine_day_id"]) for row in payload["p_days"]] == [
        ("2026-12-03", None), ("2026-12-04", ROUTINE[0]),
        ("2026-12-05", None), ("2026-12-06", None),
        ("2026-12-07", ROUTINE[0]), ("2026-12-08", None),
        ("2026-12-09", ROUTINE[1]), ("2026-12-10", None),
        ("2026-12-11", ROUTINE[2]), ("2026-12-12", None),
        ("2026-12-13", None),
    ]


def test_initialize_requires_owned_assessment_and_plan(setup):
    client, state = setup
    state["assessment"] = None
    assert client.post("/api/schedule/initialize").status_code == 409
    state["assessment"] = {"assessment_id": ASSESSMENT, "user_id": USER,
                           "available_days": ["mon"], "preferred_duration": 45}
    state["plan"] = None
    assert client.post("/api/schedule/initialize").status_code == 409
    assert state["calls"] == []


def test_initialize_rejects_client_schedule_and_mismatched_plan(setup):
    client, state = setup
    assert client.post("/api/schedule/initialize", json={"p_days": []}).status_code == 422
    state["plan"]["assessment_id"] = str(uuid4())
    assert client.post("/api/schedule/initialize").status_code == 403
    assert state["calls"] == []


def test_existing_schedule_preferences_do_not_mutate_original_assessment(setup):
    client, state = setup
    state["preferences"] = [{"workout_plan_id": PLAN,
                             "available_days": ["thu", "sat", "sun"], "session_minutes": 30}]
    assert client.post("/api/schedule/initialize").status_code == 200
    entries = state["calls"][-1][1]["p_days"]
    assert [row["routine_day_id"] for row in entries[:4]] == [ROUTINE[0], None, ROUTINE[1], ROUTINE[2]]
    assert state["assessment"]["available_days"] == ["mon", "wed", "fri"]


def test_trusted_today_and_initialize_use_only_service_role_rpc():
    calls = []
    def respond(request):
        calls.append(request)
        assert request.headers["Authorization"] == "Bearer service-test"
        assert request.headers["apikey"] == "service-test"
        assert request.url.path in (
            "/rest/v1/rpc/schedule_local_today",
            "/rest/v1/rpc/initialize_workout_schedule",
        )
        return httpx.Response(200, json="2026-12-03" if len(calls) == 1
                              else {"workout_plan_id": PLAN})
    with httpx.Client(transport=httpx.MockTransport(respond)) as http:
        trusted = schedule.TrustedSchedule("https://example.supabase.co", "service-test", http)
        assert trusted.today(USER) == "2026-12-03"
        assert trusted.initialize({"p_user_id": USER, "p_plan_id": PLAN,
                                   "p_today": date(2026, 12, 3).isoformat(),
                                   "p_days": []})["workout_plan_id"] == PLAN
    assert len(calls) == 2
