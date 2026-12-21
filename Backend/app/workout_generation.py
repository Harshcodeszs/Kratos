"""Untrusted AI routine validation; no scheduling or exercise invention."""

import json
import logging
import re
from itertools import combinations
from time import perf_counter
from uuid import uuid4

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
MUSCLES = {"chest", "back", "shoulders", "arms", "legs", "glutes", "calves", "core", "cardio"}
LIMITATIONS = {"avoid_impact", "avoid_overhead", "avoid_deep_knee_bend", "avoid_floor"}
VOLUME_LIMITS = {"beginner": (3, 14), "some": (3, 18), "experienced": (4, 22)}


def required_coverage(goal: str) -> set[str]:
    return {"cardio"} if goal == "conditioning" else {"chest", "back", "legs"}

EXPERIENCE_LEVELS = {
    "beginner": {"beginner"},
    "some": {"beginner", "some"},
    "experienced": {"beginner", "some", "experienced"},
}


def eligible_difficulty(experience: str, difficulty: str) -> bool:
    return difficulty in EXPERIENCE_LEVELS.get(experience, set())
FULL_GYM_BASE = {"mat", "dumbbells", "bench", "barbell", "cable", "rack", "pullup", "bike", "treadmill"}
EQUIPMENT_CODES = FULL_GYM_BASE | {
    "kettlebell", "leg_press", "smith_machine", "dip_bars",
    "resistance_bands", "stability_ball", "rowing_machine", "jump_rope",
}
logger = logging.getLogger(__name__)

# Only fixed, reviewed labels may reach logs. Never log untrusted values or exceptions.
REJECTION_CODES = {
    "Routine exceeds daily set limit": "volume_exceeded",
    "Exercise exceeds set limit": "volume_exceeded",
    "Confirm physical limitations before generating a workout": "limitations_unconfirmed",
    "Routine exceeds available days": "availability",
    "Unsupported saved equipment": "equipment_unsupported",
    "Duplicate catalog entries": "catalog_duplicate",
    "Invalid muscle-group focus": "focus_invalid",
    "Unknown or repeated exercise": "unknown_exercise",
    "Incomplete catalog muscle metadata": "catalog_metadata",
    "Exercise needs unavailable equipment": "equipment_mismatch",
    "Exercise conflicts with reported limitations": "limitation_conflict",
    "Exercise exceeds beginner experience": "experience_mismatch",
    "Unsupported repetitions": "repetitions_invalid",
    "Routine misses its target muscle groups": "focus_coverage",
    "Routine exceeds available session duration": "duration_max",
    "Routine does not cover the saved fitness goal": "goal_coverage",
    "Invalid routine or saved assessment": "input_invalid",
    "The routine does not fit your saved availability.": "regeneration_availability",
    "Couldn’t find different exercises for your current split.": "regeneration_fresh",
    "Couldn’t find a different split that fits your assessment.": "regeneration_split",
}
SCHEMA_FIELDS = {
    "plan_name", "days", "title", "target_muscle_groups", "exercises",
    "exercise_id", "sets", "repetitions", "rest_seconds",
}
SCHEMA_TYPES = {
    "missing", "extra_forbidden", "string_type", "string_too_short",
    "string_too_long", "list_type", "too_short", "too_long",
    "int_type", "int_parsing", "greater_than_equal", "less_than_equal",
    "model_type",
}
CORRECTION_FEEDBACK = {
    "availability": "Use no more routine days than the available days.",
    "focus_invalid": "Use 1-5 distinct target muscle groups per day from the allowed list.",
    "unknown_exercise": "Use only provided catalog IDs, with no repeated exercise within a day.",
    "equipment_mismatch": "Choose exercises requiring only available equipment.",
    "limitation_conflict": "Exclude exercises whose movement flags conflict with confirmed limitations.",
    "experience_mismatch": "Choose only beginner exercises for a beginner.",
    "repetitions_invalid": "Use only 6-20 reps, 6-20 / side, or 20-60 sec.",
    "focus_coverage": "Every target muscle group must be covered by an exercise on that day.",
    "duration_max": "Reduce volume so each day's estimated time stays within the maximum time budget.",
    "goal_coverage": "Cover cardio for conditioning; otherwise cover chest, back and legs across the routine.",
    "volume_exceeded": (
    "Reduce training volume to match experience. "
    "Beginner: max 3 sets per exercise and 14 per session. "
    "Some experience: max 3 sets per exercise and 18 per session. "
    "Experienced: max 4 sets per exercise and 22 per session. "
    "Preserve balanced muscle coverage."
    ),
    "regeneration_availability": "Keep routine days within the regeneration maximum.",
    "regeneration_fresh": "Preserve previous day targets and order while changing the exercise selection.",
    "regeneration_split": "Change the muscle grouping, not merely the ordering of days.",
}
SCHEMA_FEEDBACK = {
    "plan_name": "plan_name must be a string between 3 and 100 characters.",
    "days": "Use 1-5 days as a list of routine days.",
    "title": "Each day title must be a string between 3 and 100 characters.",
    "target_muscle_groups": "Use 1-5 distinct target_muscle_groups from the allowed list.",
    "exercises": "Use 1-10 exercises per day.",
    "exercise_id": "Each exercise_id must be a provided catalog ID.",
    "sets": "sets must be an integer from 1 to 4.",
    "repetitions": "repetitions must be 6-20, 6-20 / side, or 20-60 sec.",
    "rest_seconds": "rest_seconds must be an integer from 30 to 120.",
}
DAY_OBJECT_RULE = (
    "Each item in days must be an object with title (string), target_muscle_groups "
    "(array of strings), and exercises (array of exercise objects); not a string or array."
)
UNSUITABLE_MESSAGE = "Workout generation unavailable or returned an unsuitable routine"
EXHAUSTED_MESSAGE = "Unable to generate a suitable workout routine after two attempts"


