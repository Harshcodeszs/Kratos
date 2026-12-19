"""Owned, undated workout routines; scheduling is deliberately out of scope."""

from collections.abc import Iterator
import logging
from typing import Annotated
from uuid import uuid4

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException, Query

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
    estimated_minutes, generate,
)

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)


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
        all_catalog = rest.get("exercise", token, {"select": "*"})
        reviewed_catalog = [
            row for row in all_catalog
            if row.get("muscle_groups") and row.get("difficulty_level")
            and isinstance(row.get("required_equipment"), list)
            and isinstance(row.get("movement_flags"), list)
                        and row.get("exercise_type") in {
                "compound", "isolation", "cardio", "stability", "mobility"
            }
            and type(row.get("recommended_rest_seconds")) is int
            and 30 <= row["recommended_rest_seconds"] <= 120
        ]
        equipment = available_equipment(assessment["available_equipment"])
        equipment_catalog = [
            row for row in reviewed_catalog
            if set(row["required_equipment"]) <= equipment
        ]
        limitations = set(assessment["physical_limitations"])
        compatible = [row for row in equipment_catalog if not set(row["movement_flags"]) & limitations]
        limitation_excluded = len(equipment_catalog) - len(compatible)
        catalog = [row for row in compatible if eligible_difficulty(
            assessment["experience_level"], row["difficulty_level"]
        )]
        experience_excluded = len(compatible) - len(catalog)
        metadata_excluded = len(all_catalog) - len(reviewed_catalog)
        equipment_excluded = len(reviewed_catalog) - len(equipment_catalog)
        eligible_count, excluded_count = len(catalog), len(all_catalog) - len(catalog)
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
