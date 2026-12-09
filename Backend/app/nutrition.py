"""Deterministic adult nutrition estimates. AI never supplies numeric targets."""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from collections.abc import Iterator
import logging
import re

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException

from .assessment import owned_rows, upstream_error
from .nutrition_guidance import explain
from .profile import current_profile, get_rest, get_settings
from .supabase_client import SupabaseREST, TrustedNutrition

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)
_RPC_MESSAGES = {
    "PT403": {"Trusted backend required", "Assessment unavailable"},
    "PT409": {"Assessment changed; retry generation"},
    "PT422": {"Adult assessment required", "Invalid nutrition targets"},
    "42501": {"permission denied for function save_nutrition_plan"},
}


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


def get_trusted() -> Iterator[TrustedNutrition]:
    settings = get_settings()
    key = settings.supabase_service_role_key
    if not key or key == settings.supabase_anon_key or key.startswith("sb_"):
        raise HTTPException(503, detail="Trusted nutrition persistence is not configured")
    with httpx.Client(timeout=8) as client:
        yield TrustedNutrition(settings.project_url, key, client)


def get_guidance() -> Iterator[tuple[str | None, httpx.Client]]:
    with httpx.Client() as client:
        yield get_settings().groq_api_key, client


def owned_plan(rest: SupabaseREST, token: str, assessment_id: str) -> dict | None:
    rows = rest.get("nutrition_plan", token, {
        "select": "*", "assessment_id": f"eq.{assessment_id}", "limit": 2,
    })
    if len(rows) > 1 or any(row.get("assessment_id") != assessment_id for row in rows):
        raise HTTPException(403, detail="Nutrition plan access denied")
    return rows[0] if rows else None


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


def fetch_assessment_and_plan(rest: SupabaseREST, token: str, user_id: str) -> tuple[dict | None, dict | None]:
    assessments = owned_rows(rest, token, user_id)
    if not assessments:
        return None, None
    assessment = assessments[0]
    return assessment, owned_plan(rest, token, assessment["assessment_id"])


@router.get("/nutrition-plan")
def read_nutrition(
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
) -> dict:
    token, user_id, _ = account
    try:
        assessment, plan = fetch_assessment_and_plan(rest, token, user_id)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None
    return {"plan": as_plan(plan) if plan else None,
            **({"goal": goal_for(assessment)} if plan else {})}


@router.post("/nutrition-plan")
def generate_nutrition(
    submission: dict | None = Body(default=None),
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    trusted: TrustedNutrition = Depends(get_trusted),
    guidance: tuple[str | None, httpx.Client] = Depends(get_guidance),
) -> dict:
    if submission is not None:
        raise HTTPException(422, detail="Nutrition targets are derived only from the saved assessment")
    token, user_id, _ = account
    try:
        assessment, plan = fetch_assessment_and_plan(rest, token, user_id)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None
    if not assessment:
        raise HTTPException(409, detail="Save your assessment first")
    if plan:
        return {"plan": as_plan(plan), "goal": goal_for(assessment)}
    try:
        targets = calculate_targets(assessment)
    except UnsafeNutrition as exc:
        raise HTTPException(422, detail=str(exc)) from None
    explanation = explain(assessment, targets, *guidance)
    payload = {
        "p_user_id": user_id,
        "p_assessment_id": assessment["assessment_id"],
        "p_assessment_updated_at": assessment["updated_at"],
        **{f"p_{key}": str(value) for key, value in targets.items()},
        "p_explanation": explanation,
    }
    try:
        saved = trusted.save(payload)
    except httpx.HTTPStatusError as exc:
        try:
            error = exc.response.json()
        except ValueError:
            error = {}
        if not isinstance(error, dict):
            error = {}
        code = error.get("code")
        safe_code = code if isinstance(code, str) and (
            code in _RPC_MESSAGES or re.fullmatch(r"PGRST[0-9]{3}", code)
        ) else "[redacted]"
        message = error.get("message")
        safe_message = message if isinstance(message, str) and message in _RPC_MESSAGES.get(safe_code, ()) else "[redacted]"
        logger.warning(
            "Nutrition RPC status=%s code=%s message=%s",
            exc.response.status_code, safe_code, safe_message,
        )
        if exc.response.status_code in (403, 409, 422):
            raise HTTPException(exc.response.status_code, detail="Nutrition generation refused") from None
        raise HTTPException(503, detail="Nutrition service unavailable") from None
    except httpx.HTTPError:
        raise HTTPException(503, detail="Nutrition service unavailable") from None
    if saved.get("assessment_id") != assessment["assessment_id"]:
        raise HTTPException(503, detail="Nutrition save returned unexpected assessment")
    return {"plan": as_plan(saved), "goal": goal_for(assessment)}
