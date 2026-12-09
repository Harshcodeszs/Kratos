import json
from unittest import result

import httpx
import pytest

import app.workout_generation as generation
from app.workout_generation import (
    UnsafeWorkout, WorkoutUnavailable, validate_routine, available_equipment,
    generate, estimated_minutes,
)
from app.shortening_rules import preview_shortening


def test_saved_exercise_estimate_uses_same_time_formula_as_validation():
    assert estimated_minutes([
        {"sets": 2, "repetitions": "10 / side", "rest_seconds": 60},
        {"sets": 3, "repetitions": "30 sec", "rest_seconds": 30},
    ]) == 15  # 480 + (45+120+60) + (45+90+60) = 900 sec


ASSESSMENT = {
    "age": 30, "fitness_goal": "maintenance", "experience_level": "beginner",
    "preferred_duration": 30, "available_days": ["mon", "wed"],
    "available_equipment": {"equipment": "bodyweight"}, "physical_limitations": [],
}
CATALOG = [
    {"exercise_id": "push", "exercise_name": "Wall push-up", "required_equipment": [],
     "muscle_groups": ["chest"], "movement_flags": [], "difficulty_level": "beginner"},
    {"exercise_id": "leg", "exercise_name": "Chair squat", "required_equipment": [],
     "muscle_groups": ["legs"], "movement_flags": ["avoid_deep_knee_bend"], "difficulty_level": "beginner"},
    {"exercise_id": "db", "exercise_name": "Dumbbell row", "required_equipment": ["dumbbells"],
     "muscle_groups": ["back"], "movement_flags": [], "difficulty_level": "beginner"},
    {"exercise_id": "core", "exercise_name": "Standing knee raise", "required_equipment": [],
     "muscle_groups": ["core"], "movement_flags": [], "difficulty_level": "beginner"},
    {"exercise_id": "back", "exercise_name": "Standing scapular squeeze", "required_equipment": [],
     "muscle_groups": ["back"], "movement_flags": [], "difficulty_level": "beginner"},
    {"exercise_id": "cardio", "exercise_name": "Marching", "required_equipment": [],
     "muscle_groups": ["cardio"], "movement_flags": [], "difficulty_level": "beginner"},
]

for row in CATALOG:
    row["exercise_type"] = {
        "cardio": "cardio",
        "core": "stability",
        "back": "isolation",
    }.get(row["exercise_id"], "compound")
    row["recommended_rest_seconds"] = 60


def sample_routine(count, sets, repetitions, rest_seconds):
    catalog = [
        {"exercise_id": f"exercise-{i}", "exercise_name": f"Movement {i}",
         "required_equipment": [], "muscle_groups": [["chest", "back", "legs"][i % 3]],
         "movement_flags": [],
        "difficulty_level": "beginner",
        "exercise_type": "compound",
        "recommended_rest_seconds": 30}
        for i in range(count)
    ]
    raw = {"plan_name": "Full body", "days": [{
        "title": "Full body", "target_muscle_groups": ["chest", "back", "legs"],
        "exercises": [
            {"exercise_id": row["exercise_id"], "sets": sets, "repetitions": repetitions,
             "rest_seconds": rest_seconds} for row in catalog
        ],
    }]}
    return raw, catalog


def optimize_sample(duration, experience, goal, count, sets, repetitions, rest_seconds):
    raw, catalog = sample_routine(count, sets, repetitions, rest_seconds)
    assessment = {**ASSESSMENT, "preferred_duration": duration,
                  "experience_level": experience, "fitness_goal": goal}
    original = validate_routine(raw, assessment, catalog)
    result = generation.optimize_duration(original, assessment, catalog)
    return original, result, assessment, catalog


