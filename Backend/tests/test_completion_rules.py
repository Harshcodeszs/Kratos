from datetime import date

from app.completion_rules import streak


def row(day, status="planned", *, workout=True):
    return {"scheduled_date": f"2026-12-{day:02d}", "status": status,
            "schedule_type": "workout" if workout else "rest"}


def test_rest_and_today_pending_are_neutral_to_a_completed_streak():
    assert streak([row(7, "completed"), row(8, workout=False), row(9)], date(2026, 12, 9)) == {
        "current": 1, "best": 1}


def test_missed_recovery_starts_new_streak_without_erasing_missed_history():
    assert streak([row(7, "completed"), row(8, "missed"),
                   row(9, "completed")], date(2026, 12, 9)) == {
        "current": 1, "best": 1}


def test_move_before_miss_preserves_streak_and_cancelled_source_is_ignored():
    assert streak([row(7, "completed"), row(8, "cancelled"), row(8, workout=False),
                   row(9, "completed")], date(2026, 12, 9)) == {
        "current": 2, "best": 2}


def test_elapsed_planned_and_missing_schedule_days_break_streak_without_writes():
    assert streak([row(7, "completed"), row(8), row(9, "completed")],
                  date(2026, 12, 9)) == {"current": 1, "best": 1}
    assert streak([row(7, "completed"), row(9, "completed")],
                  date(2026, 12, 9)) == {"current": 1, "best": 1}


def test_best_preserves_previous_run_and_future_does_not_count():
    assert streak([row(7, "completed"), row(8, "completed"), row(9, "missed"),
                   row(10, "completed"), row(11, "completed")],
                  date(2026, 12, 10)) == {"current": 1, "best": 2}