def strict_object(properties: dict) -> dict:
    return {
        "type": "object", "properties": properties,
        "required": list(properties), "additionalProperties": False,
    }


# Only structural types in the provider schema; Pydantic and Python retain all
# bounds, suitability and safety checks, including those not expressible here.
WORKOUT_RESPONSE_FORMAT = {
    "type": "json_schema",
    "json_schema": {
        "name": "workout_routine",
        "strict": True,
        "schema": strict_object({
            "plan_name": {"type": "string"},
            "days": {"type": "array", "items": strict_object({
                "title": {"type": "string"},
                "target_muscle_groups": {"type": "array", "items": {"type": "string"}},
                "exercises": {"type": "array", "items": strict_object({
                    "exercise_id": {"type": "string"},
                    "sets": {"type": "integer"},
                    "repetitions": {"type": "string"},
                    "rest_seconds": {"type": "integer"},
                })},
            })},
        }),
    },
}


def correction_for(exc: "UnsafeWorkout") -> str | None:
    """Only reviewed guidance, never model text, IDs or validation inputs."""
    if isinstance(exc.__cause__, ValidationError):
        errors = exc.__cause__.errors(include_url=False)
        for error in errors:
            path = error["loc"]
            if error["type"] == "model_type" and len(path) == 2 and path[0] == "days" and isinstance(path[1], int):
                return DAY_OBJECT_RULE
            field = path[-1] if path and isinstance(path[-1], str) else None
            if field in SCHEMA_FEEDBACK:
                return SCHEMA_FEEDBACK[field]
        return "Return valid JSON matching the required fields, types and numeric bounds."
    return CORRECTION_FEEDBACK.get(REJECTION_CODES.get(str(exc), "other"))


def safe_token_count(value: object) -> int | str:
    return value if type(value) is int and 0 <= value <= 1_000_000 else "unknown"


def queue_correction(messages: list[dict], request_number: int, feedback: str) -> None:
    if request_number == 2:
        raise UnsafeWorkout(EXHAUSTED_MESSAGE) from None
    messages.append({
        "role": "user",
        "content": feedback + " Generate a fresh routine from the original context.",
    })