@pytest.mark.parametrize(("duration", "experience", "goal", "count", "sets", "reps", "rest", "before", "after", "added"), [
    (30, "beginner", "lean-bulk", 3, 2, "20", 60, 20, 24, 2),
    (30, "beginner", "lean-bulk", 3, 2, "20", 69, 20, 24, 2),
    (30, "beginner", "maintenance", 3, 2, "20", 120, 23, 26, 1),
    (45, "some", "maintenance", 3, 2, "20 / side", 120, 29, 37, 2),
    (45, "some", "cutting", 3, 2, "20 / side", 120, 29, 37, 2),
    (60, "experienced", "lean-bulk", 6, 2, "20", 120, 37, 49, 4),
    (75, "experienced", "lean-bulk", 6, 2, "20 / side", 120, 49, 61, 3),
])
def test_optimizer_reaches_preferred_range_with_bounded_added_sets(
    duration, experience, goal, count, sets, reps, rest, before, after, added,
):
    original, result, assessment, catalog = optimize_sample(
        duration, experience, goal, count, sets, reps, rest)
    old_day, day = original["days"][0], result["days"][0]
    assert old_day["estimated_minutes"] == before
    assert day["estimated_minutes"] == after
    assert sum(row["sets"] for row in day["exercises"]) == count * sets + added
    assert all(0 <= new["sets"] - old["sets"] <= 1
               for old, new in zip(old_day["exercises"], day["exercises"]))
    assert [row["exercise_id"] for row in day["exercises"]] == [
        row["exercise_id"] for row in old_day["exercises"]]
    assert all({k: row[k] for k in ("repetitions", "rest_seconds", "exercise_order")}
               == {k: old[k] for k in ("repetitions", "rest_seconds", "exercise_order")}
               for old, row in zip(old_day["exercises"], day["exercises"]))
    assert estimated_minutes(day["exercises"]) == after
    assert day["target_minutes"] == duration
    assert old_day["estimated_minutes"] == estimated_minutes(old_day["exercises"])
    assert day["target_muscle_groups"] == old_day["target_muscle_groups"]
    assert original == validate_routine(
        {"plan_name": "Full body", "days": [{
            "title": "Full body", "target_muscle_groups": ["chest", "back", "legs"],
            "exercises": [{k: row[k] for k in ("exercise_id", "sets", "repetitions", "rest_seconds")}
                          for row in old_day["exercises"]],
        }]}, assessment, catalog)


@pytest.mark.parametrize(("duration", "experience", "goal", "count", "sets", "reps", "rest", "estimate"), [
    (75, "experienced", "lean-bulk", 8, 2, "20", 120, 46),
    (30, "beginner", "maintenance", 3, 2, "20", 60, 20),
    (60, "experienced", "maintenance", 6, 2, "20", 120, 37),
    (30, "beginner", "lean-bulk", 3, 2, "20 / side", 60, 26),
    (60, "some", "lean-bulk", 3, 3, "20 / side", 120, 41),
])
def test_optimizer_retains_original_if_capped_or_already_in_range(
    duration, experience, goal, count, sets, reps, rest, estimate,
):
    original, result, _, _ = optimize_sample(
        duration, experience, goal, count, sets, reps, rest)
    assert result == original
    assert result["days"][0]["estimated_minutes"] == estimate


@pytest.mark.parametrize("experience", ["beginner", "some", "experienced"])
def test_conditioning_does_not_gain_strength_sets(experience):
    raw, catalog = sample_routine(3, 2, "20", 60)
    catalog[0]["muscle_groups"] = ["cardio", "chest"]
    raw["days"][0]["target_muscle_groups"] = ["cardio"]
    assessment = {**ASSESSMENT, "preferred_duration": 75,
                  "experience_level": experience, "fitness_goal": "conditioning"}
    original = validate_routine(raw, assessment, catalog)
    assert generation.optimize_duration(original, assessment, catalog) == original


@pytest.mark.parametrize(("saved", "expected"), [
    ({"equipment": "full-gym"}, {"mat", "dumbbells", "bench", "barbell", "cable", "rack", "pullup", "bike", "treadmill"}),
    ({"equipment": "full-gym", "equipmentMajor": ["kettlebell", "rowing_machine"]},
     {"mat", "dumbbells", "bench", "barbell", "cable", "rack", "pullup", "bike", "treadmill", "kettlebell", "rowing_machine"}),
    ({"equipment": "limited", "equipmentMajor": ["dumbbells", "resistance_bands"], "equipmentMajorCustom": "kettlebell"},
     {"dumbbells", "resistance_bands"}),
    ({"equipment": "custom", "equipmentCustom": "rowing machine", "equipmentMajor": ["none"]}, set()),
    ({"equipment": "dumbbells-mat"}, {"mat", "dumbbells"}),
    ({"equipment": "bodyweight"}, set()),
    ({"equipment": "bodyweight", "equipmentMajor": ["kettlebell"]}, set()),
])
def test_equipment_projection_preserves_legacy_and_requires_explicit_new_items(saved, expected):
    assert available_equipment(saved) == expected


def test_beginner_daily_cap_rejects_a_two_set_path_to_the_range():
    raw, catalog = sample_routine(6, 2, "20 / side", 120)
    raw["days"][0]["exercises"][0]["sets"] = 3  # 13 total; only one more is allowed.
    assessment = {**ASSESSMENT, "preferred_duration": 75, "fitness_goal": "lean-bulk"}
    original = validate_routine(raw, assessment, catalog)
    assert original["days"][0]["estimated_minutes"] == 53
    assert generation.optimize_duration(original, assessment, catalog) == original




