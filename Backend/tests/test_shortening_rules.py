import pytest

from app.shortening_rules import CannotShorten, preview_shortening


BASE = [
    {"exercise_id": "chest", "exercise_order": 1, "sets": 4,
     "repetitions": "20", "rest_seconds": 120,
     "muscle_groups": ["chest"], "exercise_type": "compound",
     "recommended_rest_seconds": 60},

    {"exercise_id": "back", "exercise_order": 2, "sets": 4,
     "repetitions": "20", "rest_seconds": 120,
     "muscle_groups": ["back"], "exercise_type": "compound",
     "recommended_rest_seconds": 60},

    {"exercise_id": "arms", "exercise_order": 3, "sets": 4,
     "repetitions": "20", "rest_seconds": 120,
     "muscle_groups": ["arms"], "exercise_type": "isolation",
     "recommended_rest_seconds": 60},
]


def test_already_fits_uses_estimate_not_session_limit():
    result = preview_shortening(BASE[:1], ["chest"], 45, 75)
    assert result["outcome"] == "already_fits"
    assert result["originalEstimatedMinutes"] == 19
    assert result["proposed"] is None


def test_shortening_keeps_coverage_and_original_order_without_changing_reps():
    crowded = [{**row, "rest_seconds": 90} for row in BASE] + [
        {**BASE[2], "exercise_id": f"accessory-{n}", "exercise_order": n + 4,
         "rest_seconds": 90} for n in range(4)
    ]
    result = preview_shortening(crowded, ["chest", "back"], 30, 75)
    assert result["outcome"] == "ready"
    assert result["estimatedMinutes"] <= 30
    assert [row["exercise_id"] for row in result["proposed"][:2]] == ["chest", "back"]
    assert all(row["repetitions"] == "20" for row in result["proposed"])
    assert all(2 <= row["sets"] <= 4 and 30 <= row["rest_seconds"] <= 120
               for row in result["proposed"])
    assert result["skipped"]
    assert result == preview_shortening(crowded, ["chest", "back"], 30, 75)


def test_shortening_refuses_when_target_coverage_cannot_fit():
    heavy = [
        {**BASE[0], "exercise_id": group, "exercise_order": n, "sets": 2,
         "rest_seconds": 30, "repetitions": "20 / side", "muscle_groups": [group]}
        for n, group in enumerate(("chest", "back", "shoulders", "arms", "legs", "core"), 1)
    ]
    with pytest.raises(CannotShorten):
        preview_shortening(heavy, [row["exercise_id"] for row in heavy], 30, 75)


def test_shortening_fails_closed_on_incomplete_metadata():
    with pytest.raises(ValueError):
        preview_shortening([{**BASE[0], "muscle_groups": []}], ["chest"], 30, 75)