class UnsafeWorkout(ValueError):
    pass


class WorkoutUnavailable(RuntimeError):
    pass


class Prescription(BaseModel):
    model_config = ConfigDict(extra="forbid")
    exercise_id: str
    sets: int = Field(ge=1, le=4)
    repetitions: str = Field(min_length=1, max_length=30)
    rest_seconds: int = Field(ge=30, le=120)


class RoutineDay(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=3, max_length=100)
    target_muscle_groups: list[str] = Field(min_length=1, max_length=5)
    exercises: list[Prescription] = Field(min_length=1, max_length=10)


class Routine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan_name: str = Field(min_length=3, max_length=100)
    days: list[RoutineDay] = Field(min_length=1, max_length=5)


def available_equipment(saved: dict) -> set[str]:
    mode = saved.get("equipment")
    if mode == "full-gym":
        return FULL_GYM_BASE | (set(saved.get("equipmentMajor") or []) & (EQUIPMENT_CODES - FULL_GYM_BASE))
    if mode == "dumbbells-mat":
        return {"mat", "dumbbells"}
    if mode == "bodyweight":
        return set()
    if mode in ("limited", "custom"):
        # Never infer arbitrary equipment from a free-text description.
        items = set()
        items.update(set(saved.get("equipmentMajor") or []) & EQUIPMENT_CODES)
        return items
    raise UnsafeWorkout("Unsupported saved equipment")


def exercise_seconds(entry: dict) -> int:
    reps = entry["repetitions"].strip()
    if re.fullmatch(r"(?:[6-9]|1[0-9]|20)(?: / side)?", reps):
        work = int(reps.split()[0]) * 3
        if "/ side" in reps:
            work *= 2
    elif re.fullmatch(r"(?:[2-5][0-9]|60) sec", reps):
        work = int(reps.split()[0])
    else:
        raise UnsafeWorkout("Unsupported repetitions")
    return 45 + entry["sets"] * work + (entry["sets"] - 1) * entry["rest_seconds"]


def estimated_minutes(entries: list[dict]) -> int:
    """Same warm-up, transitions, work and between-set rests for saved or new days."""
    return (8 * 60 + sum(exercise_seconds(entry) for entry in entries) + 59) // 60


