from uuid import uuid4
import logging
import json

import httpx
from fastapi.testclient import TestClient
import pytest

from app import profile, workout
from app.main import app
from app.supabase_client import SupabaseREST

USER, ASSESSMENT = (str(uuid4()) for _ in range(2))
EXERCISE = str(uuid4())
HEADERS = {"Authorization": "Bearer valid"}


@pytest.fixture
def setup(monkeypatch):
    state = {"assessment": {
        "assessment_id": ASSESSMENT, "user_id": USER, "updated_at": "2026-12-05T12:00:00Z",
        "age": 28, "fitness_goal": "maintenance", "experience_level": "beginner",
        "preferred_duration": 30, "available_days": ["mon"], "available_equipment": {"equipment": "bodyweight"},
        "physical_limitations": [],
    }, "saved": None, "calls": 0, "writes": 0, "active": True}
    catalog = [{"exercise_id": EXERCISE, "exercise_name": "Wall push-up", "required_equipment": [],
                "muscle_groups": ["chest"], "movement_flags": [], "difficulty_level": "beginner",
                "instructions": "Stand and press.", "safety_tips": "Stop if painful."}]
    def respond(request):
        table = request.url.path.rsplit("/", 1)[-1]
        if table == "app_user":
            return httpx.Response(200, json=[{
                "user_id": USER, "account_status": "active" if state["active"] else "disabled",
                "full_name": "Pat", "email": "p@example.test", "role": "user",
                "timezone": "UTC", "notifications_enabled": True,
            }])
        if table == "fitness_assessment":
            return httpx.Response(200, json=[state["assessment"]] if state["assessment"] else [])
        if table == "workout_plan":
            return httpx.Response(200, json=[state["saved"]["plan"]] if state["saved"] else [])
        if table == "routine_day":
            return httpx.Response(200, json=state["saved"]["days"] if state["saved"] else [])
        if table == "routine_exercise":
            return httpx.Response(200, json=state["saved"]["exercises"] if state["saved"] else [])
        if table == "exercise":
            rows = state.get("catalog", catalog) + state.get("extra_catalog", [])
            if request.url.params.get("exercise_id"):
                rows = [r for r in rows if r["exercise_id"] in request.url.params["exercise_id"]]
            return httpx.Response(200, json=rows)
        raise AssertionError(request.url)
    class Verifier:
        def verify(self, token):
            if token != "valid":
                raise ValueError("bad token")
            return USER
    class Trusted:
        def save(self, payload):
            state["writes"] += 1
            assert payload["p_user_id"] == USER
            assert payload["p_assessment_updated_at"] == state["assessment"]["updated_at"]
            if not state["saved"]:
                day = payload["p_days"][0]
                day_id = str(uuid4())
                plan_id = str(uuid4())
                state["saved"] = {
                    "plan": {"workout_plan_id": plan_id, "assessment_id": ASSESSMENT,
                             "plan_name": payload["p_plan_name"], "fitness_goal": "maintenance",
                             "experience_level": "beginner"},
                    "days": [{"routine_day_id": day_id, "workout_plan_id": plan_id,
                              "day_order": 1, "title": day["title"],
                              "target_minutes": 30, "target_muscle_groups": day["target_muscle_groups"]}],
                    "exercises": [{"routine_day_id": day_id, "exercise_id": EXERCISE,
                                   **day["exercises"][0]}],
                }
            return state["saved"]["plan"]
    def fake_generate(*args):
        state["calls"] += 1
        return {"plan_name": "Strength", "days": [{"day_order": 1, "title": "Upper",
                "target_minutes": 30, "target_muscle_groups": ["chest"],
                "exercises": [{"exercise_id": EXERCISE, "exercise_order": 1,
                               "sets": 2, "repetitions": "10", "rest_seconds": 60}]}]}
    monkeypatch.setattr(workout, "generate", fake_generate)
    with httpx.Client(transport=httpx.MockTransport(respond)) as http:
        app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
        app.dependency_overrides[profile.get_rest] = lambda: SupabaseREST("https://demo.supabase.co", "public", http)
        app.dependency_overrides[workout.get_trusted_workout] = lambda: Trusted()
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("test", http)
        try:
            yield TestClient(app), state
        finally:
            app.dependency_overrides.clear()


