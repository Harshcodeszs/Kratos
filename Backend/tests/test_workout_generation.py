import pytest

from app.workout_generation import UnsafeWorkout, WorkoutUnavailable, validate_routine, available_equipment, generate, estimated_minutes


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
