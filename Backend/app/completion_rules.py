"""Read-only, occurrence-based workout streaks in the account's local calendar."""

from datetime import date, timedelta


def streak(occurrences: list[dict], today: date) -> dict:
    active = {}
    for row in occurrences:
        if row["status"] == "cancelled":
            continue
        day = date.fromisoformat(row["scheduled_date"])
        if day > today:
            continue
        if day in active:
            raise ValueError("Duplicate active schedule date")
        active[day] = row
    if not active:
        return {"current": 0, "best": 0}

    count = best = 0
    day = min(active)
    while day <= today:
        row = active.get(day)
        if row is None or row["status"] == "missed" or (
            day < today and row["schedule_type"] == "workout"
            and row["status"] != "completed"
        ):
            count = 0
        elif row["schedule_type"] == "workout" and row["status"] == "completed":
            count += 1
            best = max(best, count)
        day += timedelta(days=1)
    return {"current": count, "best": best}