def test_first_generation_persists_then_repeat_and_get_skip_ai(setup):
    client, state = setup
    first = client.post("/api/workout-plan", headers=HEADERS)
    assert first.status_code == 200
    assert first.json()["plan"]["days"][0]["exercises"][0]["name"] == "Wall push-up"
    assert first.json()["plan"]["days"][0]["exercises"][0]["exerciseId"] == EXERCISE
    assert client.post("/api/workout-plan", headers=HEADERS).json() == first.json()
    assert client.get("/api/workout-plan", headers=HEADERS).json() == first.json()
    assert state["calls"] == 1 and state["writes"] == 1


def test_unsafe_or_missing_assessment_never_calls_ai(setup):
    client, state = setup
    state["assessment"]["physical_limitations"] = None
    assert client.post("/api/workout-plan", headers=HEADERS).status_code == 409
    state["assessment"] = None
    assert client.post("/api/workout-plan", headers=HEADERS).status_code == 409
    assert state["calls"] == state["writes"] == 0


def test_disabled_and_unauthorized_cannot_access_workout(setup):
    client, state = setup
    assert client.get("/api/workout-plan").status_code == 401
    state["active"] = False
    assert client.post("/api/workout-plan", headers=HEADERS).status_code == 403
    assert state["writes"] == 0


def test_client_cannot_submit_exercise_or_schedule(setup):
    client, state = setup
    assert client.post("/api/workout-plan", headers=HEADERS, json={"exercise_id": EXERCISE}).status_code == 422
    assert state["calls"] == 0


def test_incomplete_catalog_is_not_sent_to_groq(setup, monkeypatch, caplog):
    client, state = setup
    original = workout.generate
    def inspect(assessment, catalog, *args):
        assert all(row["muscle_groups"] and row["difficulty_level"] for row in catalog)
        return original(assessment, catalog, *args)
    monkeypatch.setattr(workout, "generate", inspect)
    # A pre-existing catalog row without reviewed metadata cannot be selected.
    state["extra_catalog"] = [{"exercise_id": str(uuid4()), "exercise_name": "Unreviewed",
                                "muscle_groups": [], "difficulty_level": None}]
    caplog.set_level(logging.INFO, logger="app.workout")
    assert client.post("/api/workout-plan", headers=HEADERS).status_code == 200
    assert "stage=catalog eligible=1 excluded=1" in caplog.text
    assert "attempt=" in caplog.text


def test_generation_service_failure_keeps_database_unchanged(setup, monkeypatch):
    client, state = setup
    def unavailable(*args):
        raise workout.WorkoutUnavailable("timeout")
    monkeypatch.setattr(workout, "generate", unavailable)
    assert client.post("/api/workout-plan", headers=HEADERS).status_code == 503
    assert state["writes"] == 0
    assert client.get("/api/workout-plan", headers=HEADERS).json() == {"plan": None}


def test_validation_failure_logs_catalog_counts_without_user_data(setup, monkeypatch, caplog):
    client, state = setup
    state["extra_catalog"] = [{"exercise_id": str(uuid4()), "exercise_name": "Unreviewed",
                                "muscle_groups": [], "difficulty_level": None}]
    def unsuitable(*args):
        raise workout.UnsafeWorkout("Unknown or repeated exercise")
    monkeypatch.setattr(workout, "generate", unsuitable)
    caplog.set_level(logging.WARNING, logger="app.workout")
    result = client.post("/api/workout-plan", headers=HEADERS)
    assert result.status_code == 422
    assert result.json()["detail"] == "Unknown or repeated exercise"
    assert "stage=catalog eligible=1 excluded=1" in caplog.text
    assert "attempt=" in caplog.text
    assert USER not in caplog.text and ASSESSMENT not in caplog.text
    assert state["writes"] == 0


def test_two_unsuitable_model_responses_return_422_without_saving(setup, monkeypatch):
    client, state = setup
    requests = []
    def respond(request):
        requests.append(request)
        assert len(requests) <= 2
        return httpx.Response(200, json={
            "choices": [{"finish_reason": "stop", "message": {"content": "not-json"}}],
        })
    with httpx.Client(transport=httpx.MockTransport(respond)) as groq:
        monkeypatch.setattr(workout, "generate", __import__("app.workout_generation", fromlist=["generate"]).generate)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("fake", groq)
        result = client.post("/api/workout-plan", headers=HEADERS)
    assert result.status_code == 422
    assert result.json()["detail"] == "Unable to generate a suitable workout routine after two attempts"
    assert len(requests) == 2
    assert state["writes"] == 0
    assert client.get("/api/workout-plan", headers=HEADERS).json() == {"plan": None}