def optimize_duration(routine: dict, assessment: dict, catalog: list[dict]) -> dict:
    """Optionally add bounded sets to validated days; never force a duration target."""
    experience = assessment["experience_level"]
    goal = assessment["fitness_goal"]
    per_exercise, daily_limit = VOLUME_LIMITS[experience]
    additions = {
        "lean-bulk": {"beginner": 2, "some": 3, "experienced": 4},
        "maintenance": {"beginner": 1, "some": 2, "experienced": 2},
        "cutting": {"beginner": 1, "some": 2, "experienced": 2},
        "conditioning": {"beginner": 0, "some": 0, "experienced": 0},
    }[goal][experience]
    limit = assessment["preferred_duration"]
    lower = (4 * limit + 4) // 5
    by_id = {row["exercise_id"]: row for row in catalog}
    changed = []
    for day in routine["days"]:
        entries = [entry.copy() for entry in day["exercises"]]

        for entry in entries:
            recommended = by_id[entry["exercise_id"]]["recommended_rest_seconds"]

            if entry["rest_seconds"] < recommended:
                candidate = {**entry, "rest_seconds": recommended}
                seconds = (
                    480 + sum(exercise_seconds(e) for e in entries)
                    - exercise_seconds(entry)
                    + exercise_seconds(candidate)
                )

                if seconds <= limit * 60:
                    entry["rest_seconds"] = recommended

        day = {**day, "exercises": entries}
        total_sets = sum(entry["sets"] for entry in entries)
        available = min(additions, daily_limit - total_sets)
        if (available <= 0 or estimated_minutes(entries) >= lower
                or total_sets > daily_limit):
            changed.append(day)
            continue
        eligible = [index for index, entry in enumerate(entries)
                    if entry["sets"] < per_exercise and entry["exercise_id"] in by_id]
        targets = set(day["target_muscle_groups"])
        load = {group: sum(entry["sets"] for entry in entries
                           if group in by_id[entry["exercise_id"]]["muscle_groups"])
                for group in targets}
        base_seconds = 480 + sum(exercise_seconds(entry) for entry in entries)
        choices = []
        for size in range(1, min(available, len(eligible)) + 1):
            for indices in combinations(eligible, size):
                seconds = base_seconds + sum(
                    exercise_seconds({**entries[index], "sets": entries[index]["sets"] + 1})
                    - exercise_seconds(entries[index]) for index in indices
                )
                if (seconds + 59) // 60 < lower or seconds > limit * 60:
                    continue
                focus = sum(
                    1 / (1 + load[group])
                    for index in indices
                    for group in targets & set(by_id[entries[index]["exercise_id"]]["muscle_groups"])
                )
                choices.append((size, -focus, seconds, indices))
            if choices:
                break
        if not choices:
            changed.append(day)
            continue
        indices = set(min(choices)[3])
        changed.append({**day, "exercises": [
            {**entry, "sets": entry["sets"] + (index in indices)}
            for index, entry in enumerate(entries)
        ]})
    if all(before is after for before, after in zip(routine["days"], changed)):
        return routine
    candidate = {
        "plan_name": routine["plan_name"],
        "days": [{
            "title": day["title"], "target_muscle_groups": day["target_muscle_groups"],
            "exercises": [
                {field: entry[field] for field in
                 ("exercise_id", "sets", "repetitions", "rest_seconds")}
                for entry in day["exercises"]
            ],
        } for day in changed],
    }
    try:
        return validate_routine(candidate, assessment, catalog)
    except UnsafeWorkout:
        return routine


