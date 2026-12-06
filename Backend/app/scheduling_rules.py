"""Deterministic placement of saved routine days on local calendar dates."""

from datetime import date, timedelta

WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


def initial_schedule(
    today: date, available_days: list[str], routine_days: list[dict],
) -> list[dict]:
    """The remaining current week and full following week; never backfill past days."""
    available = set(available_days)
    if not 1 <= len(available_days) <= 7 or len(available) != len(available_days) \
            or not available <= set(WEEKDAYS):
        raise ValueError("Invalid available days")
    orders = [day["day_order"] for day in routine_days]
    identifiers = [day["routine_day_id"] for day in routine_days]
    if not 1 <= len(routine_days) <= 5 or len(available) < len(routine_days) \
            or orders != list(range(1, len(routine_days) + 1)) \
            or len(set(identifiers)) != len(identifiers):
        raise ValueError("Invalid original routine")

    monday = today - timedelta(days=today.weekday())
    result = []
    for week in range(2):
        start = monday + timedelta(days=week * 7)
        remaining = [
            start + timedelta(days=offset)
            for offset, key in enumerate(WEEKDAYS)
            if key in available and start + timedelta(days=offset) >= today
        ]
        by_date = dict(zip(remaining, identifiers))
        for offset in range(7):
            day = start + timedelta(days=offset)
            if day >= today:
                result.append({
                    "scheduled_date": day.isoformat(),
                    "routine_day_id": by_date.get(day),
                })
    return result
