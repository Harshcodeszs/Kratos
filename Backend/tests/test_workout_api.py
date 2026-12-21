from uuid import uuid4
import logging
import json

import httpx
from fastapi.testclient import TestClient
import pytest

from app import profile, workout
from app.main import app
from plan_generation_stub import GenerationBackend, GenerationRest, GenerationTrusted

USER, ASSESSMENT = (str(uuid4()) for _ in range(2))
EXERCISE = str(uuid4())
HEADERS = {"Authorization": "Bearer valid"}


def test_regeneration_rejects_unknown_mode_without_starting_generation(setup):
    client, state = setup
    result = client.post("/api/workout-plan/regenerate", headers=HEADERS, json={
        "mode": "anything", "requestId": str(uuid4()), "expectedAssessmentRevision": 1,
        "expectedWorkoutPlanId": str(uuid4()),
    })
    assert result.status_code == 422
    assert state["calls"] == 0


@pytest.mark.parametrize(("state_name", "status", "code"), [
    ("daily_limit", 429, "REGEN_DAILY_LIMIT"),
    ("cooldown", 429, "REGEN_COOLDOWN"),
    ("busy", 409, "REGEN_OTHER_IN_PROGRESS"),
    ("stale", 409, "STALE_ASSESSMENT"),
])
def test_regeneration_blocks_before_calling_provider(setup, monkeypatch, state_name, status, code):
    client, state = setup
    current_plan, request = str(uuid4()), str(uuid4())
    availability = {"remaining": 0 if state_name == "daily_limit" else 1,
                    "resetsAt": "2099-01-01T16:00:00+00:00", "retryAt": "2099-01-01T12:00:00+00:00"}

    def begin(_, payload):
        assert payload == {"p_user_id": USER, "p_request_id": request, "p_mode": "refresh",
                           "p_revision": 1, "p_plan_id": current_plan}
        return {"state": state_name, "availability": availability}

    monkeypatch.setattr(GenerationTrusted, "begin_workout_regeneration", begin, raising=False)
    response = client.post("/api/workout-plan/regenerate", headers=HEADERS, json={
        "mode": "refresh", "requestId": request, "expectedAssessmentRevision": 1,
        "expectedWorkoutPlanId": current_plan,
    })
    assert response.status_code == status
    assert response.json()["detail"] == {"code": code, "message": response.json()["detail"]["message"],
                                          "availability": availability}
    if status == 429:
        assert int(response.headers["Retry-After"]) > 0
    assert state["calls"] == 0


def test_regeneration_replays_a_saved_result_without_calling_provider(setup, monkeypatch):
    client, state = setup
    result_id = str(uuid4())
    monkeypatch.setattr(GenerationTrusted, "begin_workout_regeneration",
                        lambda _, payload: {"state": "succeeded", "workoutPlanId": result_id,
                                            "availability": {"remaining": 0}}, raising=False)
    response = client.post("/api/workout-plan/regenerate", headers=HEADERS, json={
        "mode": "refresh", "requestId": str(uuid4()), "expectedAssessmentRevision": 1,
        "expectedWorkoutPlanId": str(uuid4()),
    })
    assert response.json() == {"workoutPlanId": result_id, "availability": {"remaining": 0}}
    assert state["calls"] == 0


def test_regeneration_modes_compare_exercises_and_groupings():
    before = [{"targetMuscleGroups": ["chest", "back"], "exercises": [{"exerciseId": "a"}]},
              {"targetMuscleGroups": ["legs"], "exercises": [{"exerciseId": "b"}]}]
    valid_fresh = [{"target_muscle_groups": ["back", "chest"], "exercises": [{"exercise_id": "c"}]},
                   {"target_muscle_groups": ["legs"], "exercises": [{"exercise_id": "b"}]}]
    workout.validate_regeneration("fresh", before, valid_fresh, 2)
    with pytest.raises(workout.UnsafeWorkout):
        workout.validate_regeneration("split", before, list(reversed(valid_fresh)), 2)
    with pytest.raises(workout.UnsafeWorkout):
        workout.validate_regeneration("fresh", before, list(reversed(valid_fresh)), 2)
    workout.validate_regeneration("refresh", before, valid_fresh, 2)


