from datetime import date

import pytest

from app.scheduling_rules import initial_schedule


ROUTINE = [
    {"routine_day_id": "push", "day_order": 1},
    {"routine_day_id": "pull", "day_order": 2},
    {"routine_day_id": "legs", "day_order": 3},
]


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
