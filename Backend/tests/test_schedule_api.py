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
             "assessment": {"assessment_id": ASSESSMENT, "user_id": USER, "revision": 1,
                            "available_days": ["mon", "wed", "fri"], "preferred_duration": 45},
             "generations": [{"generation_id": str(uuid4()), "assessment_id": ASSESSMENT,
                              "version": 1, "state": "active", "assessment_revision": 1,
                              "nutrition_id": str(uuid4()), "workout_plan_id": PLAN}],
             "rogue_generation": None, "rogue_preferences": None,
             "preferences": [], "occurrences": [], "past_occurrences": [],
             "logs": [], "missed": [], "history": [],
             "history_params": [],
             "snapshots": [], "catalog": [],
             "original": [], "days": [
                 {"routine_day_id": value, "workout_plan_id": PLAN, "day_order": n,
                  "target_muscle_groups": ["chest"], "title": "Push",
                  "target_minutes": 75}
                 for n, value in enumerate(ROUTINE, 1)
             ]}
    class Rest:
        def get(self, table, token, params):
            assert token == "user-token"
            if table == "fitness_assessment":
                return [state["assessment"]] if state["assessment"] else []
            if table == "plan_generation":
                if state["rogue_generation"] is not None:
                    return [state["rogue_generation"]]
                rows = list(state["generations"])
                if "assessment_id" in params:
                    wanted = params["assessment_id"].removeprefix("eq.")
                    rows = [row for row in rows if row["assessment_id"] == wanted]
                if "state" in params:
                    allowed = params["state"].removeprefix("in.(").removesuffix(")").split(",")
                    rows = [row for row in rows if row["state"] in allowed]
                if params.get("workout_plan_id") == "not.is.null":
                    rows = [row for row in rows if row.get("workout_plan_id")]
                rows.sort(key=lambda row: row["version"], reverse=True)
                return rows[:params["limit"]] if "limit" in params else rows
            if table == "workout_plan":
                return [state["plan"]] if state["plan"] else []
            if table == "routine_day":
                if "title" in params["select"]:
                    assert "target_muscle_groups" in params["select"]
                return state["days"]
            if table == "schedule_preference":
                if state["rogue_preferences"] is not None:
                    return state["rogue_preferences"]
                if "workout_plan_id" not in params:
                    return state["preferences"]
                wanted = params["workout_plan_id"].removeprefix("eq.")
                return [row for row in state["preferences"]
                        if row.get("workout_plan_id") == wanted]
            if table == "workout_schedule":
                if "schedule_type" in params.get("select", ""):
                    state["history_params"].append(params)
                    return state["history"]
                if "schedule_id" in params and "workout_plan_id" in params["select"]:
                    return [row for row in state["past_occurrences"]
                            if row["schedule_id"] == params["schedule_id"].removeprefix("eq.")]
                if "scheduled_date.lt." in params.get("and", ""):
                    return state["missed"]
                return state["occurrences"]
            if table == "workout_log":
                return [row for row in state["logs"]
                        if row["schedule_id"] == params["schedule_id"].removeprefix("eq.")]
            if table == "plan_exercise":
                return state["snapshots"]
            if table == "routine_exercise":
                return state["original"]
            if table == "exercise":
                return state["catalog"]
            raise AssertionError(table)
    class Trusted:
        def today(self, user_id):
            state["calls"].append(("today", user_id))
            return state.get("today", "2026-12-03")
        def initialize(self, payload):
            state["calls"].append(("initialize", payload))
            return {"workout_plan_id": PLAN}
        def adjust(self, payload):
            state["calls"].append(("adjust", payload))
            return {"workout_plan_id": PLAN, "revision": 2, "changed": True}
        def shorten(self, payload):
            state["calls"].append(("shorten", payload))
            return {"schedule_id": str(uuid4()), "revision": payload["p_expected_revision"] + 1}
        def restore(self, payload):
            state["calls"].append(("restore", payload))
            return {"schedule_id": str(uuid4()), "revision": payload["p_expected_revision"] + 1}
        def reschedule(self, payload):
            state["calls"].append(("reschedule", payload))
            return {"schedule_id": str(uuid4()), "revision": payload["p_expected_revision"] + 1}
        def complete(self, payload):
            state["calls"].append(("complete", payload))
            return {"schedule_id": payload["p_schedule_id"], "duration_minutes": payload["p_duration_minutes"],
                    "completed_at": "2026-12-03T10:00:00Z", "created": True,
                    "revision": payload["p_expected_revision"] + 1}
        def complete_achievement(self, payload):
            state["calls"].append(("complete_achievement", payload))
            return {"log_id": "saved-log", "summary": {"setsDone": 2, "durationSeconds": 2538},
                    "duration_minutes": 42}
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