def test_non_object_days_on_both_requests_cannot_be_persisted(setup, monkeypatch):
    client, state = setup
    requests = []
    def respond(request):
        requests.append(request)
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {
            "content": json.dumps({"plan_name": "Safe routine", "days": ["Full body"]}),
        }}]})
    with httpx.Client(transport=httpx.MockTransport(respond)) as groq:
        monkeypatch.setattr(workout, "generate", __import__("app.workout_generation", fromlist=["generate"]).generate)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("fake", groq)
        result = client.post("/api/workout-plan", headers=HEADERS)
    assert result.status_code == 422
    assert len(requests) == 2
    assert state["writes"] == 0
    assert client.get("/api/workout-plan", headers=HEADERS).json() == {"plan": None}


def test_misowned_assessment_is_denied_before_ai(setup):
    client, state = setup
    state["assessment"]["user_id"] = str(uuid4())
    assert client.post("/api/workout-plan", headers=HEADERS).status_code == 403
    assert state["calls"] == state["writes"] == 0


@pytest.mark.parametrize(("equipment", "expected"), [
    ({"equipment": "bodyweight"}, set()),
    ({"equipment": "dumbbells-mat"}, {"dumbbells", "dumbbells+mat"}),
    ({"equipment": "limited", "equipmentMajor": ["dumbbells"]}, {"dumbbells"}),
    ({"equipment": "custom", "equipmentMajor": ["bench"], "equipmentCustom": "Bike and bands"}, set()),
    ({"equipment": "full-gym"}, {"dumbbells", "dumbbells+mat", "dumbbells+bench", "cable", "bike"}),
])
def test_only_equipment_compatible_catalog_is_sent_in_both_requests(
    setup, monkeypatch, caplog, equipment, expected,
):
    client, state = setup
    state["assessment"]["available_equipment"] = equipment
    rows = [
        ("dumbbells", ["dumbbells"]), ("dumbbells+mat", ["dumbbells", "mat"]),
        ("dumbbells+bench", ["dumbbells", "bench"]), ("cable", ["cable"]), ("bike", ["bike"]),
    ]
    state["extra_catalog"] = [
        {"exercise_id": key, "exercise_name": key, "muscle_groups": ["back"],
         "required_equipment": requirements, "movement_flags": [], "difficulty_level": "beginner"}
        for key, requirements in rows
    ] + [{"exercise_id": "incomplete", "exercise_name": "Incomplete",
          "muscle_groups": [], "difficulty_level": None}]
    requests = []
    def respond(request):
        requests.append(json.loads(request.content))
        assert len(requests) <= 2
        return httpx.Response(200, json={
            "choices": [{"finish_reason": "stop", "message": {"content": "not-json"}}],
        })
    caplog.set_level(logging.INFO, logger="app.workout")
    with httpx.Client(transport=httpx.MockTransport(respond)) as groq:
        monkeypatch.setattr(workout, "generate", __import__("app.workout_generation", fromlist=["generate"]).generate)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("fake", groq)
        result = client.post("/api/workout-plan", headers=HEADERS)
    assert result.status_code == 422
    assert len(requests) == 2
    for payload in requests:
        context = json.loads(payload["messages"][1]["content"])
        assert {row["exercise_id"] for row in context["catalog"]} == {EXERCISE, *expected}
    assert f"eligible={1 + len(expected)} excluded={6 - len(expected)}" in caplog.text
    assert f"metadata_excluded=1 equipment_excluded={5 - len(expected)}" in caplog.text
    assert USER not in caplog.text and ASSESSMENT not in caplog.text
    assert state["writes"] == 0


def test_no_equipment_compatible_exercises_skips_groq_and_save(setup):
    client, state = setup
    state["catalog"] = [
        {"exercise_id": "requires-bench", "exercise_name": "Bench",
         "muscle_groups": ["chest"], "required_equipment": ["bench"],
         "movement_flags": [], "difficulty_level": "beginner"},
    ]
    result = client.post("/api/workout-plan", headers=HEADERS)
    assert result.status_code == 503
    assert result.json()["detail"] == "Workout catalog is not available"
    assert state["calls"] == state["writes"] == 0