def test_regeneration_generates_from_saved_assessment_then_calls_atomic_finish(setup, monkeypatch):
    client, state = setup
    state["backend"].assessment["preferred_duration"] = 45
    original = client.post("/api/workout-plan", headers=HEADERS).json()["plan"]
    backend = state["backend"]
    generation_id = backend.generations[0]["generation_id"]
    backend.save_nutrition({
        "p_generation_id": generation_id, "p_bmr": 1450, "p_tdee": 2250,
        "p_daily_calories": 2250, "p_protein": 125, "p_carbohydrates": 240,
        "p_fat": 75, "p_explanation": "Saved nutrition.",
    })
    backend.activate({"p_generation_id": generation_id})
    base_get = GenerationRest.get
    monkeypatch.setattr(GenerationRest, "get", lambda self, table, token, params:
                        [{"available_days": ["mon"], "session_minutes": 30}] if table == "schedule_preference"
                        else base_get(self, table, token, params))
    monkeypatch.setattr(GenerationTrusted, "begin_workout_regeneration",
                        lambda _, payload: {"state": "started"}, raising=False)
    request_id, result_id = str(uuid4()), str(uuid4())
    routine = {"plan_name": "Replacement", "days": backend.generations[0]["workout_payload"]}

    def generate(saved, catalog, *args, regeneration):
        assert saved == assessment()
        assert [row["exercise_id"] for row in catalog] == [EXERCISE]
        assert regeneration["previous_days"][0]["exercises"][0]["exerciseId"] == EXERCISE
        return routine

    def finish(_, payload):
        assert payload == {"p_user_id": USER, "p_request_id": request_id,
                           "p_plan_name": routine["plan_name"], "p_days": routine["days"]}
        return {"workoutPlanId": result_id, "availability": {"remaining": 0}}

    monkeypatch.setattr(workout, "generate", generate)
    monkeypatch.setattr(GenerationTrusted, "finish_workout_regeneration", finish, raising=False)
    response = client.post("/api/workout-plan/regenerate", headers=HEADERS, json={
        "mode": "refresh", "requestId": request_id, "expectedAssessmentRevision": 1,
        "expectedWorkoutPlanId": original["id"],
    })
    assert response.status_code == 200
    assert response.json() == {"workoutPlanId": result_id, "availability": {"remaining": 0}}


def catalog_row(exercise_id, name, muscle_groups, required_equipment, movement_flags,
                difficulty_level, **extra):
    row = {
        "exercise_id": exercise_id, "exercise_name": name,
        "required_equipment": required_equipment, "muscle_groups": muscle_groups,
        "movement_flags": movement_flags, "difficulty_level": difficulty_level,
        "exercise_type": "compound", "recommended_rest_seconds": 60,
        "instructions": "Stand and press.", "safety_tips": "Stop if painful.",
    }
    row.update(extra)
    return row


def assessment() -> dict:
    return {
        "assessment_id": ASSESSMENT, "user_id": USER, "revision": 1,
        "updated_at": "2026-12-05T12:00:00Z",
        "age": 28, "fitness_goal": "maintenance", "experience_level": "beginner",
        "preferred_duration": 30, "available_days": ["mon"],
        "available_equipment": {"equipment": "bodyweight"},
        "physical_limitations": [],
    }


@pytest.fixture
def setup(monkeypatch):
    backend = GenerationBackend(
        USER, assessment(),
        [catalog_row(EXERCISE, "Wall push-up", ["chest"], [], [], "beginner")],
    )
    state = {"backend": backend, "calls": 0}

    def fake_generate(*args):
        state["calls"] += 1
        return {"plan_name": "Strength", "days": [{"day_order": 1, "title": "Upper",
                "target_minutes": 30, "target_muscle_groups": ["chest"],
                "exercises": [{"exercise_id": EXERCISE, "exercise_order": 1,
                               "sets": 2, "repetitions": "10", "rest_seconds": 60}]}]}
    monkeypatch.setattr(workout, "generate", fake_generate)

    class Verifier:
        def verify(self, token):
            if token != "valid":
                raise ValueError("bad token")
            return USER

    with httpx.Client() as http:
        app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
        app.dependency_overrides[profile.get_rest] = lambda: GenerationRest(backend)
        app.dependency_overrides[workout.get_trusted_generation] = lambda: GenerationTrusted(backend)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("test", http)
        try:
            yield TestClient(app), state
        finally:
            app.dependency_overrides.clear()


def test_stale_assessment_revision_cannot_start_workout_generation(setup):
    client, state = setup
    response = client.post("/api/workout-plan?assessmentRevision=2", headers=HEADERS)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "STALE_ASSESSMENT"
    assert state["calls"] == 0
    assert not state["backend"].rpc_calls


def test_workout_generation_identifies_unconfirmed_movement_restrictions(setup):
    client, state = setup
    state["backend"].assessment["physical_limitations"] = None
    response = client.post("/api/workout-plan?assessmentRevision=1", headers=HEADERS)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "MOVEMENT_RESTRICTIONS_REQUIRED"
    assert state["calls"] == 0