@pytest.mark.parametrize(("method", "path"), [
    ("GET", "/api/schedule"), ("POST", "/api/schedule/initialize"),
])
def test_schedule_requests_for_a_stale_assessment_do_not_write(setup, method, path):
    client, state = setup
    response = client.request(method, f"{path}?assessmentRevision=99")
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "STALE_ASSESSMENT"
    assert state["calls"] == []


def test_missing_preference_is_recoverable_without_mutating_existing_history(setup):
    client, state = setup
    completed = {"schedule_id": str(uuid4()), "scheduled_date": "2026-12-02",
                 "routine_day_id": ROUTINE[0], "status": "completed",
                 "workout_plan_id": PLAN}
    log = {"schedule_id": completed["schedule_id"], "completed_at": "2026-12-02T10:00:00Z",
           "duration": 30}
    state["past_occurrences"] = [completed.copy()]
    state["logs"] = [log.copy()]
    response = client.get("/api/schedule")
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "SCHEDULE_NOT_INITIALIZED"
    assert not any(name == "initialize" for name, _ in state["calls"])
    assert client.post("/api/schedule/initialize").status_code == 200
    payload = next(value for name, value in state["calls"] if name == "initialize")
    assert payload["p_plan_id"] == PLAN
    assert state["past_occurrences"] == [completed]
    assert state["logs"] == [log]


def test_invalid_preference_is_not_automatically_recoverable(setup):
    client, state = setup
    state["rogue_preferences"] = [{"workout_plan_id": str(uuid4()), "revision": 1}]
    response = client.get("/api/schedule")
    assert response.status_code == 409
    assert response.json()["detail"] != {"code": "SCHEDULE_NOT_INITIALIZED"}
    assert not any(name == "initialize" for name, _ in state["calls"])


def test_missing_horizon_has_recoverable_code_but_duplicate_dates_do_not(setup):
    client, state = setup
    state["preferences"] = [{"workout_plan_id": PLAN, "available_days": ["mon", "wed", "fri"],
                             "session_minutes": 45, "revision": 1}]
    state["occurrences"] = [
        {"schedule_id": str(uuid4()), "scheduled_date": f"2026-12-{n:02d}",
         "routine_day_id": None, "status": "planned", "workout_duration": None}
        for n in range(3, 7)]
    missing = client.get("/api/schedule")
    assert missing.status_code == 409
    assert missing.json()["detail"]["code"] == "SCHEDULE_HORIZON_INCOMPLETE"
    assert not any(name == "initialize" for name, _ in state["calls"])
    state["occurrences"].append({**state["occurrences"][-1], "schedule_id": str(uuid4())})
    duplicate = client.get("/api/schedule")
    assert duplicate.status_code == 409
    assert duplicate.json().get("detail") != {
        "code": "SCHEDULE_HORIZON_INCOMPLETE",
        "message": "Schedule has missing dates; initialize to extend the horizon",
    }
    state["occurrences"] = [
        {"schedule_id": str(uuid4()), "scheduled_date": f"2026-12-{n:02d}",
         "routine_day_id": None, "status": "planned", "workout_duration": None}
        for n in range(3, 13)]
    partial = client.get("/api/schedule")
    assert partial.status_code == 409
    assert partial.json().get("detail") == "Schedule has missing or duplicate dates; review required"


