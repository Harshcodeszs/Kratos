"""Logging tests assert only public diagnostic categories, never model/user content."""

from copy import deepcopy
import json
import logging

import httpx
import pytest

from app.workout_generation import UnsafeWorkout, WorkoutUnavailable, generate

ASSESSMENT = {
    "fitness_goal": "maintenance", "experience_level": "beginner",
    "preferred_duration": 30, "available_days": ["mon"],
    "available_equipment": {"equipment": "bodyweight"}, "physical_limitations": [],
}
CATALOG = [
    {"exercise_id": key, "exercise_name": name, "required_equipment": equipment,
    "muscle_groups": groups,
    "movement_flags": flags,
    "difficulty_level": "beginner",
    "exercise_type": "compound",
    "recommended_rest_seconds": 60}
    for key, name, equipment, groups, flags in (
        ("push", "Wall push-up", [], ["chest"], []),
        ("pull", "Standing squeeze", [], ["back"], []),
        ("legs", "Standing hinge", [], ["legs"], ["avoid_deep_knee_bend"]),
        ("core", "Standing raise", [], ["core"], []),
        ("weights", "Dumbbell row", ["dumbbells"], ["back"], []),
    )
]
ROUTINE = {"plan_name": "Safe routine", "days": [{
    "title": "Full body", "target_muscle_groups": ["chest", "back", "legs"],
    "exercises": [
        {"exercise_id": key, "sets": 3, "repetitions": "10", "rest_seconds": 60}
        for key in ("push", "pull", "legs", "core")
    ],
}]}
SECRET = "SENSITIVE-SHOULD-NEVER-APPEAR"
LOGGER = "app.workout_generation"


def run(response, assessment=ASSESSMENT):
    with httpx.Client(transport=httpx.MockTransport(lambda request: response)) as client:
        return generate(assessment, CATALOG, SECRET, client)


def groq(content, *, finish="stop"):
    return httpx.Response(200, json={
        "choices": [{"finish_reason": finish, "message": {"content": content}}],
    })


def sequence(responses, assessment=ASSESSMENT, regeneration=None):
    requests = []
    def respond(request):
        requests.append(json.loads(request.content))
        assert len(requests) <= 2
        return responses[len(requests) - 1]
    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        return generate(assessment, CATALOG, SECRET, client, regeneration=regeneration), requests


REGENERATION = {
    "mode": "fresh", "maximum_days": 1,
    "previous_days": [{"targetMuscleGroups": ["chest", "back", "legs"],
                       "exercises": [{"exerciseId": key} for key in ("push", "pull", "legs")]}],
}


