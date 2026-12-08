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


def adjustment(today: date, old_days: list[str], old_minutes: int,
                days: list[str], minutes: int, routine: list[dict],
                existing: list[dict]) -> dict:
    """Propose two weeks; protect today, and keep this week if slots are scarce."""
    initial_schedule(today, days, routine)  # validate the full proposed week
    if set(old_days) == set(days) and old_minutes == minutes:
        return {"fallback": False, "days": [
            {"scheduled_date": row["scheduled_date"], "routine_day_id": row["routine_day_id"]}
            for row in existing
        ]}
    monday = today - timedelta(days=today.weekday())
    sunday = monday + timedelta(days=6)
    active = {row["scheduled_date"]: row for row in existing}
    outstanding = [row["routine_day_id"] for row in sorted(
        existing, key=lambda row: row["scheduled_date"])
        if today.isoformat() < row["scheduled_date"] <= sunday.isoformat()
        and row["routine_day_id"] is not None and row["status"] == "planned"]
    slots = [monday + timedelta(days=i) for i, name in enumerate(WEEKDAYS)
             if name in days and today < monday + timedelta(days=i) <= sunday
             and (active.get((monday + timedelta(days=i)).isoformat()) or {}).get("status", "planned") == "planned"]
    fallback = len(slots) < len(outstanding)
    placed = dict(zip(slots, outstanding)) if not fallback else {}
    next_week = initial_schedule(monday + timedelta(days=7), days, routine)[:7]
    result = []
    for offset in range((today - monday).days, 7):
        day = monday + timedelta(days=offset)
        old = active.get(day.isoformat())
        if day == today or fallback or (old and old["status"] != "planned"):
            source = old["routine_day_id"] if old else None
        else:
            source = placed.get(day)
        result.append({"scheduled_date": day.isoformat(), "routine_day_id": source})
    return {"fallback": fallback, "days": result + next_week}


def reschedule_preview(today: date, source: dict, target: dict,
                       available_days: list[str]) -> dict:
    """Check one occurrence move; past workouts recover only within the current week."""
    try:
        source_date = date.fromisoformat(source["scheduled_date"])
        target_date = date.fromisoformat(target["scheduled_date"])
        if source["scheduled_date"] != source_date.isoformat() \
                or target["scheduled_date"] != target_date.isoformat():
            raise ValueError("Invalid date")
    except (KeyError, TypeError) as exc:
        raise ValueError("Invalid date") from exc
    monday = today - timedelta(days=today.weekday())
    horizon = monday + timedelta(days=13)
    source_monday = source_date - timedelta(days=source_date.weekday())
    if source["schedule_type"] != "workout" or target["schedule_type"] != "rest" \
            or target["status"] != "planned" or source_date == target_date \
            or source_date < monday or source_date > horizon \
            or target_date < today or target_date > horizon \
            or target_date - timedelta(days=target_date.weekday()) != source_monday:
        raise ValueError("Workout cannot move to that date")
    recovering = source_date < today
    if (recovering and source["status"] not in ("planned", "missed")) \
            or (not recovering and source["status"] != "planned"):
        raise ValueError("Workout is not available to move")
    return {"kind": "recover" if recovering else "move",
            "outsideAvailability": WEEKDAYS[target_date.weekday()] not in available_days,
            "sourceDate": source_date.isoformat(), "targetDate": target_date.isoformat()}
