"""Owned, undated workout routines; scheduling is deliberately out of scope."""

from collections.abc import Iterator
import logging
from datetime import datetime, timezone
from math import ceil
from typing import Annotated, Literal
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from .assessment import owned_rows, require_revision, stale_assessment, upstream_error
from .plan_generation import (
    abandon_generation, activate_generation, active_generation,
    ensure_draft, generation_failure, get_trusted_generation, read_status,
    readable_generation, saved_plan,
)
from .profile import current_profile, get_rest, get_settings
from .supabase_client import SupabaseREST, TrustedGeneration
from .workout_generation import (
    UnsafeWorkout, WorkoutUnavailable, available_equipment, eligible_difficulty,
    estimated_minutes, generate, validate_regeneration,
)

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)


class WorkoutRegeneration(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["fresh", "split", "refresh"]
    requestId: UUID
    expectedAssessmentRevision: Annotated[int, Field(strict=True, ge=1)]
    expectedWorkoutPlanId: UUID


def get_workout_groq() -> Iterator[tuple[str | None, httpx.Client]]:
    with httpx.Client() as client:
        yield get_settings().groq_api_key, client


def read_saved(rest: SupabaseREST, token: str, plan: dict) -> dict:
    days = rest.get("routine_day", token, {
        "select": "*", "workout_plan_id": f"eq.{plan['workout_plan_id']}", "order": "day_order.asc",
    })
    if not days or any(d.get("workout_plan_id") != plan["workout_plan_id"] for d in days):
        raise HTTPException(503, detail="Workout routine incomplete")
    day_ids = {d["routine_day_id"] for d in days}
    entries = rest.get("routine_exercise", token, {
        "select": "*", "routine_day_id": f"in.({','.join(day_ids)})",
        "order": "exercise_order.asc",
    })
    if any(e.get("routine_day_id") not in day_ids for e in entries) or not entries:
        raise HTTPException(503, detail="Workout routine incomplete")
    exercise_ids = {e["exercise_id"] for e in entries}
    catalog = rest.get("exercise", token, {
        "select": "exercise_id,exercise_name,description,equipment,instructions,safety_tips",
        "exercise_id": f"in.({','.join(exercise_ids)})",
    })
    lookup = {e["exercise_id"]: e for e in catalog}
    if len(lookup) != len(exercise_ids):
        raise HTTPException(503, detail="Workout catalog incomplete")
    result = {
        "id": plan["workout_plan_id"], "name": plan["plan_name"],
        "goal": plan["fitness_goal"], "experience": plan["experience_level"],
        "days": [],
    }
    for d in days:
        group = [e for e in entries if e["routine_day_id"] == d["routine_day_id"]]
        if not group:
            raise HTTPException(503, detail="Workout routine incomplete")
        result["days"].append({
            "id": d["routine_day_id"], "tab": f"Day {d['day_order']}",
            "title": d["title"], "focus": ", ".join(d["target_muscle_groups"]),
            "minutes": d["target_minutes"], "estimatedMinutes": estimated_minutes(group),
            "targetMuscleGroups": d["target_muscle_groups"],
            "exercises": [{
                "exerciseId": e["exercise_id"],
                "name": lookup[e["exercise_id"]]["exercise_name"],
                "cue": lookup[e["exercise_id"]].get("instructions") or "",
                "safetyTips": lookup[e["exercise_id"]].get("safety_tips") or "",
                "equipment": lookup[e["exercise_id"]].get("equipment") or "Bodyweight",
                "sets": e["sets"], "reps": e["repetitions"], "restSec": e["rest_seconds"],
            } for e in sorted(group, key=lambda item: item["exercise_order"])],
        })
    return result


def response(plan: dict, generation: dict | None) -> dict:
    return {"plan": plan, "status": generation["state"] if generation else None}


def workout_catalog(rest, token, assessment):
    all_rows = rest.get("exercise", token, {"select": "*"})
    reviewed = [
        row for row in all_rows
        if row.get("muscle_groups") and row.get("difficulty_level")
        and isinstance(row.get("required_equipment"), list)
        and isinstance(row.get("movement_flags"), list)
        and row.get("exercise_type") in {"compound", "isolation", "cardio", "stability", "mobility"}
        and type(row.get("recommended_rest_seconds")) is int
        and 30 <= row["recommended_rest_seconds"] <= 120
    ]
    equipment = available_equipment(assessment["available_equipment"])
    equipped = [row for row in reviewed if set(row["required_equipment"]) <= equipment]
    restrictions = set(assessment["physical_limitations"])
    compatible = [row for row in equipped if not set(row["movement_flags"]) & restrictions]
    eligible = [row for row in compatible if eligible_difficulty(assessment["experience_level"], row["difficulty_level"])]
    return eligible, (
        len(all_rows) - len(eligible), len(all_rows) - len(reviewed),
        len(reviewed) - len(equipped), len(equipped) - len(compatible), len(compatible) - len(eligible),
    )


@router.get("/workout-plan")
def read_workout(
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    assessment_revision: Annotated[int | None, Query(alias="assessmentRevision", ge=1)] = None,
) -> dict:
    token, user_id, _ = account
    try:
        rows = owned_rows(rest, token, user_id)
        require_revision(rows[0] if rows else None, assessment_revision)
        if not rows:
            return {"plan": None, "status": None}
        assessment = rows[0]
        generation = readable_generation(rest, token, assessment)
        plan = saved_plan(rest, token, "workout_plan", "workout_plan_id",
                          generation, assessment["assessment_id"])
        status = read_status(rest, token, assessment["assessment_id"], generation)
        return {"plan": read_saved(rest, token, plan) if plan else None, "status": status}
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.post("/workout-plan")
def generate_workout(
    submission: dict | None = Body(default=None),
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    trusted: TrustedGeneration = Depends(get_trusted_generation),
    groq: tuple[str | None, httpx.Client] = Depends(get_workout_groq),
    assessment_revision: Annotated[int | None, Query(alias="assessmentRevision", ge=1)] = None,
) -> dict:
    if submission is not None:
        raise HTTPException(422, detail="Workout plans use only the saved assessment")
    token, user_id, _ = account
    attempt = None
    eligible_count = excluded_count = metadata_excluded = equipment_excluded = 0
    limitation_excluded = experience_excluded = 0
    try:
        rows = owned_rows(rest, token, user_id)
        require_revision(rows[0] if rows else None, assessment_revision)
        if not rows:
            raise HTTPException(409, detail="Save your assessment first")
        assessment = rows[0]
        active = active_generation(rest, token, assessment)
        if active:
            plan = saved_plan(rest, token, "workout_plan", "workout_plan_id",
                              active, assessment["assessment_id"])
            if not plan:
                raise HTTPException(503, detail="Workout plan is unavailable")
            return response(read_saved(rest, token, plan), active)
        if assessment.get("physical_limitations") is None:
            raise HTTPException(409, detail={
                "code": "MOVEMENT_RESTRICTIONS_REQUIRED",
                "message": "Confirm your movement restrictions on the Workout Plan page.",
            })
        if assessment.get("age", 0) < 18:
            raise HTTPException(422, detail="Personalized workouts are currently available to adults only")
        generation = ensure_draft(rest, token, user_id, assessment, trusted)
        plan = saved_plan(rest, token, "workout_plan", "workout_plan_id",
                          generation, assessment["assessment_id"])
        if plan:
            if generation.get("nutrition_id"):
                active = activate_generation(user_id, generation["generation_id"], trusted)
                if active:
                    generation = active
            return response(read_saved(rest, token, plan), generation)

        attempt = uuid4().hex
        catalog, exclusions = workout_catalog(rest, token, assessment)
        excluded_count, metadata_excluded, equipment_excluded, limitation_excluded, experience_excluded = exclusions
        eligible_count = len(catalog)
        logger.info(
            "Workout diagnostic attempt=%s stage=catalog eligible=%d excluded=%d "
            "metadata_excluded=%d equipment_excluded=%d limitation_excluded=%d experience_excluded=%d",
            attempt, eligible_count, excluded_count, metadata_excluded, equipment_excluded,
            limitation_excluded, experience_excluded,
        )
        if not catalog:
            raise HTTPException(503, detail="Workout catalog is not available")
        routine = generate(assessment, catalog, *groq, attempt)
        try:
            saved = trusted.save_workout({
                "p_user_id": user_id, "p_generation_id": generation["generation_id"],
                "p_plan_name": routine["plan_name"], "p_days": routine["days"],
            })
        except httpx.HTTPStatusError as exc:
            # A concurrent request may have saved this draft first.
            try:
                recovered = readable_generation(rest, token, assessment)
                plan = saved_plan(rest, token, "workout_plan", "workout_plan_id",
                                  recovered, assessment["assessment_id"])
            except httpx.HTTPError:
                plan = None
            if plan:
                generation = recovered
                if generation.get("nutrition_id"):
                    active = activate_generation(user_id, generation["generation_id"], trusted)
                    if active:
                        generation = active
                return response(read_saved(rest, token, plan), generation)
            try:
                body = exc.response.json()
                code = body.get("code") if isinstance(body, dict) else None
            except ValueError:
                code = None
            if code == "PT422":
                abandon_generation(user_id, generation["generation_id"], trusted)
            raise generation_failure(exc) from None
        if saved.get("assessment_id") != assessment["assessment_id"]:
            raise HTTPException(503, detail="Workout save returned unexpected assessment")
        generation = readable_generation(rest, token, assessment)
        if not generation:
            raise stale_assessment()
        if generation and generation.get("nutrition_id"):
            active = activate_generation(user_id, generation["generation_id"], trusted)
            if active:
                generation = active
        plan = saved_plan(rest, token, "workout_plan", "workout_plan_id",
                          generation, assessment["assessment_id"])
        if not plan:
            raise HTTPException(503, detail="Workout routine unavailable after save")
        return response(read_saved(rest, token, plan), generation)
    except WorkoutUnavailable:
        raise HTTPException(503, detail="Workout generation service unavailable") from None
    except UnsafeWorkout as exc:
        if attempt:
            logger.warning(
                "Workout diagnostic attempt=%s stage=catalog eligible=%d excluded=%d "
                "metadata_excluded=%d equipment_excluded=%d limitation_excluded=%d experience_excluded=%d",
                attempt, eligible_count, excluded_count, metadata_excluded, equipment_excluded,
                limitation_excluded, experience_excluded,
            )
        raise HTTPException(422, detail=str(exc)) from None
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


def regeneration_block(result):
    state, availability = result["state"], result["availability"]
    status, code, message, until = {
        "daily_limit": (429, "REGEN_DAILY_LIMIT", "Today’s regeneration is already used.", "resetsAt"),
        "cooldown": (429, "REGEN_COOLDOWN", "Please wait before trying again.", "retryAt"),
        "in_progress": (409, "REGEN_IN_PROGRESS", "A regeneration is still running.", None),
        "busy": (409, "REGEN_OTHER_IN_PROGRESS", "A regeneration is still running.", None),
        "stale": (409, "STALE_ASSESSMENT", "Your workout or assessment changed. Reload to continue.", None),
        "failed": (409, "REGEN_ATTEMPT_ENDED", "This attempt ended without a replacement.", None),
    }[state]
    headers = {"Cache-Control": "no-store"}
    if until and availability.get(until):
        delay = datetime.fromisoformat(availability[until]) - datetime.now(timezone.utc)
        headers["Retry-After"] = str(max(1, ceil(delay.total_seconds())))
    raise HTTPException(status, detail={"code": code, "message": message, "availability": availability},
                        headers=headers)


@router.get("/workout-plan/regenerate/status")
def workout_regeneration_status(
    response: Response,
    account: tuple[str, str, dict] = Depends(current_profile),
    trusted: TrustedGeneration = Depends(get_trusted_generation),
):
    response.headers["Cache-Control"] = "no-store"
    try:
        return trusted.workout_regeneration_status(account[1])
    except httpx.HTTPStatusError as exc:
        raise generation_failure(exc) from None
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.post("/workout-plan/regenerate")
def regenerate_workout(
    submission: WorkoutRegeneration,
    response: Response,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    trusted: TrustedGeneration = Depends(get_trusted_generation),
    groq: tuple[str | None, httpx.Client] = Depends(get_workout_groq),
):
    response.headers["Cache-Control"] = "no-store"
    token, user_id, _ = account
    request_id = str(submission.requestId)
    plan_id = str(submission.expectedWorkoutPlanId)
    identity = {"p_user_id": user_id, "p_request_id": request_id}

    def fail(status, code, message):
        try:
            availability = trusted.fail_workout_regeneration(user_id, request_id)
        except httpx.HTTPError:
            availability = None  # The database lease still expires.
        return HTTPException(status, detail={"code": code, "message": message, "availability": availability},
                             headers={"Cache-Control": "no-store"})

    try:
        reservation = trusted.begin_workout_regeneration({
            **identity, "p_mode": submission.mode, "p_revision": submission.expectedAssessmentRevision,
            "p_plan_id": plan_id,
        })
    except httpx.HTTPStatusError as exc:
        raise generation_failure(exc) from None
    except httpx.HTTPError:
        raise HTTPException(503, detail={"code": "REGEN_OUTCOME_UNKNOWN",
                                         "message": "Couldn’t confirm the regeneration request."}) from None

    if reservation["state"] == "succeeded":
        return {"workoutPlanId": reservation["workoutPlanId"], "availability": reservation["availability"]}
    if reservation["state"] != "started":
        regeneration_block(reservation)

    try:
        rows = owned_rows(rest, token, user_id)
        assessment = rows[0] if rows else None
        require_revision(assessment, submission.expectedAssessmentRevision)
        active = active_generation(rest, token, assessment)
        if not active or active["workout_plan_id"] != plan_id:
            raise stale_assessment()
        plan = saved_plan(rest, token, "workout_plan", "workout_plan_id", active, assessment["assessment_id"])
        if not plan:
            raise stale_assessment()
        previous = read_saved(rest, token, plan)["days"]
        preferences = rest.get("schedule_preference", token, {
            "select": "available_days,session_minutes", "workout_plan_id": f"eq.{plan_id}", "limit": 1,
        })
        maximum_days = min(5, len(assessment["available_days"]),
                           len(preferences[0]["available_days"]) if preferences else 5)
        duration = assessment["preferred_duration"]
        if preferences:
            duration = min(duration, preferences[0]["session_minutes"])
        catalog, _ = workout_catalog(rest, token, assessment)
        if not catalog:
            raise WorkoutUnavailable("Workout catalog unavailable")
        schedule_assessment = {**assessment, "preferred_duration": duration}
        routine = generate(schedule_assessment, catalog, *groq, request_id, regeneration={
            "mode": submission.mode, "previous_days": previous, "maximum_days": maximum_days,
        })
    except UnsafeWorkout as exc:
        raise fail(422, "REGEN_NOT_SUITABLE", str(exc)) from None
    except HTTPException as exc:
        code = exc.detail.get("code") if isinstance(exc.detail, dict) else None
        raise fail(exc.status_code, code or "REGEN_FAILED", "Couldn’t build a replacement workout.") from None
    except (WorkoutUnavailable, httpx.HTTPError):
        raise fail(503, "REGEN_FAILED", "Couldn’t build a replacement workout.") from None

    try:
        return trusted.finish_workout_regeneration({
            **identity, "p_plan_name": routine["plan_name"], "p_days": routine["days"],
        })
    except httpx.HTTPStatusError as exc:
        # A gateway error does not prove the transaction was rolled back.
        try:
            detail = exc.response.json()
        except ValueError:
            detail = {}
        sqlstate = detail.get("code") if isinstance(detail, dict) else None
        database_error = isinstance(sqlstate, str) and len(sqlstate) == 5 and sqlstate.isalnum()
        if database_error or exc.response.status_code in (400, 401, 403, 404, 409, 422):
            code = "REGEN_FAILED"
            status = exc.response.status_code
            if exc.response.status_code == 409:
                message = detail.get("message") if isinstance(detail, dict) else None
                code = "STALE_ASSESSMENT" if message == "Assessment or workout plan changed" else "REGEN_ATTEMPT_ENDED"
            raise fail(status, code, "The replacement wasn’t saved. Reload to check your plan.") from None
    except httpx.HTTPError:
        pass
    raise HTTPException(503, detail={"code": "REGEN_OUTCOME_UNKNOWN",
                                     "message": "Couldn’t confirm whether the replacement was saved."})