def test_rollover_or_forward_timezone_week_uses_new_trusted_local_day(setup):
    client, state = setup
    state["preferences"] = [{"workout_plan_id": PLAN, "available_days": ["mon", "wed", "fri"],
                             "session_minutes": 45, "revision": 1}]
    state["today"] = "2026-12-14"  # last read was Dec 13 in an earlier local week
    state["occurrences"] = [
        {"schedule_id": str(uuid4()), "scheduled_date": f"2026-12-{n:02d}",
         "routine_day_id": None, "status": "planned", "workout_duration": None}
        for n in range(14, 21)]
    missing = client.get("/api/schedule")
    assert missing.status_code == 409
    assert missing.json()["detail"]["code"] == "SCHEDULE_HORIZON_INCOMPLETE"
    assert client.post("/api/schedule/initialize").status_code == 200
    payload = next(value for name, value in state["calls"] if name == "initialize")
    assert payload["p_today"] == "2026-12-14"
    assert [row["scheduled_date"] for row in payload["p_days"]] == [
        f"2026-12-{n:02d}" for n in range(14, 28)]
    assert [row["scheduled_date"] for row in state["occurrences"]] == [
        f"2026-12-{n:02d}" for n in range(14, 21)]


def test_backward_timezone_crossing_week_only_requests_absent_current_week(setup):
    client, state = setup
    state["today"] = "2026-12-06"  # e.g. Sunday after a prior UTC Monday read
    state["preferences"] = [{"workout_plan_id": PLAN, "available_days": ["mon", "wed", "fri"],
                             "session_minutes": 45, "revision": 1}]
    state["occurrences"] = [
        {"schedule_id": str(uuid4()), "scheduled_date": f"2026-12-{n:02d}",
         "routine_day_id": None, "status": "planned", "workout_duration": None}
        for n in range(7, 14)]
    assert client.get("/api/schedule").json()["detail"]["code"] == "SCHEDULE_HORIZON_INCOMPLETE"
    assert client.post("/api/schedule/initialize").status_code == 200
    payload = next(value for name, value in state["calls"] if name == "initialize")
    assert payload["p_today"] == "2026-12-06"
    assert [row["scheduled_date"] for row in payload["p_days"]] == [
        f"2026-12-{n:02d}" for n in range(6, 14)]


def test_initialize_requires_owned_assessment_and_active_generation(setup):
    client, state = setup
    state["assessment"] = None
    assert client.post("/api/schedule/initialize").status_code == 409
    state["assessment"] = {"assessment_id": ASSESSMENT, "user_id": USER,
                           "available_days": ["mon"], "preferred_duration": 45,
                           "revision": 1}
    state["generations"] = []
    response = client.post("/api/schedule/initialize")
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "PLAN_REGENERATION_REQUIRED"
    assert state["calls"] == []


def test_initialize_rejects_client_schedule_and_mismatched_generation(setup):
    client, state = setup
    assert client.post("/api/schedule/initialize", json={"p_days": []}).status_code == 422
    state["rogue_generation"] = {**state["generations"][0], "assessment_id": str(uuid4())}
    assert client.post("/api/schedule/initialize").status_code == 403
    assert state["calls"] == []


def test_schedule_requires_regeneration_when_generation_is_stale(setup):
    client, state = setup
    state["generations"][0]["state"] = "stale"
    response = client.get("/api/schedule")
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "PLAN_REGENERATION_REQUIRED"
    assert state["calls"] == []


def test_regeneration_carries_forward_previous_availability(setup, monkeypatch):
    client, state = setup
    captured = {}
    original = schedule.initial_schedule
    def spy(today, available, days):
        captured["available"] = available
        return original(today, available, days)
    monkeypatch.setattr(schedule, "initial_schedule", spy)
    previous = str(uuid4())
    state["generations"].append({
        "generation_id": str(uuid4()), "assessment_id": ASSESSMENT, "version": 0,
        "state": "stale", "assessment_revision": 1, "workout_plan_id": previous,
        "assessment_snapshot": {"available_days": list(reversed(state["assessment"]["available_days"]))}})
    state["preferences"] = [{"workout_plan_id": previous, "available_days": ["thu", "sat", "sun"],
                             "session_minutes": 60, "revision": 1}]
    assert client.post("/api/schedule/initialize").status_code == 200
    assert captured["available"] == ["thu", "sat", "sun"]