def test_first_generation_persists_then_repeat_and_get_skip_ai(setup):
    client, state = setup
    first = client.post("/api/workout-plan", headers=HEADERS)
    assert first.status_code == 200
    assert first.json()["plan"]["days"][0]["exercises"][0]["name"] == "Wall push-up"
    assert first.json()["plan"]["days"][0]["exercises"][0]["exerciseId"] == EXERCISE
    assert first.json()["status"] == "draft"  # nutrition half still missing
    assert client.post("/api/workout-plan", headers=HEADERS).json() == first.json()
    assert client.get("/api/workout-plan", headers=HEADERS).json() == first.json()
    assert state["calls"] == 1 and len(state["backend"].workout) == 1


def test_unsafe_or_missing_assessment_never_calls_ai(setup):
    client, state = setup
    state["backend"].assessment["physical_limitations"] = None
    assert client.post("/api/workout-plan", headers=HEADERS).status_code == 409
    state["backend"].assessment = None
    assert client.post("/api/workout-plan", headers=HEADERS).status_code == 409
    assert state["calls"] == 0 and state["backend"].workout == []


def test_disabled_and_unauthorized_cannot_access_workout(setup):
    client, state = setup
    assert client.get("/api/workout-plan").status_code == 401
    state["backend"].account_status = "disabled"
    assert client.post("/api/workout-plan", headers=HEADERS).status_code == 403
    assert state["backend"].workout == []


def test_client_cannot_submit_exercise_or_schedule(setup):
    client, state = setup
    assert client.post("/api/workout-plan", headers=HEADERS,
                       json={"exercise_id": EXERCISE}).status_code == 422
    assert state["calls"] == 0


def test_incomplete_catalog_is_not_sent_to_groq(setup, monkeypatch, caplog):
    client, state = setup
    original = workout.generate
    def inspect(assessment, catalog, *args):
        assert all(row["muscle_groups"] and row["difficulty_level"] for row in catalog)
        return original(assessment, catalog, *args)
    monkeypatch.setattr(workout, "generate", inspect)
    state["backend"].catalog.append(
        {"exercise_id": str(uuid4()), "exercise_name": "Unreviewed",
         "muscle_groups": [], "difficulty_level": None})
    caplog.set_level(logging.INFO, logger="app.workout")
    assert client.post("/api/workout-plan", headers=HEADERS).status_code == 200
    assert "stage=catalog eligible=1 excluded=1" in caplog.text
    assert "attempt=" in caplog.text


def test_generation_service_failure_leaves_resumable_draft(setup, monkeypatch):
    client, state = setup
    def unavailable(*args):
        raise workout.WorkoutUnavailable("timeout")
    monkeypatch.setattr(workout, "generate", unavailable)
    assert client.post("/api/workout-plan", headers=HEADERS).status_code == 503
    assert state["backend"].workout == []
    assert client.get("/api/workout-plan", headers=HEADERS).json() == {
        "plan": None, "status": "draft"}


def test_validation_failure_logs_catalog_counts_without_user_data(setup, monkeypatch, caplog):
    client, state = setup
    state["backend"].catalog.append(
        {"exercise_id": str(uuid4()), "exercise_name": "Unreviewed",
         "muscle_groups": [], "difficulty_level": None})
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
    assert state["backend"].workout == []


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
        monkeypatch.setattr(workout, "generate",
                            __import__("app.workout_generation", fromlist=["generate"]).generate)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("fake", groq)
        result = client.post("/api/workout-plan", headers=HEADERS)
    assert result.status_code == 422
    assert result.json()["detail"] == "Unable to generate a suitable workout routine after two attempts"
    assert len(requests) == 2
    assert state["backend"].workout == []
    assert client.get("/api/workout-plan", headers=HEADERS).json() == {
        "plan": None, "status": "draft"}


def test_non_object_days_on_both_requests_cannot_be_persisted(setup, monkeypatch):
    client, state = setup
    requests = []
    def respond(request):
        requests.append(request)
        return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {
            "content": json.dumps({"plan_name": "Safe routine", "days": ["Full body"]}),
        }}]})
    with httpx.Client(transport=httpx.MockTransport(respond)) as groq:
        monkeypatch.setattr(workout, "generate",
                            __import__("app.workout_generation", fromlist=["generate"]).generate)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("fake", groq)
        result = client.post("/api/workout-plan", headers=HEADERS)
    assert result.status_code == 422
    assert len(requests) == 2
    assert state["backend"].workout == []
    assert client.get("/api/workout-plan", headers=HEADERS).json() == {
        "plan": None, "status": "draft"}


