"""Deterministic adult nutrition estimates. AI never supplies numeric targets."""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from collections.abc import Iterator
from typing import Annotated

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException, Query

from .assessment import owned_rows, require_revision, upstream_error
from .nutrition_guidance import explain
from .plan_generation import (
    activate_generation, active_generation, ensure_draft,
    generation_failure, get_trusted_generation, read_status, readable_generation,
    saved_plan,
)
from .profile import current_profile, get_rest, get_settings
from .supabase_client import SupabaseREST, TrustedGeneration

router = APIRouter(prefix="/api")


class UnsafeNutrition(ValueError):
    """Assessment cannot safely produce a supported adult estimate."""


FACTORS = {
    "sedentary": Decimal("1.2"),
    "light": Decimal("1.375"),
    "moderate": Decimal("1.55"),
    "very": Decimal("1.725"),
}
GOALS = {
    "lean-bulk": Decimal("1.05"),
    "cutting": Decimal("0.90"),
    "conditioning": Decimal("1"),
    "maintenance": Decimal("1"),
}
CENT = Decimal("0.01")


def rounded(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def calculate_targets(assessment: dict) -> dict[str, Decimal]:
    try:
        age = int(assessment["age"])
        weight = Decimal(str(assessment["weight"]))
        height = Decimal(str(assessment["height"]))
        sex = assessment["sex"]
        activity = assessment["activity_level"]
        goal = assessment["fitness_goal"]
        if not (18 <= age <= 90 and 30 <= weight <= 300 and 100 <= height <= 250):
            raise UnsafeNutrition("Personalized adult targets are unavailable for this assessment")
        if sex not in ("male", "female") or activity not in FACTORS or goal not in GOALS:
            raise UnsafeNutrition("Unsupported assessment values")
        bmr = rounded(10 * weight + Decimal("6.25") * height - 5 * age + (5 if sex == "male" else -161))
        tdee = rounded(bmr * FACTORS[activity])
        calories = rounded(tdee * GOALS[goal])
        if goal == "cutting":
            calories = max(calories, bmr)
        protein = rounded(weight * Decimal("1.6"))
        fat = rounded(calories * Decimal("0.25") / 9)
        carbs = rounded((calories - 4 * protein - 9 * fat) / 4)
        if not (bmr > 0 and tdee > 0 and 1200 <= calories <= 5000
                and 130 <= carbs and 0 < protein and 0 < fat
                and 4 * protein / calories <= Decimal("0.35")):
            raise UnsafeNutrition("Calculated targets are outside supported nutritional bounds")
        return {
            "bmr": bmr, "tdee": tdee, "daily_calories": calories,
            "protein": protein, "fat": fat, "carbohydrates": carbs,
        }
    except (KeyError, ValueError, TypeError, InvalidOperation, OverflowError) as exc:
        if isinstance(exc, UnsafeNutrition):
            raise
        raise UnsafeNutrition("Invalid saved assessment") from exc


def get_guidance() -> Iterator[tuple[str | None, httpx.Client]]:
    with httpx.Client() as client:
        yield get_settings().groq_api_key, client


def as_plan(row: dict) -> dict:
    return {
        "id": row["nutrition_id"],
        "assessmentId": row["assessment_id"],
        **{key: float(row[key]) for key in (
            "bmr", "tdee", "daily_calories", "protein", "carbohydrates", "fat"
        )},
        "explanation": row["explanation"],
    }


def goal_for(assessment: dict) -> dict:
    key = assessment["fitness_goal"]
    return {
        "key": key,
        "label": {
            "lean-bulk": "Lean bulking", "cutting": "Cutting",
            "conditioning": "Conditioning", "maintenance": "Maintenance",
        }[key],
        "level": {"beginner": "Beginner", "some": "Some experience",
                  "experienced": "Experienced"}[assessment["experience_level"]],
    }


def response(plan: dict, assessment: dict, state: str | None) -> dict:
    return {"plan": as_plan(plan), "goal": goal_for(assessment),
            "status": state}


def finish_pair(
    rest: SupabaseREST, token: str, user_id: str, assessment: dict,
    generation: dict, plan: dict, trusted: TrustedGeneration,
) -> dict:
    """Activate only when both halves are saved; otherwise report the draft."""
    if generation.get("nutrition_id") and generation.get("workout_plan_id"):
        active = activate_generation(user_id, generation["generation_id"], trusted)
        if active:
            generation = active
    return response(plan, assessment, generation["state"])


@router.get("/nutrition-plan")
def read_nutrition(
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    assessment_revision: Annotated[int | None, Query(alias="assessmentRevision", ge=1)] = None,
) -> dict:
    token, user_id, _ = account
    try:
        assessments = owned_rows(rest, token, user_id)
        require_revision(assessments[0] if assessments else None, assessment_revision)
        if not assessments:
            return {"plan": None, "status": None}
        assessment = assessments[0]
        generation = readable_generation(rest, token, assessment)
        plan = saved_plan(rest, token, "nutrition_plan", "nutrition_id",
                          generation, assessment["assessment_id"])
        status = read_status(rest, token, assessment["assessment_id"], generation)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None
    body = {"plan": as_plan(plan) if plan else None, "status": status}
    if plan:
        body["goal"] = goal_for(assessment)
    return body


@router.post("/nutrition-plan")
def generate_nutrition(
    submission: dict | None = Body(default=None),
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    trusted: TrustedGeneration = Depends(get_trusted_generation),
    guidance: tuple[str | None, httpx.Client] = Depends(get_guidance),
    assessment_revision: Annotated[int | None, Query(alias="assessmentRevision", ge=1)] = None,
) -> dict:
    if submission is not None:
        raise HTTPException(422, detail="Nutrition targets are derived only from the saved assessment")
    token, user_id, _ = account
    try:
        assessments = owned_rows(rest, token, user_id)
        require_revision(assessments[0] if assessments else None, assessment_revision)
        if not assessments:
            raise HTTPException(409, detail="Save your assessment first")
        assessment = assessments[0]
        active = active_generation(rest, token, assessment)
        if active:
            plan = saved_plan(rest, token, "nutrition_plan", "nutrition_id",
                              active, assessment["assessment_id"])
            if not plan:
                raise HTTPException(503, detail="Nutrition plan is unavailable")
            return response(plan, assessment, "active")
        try:
            targets = calculate_targets(assessment)
        except UnsafeNutrition as exc:
            raise HTTPException(422, detail=str(exc)) from None
        generation = ensure_draft(rest, token, user_id, assessment, trusted)
        plan = saved_plan(rest, token, "nutrition_plan", "nutrition_id",
                          generation, assessment["assessment_id"])
        if plan:
            return finish_pair(rest, token, user_id, assessment, generation, plan, trusted)
        explanation = explain(assessment, targets, *guidance)
        try:
            saved = trusted.save_nutrition({
                "p_user_id": user_id,
                "p_generation_id": generation["generation_id"],
                **{f"p_{key}": str(value) for key, value in targets.items()},
                "p_explanation": explanation,
            })
        except httpx.HTTPStatusError as exc:
            # A concurrent request may have written the same draft first.
            try:
                generation = readable_generation(rest, token, assessment)
                plan = saved_plan(rest, token, "nutrition_plan", "nutrition_id",
                                  generation, assessment["assessment_id"])
            except httpx.HTTPError:
                plan = None
            if plan:
                return finish_pair(rest, token, user_id, assessment,
                                   generation, plan, trusted)
            raise generation_failure(exc) from None
        except httpx.HTTPError:
            raise HTTPException(503, detail="Nutrition service unavailable") from None
        try:
            generation = readable_generation(rest, token, assessment)
            if generation:
                plan = saved_plan(rest, token, "nutrition_plan", "nutrition_id",
                                  generation, assessment["assessment_id"])
                if plan:
                    return finish_pair(rest, token, user_id, assessment,
                                       generation, plan, trusted)
        except httpx.HTTPError:
            pass
        return response(saved, assessment, "draft")
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None