def test_regeneration_uses_edited_days_even_when_old_preference_fits(setup):
    client, state = setup
    previous = str(uuid4())
    state["generations"].append({
        "generation_id": str(uuid4()), "assessment_id": ASSESSMENT, "version": 0,
        "state": "stale", "assessment_revision": 1, "workout_plan_id": previous,
        "assessment_snapshot": {"available_days": ["thu", "sat", "sun"]},
    })
    state["preferences"] = [{"workout_plan_id": previous, "available_days": ["thu", "sat", "sun"],
                             "session_minutes": 60, "revision": 1}]
    assert client.post("/api/schedule/initialize").status_code == 200
    entries = state["calls"][-1][1]["p_days"]
    assert next(row["scheduled_date"] for row in entries if row["routine_day_id"]) == "2026-12-04"

def test_regeneration_falls_back_to_assessment_availability(setup):
    client, state = setup
    previous = str(uuid4())

    state["generations"].append({
        "generation_id": str(uuid4()),
        "assessment_id": ASSESSMENT,
        "version": 0,
        "state": "stale",
        "assessment_revision": 1,
        "workout_plan_id": previous
    })
    state["preferences"] = [{
        "workout_plan_id": previous,
        "available_days": ["thu", "sun"],
        "session_minutes": 60,
        "revision": 1
    }]

    assert client.post("/api/schedule/initialize").status_code == 200

    entries = state["calls"][-1][1]["p_days"]
    workouts = [
        row["scheduled_date"] for row in entries
        if row["routine_day_id"] is not None
    ]
    assert workouts == [
        "2026-12-04", "2026-12-07",
        "2026-12-09", "2026-12-11"
    ]


def test_regeneration_rejects_insufficient_availability(setup):
    client, state = setup
    previous = str(uuid4())

    state["generations"].append({
        "generation_id": str(uuid4()),
        "assessment_id": ASSESSMENT,
        "version": 0,
        "state": "stale",
        "assessment_revision": 1,
        "workout_plan_id": previous
    })
    state["preferences"] = [{
        "workout_plan_id": previous,
        "available_days": ["thu", "sun"],
        "session_minutes": 60,
        "revision": 1
    }]
    state["assessment"]["available_days"] = ["mon", "wed"]

    response = client.post("/api/schedule/initialize")

    assert response.status_code == 422
    assert response.json()["detail"] == (
        "Availability must accommodate every routine day"
    )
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


def test_reschedule_wrapper_uses_only_trusted_rpc():
    def respond(request):
        assert request.url.path == "/rest/v1/rpc/reschedule_workout_occurrence"
        assert request.headers["Authorization"] == "Bearer service-test"
        assert request.headers["apikey"] == "service-test"
        assert request.method == "POST"
        assert __import__("json").loads(request.content) == {"p_source_id": "example"}
        return httpx.Response(200, json={"revision": 2})
    with httpx.Client(transport=httpx.MockTransport(respond)) as http:
        trusted = schedule.TrustedSchedule("https://example.supabase.co", "service-test", http)
        assert trusted.reschedule({"p_source_id": "example"}) == {"revision": 2}


def test_completion_wrapper_uses_only_trusted_rpc():
    def respond(request):
        assert request.url.path == "/rest/v1/rpc/complete_workout_occurrence"
        assert request.headers["Authorization"] == "Bearer service-test"
        return httpx.Response(200, json={"created": True})
    with httpx.Client(transport=httpx.MockTransport(respond)) as http:
        trusted = schedule.TrustedSchedule("https://example.supabase.co", "service-test", http)
        assert trusted.complete({"p_schedule_id": "example"}) == {"created": True}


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