def validate_routine(
    raw: dict, assessment: dict, catalog: list[dict], diagnostic_id: str | None = None,
) -> dict:
    try:
        routine = Routine.model_validate(raw)

        per_exercise, daily_limit = VOLUME_LIMITS[assessment["experience_level"]]

        limitations = assessment["physical_limitations"]
        if limitations is None or not isinstance(limitations, list) or set(limitations) - LIMITATIONS:
            raise UnsafeWorkout("Confirm physical limitations before generating a workout")
        if len(routine.days) > min(5, len(assessment["available_days"])):
            raise UnsafeWorkout("Routine exceeds available days")
        equipment = available_equipment(assessment["available_equipment"])
        by_id = {row["exercise_id"]: row for row in catalog}
        if len(by_id) != len(catalog):
            raise UnsafeWorkout("Duplicate catalog entries")
        output = {"plan_name": routine.plan_name.strip(), "days": []}
        routine_coverage = set()
        for index, day in enumerate(routine.days, 1):
            if sum(entry.sets for entry in day.exercises) > daily_limit:
                raise UnsafeWorkout("Routine exceeds daily set limit")

            targets = set(day.target_muscle_groups)
            if len(targets) != len(day.target_muscle_groups) or not targets <= MUSCLES:
                raise UnsafeWorkout("Invalid muscle-group focus")
            seen, covered = set(), set()
            seconds = 8 * 60  # Warm-up and cool-down; never silently omit them.
            exercises = []
            for position, entry in enumerate(day.exercises, 1):
                if entry.sets > per_exercise:
                    raise UnsafeWorkout("Exercise exceeds set limit")
                if entry.exercise_id in seen or entry.exercise_id not in by_id:
                    raise UnsafeWorkout("Unknown or repeated exercise")
                seen.add(entry.exercise_id)
                exercise = by_id[entry.exercise_id]
                groups = set(exercise["muscle_groups"])
                if not groups or not groups <= MUSCLES:
                    raise UnsafeWorkout("Incomplete catalog muscle metadata")
                if not set(exercise["required_equipment"]) <= equipment:
                    raise UnsafeWorkout("Exercise needs unavailable equipment")
                if set(exercise["movement_flags"]) & set(limitations):
                    raise UnsafeWorkout("Exercise conflicts with reported limitations")
                if not eligible_difficulty(assessment["experience_level"], exercise["difficulty_level"]):
                    raise UnsafeWorkout("Exercise exceeds saved experience")
                reps = entry.repetitions.strip()
                seconds += exercise_seconds({
                    "repetitions": reps, "sets": entry.sets, "rest_seconds": entry.rest_seconds,
                })
                covered.update(groups)
                exercises.append({
                    "exercise_id": entry.exercise_id, "exercise_order": position,
                    "sets": entry.sets, "repetitions": reps, "rest_seconds": entry.rest_seconds,
                })
            if not targets <= covered:
                raise UnsafeWorkout("Routine misses its target muscle groups")
            routine_coverage.update(covered)
            duration = assessment["preferred_duration"]
            if seconds > duration * 60:
                raise UnsafeWorkout("Routine exceeds available session duration")
            output["days"].append({
                "day_order": index, "title": day.title.strip(),
                "target_muscle_groups": day.target_muscle_groups,
                "target_minutes": duration, "estimated_minutes": (seconds + 59) // 60,
                "exercises": exercises,
            })
        goal = assessment["fitness_goal"]
        required = required_coverage(goal)
        if goal not in {"conditioning", "maintenance", "cutting", "lean-bulk"} or not required <= routine_coverage:
            raise UnsafeWorkout("Routine does not cover the saved fitness goal")
        return output
    except ValidationError as exc:
        if diagnostic_id:
            for error in exc.errors(include_url=False):
                path = ".".join(
                    "*" if isinstance(part, int) else part if part in SCHEMA_FIELDS else "other"
                    for part in error["loc"]
                ) or "root"
                kind = error["type"] if error["type"] in SCHEMA_TYPES else "other"
                logger.warning("Workout diagnostic attempt=%s stage=validation_schema path=%s type=%s",
                               diagnostic_id, path, kind)
        raise UnsafeWorkout("Invalid routine or saved assessment") from exc
    except (KeyError, TypeError, ValueError) as exc:
        if isinstance(exc, UnsafeWorkout):
            raise
        raise UnsafeWorkout("Invalid routine or saved assessment") from exc


def validate_regeneration(mode, previous, candidate, maximum_days):
    if len(candidate) > maximum_days:
        raise UnsafeWorkout("The routine does not fit your saved availability.")
    previous_split = [sorted(day["targetMuscleGroups"]) for day in previous]
    new_split = [sorted(day["target_muscle_groups"]) for day in candidate]
    if mode == "fresh":
        previous_exercises = {item["exerciseId"] for day in previous for item in day["exercises"]}
        new_exercises = {item["exercise_id"] for day in candidate for item in day["exercises"]}
        if previous_split != new_split or previous_exercises == new_exercises:
            raise UnsafeWorkout("Couldn’t find different exercises for your current split.")
    elif mode == "split" and sorted(previous_split) == sorted(new_split):
        raise UnsafeWorkout("Couldn’t find a different split that fits your assessment.")


def regeneration_constraints(assessment, regeneration):
    per_exercise, per_session = VOLUME_LIMITS[assessment["experience_level"]]
    return {
        "allowed_muscle_groups": sorted(MUSCLES),
        "required_weekly_coverage": sorted(required_coverage(assessment["fitness_goal"])),
        "daily_coverage_rule": "Every declared target must occur in the union of that day's selected catalog muscle_groups.",
        "max_sets_per_exercise": per_exercise,
        "max_sets_per_session": per_session,
        "max_minutes_per_session": assessment["preferred_duration"],
        "max_days": min(5, len(assessment["available_days"]), regeneration["maximum_days"]),
        "mode": regeneration["mode"],
        "mode_rule": {
            "fresh": "Preserve each previous day's targets and order, and change the exercise selection.",
            "split": "Change the grouping of muscles, not merely day order.",
            "refresh": "Rebuild from the saved assessment within the current availability.",
        }[regeneration["mode"]],
    }


