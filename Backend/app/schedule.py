"""Owned initialization of dated workout occurrences; no new AI generation."""

from collections.abc import Iterator
from datetime import date, timedelta
import logging
import re

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException

from .assessment import owned_rows, upstream_error
from .profile import current_profile, get_rest, get_settings
from .scheduling_rules import initial_schedule, adjustment
from .supabase_client import SupabaseREST, TrustedSchedule

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)
_OPERATIONS = frozenset({
    "fitness_assessment", "workout_plan", "routine_day",
    "schedule_preference", "workout_schedule",
    "rpc/schedule_local_today", "rpc/initialize_workout_schedule",
    "rpc/adjust_workout_schedule",
})
_SAFE_CODE = re.compile(r"(?:PGRST[0-9]{3}|[A-Z0-9]{5})\Z")


def get_trusted_schedule() -> Iterator[TrustedSchedule]:
    settings = get_settings()
    key = settings.supabase_service_role_key
    if not key or key == settings.supabase_anon_key or key.startswith("sb_"):
        raise HTTPException(503, detail="Schedule persistence is not configured")
    with httpx.Client(timeout=8) as client:
        yield TrustedSchedule(settings.project_url, key, client)


def schedule_context(token, user_id, rest, trusted):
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
        "select": "routine_day_id,workout_plan_id,day_order,title,target_minutes",
        "workout_plan_id": f"eq.{plan_id}", "order": "day_order.asc",
    })
    if not days or any(day.get("workout_plan_id") != plan_id for day in days):
        raise HTTPException(503, detail="Original routine unavailable")
    prefs = rest.get("schedule_preference", token, {
        "select": "workout_plan_id,available_days,session_minutes,revision",
        "workout_plan_id": f"eq.{plan_id}", "limit": 2,
    })
    if len(prefs) != 1 or prefs[0].get("workout_plan_id") != plan_id:
        raise HTTPException(409, detail="Initialize your schedule first")
    today = date.fromisoformat(trusted.today(user_id))
    monday = today - timedelta(days=today.weekday())
    rows = rest.get("workout_schedule", token, {
        "select": "schedule_id,scheduled_date,routine_day_id,status,workout_duration",
        "workout_plan_id": f"eq.{plan_id}", "status": "neq.cancelled",
        "scheduled_date": f"gte.{today.isoformat()}",
        "order": "scheduled_date.asc",
    })
    end = monday + timedelta(days=13)
    rows = [row for row in rows if row["scheduled_date"] <= end.isoformat()]
    expected = [(today + timedelta(days=i)).isoformat()
                for i in range((end - today).days + 1)]
    if [r["scheduled_date"] for r in rows] != expected:
        raise HTTPException(409, detail="Schedule has missing or duplicate dates; review required")
    return plan_id, sorted(days, key=lambda d: d["day_order"]), prefs[0], today, rows


def schedule_failure(exc):
    path = exc.request.url.path
    operation = path.removeprefix("/rest/v1/")
    operation = operation if path.startswith("/rest/v1/") and operation in _OPERATIONS else "unknown"
    code = None
    try:
        code = exc.response.json().get("code")
    except (ValueError, AttributeError):
        pass
    if not isinstance(code, str) or not _SAFE_CODE.fullmatch(code):
        code = "unknown"
    logger.warning("Schedule upstream operation=%s status=%s code=%s",
                   operation.removeprefix("rpc/"), exc.response.status_code, code)
    if exc.response.status_code == 409:
        raise HTTPException(409, detail="Schedule changed; reload and retry") from None
    if exc.response.status_code == 422:
        raise HTTPException(422, detail="Invalid schedule adjustment") from None
    if exc.response.status_code == 403:
        raise HTTPException(403, detail="Schedule access denied") from None
    raise HTTPException(503, detail="Schedule service unavailable") from None


def proposed(body, routine, pref, today, rows):
    if not isinstance(body, dict) or set(body) - {"days", "sessionMinutes", "revision"}:
        raise HTTPException(422, detail="Invalid availability")
    days, minutes = body.get("days"), body.get("sessionMinutes")
    if type(minutes) is not int or minutes not in (30, 45, 60, 75):
        raise HTTPException(422, detail="Choose a valid session length")
    try:
        return adjustment(today, pref["available_days"], pref["session_minutes"],
                          days, minutes, routine, rows)
    except (ValueError, TypeError, KeyError):
        raise HTTPException(422, detail="Availability must accommodate every routine day") from None


@router.get("/schedule")
def get_schedule(account: tuple[str, str, dict] = Depends(current_profile),
                 rest: SupabaseREST = Depends(get_rest),
                 trusted: TrustedSchedule = Depends(get_trusted_schedule)):
    token, user_id, _ = account
    try:
        plan, routine, pref, today, rows = schedule_context(token, user_id, rest, trusted)
        return {"workoutPlanId": plan, "today": today.isoformat(), "revision": pref["revision"],
                "availability": {"days": pref["available_days"], "sessionMinutes": pref["session_minutes"]},
                "routine": routine, "occurrences": rows}
    except httpx.HTTPStatusError as exc:
        schedule_failure(exc)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.post("/schedule/preview")
def preview_schedule(body: dict = Body(...), account: tuple[str, str, dict] = Depends(current_profile),
                     rest: SupabaseREST = Depends(get_rest),
                     trusted: TrustedSchedule = Depends(get_trusted_schedule)):
    token, user_id, _ = account
    try:
        _, routine, pref, today, rows = schedule_context(token, user_id, rest, trusted)
        result = proposed(body, routine, pref, today, rows)
        current = {r["scheduled_date"]: r for r in rows}
        return {**result, "revision": pref["revision"],
                "changedDates": [r["scheduled_date"] for r in result["days"]
                                 if r["scheduled_date"] in current
                                 and r["scheduled_date"] > today.isoformat()
                                 and current[r["scheduled_date"]]["status"] == "planned"
                                 and current[r["scheduled_date"]]["routine_day_id"] != r["routine_day_id"]]}
    except httpx.HTTPStatusError as exc:
        schedule_failure(exc)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.put("/schedule/availability")
def confirm_schedule(body: dict = Body(...), account: tuple[str, str, dict] = Depends(current_profile),
                     rest: SupabaseREST = Depends(get_rest),
                     trusted: TrustedSchedule = Depends(get_trusted_schedule)):
    token, user_id, _ = account
    try:
        plan, routine, pref, today, rows = schedule_context(token, user_id, rest, trusted)
        revision = body.get("revision")
        if type(revision) is not int or revision < 1:
            raise HTTPException(422, detail="A preview revision is required")
        if revision != pref["revision"]:
            raise HTTPException(409, detail="Schedule changed; reload and preview again")
        result = proposed(body, routine, pref, today, rows)
        saved = trusted.adjust({
            "p_user_id": user_id, "p_plan_id": plan, "p_today": today.isoformat(),
            "p_expected_revision": revision, "p_existing": rows,
            "p_days": body["days"], "p_minutes": body["sessionMinutes"],
            "p_proposed": result["days"], "p_fallback": result["fallback"],
        })
        return {"revision": saved["revision"], "changed": saved["changed"]}
    except httpx.HTTPStatusError as exc:
        schedule_failure(exc)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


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