def _shortening_fixture(state):
    schedule_id = str(uuid4())
    state["preferences"] = [{"workout_plan_id": PLAN, "revision": 1,
                             "available_days": ["mon", "wed", "fri"], "session_minutes": 75}]
    state["occurrences"] = [
        {"schedule_id": schedule_id if n == 4 else str(uuid4()),
         "scheduled_date": f"2026-12-{n:02d}", "routine_day_id": ROUTINE[0] if n == 4 else None,
         "status": "planned", "workout_duration": 75 if n == 4 else None,
         "shortened_from_id": None, "shortened_at": None}
        for n in range(3, 14)
    ]
    state["snapshots"] = [
        {"schedule_id": schedule_id, "exercise_id": str(uuid4()), "exercise_order": n,
         "sets": 4, "repetitions": "20", "rest_seconds": 120}
        for n in range(1, 4)
    ]
    state["catalog"] = [
        {"exercise_id": row["exercise_id"], "muscle_groups": ["chest"],
         "exercise_name": f"Press {n}", "exercise_type": "compound",
         "recommended_rest_seconds": 60}
        for n, row in enumerate(state["snapshots"], 1)
    ]
    state["original"] = [
        {**{key: row[key] for key in ("exercise_id", "exercise_order", "sets",
                                     "repetitions", "rest_seconds")},
         "routine_day_id": ROUTINE[0]} for row in state["snapshots"]
    ]
    return schedule_id


def test_shortening_preview_is_read_only_and_confirmation_uses_snapshot_revision(setup):
    client, state = setup
    schedule_id = _shortening_fixture(state)
    url = f"/api/schedule/occurrences/{schedule_id}"
    preview = client.post(f"{url}/shorten-preview", json={"minutes": 30})
    assert preview.status_code == 200
    assert preview.json()["outcome"] == "ready"
    assert preview.json()["revision"] == 1
    assert not any(name == "shorten" for name, _ in state["calls"])
    saved = client.put(f"{url}/shortened", json={"minutes": 30, "revision": 1})
    assert saved.status_code == 200
    payload = [data for name, data in state["calls"] if name == "shorten"][0]
    assert payload["p_schedule_id"] == schedule_id
    assert payload["p_expected_revision"] == 1
    assert payload["p_source"] == state["snapshots"]
    assert len(payload["p_proposed"]) == 3
    assert saved.json()["revision"] == 2


def test_shortening_rejects_stale_or_protected_occurrence_without_write(setup):
    client, state = setup
    schedule_id = _shortening_fixture(state)
    url = f"/api/schedule/occurrences/{schedule_id}"
    assert client.put(f"{url}/shortened", json={"minutes": 30, "revision": 2}).status_code == 409
    state["occurrences"][1]["status"] = "completed"
    assert client.post(f"{url}/shorten-preview", json={"minutes": 30}).status_code == 409
    assert not any(name == "shorten" for name, _ in state["calls"])


def test_restore_preview_and_confirm_use_original_routine_without_deleting_history(setup):
    client, state = setup
    schedule_id = _shortening_fixture(state)
    state["occurrences"][1]["shortened_from_id"] = str(uuid4())
    state["occurrences"][1]["shortened_at"] = "2026-12-03T12:00:00Z"
    url = f"/api/schedule/occurrences/{schedule_id}"
    preview = client.post(f"{url}/restore-preview")
    assert preview.status_code == 200
    assert preview.json()["outcome"] == "ready"
    assert len(preview.json()["proposed"]) == 3
    assert preview.json()["originalEstimatedMinutes"] == 41
    assert preview.json()["currentEstimatedMinutes"] == 41
    assert preview.json()["proposed"][0]["name"] == "Press 1"
    assert preview.json()["current"][0]["name"] == "Press 1"
    result = client.post(f"{url}/restore", json={"revision": 1})
    assert result.status_code == 200
    payload = [data for name, data in state["calls"] if name == "restore"][0]
    assert payload["p_schedule_id"] == schedule_id
    assert payload["p_source"] == state["snapshots"]
    assert len(payload["p_original"]) == 3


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


def _move_fixture(state):
    state["preferences"] = [{"workout_plan_id": PLAN, "available_days": ["mon", "wed", "fri"],
                             "session_minutes": 75, "revision": 4}]
    state["occurrences"] = [
        {"schedule_id": str(uuid4()), "scheduled_date": f"2026-12-{n:02d}",
         "routine_day_id": ROUTINE[0] if n == 4 else None, "status": "planned",
         "workout_duration": 30 if n == 4 else None,
         "shortened_from_id": str(uuid4()) if n == 4 else None,
         "shortened_at": "2026-12-03T12:00:00Z" if n == 4 else None}
        for n in range(3, 14)
    ]
    state["snapshots"] = [{"schedule_id": state["occurrences"][1]["schedule_id"],
                           "exercise_id": str(uuid4()), "exercise_order": 1, "sets": 2,
                           "repetitions": "10", "rest_seconds": 30}]
    return state["occurrences"][1], state["occurrences"][2]