def test_hallucinated_excluded_equipment_still_cannot_be_saved(setup, monkeypatch):
    client, state = setup
    state["extra_catalog"] = [
        {"exercise_id": "needs-dumbbells", "exercise_name": "Weighted press",
         "muscle_groups": ["chest"], "required_equipment": ["dumbbells"],
         "movement_flags": [], "difficulty_level": "beginner"},
    ]
    requests = []
    def respond(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [{
            "finish_reason": "stop", "message": {"content": json.dumps({
                "plan_name": "Unsafe routine", "days": [{
                    "title": "Press day", "target_muscle_groups": ["chest"],
                    "exercises": [{"exercise_id": "needs-dumbbells", "sets": 2,
                                   "repetitions": "10", "rest_seconds": 60}],
                }],
            })},
        }]})
    with httpx.Client(transport=httpx.MockTransport(respond)) as groq:
        monkeypatch.setattr(workout, "generate", __import__("app.workout_generation", fromlist=["generate"]).generate)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("fake", groq)
        result = client.post("/api/workout-plan", headers=HEADERS)
    assert result.status_code == 422
    assert len(requests) == 2
    for request in requests:
        assert {row["exercise_id"] for row in json.loads(request["messages"][1]["content"])["catalog"]} == {EXERCISE}
    assert state["writes"] == 0


def test_limitations_and_beginner_prefilter_both_groq_requests(setup, monkeypatch, caplog):
    client, state = setup
    state["assessment"]["physical_limitations"] = ["avoid_floor"]
    state["extra_catalog"] = [
        {"exercise_id": key, "exercise_name": key, "muscle_groups": ["back"],
         "required_equipment": [], "movement_flags": flags, "difficulty_level": level}
        for key, flags, level in (
            ("floor", ["avoid_floor"], "beginner"),
            ("advanced", [], "experienced"),
            ("both", ["avoid_floor"], "experienced"),
            ("safe", [], "beginner"),
        )
    ]
    requests = []
    def respond(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [
            {"finish_reason": "stop", "message": {"content": "not-json"}},
        ]})
    caplog.set_level(logging.INFO, logger="app.workout")
    with httpx.Client(transport=httpx.MockTransport(respond)) as groq:
        monkeypatch.setattr(workout, "generate", __import__("app.workout_generation", fromlist=["generate"]).generate)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("fake", groq)
        assert client.post("/api/workout-plan", headers=HEADERS).status_code == 422
    assert len(requests) == 2
    for request in requests:
        catalog = json.loads(request["messages"][1]["content"])["catalog"]
        assert {row["exercise_id"] for row in catalog} == {EXERCISE, "safe"}
    assert "eligible=2 excluded=3" in caplog.text
    assert state["writes"] == 0


@pytest.mark.parametrize(("experience", "expected"), [
    ("beginner", {EXERCISE}),
    ("some", {EXERCISE, "some"}),
    ("experienced", {EXERCISE, "some", "experienced"}),
])
def test_experience_prefilter_applies_to_both_groq_requests(
    setup, monkeypatch, experience, expected,
):
    client, state = setup
    state["assessment"]["experience_level"] = experience
    state["extra_catalog"] = [
        {"exercise_id": level, "exercise_name": level, "muscle_groups": ["back"],
         "required_equipment": [], "movement_flags": [], "difficulty_level": level}
        for level in ("some", "experienced")
    ]
    requests = []
    def respond(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [
            {"finish_reason": "stop", "message": {"content": "not-json"}},
        ]})
    with httpx.Client(transport=httpx.MockTransport(respond)) as groq:
        monkeypatch.setattr(workout, "generate", __import__("app.workout_generation", fromlist=["generate"]).generate)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("fake", groq)
        assert client.post("/api/workout-plan", headers=HEADERS).status_code == 422
    assert len(requests) == 2
    for request in requests:
        assert {row["exercise_id"] for row in json.loads(
            request["messages"][1]["content"]
        )["catalog"]} == expected
    assert state["writes"] == 0


def test_saved_day_estimate_is_recomputed_for_post_and_get(setup):
    client, state = setup
    post = client.post("/api/workout-plan", headers=HEADERS)
    assert post.status_code == 200
    day = post.json()["plan"]["days"][0]
    assert day["minutes"] == 30
    assert day["estimatedMinutes"] == 11  # 8m + 45s transition + 2*30s work + 60s rest
    assert client.get("/api/workout-plan", headers=HEADERS).json()["plan"]["days"][0]["estimatedMinutes"] == 11
    assert state["writes"] == 1