@pytest.mark.parametrize(("experience", "sets"), [
    ("beginner", 2),
    ("some", 2),
    ("experienced", 3),
])
def test_daily_cap_rejects_over_limit_day(experience, sets):
    raw, catalog = sample_routine(10, sets, "10", 30)
    assessment = {
        **ASSESSMENT,
        "preferred_duration": 75,
        "experience_level": experience,
        "fitness_goal": "lean-bulk",
    }

    with pytest.raises(UnsafeWorkout, match="Routine exceeds daily set limit"):
        validate_routine(raw, assessment, catalog)


def test_optimizer_returns_new_data_without_mutating_its_input():
    original, result, _, _ = optimize_sample(30, "beginner", "lean-bulk", 3, 2, "20", 60)
    assert result is not original
    assert [row["sets"] for row in original["days"][0]["exercises"]] == [2, 2, 2]


def test_optimizer_handles_each_day_without_changing_an_already_good_day():
    raw, catalog = sample_routine(3, 2, "20", 60)
    second = {
        "title": "Other day", "target_muscle_groups": ["chest", "back", "legs"],
        "exercises": [{**entry, "repetitions": "20 / side"}
                      for entry in raw["days"][0]["exercises"]],
    }
    raw["days"].append(second)
    assessment = {**ASSESSMENT, "fitness_goal": "lean-bulk"}
    original = validate_routine(raw, assessment, catalog)
    result = generation.optimize_duration(original, assessment, catalog)
    assert [day["estimated_minutes"] for day in original["days"]] == [20, 26]
    assert [day["estimated_minutes"] for day in result["days"]] == [24, 26]
    assert result["days"][1] == original["days"][1]


def test_optimized_snapshot_is_compatible_with_shortening_preview():
    _, result, _, catalog = optimize_sample(45, "some", "maintenance", 3, 2, "20 / side", 120)
    metadata = {row["exercise_id"]: row for row in catalog}
    entries = [
    {**metadata[row["exercise_id"]], **row}
    for row in result["days"][0]["exercises"]
]
    preview = preview_shortening(entries, ["chest", "back", "legs"], 30, 45)
    assert preview["outcome"] == "ready"
    assert preview["originalEstimatedMinutes"] == 37
    assert preview["estimatedMinutes"] <= 30
    _, longer, _, longer_catalog = optimize_sample(
        60, "experienced", "lean-bulk", 6, 2, "20", 120)
    longer_metadata = {
        row["exercise_id"]: row for row in longer_catalog
    }
    longer_entries = [
        {**longer_metadata[row["exercise_id"]], **row}
        for row in longer["days"][0]["exercises"]
    ]
    with pytest.raises(ValueError, match="Original estimate exceeds saved session limit"):
        preview_shortening(longer_entries, ["chest", "back", "legs"], 30, 45)


def test_generation_optimizes_a_valid_response_without_an_extra_request():
    raw, catalog = sample_routine(3, 2, "20", 60)
    requests = []
    def respond(request):
        requests.append(1)
        return httpx.Response(200, json={
            "choices": [{"finish_reason": "stop", "message": {"content": json.dumps(raw)}}],
        })
    assessment = {**ASSESSMENT, "fitness_goal": "lean-bulk"}
    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        result = generate(assessment, catalog, "fake", client)
    assert len(requests) == 1
    assert result["days"][0]["estimated_minutes"] == 24


def test_generation_retries_only_invalid_ai_output_then_optimizes():
    raw, catalog = sample_routine(3, 2, "20", 60)
    requests = []
    def respond(request):
        requests.append(1)
        content = "not-json" if len(requests) == 1 else json.dumps(raw)
        return httpx.Response(200, json={
            "choices": [{"finish_reason": "stop", "message": {"content": content}}],
        })
    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        result = generate({**ASSESSMENT, "fitness_goal": "lean-bulk"}, catalog, "fake", client)
    assert len(requests) == 2
    assert result["days"][0]["estimated_minutes"] == 24


def test_generation_keeps_valid_original_if_revalidation_fails(monkeypatch):
    import app.workout_generation as module
    raw, catalog = sample_routine(3, 2, "20", 60)
    validate = module.validate_routine
    calls = []
    def reject_candidate(*args, **kwargs):
        calls.append(1)
        if len(calls) == 2:
            raise UnsafeWorkout("Routine exceeds available session duration")
        return validate(*args, **kwargs)
    monkeypatch.setattr(module, "validate_routine", reject_candidate)
    requests = []
    def respond(request):
        requests.append(1)
        return httpx.Response(200, json={
            "choices": [{"finish_reason": "stop", "message": {"content": json.dumps(raw)}}],
        })
    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        result = generate({**ASSESSMENT, "fitness_goal": "lean-bulk"}, catalog, "fake", client)
    assert len(requests) == 1
    assert len(calls) == 2
    assert result["days"][0]["estimated_minutes"] == 20