def test_rescheduling_preview_and_confirmation_preserve_shortened_snapshot(setup):
    client, state = setup
    source, target = _move_fixture(state)
    url = f"/api/schedule/occurrences/{source['schedule_id']}"
    preview = client.post(f"{url}/reschedule-preview",
                          json={"targetDate": target["scheduled_date"]})
    assert preview.status_code == 200
    assert preview.json()["outsideAvailability"] is True
    assert preview.json()["kind"] == "move"
    assert preview.json()["revision"] == 4
    assert not any(name == "reschedule" for name, _ in state["calls"])
    body = {"targetDate": target["scheduled_date"], "revision": 4,
            "acknowledgeOutsideAvailability": True}
    assert client.post(f"{url}/reschedule", json={**body, "revision": 3}).status_code == 409
    assert client.post(f"{url}/reschedule", json={**body, "acknowledgeOutsideAvailability": False}).status_code == 422
    response = client.post(f"{url}/reschedule", json=body)
    assert response.status_code == 200
    payload = next(data for name, data in state["calls"] if name == "reschedule")
    assert payload["p_source_id"] == source["schedule_id"]
    assert payload["p_target_id"] == target["schedule_id"]
    assert payload["p_source_snapshot"] == state["snapshots"]
    assert payload["p_ack_outside_availability"] is True
    assert response.json()["revision"] == 5


def test_same_week_missed_candidate_is_read_only_until_recovered(setup):
    client, state = setup
    _move_fixture(state)
    state["today"] = "2026-12-03"
    missed_id = str(uuid4())
    state["missed"] = [{
        "schedule_id": missed_id, "scheduled_date": "2026-12-02",
        "routine_day_id": ROUTINE[0], "status": "planned", "workout_duration": 75,
        "shortened_from_id": None, "shortened_at": None,
    }]
    state["snapshots"] = [{"schedule_id": missed_id, "exercise_id": str(uuid4()),
                           "exercise_order": 1, "sets": 3, "repetitions": "10", "rest_seconds": 60}]
    listing = client.get("/api/schedule")
    assert listing.status_code == 200
    assert listing.json()["missedCandidates"][0]["schedule_id"] == missed_id
    assert not any(name == "reschedule" for name, _ in state["calls"])
    target = state["occurrences"][2]
    result = client.post(f"/api/schedule/occurrences/{missed_id}/reschedule-preview",
                         json={"targetDate": target["scheduled_date"]})
    assert result.status_code == 200
    assert result.json()["kind"] == "recover"


def test_rescheduling_rejects_occupied_target_and_unknown_source(setup):
    client, state = setup
    source, target = _move_fixture(state)
    target["routine_day_id"] = ROUTINE[1]
    assert client.post(f"/api/schedule/occurrences/{source['schedule_id']}/reschedule-preview",
                       json={"targetDate": target["scheduled_date"]}).status_code == 409
    assert client.post(f"/api/schedule/occurrences/{uuid4()}/reschedule-preview",
                       json={"targetDate": target["scheduled_date"]}).status_code == 404
    assert not any(name == "reschedule" for name, _ in state["calls"])