def generate(
    assessment: dict, catalog: list[dict], key: str | None, http: httpx.Client,
    diagnostic_id: str | None = None, *, regeneration: dict | None = None,
) -> dict:
    attempt = diagnostic_id or uuid4().hex
    if not key:
        logger.warning("Workout diagnostic attempt=%s stage=configuration reason=missing_groq_key", attempt)
        raise WorkoutUnavailable("Workout generation is not configured")
    alias_to_id = {
        f"E{index}": row["exercise_id"]
        for index, row in enumerate(catalog, 1)
    }
    context = {
        "goal": assessment["fitness_goal"], "experience": assessment["experience_level"],
        "days_available": len(assessment["available_days"]), "duration": assessment["preferred_duration"],
        "limitations": assessment["physical_limitations"],
       "catalog_columns": [
    "exercise_id", "exercise_name",
    "muscle_groups", "difficulty_level"
],
 "catalog": [
            [
                f"E{index}",
                row["exercise_name"],
                row["muscle_groups"],
                row["difficulty_level"]
            ]
            for index, row in enumerate(catalog, 1)
        ],
        "equipment_available": sorted(available_equipment(assessment["available_equipment"])),
    }
    if regeneration:
        id_to_alias = {value: alias for alias, value in alias_to_id.items()}
        mode = regeneration["mode"]
        context["regeneration"] = {
            "requested_change": {
                "fresh": "Keep each day's target muscle groups and order. Use different exercises.",
                "split": "Use a different grouping of muscle groups, not merely a different day order.",
                "refresh": "Create a routine from the saved assessment using the current availability.",
            }[mode],
            "maximum_days": regeneration["maximum_days"],
            "constraints": regeneration_constraints(assessment, regeneration),
        }
        if mode != "refresh":
            context["regeneration"]["previous_days"] = [
                {"target_muscle_groups": day["targetMuscleGroups"],
                 "exercise_ids": [id_to_alias[entry["exerciseId"]] for entry in day["exercises"]
                                  if entry["exerciseId"] in id_to_alias]}
                for day in regeneration["previous_days"]
            ]
    messages = [
    {
        "role": "system",
        "content": (
            "Create a safe, personalized workout routine. "
            "Return exactly one JSON object, never a root array. "
            'Required structure: {"plan_name":"Full Body Plan",'
            '"days":[{"title":"Full Body",'
            '"target_muscle_groups":["chest"],'
            '"exercises":[{"exercise_id":"ID","sets":3,'
            '"repetitions":"10","rest_seconds":60}]}]}. '

            "Catalog rows follow catalog_columns. "
            "Use actual catalog IDs only. "
            "The catalog is prefiltered for equipment, "
            "experience and movement restrictions. "

            "Rules:\n"
            "- Names and titles: 3-100 characters.\n"
            "- 1-5 days, within available days.\n"
            "- 1-10 distinct exercises per day.\n"
            "- 1-5 distinct target muscle groups per day.\n"
            "- Every target must be covered by selected exercises.\n"
            "- Beginner: max 3 sets per exercise, 14 per session.\n"
            "- Some experience: max 3 sets per exercise, 18 per session.\n"
            "- Experienced: max 4 sets per exercise, 22 per session.\n"
            "- Rest: 30-120 seconds between sets.\n"
            "- Choose appropriate volume based on experience and goal.\n"
            "- Treat muscle-group and set limits as mandatory constraints.\n"
            "- Count total sets across all exercises before returning each day.\n"
            "- For some experience, 6 exercises with 3 sets already reach the 18-set limit.\n"
            "- Never exceed 5 target muscle groups, even for full-body routines.\n"
            "- Reduce exercise count or sets rather than exceeding limits.\n"
            "- Duration targets never override safety constraints.\n"
            "- Use longer rest for demanding compound exercises.\n"
            "- Use appropriate repetitions for strength and isolation exercises.\n"
            "- Use timed prescriptions for suitable cardio and static exercises.\n"
            "- Prioritize proper technique over training volume.\n"
            '- Repetitions: "6" to "20", "6 / side" to '
            '"20 / side", or "20 sec" to "60 sec".\n'
            "- Conditioning must cover cardio; other goals "
            "must cover chest, back and legs across the routine.\n"
            "- Balance muscle groups across the weekly routine.\n"
            "- Prefer full-body routines for beginners.\n"
            "- Choose full-body or split routines based on experience and available days.\n"
             "- Avoid excessive training of the same muscles on consecutive days.\n"
             "- Allow adequate muscle recovery between demanding sessions.\n"
            "- Balance pushing, pulling and lower-body movements.\n"

            "Duration calculation: 480 seconds warm-up/cool-down "
            "+ 45 seconds per exercise "
            "+ sets multiplied by work seconds "
            "+ rest between sets only. "
            "Work is 3 seconds per rep, doubled for per-side "
            "reps, or the specified timed seconds. "

            "Aim for 80-100% of preferred duration. "
            "For 30-minute sessions, consider 3-5 exercises. "
            "For 45-minute sessions, consider 5-6 exercises. "
            "For 60-minute sessions, consider 6-8 exercises. "
            "For 75-minute sessions, consider 7-10 exercises. "
            "Adjust exercise count based on experience, goal and recovery. "
            "Do not add unnecessary volume just to fill time. "
            "Never exceed it. Prioritize safety and appropriate "
            "volume over duration. Shorter safe routines are acceptable. "
            "No extra fields, dates, medical advice or invented exercises."
        )
    },
    {
        "role": "user",
        "content": json.dumps(context, separators=(",", ":"))
    },
]
    if regeneration:
        constraints = context["regeneration"]["constraints"]
        reminder = (
            "All coverage, volume, duration and regeneration mode constraints apply simultaneously. "
            "Use substitutions or reduce sets instead of simply adding exercises to repair coverage. "
            "Do not remove required targets to repair coverage. Duration filling and general split preferences "
            "must not override the mode or safety constraints. Required constraints: "
            + json.dumps(constraints, sort_keys=True)
        )
        messages[0]["content"] += " " + reminder

    def correct(request_number, feedback):
        if regeneration:
            feedback += " " + reminder
        queue_correction(messages, request_number, feedback)

    for request_number in (1, 2):
        response = None
        body = None
        started = perf_counter()
        try:
            response = http.post(
                GROQ_URL, headers={"Authorization": f"Bearer {key}"},
                json={"model": "openai/gpt-oss-20b", "temperature": 0,
                      "max_completion_tokens": 3000, "reasoning_effort": "low",
                      "response_format": WORKOUT_RESPONSE_FORMAT, "messages": messages},
                timeout=12,
            )
            response.raise_for_status()
            logger.info("Workout diagnostic attempt=%s request=%d stage=groq_http status=%s",
                        attempt, request_number, response.status_code)
            try:
                body = response.json()
            except ValueError:
                logger.warning("Workout diagnostic attempt=%s request=%d stage=response_json status=%s",
                               attempt, request_number, response.status_code)
                feedback = "Return a complete response containing valid JSON."
                raise UnsafeWorkout(UNSUITABLE_MESSAGE) from None
        except httpx.HTTPError as exc:
            if isinstance(exc, httpx.HTTPStatusError):
                if exc.response.status_code == 400:
                    try:
                        error_code = exc.response.json().get("error", {}).get("code")
                    except (ValueError, AttributeError):
                        error_code = None

                    if error_code == "json_validate_failed":
                        logger.warning(
                            "Workout diagnostic attempt=%s request=%d stage=groq_schema",
                            attempt, request_number
                        )

                        correct(
                            request_number,
                            "Return exactly one JSON object with plan_name and days. "
                            "Never return a root array."
                        )
                        continue

                logger.warning(
                    "Workout diagnostic attempt=%s request=%d stage=groq_http status=%s",
                    attempt, request_number, exc.response.status_code
                )
            else:
                reason = "timeout" if isinstance(exc, httpx.TimeoutException) else "transport"
                logger.warning(
                    "Workout diagnostic attempt=%s request=%d stage=groq_transport reason=%s",
                    attempt, request_number, reason
                )

            raise WorkoutUnavailable("Workout generation service is unavailable") from exc
        except UnsafeWorkout:
            correct(request_number, feedback)
            continue
        finally:
            usage = body.get("usage") if isinstance(body, dict) else None
            usage = usage if isinstance(usage, dict) else {}
            elapsed_ms = max(0, min(120_000, int((perf_counter() - started) * 1000)))
            logger.info(
                "Workout diagnostic attempt=%s request=%d stage=groq_metrics latency_ms=%d "
                "prompt_tokens=%s completion_tokens=%s total_tokens=%s",
                attempt, request_number, elapsed_ms, *(
                    safe_token_count(usage.get(field))
                    for field in ("prompt_tokens", "completion_tokens", "total_tokens")
                ),
            )
        try:
            choice = body["choices"][0]
            content = choice["message"]["content"]
            finish = choice.get("finish_reason")
        except (KeyError, IndexError, TypeError, AttributeError):
            logger.warning("Workout diagnostic attempt=%s request=%d stage=response_shape status=%s",
                           attempt, request_number, response.status_code)
            feedback = "Return a complete response with a JSON object in choices[0].message.content."
            correct(request_number, feedback)
            continue
        safe_finish = finish if finish in ("stop", "length", "content_filter", "tool_calls") else "other"
        logger.info("Workout diagnostic attempt=%s request=%d stage=groq_choice status=%s finish=%s",
                    attempt, request_number, response.status_code, safe_finish)
        if finish == "length":
            logger.warning("Workout diagnostic attempt=%s request=%d stage=completion status=%s reason=incomplete_response",
                           attempt, request_number, response.status_code)
            feedback = "The previous completion was incomplete; return a complete, concise JSON routine."
            correct(request_number, feedback)
            continue
        if finish != "stop":
            logger.warning("Workout diagnostic attempt=%s request=%d stage=completion status=%s reason=unsafe_finish",
                           attempt, request_number, response.status_code)
            raise UnsafeWorkout(UNSUITABLE_MESSAGE)
        try:
            raw = json.loads(content)
        except (ValueError, TypeError):
            logger.warning("Workout diagnostic attempt=%s request=%d stage=content_json status=%s finish=%s",
                           attempt, request_number, response.status_code, safe_finish)
            feedback = "Return a complete routine as valid JSON."
            correct(request_number, feedback)
            continue
        try:
            if isinstance(raw, dict) and isinstance(raw.get("days"), list):
                for day in raw["days"]:
                    if not isinstance(day, dict):
                        continue

                    entries = day.get("exercises")

                    if not isinstance(entries, list):
                        continue

                    for entry in entries:
                        if isinstance(entry, dict):
                            alias = entry.get("exercise_id")

                            if isinstance(alias, str):
                                entry["exercise_id"] = alias_to_id.get(
                                    alias, alias
                                )

            result = validate_routine(raw, assessment, catalog, attempt)
            if regeneration:
                result = optimize_duration(result, assessment, catalog)
                validate_regeneration(regeneration["mode"], regeneration["previous_days"],
                                      result["days"], constraints["max_days"])
        except UnsafeWorkout as exc:
            reason = REJECTION_CODES.get(str(exc), "other")
            logger.warning("Workout diagnostic attempt=%s request=%d stage=validation_rule status=%s finish=%s reason=%s",
                           attempt, request_number, response.status_code, safe_finish, reason)
            feedback = correction_for(exc)
            if not feedback:
                raise
            correct(request_number, feedback)
            continue
        logger.info("Workout diagnostic attempt=%s request=%d stage=validated status=%s",
                    attempt, request_number, response.status_code)
        return result if regeneration else optimize_duration(result, assessment, catalog)