ROUTINE = {"plan_name": "Beginner strength", "days": [{
    "title": "Upper body", "target_muscle_groups": ["chest"],
    "exercises": [
        {"exercise_id": key, "sets": 3, "repetitions": "10", "rest_seconds": 60}
        for key in ("push", "back", "core", "leg")
    ],
}]}


def test_bodyweight_does_not_assume_unreported_equipment():
    assert available_equipment(ASSESSMENT["available_equipment"]) == set()


def test_custom_equipment_uses_only_selected_supported_items():
    assert available_equipment({"equipment": "custom", "equipmentCustom": "bike and bands",
                                "equipmentMajor": ["dumbbells"]}) == {"dumbbells"}


def test_validates_undated_routine_and_estimates_time():
    result = validate_routine(ROUTINE, ASSESSMENT, CATALOG)
    assert result["days"][0]["target_minutes"] == 30
    assert result["days"][0]["exercises"][0]["exercise_id"] == "push"


@pytest.mark.parametrize(("experience", "level", "allowed"), [
    ("beginner", "beginner", True),
    ("beginner", "some", False),
    ("some", "beginner", True),
    ("some", "some", True),
    ("some", "experienced", False),
    ("experienced", "experienced", True),
])
def test_final_validator_rejects_levels_above_saved_experience(experience, level, allowed):
    catalog = [{**row, "difficulty_level": level} if row["exercise_id"] == "push" else row
               for row in CATALOG]
    assessment = {**ASSESSMENT, "experience_level": experience}
    if allowed:
        assert validate_routine(ROUTINE, assessment, catalog)["days"][0]["exercises"][0]["exercise_id"] == "push"
    else:
        with pytest.raises(UnsafeWorkout, match="exceeds"):
            validate_routine(ROUTINE, assessment, catalog)


@pytest.mark.parametrize("change", [
    {"exercise_id": "invented"}, {"exercise_id": "db"},
    {"sets": 9}, {"repetitions": "1000"},
])
def test_refuses_unsupported_exercises_and_volume(change):
    routine = __import__("copy").deepcopy(ROUTINE)
    routine["days"][0]["exercises"][0].update(change)
    with pytest.raises(UnsafeWorkout):
        validate_routine(routine, ASSESSMENT, CATALOG)


def test_limitations_exclude_flagged_exercises():
    routine = __import__("copy").deepcopy(ROUTINE)
    routine["days"][0]["target_muscle_groups"] = ["legs"]
    routine["days"][0]["exercises"][0]["exercise_id"] = "leg"
    with pytest.raises(UnsafeWorkout):
        validate_routine(routine, {**ASSESSMENT, "physical_limitations": ["avoid_deep_knee_bend"]}, CATALOG)


def test_missing_limitations_or_excessive_duration_is_not_saved():
    with pytest.raises(UnsafeWorkout):
        validate_routine(ROUTINE, {**ASSESSMENT, "physical_limitations": None}, CATALOG)
    routine = __import__("copy").deepcopy(ROUTINE)
    routine["days"][0]["exercises"][0].update(sets=4, repetitions="60", rest_seconds=120)
    with pytest.raises(UnsafeWorkout):
        validate_routine(routine, ASSESSMENT, CATALOG)


def test_conditioning_requires_aerobic_work_even_when_short():
    with pytest.raises(UnsafeWorkout):
        validate_routine(ROUTINE, {**ASSESSMENT, "fitness_goal": "conditioning"}, CATALOG)
    short = __import__("copy").deepcopy(ROUTINE)
    short["days"][0]["exercises"] = short["days"][0]["exercises"][:1]
    with pytest.raises(UnsafeWorkout, match="Routine does not cover the saved fitness goal"):
        validate_routine(short, ASSESSMENT, CATALOG)


def test_short_routine_covering_goal_fits_maximum_budget():
    short = __import__("copy").deepcopy(ROUTINE)
    short["days"][0]["target_muscle_groups"] = ["chest", "back", "legs"]
    short["days"][0]["exercises"] = short["days"][0]["exercises"][:2] + short["days"][0]["exercises"][3:]
    for entry in short["days"][0]["exercises"]:
        entry["sets"] = 1
    day = validate_routine(short, {**ASSESSMENT, "preferred_duration": 75}, CATALOG)["days"][0]
    assert day["target_minutes"] == 75
    assert day["estimated_minutes"] == 12


def test_groq_transport_failure_is_not_reported_as_unsafe_user_answers():
    import httpx
    with httpx.Client(transport=httpx.MockTransport(
        lambda request: httpx.Response(503),
    )) as client:
        with pytest.raises(WorkoutUnavailable):
            generate(ASSESSMENT, CATALOG, "fake", client)