def _completion_fixture(state):
    state["preferences"] = [{"workout_plan_id": PLAN, "available_days": ["mon", "wed", "fri"],
                             "session_minutes": 45, "revision": 3}]
    state["occurrences"] = [
        {"schedule_id": str(uuid4()), "scheduled_date": f"2026-12-{n:02d}",
         "routine_day_id": ROUTINE[0] if n == 3 else None, "status": "planned",
         "workout_duration": 45 if n == 3 else None, "shortened_from_id": None,
         "shortened_at": None}
        for n in range(3, 14)
    ]
    state["snapshots"] = [{"schedule_id": state["occurrences"][0]["schedule_id"],
                           "exercise_id": str(uuid4()), "exercise_order": 1,
                           "sets": 3, "repetitions": "10", "rest_seconds": 60}]
    state["catalog"] = [{"exercise_id": state["snapshots"][0]["exercise_id"],
                         "exercise_name": "Press", "muscle_groups": ["chest"],
                         "exercise_type": "compound", "recommended_rest_seconds": 60,
                         "instructions": "Slowly press", "equipment": "Dumbbells",
                         "safety_tips": "Stay controlled"}]
    state["history"] = [{"scheduled_date": "2026-12-02", "schedule_type": "rest",
                         "status": "planned"}]
    return state["occurrences"][0]


def test_completion_uses_owned_occurrence_and_service_rpc_and_returns_streak(setup):
    client, state = setup
    today = _completion_fixture(state)
    occurrence = client.get(f"/api/schedule/occurrences/{today['schedule_id']}")
    assert occurrence.status_code == 200
    assert occurrence.json()["exercises"][0]["cue"] == "Slowly press"
    assert occurrence.json()["exercises"][0]["equipment"] == "Dumbbells"
    response = client.post(f"/api/schedule/occurrences/{today['schedule_id']}/complete",
                           json={"revision": 3, "durationMinutes": 40})
    assert response.status_code == 200, response.json()
    payload = next(value for name, value in state["calls"] if name == "complete")
    assert payload == {"p_user_id": USER, "p_plan_id": PLAN, "p_today": "2026-12-03",
                       "p_schedule_id": today["schedule_id"], "p_expected_revision": 3,
                       "p_duration_minutes": 40}
    assert response.json()["streak"] == {"current": 0, "best": 0}


def test_detailed_completion_validates_and_forwards_progress_to_atomic_rpc(setup):
    client, state = setup
    today = _completion_fixture(state)
    progress = [{"id": str(uuid4()), "setsDone": 2, "skipped": False}]
    url = f"/api/schedule/occurrences/{today['schedule_id']}/complete"
    body = {"revision": 3, "durationMinutes": 42, "durationSeconds": 2538, "progress": progress}
    assert client.post(url, json={**body, "progress": progress * 2}).status_code == 422
    assert client.post(url, json={**body, "durationSeconds": True}).status_code == 422
    response = client.post(url, json=body)
    assert response.status_code == 200
    assert response.json()["summary"] == {"setsDone": 2, "durationSeconds": 2538}
    payload = next(value for name, value in state["calls"] if name == "complete_achievement")
    assert payload["p_progress"] == progress and payload["p_duration_seconds"] == 2538
    assert not any(name == "complete" for name, _ in state["calls"])


def test_completed_occurrence_read_requires_matching_log_and_never_completes_again(setup):
    client, state = setup
    completed = _completion_fixture(state)
    completed["status"] = "completed"
    log_id = str(uuid4())
    state["logs"] = [{"log_id": log_id, "achievement_summary": None, "schedule_id": completed["schedule_id"],
                      "duration": 5, "completed_at": "2026-12-03T10:00:00Z"}]
    state["history"] = [{"scheduled_date": "2026-12-03",
                         "schedule_type": "workout", "status": "completed"}]
    url = f"/api/schedule/occurrences/{completed['schedule_id']}"
    result = client.get(url)
    assert result.status_code == 200, result.json()
    assert result.json()["completion"] == {
        "duration_minutes": 5, "completed_at": "2026-12-03T10:00:00Z",
        "log_id": log_id, "summary": None,
        "streak": {"current": 1, "best": 1}}
    assert result.json()["exercises"][0]["name"] == "Press"
    assert not any(name == "complete" for name, _ in state["calls"])
    assert client.post(f"{url}/shorten-preview", json={"minutes": 30}).status_code == 409
    assert client.post(f"{url}/reschedule-preview",
                       json={"targetDate": "2026-12-04"}).status_code == 409
    state["logs"] = []
    assert client.get(url).status_code == 409


