"""Owned, undated workout routines; scheduling is deliberately out of scope."""

from collections.abc import Iterator
import logging
from uuid import uuid4

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException

from .assessment import owned_rows, upstream_error
from .profile import current_profile, get_rest, get_settings
from .supabase_client import SupabaseREST, TrustedWorkout
from .workout_generation import (
    UnsafeWorkout, WorkoutUnavailable, available_equipment, eligible_difficulty,
    estimated_minutes, generate,
)

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)


def get_trusted_workout() -> Iterator[TrustedWorkout]:
    settings = get_settings()
    key = settings.supabase_service_role_key
    if not key or key == settings.supabase_anon_key or key.startswith("sb_"):
        raise HTTPException(503, detail="Workout persistence is not configured")
    with httpx.Client(timeout=8) as client:
        yield TrustedWorkout(settings.project_url, key, client)


def get_workout_groq() -> Iterator[tuple[str | None, httpx.Client]]:
    with httpx.Client() as client:
        yield get_settings().groq_api_key, client


def read_saved(rest: SupabaseREST, token: str, assessment_id: str) -> dict | None:
    plans = rest.get("workout_plan", token, {
        "select": "*", "assessment_id": f"eq.{assessment_id}", "limit": 2,
    })
    if len(plans) > 1 or any(p.get("assessment_id") != assessment_id for p in plans):
        raise HTTPException(403, detail="Workout plan access denied")
    if not plans:
        return None
    plan = plans[0]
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


@router.get("/workout-plan")
def read_workout(
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
) -> dict:
    token, user_id, _ = account
    try:
        rows = owned_rows(rest, token, user_id)
        return {"plan": read_saved(rest, token, rows[0]["assessment_id"]) if rows else None}
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.post("/workout-plan")
def generate_workout(
    submission: dict | None = Body(default=None),
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    trusted: TrustedWorkout = Depends(get_trusted_workout),
    groq: tuple[str | None, httpx.Client] = Depends(get_workout_groq),
) -> dict:
    if submission is not None:
        raise HTTPException(422, detail="Workout plans use only the saved assessment")
    token, user_id, _ = account
    attempt = None
    eligible_count = excluded_count = metadata_excluded = equipment_excluded = 0
    limitation_excluded = experience_excluded = 0
    try:
        rows = owned_rows(rest, token, user_id)
        if not rows:
            raise HTTPException(409, detail="Save your assessment first")
        assessment = rows[0]
        existing = read_saved(rest, token, assessment["assessment_id"])
        if existing:
            return {"plan": existing}
        if assessment.get("physical_limitations") is None:
            raise HTTPException(409, detail="Confirm physical limitations before generating a workout")
        if assessment.get("age", 0) < 18:
            raise HTTPException(422, detail="Personalized workouts are currently available to adults only")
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
        saved = trusted.save({
            "p_user_id": user_id, "p_assessment_id": assessment["assessment_id"],
            "p_assessment_updated_at": assessment["updated_at"],
            "p_plan_name": routine["plan_name"], "p_days": routine["days"],
        })
        if saved.get("assessment_id") != assessment["assessment_id"]:
            raise HTTPException(503, detail="Workout save returned unexpected assessment")
        plan = read_saved(rest, token, assessment["assessment_id"])
        if not plan:
            raise HTTPException(503, detail="Workout routine unavailable after save")
        return {"plan": plan}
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
    except httpx.HTTPStatusError as exc:
        logger.warning("Workout upstream HTTP status=%s", exc.response.status_code)
        if exc.response.status_code == 409:
            raise HTTPException(409, detail="Assessment changed; retry workout generation") from None
        if exc.response.status_code in (403, 422):
            raise HTTPException(exc.response.status_code, detail="Workout generation refused") from None
        raise HTTPException(503, detail="Workout service unavailable") from None
    except httpx.HTTPError:
        raise HTTPException(503, detail="Workout service unavailable") from None
