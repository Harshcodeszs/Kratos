from decimal import Decimal

import pytest

from app.nutrition import calculate_targets, UnsafeNutrition


BASE = {
    "age": 30, "sex": "female", "weight": 70, "height": 170,
    "activity_level": "moderate", "fitness_goal": "maintenance",
}


def test_mifflin_tdee_and_macros_use_only_saved_assessment_values():
    result = calculate_targets(BASE)
    assert result == {
        "bmr": Decimal("1451.50"),
        "tdee": Decimal("2249.83"),
        "daily_calories": Decimal("2249.83"),
        "protein": Decimal("112.00"),
        "fat": Decimal("62.50"),
        "carbohydrates": Decimal("309.83"),
    }


@pytest.mark.parametrize(("goal", "calories"), [
    ("lean-bulk", Decimal("2362.32")),
    ("conditioning", Decimal("2249.83")),
    ("cutting", Decimal("2024.85")),
])
def test_goal_adjustment_is_python_only(goal, calories):
    assert calculate_targets({**BASE, "fitness_goal": goal})["daily_calories"] == calories


@pytest.mark.parametrize("age", [16, 17])
def test_minors_never_receive_personalized_targets(age):
    with pytest.raises(UnsafeNutrition):
        calculate_targets({**BASE, "age": age})


@pytest.mark.parametrize("change", [
    {"sex": "unknown"}, {"age": 90, "weight": 30, "height": 100, "fitness_goal": "cutting"},
    {"weight": 0}, {"activity_level": "extreme"}, {"height": 500},
])
def test_unsupported_or_implausible_assessments_are_rejected(change):
    with pytest.raises(UnsafeNutrition):
        calculate_targets({**BASE, **change})
