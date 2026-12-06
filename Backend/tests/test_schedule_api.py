from datetime import date
import logging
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
             "preferences": [], "occurrences": [], "days": [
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
            if table == "workout_schedule":
                return state["occurrences"]
            raise AssertionError(table)
    class Trusted:
        def today(self, user_id):
            state["calls"].append(("today", user_id))
            return "2026-12-03"
        def initialize(self, payload):
            state["calls"].append(("initialize", payload))
            return {"workout_plan_id": PLAN}
        def adjust(self, payload):
            state["calls"].append(("adjust", payload))
            return {"workout_plan_id": PLAN, "revision": 2, "changed": True}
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


@pytest.mark.parametrize(("path", "expected_operation", "status", "code", "logged_code"), [
    ("/rest/v1/fitness_assessment", "fitness_assessment", 500, "PGRST202", "PGRST202"),
    ("/rest/v1/rpc/schedule_local_today", "schedule_local_today", 401, "PGRST301", "PGRST301"),
    ("/rest/v1/unknown", "unknown", 500, "PGRST202", "PGRST202"),
    ("/rest/v1/unknown", "unknown", 500, "sensitive-local-key-or-token", "unknown"),
])
def test_schedule_upstream_failure_logs_only_safe_diagnostics(
    setup, caplog, path, expected_operation, status, code, logged_code,
):
    client, state = setup
    secret = "sensitive-local-key-or-token"
    request = httpx.Request(
        "POST", f"http://127.0.0.1:54321{path}?token={secret}",
        headers={"Authorization": f"Bearer {secret}"}, json={"secret": secret},
    )
    response = httpx.Response(status, request=request, json={
        "code": code, "message": secret,
    })
    class FailingRest:
        def get(self, table, token, params):
            response.raise_for_status()

    class FailingTrusted:
        def today(self, user_id):
            response.raise_for_status()

    if path.endswith("/fitness_assessment") or path.endswith("/unknown"):
        app.dependency_overrides[profile.get_rest] = lambda: FailingRest()
    else:
        state["preferences"] = [{"workout_plan_id": PLAN, "available_days": ["mon"],
                                 "session_minutes": 45, "revision": 1}]
        app.dependency_overrides[schedule.get_trusted_schedule] = lambda: FailingTrusted()
    with caplog.at_level(logging.WARNING, logger="app.schedule"):
        result = client.get("/api/schedule")
    assert result.status_code == 503
    assert result.json() == {"detail": "Schedule service unavailable"}
    assert f"operation={expected_operation}" in caplog.text
    assert f"status={status}" in caplog.text
    assert f"code={logged_code}" in caplog.text
    assert secret not in caplog.text
    assert "Authorization" not in caplog.text
    assert "http://127.0.0.1" not in caplog.text


def test_preview_requires_valid_week_and_does_not_write(setup):
    client, state = setup
    state["preferences"] = [{"workout_plan_id": PLAN, "available_days": ["mon", "wed", "fri"],
                             "session_minutes": 45, "revision": 1}]
    state["occurrences"] = [
        {"schedule_id": str(uuid4()), "scheduled_date": f"2026-12-{n:02d}",
         "routine_day_id": ROUTINE[0] if n == 4 else ROUTINE[1] if n == 5 else None, "status": "planned",
         "workout_duration": 45 if n in (4, 5) else None}
        for n in range(3, 14)]
    response = client.post("/api/schedule/preview", json={
        "days": ["mon", "tue", "wed"], "sessionMinutes": 60})
    assert response.status_code == 200
    assert response.json()["fallback"] is True
    assert response.json()["revision"] == 1
    assert all(call[0] != "adjust" for call in state["calls"])
    assert client.post("/api/schedule/preview", json={
        "days": ["mon", "wed"], "sessionMinutes": 45}).status_code == 422


def test_preview_counts_all_future_replacements_including_next_week(setup):
    client, state = setup
    state["preferences"] = [{"workout_plan_id": PLAN, "available_days": ["mon", "wed", "fri"],
                             "session_minutes": 45, "revision": 1}]
    state["occurrences"] = [
        {"schedule_id": str(uuid4()), "scheduled_date": f"2026-12-{n:02d}",
         "routine_day_id": {4: ROUTINE[0], 7: ROUTINE[0],
                            9: ROUTINE[1], 11: ROUTINE[2]}.get(n),
         "status": "planned", "workout_duration": 45 if n in (4, 7, 9, 11) else None}
        for n in range(3, 14)
    ]
    result = client.post("/api/schedule/preview", json={
        "days": ["tue", "thu", "sat"], "sessionMinutes": 45,
    })
    assert result.status_code == 200
    assert result.json()["fallback"] is False
    assert result.json()["changedDates"] == [
        "2026-12-04", "2026-12-05", "2026-12-07", "2026-12-08",
        "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12",
    ]


def test_preview_fallback_counts_next_week_without_counting_retained_current_week(setup):
    client, state = setup
    state["preferences"] = [{"workout_plan_id": PLAN, "available_days": ["mon", "wed", "fri"],
                             "session_minutes": 45, "revision": 1}]
    state["occurrences"] = [
        {"schedule_id": str(uuid4()), "scheduled_date": f"2026-12-{n:02d}",
         "routine_day_id": {4: ROUTINE[0], 5: ROUTINE[1], 7: ROUTINE[0],
                            9: ROUTINE[1], 11: ROUTINE[2]}.get(n),
         "status": "planned", "workout_duration": 45 if n in (4, 5, 7, 9, 11) else None}
        for n in range(3, 14)
    ]
    result = client.post("/api/schedule/preview", json={
        "days": ["mon", "tue", "wed"], "sessionMinutes": 45,
    })
    assert result.status_code == 200
    assert result.json()["fallback"] is True
    assert result.json()["changedDates"] == [
        "2026-12-08", "2026-12-09", "2026-12-11",
    ]


def test_confirm_checks_revision_and_sends_snapshot_to_atomic_rpc(setup):
    client, state = setup
    state["preferences"] = [{"workout_plan_id": PLAN, "available_days": ["mon", "wed", "fri"],
                             "session_minutes": 45, "revision": 1}]
    state["occurrences"] = [
        {"schedule_id": str(uuid4()), "scheduled_date": f"2026-12-{n:02d}",
         "routine_day_id": ROUTINE[0] if n == 4 else None, "status": "planned",
         "workout_duration": 45 if n == 4 else None}
        for n in range(3, 14)]
    body = {"days": ["mon", "tue", "wed"], "sessionMinutes": 60, "revision": 1}
    assert client.put("/api/schedule/availability", json={**body, "revision": 2}).status_code == 409
    assert not any(name == "adjust" for name, _ in state["calls"])
    response = client.put("/api/schedule/availability", json=body)
    assert response.status_code == 200
    payload = state["calls"][-1][1]
    assert payload["p_expected_revision"] == 1
    assert len(payload["p_existing"]) == 11
    assert payload["p_today"] == "2026-12-03"
    assert payload["p_days"] == ["mon", "tue", "wed"]