def test_misowned_assessment_is_denied_before_ai(setup):
    client, state = setup
    state["backend"].assessment["user_id"] = str(uuid4())
    assert client.post("/api/workout-plan", headers=HEADERS).status_code == 403
    assert state["calls"] == 0 and state["backend"].workout == []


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
    state["backend"].assessment["available_equipment"] = equipment
    rows = [
        ("dumbbells", ["dumbbells"]), ("dumbbells+mat", ["dumbbells", "mat"]),
        ("dumbbells+bench", ["dumbbells", "bench"]), ("cable", ["cable"]), ("bike", ["bike"]),
    ]
    state["backend"].catalog += [
        catalog_row(key, key, ["back"], requirements, [], "beginner")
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
        monkeypatch.setattr(workout, "generate",
                            __import__("app.workout_generation", fromlist=["generate"]).generate)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("fake", groq)
        result = client.post("/api/workout-plan", headers=HEADERS)
    assert result.status_code == 422
    assert len(requests) == 2
    for payload in requests:
        context = json.loads(payload["messages"][1]["content"])
        assert {row[1] for row in context["catalog"]} == {"Wall push-up", *expected}
    assert f"eligible={1 + len(expected)} excluded={6 - len(expected)}" in caplog.text
    assert f"metadata_excluded=1 equipment_excluded={5 - len(expected)}" in caplog.text
    assert USER not in caplog.text and ASSESSMENT not in caplog.text
    assert state["backend"].workout == []


def test_no_equipment_compatible_exercises_skips_groq_and_save(setup):
    client, state = setup
    state["backend"].catalog = [
        catalog_row("requires-bench", "Bench", ["chest"], ["bench"], [], "beginner"),
    ]
    result = client.post("/api/workout-plan", headers=HEADERS)
    assert result.status_code == 503
    assert result.json()["detail"] == "Workout catalog is not available"
    assert state["calls"] == 0 and state["backend"].workout == []


def test_hallucinated_excluded_equipment_still_cannot_be_saved(setup, monkeypatch):
    client, state = setup
    state["backend"].catalog.append(
        catalog_row("needs-dumbbells", "Weighted press", ["chest"], ["dumbbells"], [], "beginner"))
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
        monkeypatch.setattr(workout, "generate",
                            __import__("app.workout_generation", fromlist=["generate"]).generate)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("fake", groq)
        result = client.post("/api/workout-plan", headers=HEADERS)
    assert result.status_code == 422
    assert len(requests) == 2
    for request in requests:
        assert {row[1] for row in json.loads(request["messages"][1]["content"])["catalog"]} == {"Wall push-up"}
    assert state["backend"].workout == []


def test_limitations_and_beginner_prefilter_both_groq_requests(setup, monkeypatch, caplog):
    client, state = setup
    state["backend"].assessment["physical_limitations"] = ["avoid_floor"]
    state["backend"].catalog += [
        catalog_row(key, key, ["back"], [], flags, level)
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
        monkeypatch.setattr(workout, "generate",
                            __import__("app.workout_generation", fromlist=["generate"]).generate)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("fake", groq)
        assert client.post("/api/workout-plan", headers=HEADERS).status_code == 422
    assert len(requests) == 2
    for request in requests:
        catalog = json.loads(request["messages"][1]["content"])["catalog"]
        assert {row[1] for row in catalog} == {"Wall push-up", "safe"}
    assert "eligible=2 excluded=3" in caplog.text
    assert state["backend"].workout == []


@pytest.mark.parametrize(("experience", "expected"), [
    ("beginner", {"Wall push-up"}),
    ("some", {"Wall push-up", "some"}),
    ("experienced", {"Wall push-up", "some", "experienced"}),
])
def test_experience_prefilter_applies_to_both_groq_requests(
    setup, monkeypatch, experience, expected,
):
    client, state = setup
    state["backend"].assessment["experience_level"] = experience
    state["backend"].catalog += [
        catalog_row(level, level, ["back"], [], [], level)
        for level in ("some", "experienced")
    ]
    requests = []
    def respond(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [
            {"finish_reason": "stop", "message": {"content": "not-json"}},
        ]})
    with httpx.Client(transport=httpx.MockTransport(respond)) as groq:
        monkeypatch.setattr(workout, "generate",
                            __import__("app.workout_generation", fromlist=["generate"]).generate)
        app.dependency_overrides[workout.get_workout_groq] = lambda: ("fake", groq)
        assert client.post("/api/workout-plan", headers=HEADERS).status_code == 422
    assert len(requests) == 2
    for request in requests:
        assert {row[1] for row in json.loads(
            request["messages"][1]["content"]
        )["catalog"]} == expected

    assert state["backend"].workout == []


def test_saved_day_estimate_is_recomputed_for_post_and_get(setup):
    client, state = setup
    post = client.post("/api/workout-plan", headers=HEADERS)
    assert post.status_code == 200
    day = post.json()["plan"]["days"][0]
    assert day["minutes"] == 30
    assert day["estimatedMinutes"] == 11  # 8m + 45s transition + 2*30s work + 60s rest
    assert client.get("/api/workout-plan", headers=HEADERS).json()["plan"]["days"][0]["estimatedMinutes"] == 11
    assert len(state["backend"].workout) == 1
