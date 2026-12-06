"""Owned initialization of dated workout occurrences; no new AI generation."""

from collections.abc import Iterator
from datetime import date

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException

from .assessment import owned_rows, upstream_error
from .profile import current_profile, get_rest, get_settings
from .scheduling_rules import initial_schedule
from .supabase_client import SupabaseREST, TrustedSchedule

router = APIRouter(prefix="/api")


def get_trusted_schedule() -> Iterator[TrustedSchedule]:
    settings = get_settings()
    key = settings.supabase_service_role_key
    if not key or key == settings.supabase_anon_key or key.startswith("sb_"):
        raise HTTPException(503, detail="Schedule persistence is not configured")
    with httpx.Client(timeout=8) as client:
        yield TrustedSchedule(settings.project_url, key, client)


@router.post("/schedule/initialize")
def initialize_schedule(
    submission: dict | None = Body(default=None),
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    trusted: TrustedSchedule = Depends(get_trusted_schedule),
) -> dict:
    if submission is not None:
        raise HTTPException(422, detail="Schedule uses only the saved workout and availability")
    token, user_id, _ = account
    try:
        assessments = owned_rows(rest, token, user_id)
        if not assessments:
            raise HTTPException(409, detail="Save your assessment first")
        assessment = assessments[0]
        plans = rest.get("workout_plan", token, {
            "select": "workout_plan_id,assessment_id",
            "assessment_id": f"eq.{assessment['assessment_id']}", "limit": 2,
        })
        if not plans:
            raise HTTPException(409, detail="Generate your workout routine first")
        if len(plans) != 1 or plans[0]["assessment_id"] != assessment["assessment_id"]:
            raise HTTPException(403, detail="Workout plan access denied")
        plan_id = plans[0]["workout_plan_id"]
        days = rest.get("routine_day", token, {
            "select": "routine_day_id,workout_plan_id,day_order",
            "workout_plan_id": f"eq.{plan_id}", "order": "day_order.asc",
        })
        if not days or any(day.get("workout_plan_id") != plan_id for day in days):
            raise HTTPException(503, detail="Original routine unavailable")
        preferences = rest.get("schedule_preference", token, {
            "select": "workout_plan_id,available_days,session_minutes",
            "workout_plan_id": f"eq.{plan_id}", "limit": 2,
        })
        if len(preferences) > 1 or any(p["workout_plan_id"] != plan_id for p in preferences):
            raise HTTPException(403, detail="Schedule access denied")
        available = preferences[0]["available_days"] if preferences else assessment["available_days"]
        today = date.fromisoformat(trusted.today(user_id))
        entries = initial_schedule(today, available, sorted(days, key=lambda day: day["day_order"]))
        saved = trusted.initialize({
            "p_user_id": user_id, "p_plan_id": plan_id,
            "p_today": today.isoformat(), "p_days": entries,
        })
        if saved.get("workout_plan_id") != plan_id:
            raise HTTPException(503, detail="Schedule initialization returned unexpected plan")
        return {"ok": True}
    except ValueError:
        raise HTTPException(503, detail="Schedule data unavailable") from None
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 409:
            raise HTTPException(409, detail="Schedule changed; reload and retry") from None
        if exc.response.status_code == 403:
            raise HTTPException(403, detail="Schedule access denied") from None
        raise HTTPException(503, detail="Schedule service unavailable") from None
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None
