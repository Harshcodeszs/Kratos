"""Pure, deterministic alternatives for one dated workout snapshot."""

from itertools import combinations

from .workout_generation import UnsafeWorkout, estimated_minutes, exercise_seconds


class CannotShorten(ValueError):
    """No alternative preserves the routine's target muscles within the budget."""


def _seconds(entries: list[dict]) -> int:
    return 480 + sum(exercise_seconds(entry) for entry in entries)


def preview_shortening(entries: list[dict], targets: list[str],
                       minutes: int, session_limit: int) -> dict:
    if type(minutes) is not int or minutes not in (30, 45, 60) or minutes >= session_limit:
        raise ValueError("Choose a shorter supported budget")
    if not 1 <= len(entries) <= 10 or not targets or len(targets) != len(set(targets)):
        raise ValueError("Incomplete routine")
    ordered = sorted(entries, key=lambda row: row["exercise_order"])
    if len({row["exercise_order"] for row in ordered}) != len(ordered) \
            or len({row["exercise_id"] for row in ordered}) != len(ordered) \
            or any(not row.get("muscle_groups") or
             row.get("exercise_type") not in {
             "compound", "isolation", "cardio", "stability", "mobility"
                   } or
                   type(row.get("recommended_rest_seconds")) is not int or
                   not 30 <= row["recommended_rest_seconds"] <= 120 or
                   type(row["sets"]) is not int or not 1 <= row["sets"] <= 4 or
                   type(row["rest_seconds"]) is not int or
                   not 30 <= row["rest_seconds"] <= 120 for row in ordered):
        raise ValueError("Incomplete exercise metadata")
    try:
        original = estimated_minutes(ordered)
    except (UnsafeWorkout, KeyError, TypeError) as exc:
        raise ValueError("Unsupported exercise snapshot") from exc
    if original > session_limit:
        raise ValueError("Original estimate exceeds saved session limit")
    groups = set(targets)
    if not groups <= set().union(*(set(row["muscle_groups"]) for row in ordered)):
        raise ValueError("Routine misses target muscles")
    result = {"originalEstimatedMinutes": original, "requestedMinutes": minutes}
    if _seconds(ordered) <= minutes * 60:
        return {**result, "outcome": "already_fits", "proposed": None,
                "estimatedMinutes": original, "skipped": []}

    # At most ten original exercises: exhaustively find the maximal safe subset.
    selected = None
    for size in range(len(ordered), 0, -1):
        for indices in combinations(range(len(ordered)), size):
            source = [ordered[index] for index in indices]
            if not groups <= set().union(*(set(row["muscle_groups"]) for row in source)):
                continue
            floor = [
                {
                    **row,
                    "sets": min(row["sets"], 2),
                    "rest_seconds": min(
                        row["rest_seconds"],
                        row["recommended_rest_seconds"],
                    ),
                }
                for row in source
            ]
            if _seconds(floor) <= minutes * 60:
                selected = (source, floor)
                break
        if selected:
            break
    if not selected:
        raise CannotShorten("Target muscles cannot be covered within this budget")

    source, proposal = selected

    for current, original_row in zip(proposal, source):
        while current["sets"] > 1 and current["rest_seconds"] < original_row["rest_seconds"]:
            candidate = {**current, "rest_seconds": min(
                original_row["rest_seconds"], current["rest_seconds"] + 15)}
            if _seconds([candidate if row is current else row for row in proposal]) > minutes * 60:
                break
            current["rest_seconds"] = candidate["rest_seconds"]

    for current, original_row in zip(proposal, source):
        while current["sets"] < original_row["sets"]:
            candidate = {**current, "sets": current["sets"] + 1}
            if _seconds([candidate if row is current else row for row in proposal]) > minutes * 60:
                break
            current["sets"] += 1

    retained = {row["exercise_id"] for row in proposal}
    return {**result, "outcome": "ready", "proposed": proposal,
            "estimatedMinutes": estimated_minutes(proposal),
            "skipped": [row["exercise_id"] for row in ordered
                        if row["exercise_id"] not in retained]}
