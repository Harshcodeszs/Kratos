from datetime import date

import pytest

from app.scheduling_rules import initial_schedule, adjustment


ROUTINE = [
    {"routine_day_id": "push", "day_order": 1},
    {"routine_day_id": "pull", "day_order": 2},
    {"routine_day_id": "legs", "day_order": 3},
]


def test_adjustment_preserves_today_and_falls_back_if_remaining_slots_insufficient():
    existing = [
        {"schedule_id": str(n), "scheduled_date": f"2026-12-{n:02d}",
         "routine_day_id": routine, "status": "planned", "workout_duration": 45}
        for n, routine in [(3, "push"), (4, "pull"), (5, "legs")]
    ]
    result = adjustment(date(2026, 12, 3), ["mon", "wed", "fri"], 45,
                        ["mon", "tue", "wed"], 30, ROUTINE, existing)
    assert result["fallback"] is True
    assert result["days"][0]["routine_day_id"] == "push"
    assert result["days"][1]["routine_day_id"] == "pull"
    assert result["days"][2]["routine_day_id"] == "legs"
    assert [(x["scheduled_date"], x["routine_day_id"]) for x in result["days"] if x["scheduled_date"] >= "2026-12-07"] == [
        ("2026-12-07", "push"), ("2026-12-08", "pull"),
        ("2026-12-09", "legs"), ("2026-12-10", None),
        ("2026-12-11", None), ("2026-12-12", None), ("2026-12-13", None),
    ]


def test_adjustment_keeps_future_session_order_and_rejects_short_availability():
    existing = [{"schedule_id": "a", "scheduled_date": "2026-12-04",
                 "routine_day_id": "pull", "status": "planned", "workout_duration": 45}]
    result = adjustment(date(2026, 12, 3), ["mon", "wed", "fri"], 45,
                        ["mon", "thu", "sat"], 60, ROUTINE, existing)
    assert result["fallback"] is False
    assert result["days"][1] == {"scheduled_date": "2026-12-04", "routine_day_id": None}
    assert result["days"][2] == {"scheduled_date": "2026-12-05", "routine_day_id": "pull"}
    with pytest.raises(ValueError):
        adjustment(date(2026, 12, 3), ["mon", "wed", "fri"], 45,
                   ["mon", "thu"], 60, ROUTINE, existing)


def test_protected_future_day_is_not_a_slot_for_outstanding_workouts():
    existing = [
        {"scheduled_date": "2026-12-04", "routine_day_id": "push", "status": "missed"},
        {"scheduled_date": "2026-12-05", "routine_day_id": "pull", "status": "planned"},
    ]
    result = adjustment(date(2026, 12, 3), ["mon", "wed", "fri"], 45,
                        ["mon", "wed", "fri"], 45, ROUTINE, existing)
    assert result["fallback"] is True
    assert result["days"][1]["routine_day_id"] == "push"
    assert result["days"][2]["routine_day_id"] == "pull"


def test_midweek_initialization_uses_remaining_dates_then_full_next_week():
    days = initial_schedule(
        date(2026, 12, 3), ["mon", "wed", "fri"], ROUTINE,
    )
    assert days == [
        {"scheduled_date": "2026-12-03", "routine_day_id": None},
        {"scheduled_date": "2026-12-04", "routine_day_id": "push"},
        {"scheduled_date": "2026-12-05", "routine_day_id": None},
        {"scheduled_date": "2026-12-06", "routine_day_id": None},
        {"scheduled_date": "2026-12-07", "routine_day_id": "push"},
        {"scheduled_date": "2026-12-08", "routine_day_id": None},
        {"scheduled_date": "2026-12-09", "routine_day_id": "pull"},
        {"scheduled_date": "2026-12-10", "routine_day_id": None},
        {"scheduled_date": "2026-12-11", "routine_day_id": "legs"},
        {"scheduled_date": "2026-12-12", "routine_day_id": None},
        {"scheduled_date": "2026-12-13", "routine_day_id": None},
    ]


def test_sunday_start_does_not_invent_a_missed_workout():
    days = initial_schedule(date(2026, 12, 6), ["mon", "wed", "fri"], ROUTINE)
    assert days[0] == {"scheduled_date": "2026-12-06", "routine_day_id": None}
    assert [d["routine_day_id"] for d in days[1:] if d["routine_day_id"]] == [
        "push", "pull", "legs",
    ]
    assert len(days) == 8


def test_seven_available_days_still_schedule_only_original_routine():
    days = initial_schedule(
        date(2026, 12, 7),
        ["sun", "sat", "fri", "thu", "wed", "tue", "mon"], ROUTINE,
    )
    assert [row["routine_day_id"] for row in days[:7]] == [
        "push", "pull", "legs", None, None, None, None,
    ]
    assert len(days) == 14


@pytest.mark.parametrize(("available", "routine"), [
    (["mon", "mon"], ROUTINE[:1]),
    (["mon", "bad"], ROUTINE[:1]),
    ([], ROUTINE[:1]),
    (["mon"], ROUTINE),
    (["mon", "tue"], [{"routine_day_id": "push", "day_order": 1},
                      {"routine_day_id": "push", "day_order": 2}]),
])
def test_invalid_availability_or_routine_never_produces_schedule(available, routine):
    with pytest.raises(ValueError):
        initial_schedule(date(2026, 12, 7), available, routine)