def test_completed_occurrence_read_after_date_requires_owned_plan(setup):
    client, state = setup
    completed = _completion_fixture(state)
    state["today"] = "2026-12-04"
    state["occurrences"] = state["occurrences"][1:]
    state["past_occurrences"] = [{**completed, "workout_plan_id": PLAN,
                                  "status": "completed"}]
    state["logs"] = [{"schedule_id": completed["schedule_id"],
                      "duration": None, "completed_at": "2026-12-03T10:00:00Z"}]
    state["history"] = [{"scheduled_date": "2026-12-03",
                         "schedule_type": "workout", "status": "completed"}]
    url = f"/api/schedule/occurrences/{completed['schedule_id']}"
    result = client.get(url)
    assert result.status_code == 200, result.json()
    assert result.json()["completion"]["duration_minutes"] is None
    state["past_occurrences"][0]["workout_plan_id"] = str(uuid4())
    assert client.get(url).status_code == 404


def test_completion_refuses_future_rest_and_malformed_duration_without_writing(setup):
    client, state = setup
    today = _completion_fixture(state)
    rest_id = state["occurrences"][1]["schedule_id"]
    route = f"/api/schedule/occurrences/{today['schedule_id']}/complete"
    assert client.post(route, json={"revision": 3, "durationMinutes": 601}).status_code == 422
    assert client.post(route, json={"revision": 3, "durationMinutes": True}).status_code == 422
    assert client.post(f"/api/schedule/occurrences/{rest_id}/complete",
                       json={"revision": 3, "durationMinutes": None}).status_code == 409
    assert client.post(f"/api/schedule/occurrences/{uuid4()}/complete",
                       json={"revision": 3, "durationMinutes": None}).status_code == 404
    assert not any(name == "complete" for name, _ in state["calls"])


def test_completed_occurrence_retry_accepts_stale_revision_and_uses_same_rpc(setup):
    client, state = setup
    today = _completion_fixture(state)
    today["status"] = "completed"
    state["preferences"][0]["revision"] = 4
    state["history"] = [
        {"scheduled_date": "2026-12-01", "schedule_type": "workout", "status": "missed"},
        {"scheduled_date": "2026-12-02", "schedule_type": "rest", "status": "planned"},
        {"scheduled_date": "2026-12-03", "schedule_type": "workout", "status": "completed"},
    ]
    result = client.post(f"/api/schedule/occurrences/{today['schedule_id']}/complete",
                         json={"revision": 3, "durationMinutes": None})
    assert result.status_code == 200
    assert result.json()["streak"] == {"current": 1, "best": 1}
    assert next(value for name, value in state["calls"] if name == "complete")["p_expected_revision"] == 3


def test_schedule_streak_excludes_cancelled_and_keeps_missed_history(setup):
    client, state = setup
    _completion_fixture(state)
    state["history"] = [
        {"scheduled_date": "2026-12-01", "schedule_type": "workout", "status": "completed"},
        {"scheduled_date": "2026-12-02", "schedule_type": "workout", "status": "missed"},
        {"scheduled_date": "2026-12-02", "schedule_type": "workout", "status": "cancelled"},
        {"scheduled_date": "2026-12-03", "schedule_type": "workout", "status": "completed"},
    ]
    result = client.get("/api/schedule")
    assert result.status_code == 200
    assert result.json()["streak"] == {"current": 1, "best": 1}
    history_call = state["history_params"][0]
    assert history_call["status"] == "neq.cancelled"
    assert history_call["workout_plan.fitness_assessment.user_id"] == f"eq.{USER}"


def test_schedule_streak_keeps_prior_completions_when_dates_overlap_after_rebuild(setup):
    client, state = setup
    _completion_fixture(state)
    previous = str(uuid4())
    state["history"] = [
        {"workout_plan_id": previous, "scheduled_date": "2026-12-02", "schedule_type": "workout", "status": "completed"},
        {"workout_plan_id": previous, "scheduled_date": "2026-12-03", "schedule_type": "workout", "status": "completed"},
        {"workout_plan_id": PLAN, "scheduled_date": "2026-12-03", "schedule_type": "rest", "status": "planned"},
    ]
    response = client.get("/api/schedule")
    assert response.status_code == 200
    assert response.json()["streak"] == {"current": 2, "best": 2}
