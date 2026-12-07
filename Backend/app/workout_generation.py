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
logger = logging.getLogger(__name__)

# Only fixed, reviewed labels may reach logs. Never log untrusted values or exceptions.
REJECTION_CODES = {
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
        return {"mat", "dumbbells", "bench", "barbell", "cable", "rack", "pullup", "bike", "treadmill"}
    if mode == "dumbbells-mat":
        return {"mat", "dumbbells"}
    if mode in ("bodyweight", "limited", "custom"):
        # Never infer arbitrary equipment from a free-text description.
        items = set()
        items.update(set(saved.get("equipmentMajor") or []) & {"dumbbells", "barbell", "bench", "cable", "rack", "pullup"})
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
    per_exercise, daily_limit = {
        "beginner": (3, 14), "some": (3, 18), "experienced": (4, 22),
    }[experience]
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
        entries = day["exercises"]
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
            targets = set(day.target_muscle_groups)
            if len(targets) != len(day.target_muscle_groups) or not targets <= MUSCLES:
                raise UnsafeWorkout("Invalid muscle-group focus")
            seen, covered = set(), set()
            seconds = 8 * 60  # Warm-up and cool-down; never silently omit them.
            exercises = []
            for position, entry in enumerate(day.exercises, 1):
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
                if assessment["experience_level"] == "beginner" and exercise["difficulty_level"] != "beginner":
                    raise UnsafeWorkout("Exercise exceeds beginner experience")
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
        required = {"cardio"} if goal == "conditioning" else {"chest", "back", "legs"}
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


def generate(
    assessment: dict, catalog: list[dict], key: str | None, http: httpx.Client,
    diagnostic_id: str | None = None,
) -> dict:
    attempt = diagnostic_id or uuid4().hex
    if not key:
        logger.warning("Workout diagnostic attempt=%s stage=configuration reason=missing_groq_key", attempt)
        raise WorkoutUnavailable("Workout generation is not configured")
    context = {
        "goal": assessment["fitness_goal"], "experience": assessment["experience_level"],
        "days_available": len(assessment["available_days"]), "duration": assessment["preferred_duration"],
        "limitations": assessment["physical_limitations"],
        "catalog": [
            {field: row[field] for field in
             ("exercise_id", "exercise_name", "muscle_groups", "difficulty_level")}
            for row in catalog
        ],
        "equipment_available": sorted(available_equipment(assessment["available_equipment"])),
    }
    messages = [
        {"role": "system", "content": (
                           'Return only a JSON object with exactly these fields, for example: '
                           '{"plan_name":"Full body plan","days":[{"title":"Full body","target_muscle_groups":'
                           '["chest"],"exercises":[{"exercise_id":"<catalog ID>","sets":2,'
                           '"repetitions":"10","rest_seconds":60}]}]}. '
                           "Use a real provided catalog ID in place of the example placeholder. "
                           "plan_name and each title must be 3-100 characters; do not add extra fields. "
                           "Each item in days must be an object with title, target_muscle_groups, "
                           "and exercises; not a string or array. "
                           "Each item in exercises must be an object with exercise_id, sets, "
                           "repetitions, and rest_seconds. "
                           "Use 1-5 days, no more than the available days; 1-10 exercises per day, all distinct. "
                           "Choose 1-5 distinct target muscle groups per day from chest, back, shoulders, arms, "
                           "legs, glutes, calves, core, cardio. Targets are the day's focus, not every muscle "
                           "trained; each target must be covered by that day's selected exercises. "
                           "Use only provided catalog IDs; no repeated exercise within a day, unavailable "
                           "equipment, exercises conflicting with limitations, or non-beginner exercises "
                           "for a beginner. The provided catalog was prefiltered for equipment, limitations "
                           "and beginner difficulty; choose only from it. Use 1-4 sets, 30-120 rest_seconds. "
                           'repetitions is a string: "10" for 6-20 reps, "10 / side" for 6-20 per side, '
                           'or "30 sec" for 20-60 sec timed work; no other suffixes. '
                           "Estimate each day as 8 minutes for warm-up and cool-down, plus 45 seconds "
                           "per exercise transition, plus work per set (3 seconds per rep, doubled for "
                           "/ side, or the stated timed seconds), plus rest only between sets. "
                           "Round up to whole minutes; aim for 80-100% of the preferred duration "
                           "for each day's estimate, while treating preferred duration as the "
                           "maximum time budget, not a required minimum. Prioritize exercise safety, "
                           "suitability, and appropriate volume over filling the time budget; "
                           "a shorter safe routine is acceptable. For conditioning cover cardio; otherwise cover "
                           "chest, back, and legs across the routine. "
                           "No dates, medical advice or invented exercises."
        )},
        {"role": "user", "content": json.dumps(context)},
    ]
    for request_number in (1, 2):
        response = None
        body = None
        started = perf_counter()
        try:
            response = http.post(
                GROQ_URL, headers={"Authorization": f"Bearer {key}"},
                json={"model": "openai/gpt-oss-20b", "temperature": 0,
                      "max_completion_tokens": 8192, "reasoning_effort": "low",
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
                logger.warning("Workout diagnostic attempt=%s request=%d stage=groq_http status=%s",
                               attempt, request_number, exc.response.status_code)
            else:
                reason = "timeout" if isinstance(exc, httpx.TimeoutException) else "transport"
                logger.warning("Workout diagnostic attempt=%s request=%d stage=groq_transport reason=%s",
                               attempt, request_number, reason)
            raise WorkoutUnavailable("Workout generation service is unavailable") from exc
        except UnsafeWorkout:
            queue_correction(messages, request_number, feedback)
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
            queue_correction(messages, request_number, feedback)
            continue
        safe_finish = finish if finish in ("stop", "length", "content_filter", "tool_calls") else "other"
        logger.info("Workout diagnostic attempt=%s request=%d stage=groq_choice status=%s finish=%s",
                    attempt, request_number, response.status_code, safe_finish)
        if finish == "length":
            logger.warning("Workout diagnostic attempt=%s request=%d stage=completion status=%s reason=incomplete_response",
                           attempt, request_number, response.status_code)
            feedback = "The previous completion was incomplete; return a complete, concise JSON routine."
            queue_correction(messages, request_number, feedback)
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
            queue_correction(messages, request_number, feedback)
            continue
        try:
            result = validate_routine(raw, assessment, catalog, attempt)
        except UnsafeWorkout as exc:
            reason = REJECTION_CODES.get(str(exc), "other")
            logger.warning("Workout diagnostic attempt=%s request=%d stage=validation_rule status=%s finish=%s reason=%s",
                           attempt, request_number, response.status_code, safe_finish, reason)
            feedback = correction_for(exc)
            if not feedback:
                raise
            queue_correction(messages, request_number, feedback)
            continue
        logger.info("Workout diagnostic attempt=%s request=%d stage=validated status=%s",
                    attempt, request_number, response.status_code)
        return optimize_duration(result, assessment, catalog)