@pytest.mark.parametrize("failure", ["coverage", "exercise_volume", "session_volume", "duration", "mode"])
def test_regeneration_correction_keeps_all_constraints_and_accepts_valid_second_response(failure, caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    invalid = deepcopy(ROUTINE)
    day = invalid["days"][0]
    if failure == "coverage":
        day["target_muscle_groups"].append("shoulders")
    elif failure == "exercise_volume":
        day["exercises"][0]["sets"] = 4
    elif failure == "session_volume":
        day["exercises"].append({**day["exercises"][0], "exercise_id": "weights"})
    elif failure == "duration":
        for entry in day["exercises"]:
            entry.update(repetitions="20", rest_seconds=120)
    else:
        day["target_muscle_groups"].append("core")
    result, requests = sequence([groq(json.dumps(invalid)), groq(json.dumps(ROUTINE))],
                                regeneration=REGENERATION)
    assert len(requests) == 2
    assert result["days"][0]["target_muscle_groups"] == ["chest", "back", "legs"]
    context = json.loads(requests[0]["messages"][1]["content"])
    constraints = context["regeneration"]["constraints"]
    assert constraints["allowed_muscle_groups"] == sorted([
        "chest", "back", "shoulders", "arms", "legs", "glutes", "calves", "core", "cardio",
    ])
    assert constraints["required_weekly_coverage"] == ["back", "chest", "legs"]
    assert constraints["max_sets_per_exercise"] == 3
    assert constraints["max_sets_per_session"] == 14
    assert constraints["max_minutes_per_session"] == 30
    assert constraints["max_days"] == 1
    feedback = requests[1]["messages"][-1]["content"]
    assert json.dumps(constraints, sort_keys=True) in feedback
    assert "substitut" in feedback.lower()
    assert "simultaneously" in feedback.lower()
    expected = {
        "coverage": "focus_coverage", "exercise_volume": "volume_exceeded",
        "session_volume": "volume_exceeded", "duration": "duration_max",
        "mode": "regeneration_fresh",
    }[failure]
    assert f"request=1 stage=validation_rule status=200 finish=stop reason={expected}" in caplog.text


def test_split_mode_failure_is_corrected_inside_existing_loop(caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    different = deepcopy(ROUTINE)
    different["days"][0]["target_muscle_groups"].append("core")
    result, requests = sequence(
        [groq(json.dumps(ROUTINE)), groq(json.dumps(different))],
        regeneration={**REGENERATION, "mode": "split"},
    )
    assert len(requests) == 2
    assert "core" in result["days"][0]["target_muscle_groups"]
    assert "reason=regeneration_split" in caplog.text


def test_repeated_mode_failure_exhausts_two_requests(caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    with pytest.raises(UnsafeWorkout, match="after two attempts"):
        sequence([groq(json.dumps(ROUTINE))] * 2,
                 regeneration={**REGENERATION, "mode": "split"})
    assert caplog.text.count("reason=regeneration_split") == 2


def test_standard_generation_has_no_regeneration_constraint_block():
    _, requests = sequence([groq(json.dumps(ROUTINE))])
    assert "regeneration" not in json.loads(requests[0]["messages"][1]["content"])
    assert "Required constraints:" not in requests[0]["messages"][0]["content"]


def test_regeneration_coverage_then_volume_still_exhausts_exactly_two_attempts(caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    missing = deepcopy(ROUTINE)
    missing["days"][0]["target_muscle_groups"].append("shoulders")
    excessive = deepcopy(ROUTINE)
    excessive["days"][0]["exercises"][0]["sets"] = 4
    with pytest.raises(UnsafeWorkout, match="after two attempts"):
        sequence([groq(json.dumps(missing)), groq(json.dumps(excessive))], regeneration=REGENERATION)
    assert "reason=focus_coverage" in caplog.text
    assert "reason=volume_exceeded" in caplog.text


@pytest.mark.parametrize(("experience", "per_exercise", "per_session"), [
    ("beginner", 3, 14), ("some", 3, 18), ("experienced", 4, 22),
])
def test_regeneration_prompt_uses_the_applicable_volume_budget(experience, per_exercise, per_session):
    _, requests = sequence([groq(json.dumps(ROUTINE))],
                           assessment={**ASSESSMENT, "experience_level": experience},
                           regeneration=REGENERATION)
    limits = json.loads(requests[0]["messages"][1]["content"])["regeneration"]["constraints"]
    assert (limits["max_sets_per_exercise"], limits["max_sets_per_session"]) == (per_exercise, per_session)


def assert_safe_log(caplog, *expected):
    text = caplog.text
    for part in expected:
        assert part in text
    assert SECRET not in text
    assert "Authorization" not in text
    assert "Bearer" not in text
    assert "exercise_id" not in text
    assert "plan_name" not in text


def test_http_status_logs_code_without_provider_body_or_key(caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    with pytest.raises(WorkoutUnavailable, match="Workout generation service is unavailable"):
        run(httpx.Response(429, text=SECRET))
    assert_safe_log(caplog, "status=429", "stage=groq_http")
    assert caplog.text.count("stage=groq_http status=429") == 1


@pytest.mark.parametrize(("response", "stage"), [
    (httpx.Response(200, text=SECRET), "response_json"),
    (httpx.Response(200, json={"choices": []}), "response_shape"),
    (groq(SECRET + "{"), "content_json"),
])
def test_response_parse_failures_have_distinct_stages_without_raw_content(response, stage, caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    with pytest.raises(UnsafeWorkout, match="Unable to generate a suitable workout routine after two attempts"):
        run(response)
    assert_safe_log(caplog, f"stage={stage}", "status=200")


def test_length_finish_rejects_malformed_content_as_incomplete(caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    with pytest.raises(UnsafeWorkout, match="Unable to generate a suitable workout routine after two attempts"):
        run(groq(SECRET + "{", finish="length"))
    assert_safe_log(caplog, "finish=length", "stage=completion", "reason=incomplete_response")
    assert "stage=content_json" not in caplog.text


def test_schema_validation_logs_allowlisted_path_and_type_not_input(caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    routine = deepcopy(ROUTINE)
    routine["days"][0]["exercises"][0]["sets"] = SECRET
    with pytest.raises(UnsafeWorkout, match="Unable to generate a suitable workout routine after two attempts"):
        run(groq(json.dumps(routine)))
    assert_safe_log(caplog, "stage=validation_schema", "path=days.*.exercises.*.sets", "type=int_parsing")


def keep_one_exercise(routine):
    routine["days"][0]["target_muscle_groups"] = ["chest"]
    routine["days"][0]["exercises"] = routine["days"][0]["exercises"][:1]


@pytest.mark.parametrize(("adjust", "reason"), [
    (lambda r: r["days"][0]["exercises"][0].update(exercise_id=SECRET), "unknown_exercise"),
    (lambda r: r["days"][0]["exercises"][0].update(exercise_id="weights"), "equipment_mismatch"),
    (lambda r: r["days"][0]["exercises"][0].update(
      sets=3, repetitions="20 / side", rest_seconds=120), "duration_max"),
])
def test_validation_rejection_logs_fixed_reason_not_values(adjust, reason, caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    routine = deepcopy(ROUTINE)
    adjust(routine)
    with pytest.raises(UnsafeWorkout, match="Unable to generate a suitable workout routine after two attempts"):
        run(groq(json.dumps(routine)))
    assert_safe_log(caplog, f"reason={reason}", "stage=validation_rule")


def test_restriction_and_goal_mismatch_have_safe_reasons(caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    with pytest.raises(UnsafeWorkout):
        run(groq(json.dumps(ROUTINE)), {**ASSESSMENT, "physical_limitations": ["avoid_deep_knee_bend"]})
    assert_safe_log(caplog, "reason=limitation_conflict")
    caplog.clear()
    with pytest.raises(UnsafeWorkout):
        run(groq(json.dumps(ROUTINE)), {**ASSESSMENT, "fitness_goal": "conditioning"})
    assert_safe_log(caplog, "reason=goal_coverage")


def test_success_logs_one_attempt_id_and_no_sensitive_content(caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    result = run(groq(json.dumps(ROUTINE)))
    assert result["days"][0]["target_minutes"] == 30
    assert_safe_log(caplog, "stage=groq_http", "status=200", "stage=validated", "attempt=")


def test_groq_request_prefers_eighty_to_hundred_percent_without_relaxing_safety():
    def inspect(request):
        payload = json.loads(request.content)
        assert payload["model"] == "openai/gpt-oss-20b"
        assert payload["max_completion_tokens"] == 3000
        assert payload["reasoning_effort"] == "low"
        fmt = payload["response_format"]
        assert fmt["type"] == "json_schema"
        assert fmt["json_schema"]["strict"] is True
        assert fmt["json_schema"]["name"] == "workout_routine"
        schema = fmt["json_schema"]["schema"]
        assert schema["type"] == "object"
        assert set(schema["properties"]) == {"plan_name", "days"}
        assert schema["properties"]["days"]["type"] == "array"
        day = schema["properties"]["days"]["items"]
        assert set(day["properties"]) == {"title", "target_muscle_groups", "exercises"}
        assert day["properties"]["target_muscle_groups"]["items"]["type"] == "string"
        prescription = day["properties"]["exercises"]["items"]
        assert {key: prescription["properties"][key]["type"] for key in
                ("exercise_id", "sets", "repetitions", "rest_seconds")} == {
                    "exercise_id": "string", "sets": "integer",
                    "repetitions": "string", "rest_seconds": "integer",
                }
        for node in (schema, day, prescription):
            assert node["additionalProperties"] is False
            assert set(node["required"]) == set(node["properties"])
        assert "$defs" not in json.dumps(schema) and "$ref" not in json.dumps(schema)
        prompt = payload["messages"][0]["content"]
        for constraint in (
            "1-5 distinct target muscle groups",
            "chest", "back", "legs", "cardio",
            "1-5 days", "1-10 distinct exercises",
            "Beginner: max 3 sets per exercise, 14 per session",
            "Some experience: max 3 sets per exercise, 18 per session",
            "Experienced: max 4 sets per exercise, 22 per session",
            "30-120 seconds",
            '"6" to "20"',
            '"20 sec" to "60 sec"',
            "preferred duration",
            "available days",
            "catalog",
            "80-100%",
            "Never exceed it",
            "Prioritize safety",
            "Shorter safe routines are acceptable",
        ):
            assert constraint in prompt
       
        return groq(json.dumps(ROUTINE))

    with httpx.Client(transport=httpx.MockTransport(inspect)) as client:
        assert generate(ASSESSMENT, CATALOG, SECRET, client)["days"][0]["target_minutes"] == 30


@pytest.mark.parametrize(("duration", "count", "rest", "estimate"), [
    (30, 3, 60, 26),
    (45, 5, 60, 37),
    (60, 7, 75, 52),
    (75, 7, 120, 63),
])
def test_generation_accepts_safe_preferred_duration_routines(
    duration, count, rest, estimate
):
    catalog = [
        {
            "exercise_id": f"exercise-{i}",
            "exercise_name": f"Movement {i}",
            "required_equipment": [],
            "muscle_groups": [["chest", "back", "legs"][i % 3]],
            "movement_flags": [],
            "difficulty_level": "beginner",
            "exercise_type": "compound",
            "recommended_rest_seconds": 60,
        }
        for i in range(10)
    ]

    routine = {"plan_name": "Full body workout", "days": [{
        "title": "Full body",
        "target_muscle_groups": ["chest", "back", "legs"],
        "exercises": [
            {
                "exercise_id": f"exercise-{i}",
                "sets": 3,
                "repetitions": "20",
                "rest_seconds": rest,
            }
            for i in range(count)
        ],
    }]}

    requests = []

    def respond(request):
        requests.append(json.loads(request.content))
        return groq(json.dumps(routine))

    assessment = {
        **ASSESSMENT,
        "preferred_duration": duration,
        "experience_level": "experienced",
    }

    with httpx.Client(
        transport=httpx.MockTransport(respond)
    ) as client:
        day = generate(assessment, catalog, SECRET, client)["days"][0]

    assert len(requests) == 1
    assert json.loads(requests[0]["messages"][1]["content"])["duration"] == duration
    assert day["target_minutes"] == duration
    assert day["estimated_minutes"] == estimate
    assert duration * 0.8 <= estimate <= duration

   


def test_generation_keeps_safe_short_routine_without_retrying_to_fill_time():
    requests = []

    def respond(request):
        requests.append(request)
        return groq(json.dumps(ROUTINE))

    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        day = generate({**ASSESSMENT, "preferred_duration": 75}, CATALOG, SECRET, client)["days"][0]

    assert len(requests) == 1
    assert day["target_minutes"] == 75
    assert day["estimated_minutes"] == 25


@pytest.mark.parametrize("bad_day", ["Full body", ["Full body"], 123])
def test_non_object_days_get_specific_safe_feedback_and_never_echo_model(bad_day, caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    rejected = {"plan_name": "Safe routine", "days": [bad_day]}
    result, requests = sequence([groq(json.dumps(rejected)), groq(json.dumps(ROUTINE))])
    assert result["days"][0]["target_minutes"] == 30
    assert len(requests) == 2
    feedback = requests[1]["messages"][2]["content"]
    assert "Each item in days must be an object" in feedback
    assert "target_muscle_groups" in feedback
    assert "exercises" in feedback
    assert json.dumps(rejected) not in json.dumps(requests[1])
    assert_safe_log(caplog, "path=days.* type=model_type", "reason=input_invalid")


def test_non_object_days_twice_exhausts_two_requests_without_validation():
    rejected = groq(json.dumps({"plan_name": "Safe routine", "days": ["Full body"]}))
    requests = []
    def respond(request):
        requests.append(request)
        return rejected
    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        with pytest.raises(UnsafeWorkout, match="after two attempts"):
            generate(ASSESSMENT, CATALOG, SECRET, client)
    assert len(requests) == 2


def test_length_finish_rejects_even_valid_json_without_validation(caplog, monkeypatch):
    caplog.set_level(logging.INFO, logger=LOGGER)
    def should_not_validate(*args):
        raise AssertionError("Incomplete response reached validation")
    monkeypatch.setattr("app.workout_generation.validate_routine", should_not_validate)
    with pytest.raises(UnsafeWorkout, match="Unable to generate a suitable workout routine after two attempts"):
        run(groq(json.dumps(ROUTINE), finish="length"))
    assert_safe_log(caplog, "finish=length", "reason=incomplete_response")
    assert "stage=validated" not in caplog.text


def test_six_target_groups_remain_rejected_by_schema(caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    routine = deepcopy(ROUTINE)
    routine["days"][0]["target_muscle_groups"] = [
        "chest", "back", "shoulders", "arms", "legs", "glutes",
    ]
    with pytest.raises(UnsafeWorkout, match="Unable to generate a suitable workout routine after two attempts"):
        run(groq(json.dumps(routine)))
    assert_safe_log(caplog, "path=days.*.target_muscle_groups type=too_long", "reason=input_invalid")


def test_valid_first_response_uses_one_request():
    result, requests = sequence([groq(json.dumps(ROUTINE))])
    assert result["days"][0]["target_minutes"] == 30
    assert len(requests) == 1


def test_first_request_includes_complete_rules_and_compact_catalog():
    _, requests = sequence([groq(json.dumps(ROUTINE))])
    prompt = requests[0]["messages"][0]["content"]

    for rule in (
        "3-100", '"10"', '"6 / side"', '"20 / side"',
        '"20 sec"', '"60 sec"', "480 seconds",
        "45 seconds", "3 seconds", "between sets",
        "Never exceed it", '"plan_name"', '"rest_seconds"',
    ):
        assert rule in prompt

    context = json.loads(requests[0]["messages"][1]["content"])

    assert context["equipment_available"] == []
    assert context["limitations"] == []

    assert context["catalog_columns"] == [
        "exercise_id", "exercise_name",
        "muscle_groups", "difficulty_level",
    ]

    assert context["catalog"][0] == [
        "E1",
        CATALOG[0]["exercise_name"],
        CATALOG[0]["muscle_groups"],
        CATALOG[0]["difficulty_level"],
    ]


@pytest.mark.parametrize("finish", ["content_filter", "tool_calls", "unknown", None])
def test_non_stop_safety_finish_never_retries_or_saves(finish, caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    requests = []
    def respond(request):
        requests.append(request)
        return groq(json.dumps(ROUTINE), finish=finish)
    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        with pytest.raises(UnsafeWorkout):
            generate(ASSESSMENT, CATALOG, SECRET, client)
    assert len(requests) == 1
    assert "stage=validated" not in caplog.text
    assert SECRET not in caplog.text


def test_schema_error_retries_once_with_specific_safe_feedback(caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    rejected = deepcopy(ROUTINE)
    rejected["days"][0]["target_muscle_groups"] = [
        "chest", "back", "shoulders", "arms", "legs", "glutes",
    ]
    result, requests = sequence([groq(json.dumps(rejected)), groq(json.dumps(ROUTINE))])
    assert result["days"][0]["target_minutes"] == 30
    assert len(requests) == 2
    assert requests[0]["messages"] == requests[1]["messages"][:2]
    feedback = requests[1]["messages"][2]["content"]
    assert "target_muscle_groups" in feedback
    assert "1-5" in feedback
    assert "glutes" not in feedback
    assert json.dumps(rejected) not in json.dumps(requests[1])
    assert_safe_log(caplog, "stage=validation_schema", "stage=validated")


def test_invalid_sets_feedback_is_specific_without_echoing_value():
    rejected = deepcopy(ROUTINE)
    rejected["days"][0]["exercises"][0]["sets"] = SECRET
    _, requests = sequence([groq(json.dumps(rejected)), groq(json.dumps(ROUTINE))])
    assert "sets must" in requests[1]["messages"][2]["content"]
    assert SECRET not in json.dumps(requests[1])


def test_over_budget_first_attempt_can_be_corrected_but_maximum_still_applies():
    rejected = deepcopy(ROUTINE)
    rejected["days"][0]["exercises"][0].update(
        sets=3, repetitions="20 / side", rest_seconds=120
    )
    _, requests = sequence([groq(json.dumps(rejected)), groq(json.dumps(ROUTINE))])
    assert "maximum time budget" in requests[1]["messages"][2]["content"]
    with pytest.raises(UnsafeWorkout, match="Unable to generate a suitable workout routine after two attempts"):
        sequence([groq(json.dumps(rejected)), groq(json.dumps(rejected))])


@pytest.mark.parametrize(("first", "feedback"), [
    (groq("not-json"), "valid JSON"),
    (groq("not-json", finish="length"), "incomplete"),
    (groq(json.dumps({**ROUTINE, "days": [{**ROUTINE["days"][0],
        "exercises": [{**ROUTINE["days"][0]["exercises"][0], "exercise_id": SECRET}]
        + ROUTINE["days"][0]["exercises"][1:]}]})), "catalog IDs"),
])
def test_correctable_output_retries_without_echoing_model_content(first, feedback):
    result, requests = sequence([first, groq(json.dumps(ROUTINE))])
    assert result["days"][0]["target_minutes"] == 30
    assert len(requests) == 2
    assert feedback in requests[1]["messages"][2]["content"]
    assert SECRET not in json.dumps(requests[1])


def test_two_unsuitable_responses_fail_clearly_without_third_request():
    requests = []
    def respond(request):
        requests.append(request)
        assert len(requests) <= 2
        return groq("not-json")
    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        with pytest.raises(UnsafeWorkout, match="Unable to generate a suitable workout routine after two attempts"):
            generate(ASSESSMENT, CATALOG, SECRET, client)
    assert len(requests) == 2


def test_rate_limit_never_retries_even_after_correctable_first_response():
    requests = []
    def respond(request):
        requests.append(request)
        return groq("not-json") if len(requests) == 1 else httpx.Response(429, text=SECRET)
    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        with pytest.raises(WorkoutUnavailable, match="Workout generation service is unavailable"):
            generate(ASSESSMENT, CATALOG, SECRET, client)
    assert len(requests) == 2


def test_first_rate_limit_and_provider_errors_do_not_retry():
    for status in (429, 500):
        requests = []
        def respond(request):
            requests.append(request)
            return httpx.Response(status, text=SECRET)
        with httpx.Client(transport=httpx.MockTransport(respond)) as client:
            with pytest.raises(WorkoutUnavailable):
                generate(ASSESSMENT, CATALOG, SECRET, client)
        assert len(requests) == 1


def test_usage_and_latency_logs_are_numeric_and_sanitized(caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    responses = [httpx.Response(200, json={
        "choices": [{"finish_reason": "stop", "message": {"content": json.dumps(ROUTINE)}}],
        "usage": {"prompt_tokens": 123, "completion_tokens": 456, "total_tokens": 579,
                  "extra": SECRET},
    })]
    result, requests = sequence(responses)
    assert result["days"][0]["target_minutes"] == 30
    assert len(requests) == 1
    assert_safe_log(caplog, "stage=groq_metrics", "request=1", "prompt_tokens=123",
                    "completion_tokens=456", "total_tokens=579", "latency_ms=")
    assert "extra" not in caplog.text


def test_untrusted_usage_values_are_not_logged(caplog):
    caplog.set_level(logging.INFO, logger=LOGGER)
    response = httpx.Response(200, json={
        "choices": [{"finish_reason": "stop", "message": {"content": json.dumps(ROUTINE)}}],
        "usage": {"prompt_tokens": SECRET, "completion_tokens": -3, "total_tokens": True},
    })
    run(response)
    assert_safe_log(caplog, "prompt_tokens=unknown", "completion_tokens=unknown", "total_tokens=unknown")
