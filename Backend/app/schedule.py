"""Owned initialization of dated workout occurrences; no new AI generation."""

from collections.abc import Iterator
from datetime import date, timedelta
from typing import Annotated
from uuid import UUID
import logging
import re

import httpx
from fastapi import APIRouter, Body, Depends, HTTPException, Query

from .assessment import owned_rows, require_revision, upstream_error
from .completion_rules import streak
from .plan_generation import require_active_generation
from .profile import current_profile, get_rest, get_settings
from .scheduling_rules import initial_schedule, adjustment, reschedule_preview
from .shortening_rules import CannotShorten, preview_shortening
from .supabase_client import SupabaseREST, TrustedSchedule
from .workout_generation import UnsafeWorkout, estimated_minutes

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)
_OPERATIONS = frozenset({
    "fitness_assessment", "workout_plan", "routine_day",
    "schedule_preference", "workout_schedule", "workout_log",
    "plan_exercise", "routine_exercise", "exercise",
    "rpc/schedule_local_today", "rpc/initialize_workout_schedule",
    "rpc/adjust_workout_schedule", "rpc/shorten_workout_occurrence",
    "rpc/restore_workout_occurrence",
    "rpc/reschedule_workout_occurrence",
    "rpc/complete_workout_occurrence",
})
_SAFE_CODE = re.compile(r"(?:PGRST[0-9]{3}|[A-Z0-9]{5})\Z")


def get_trusted_schedule() -> Iterator[TrustedSchedule]:
    settings = get_settings()
    key = settings.supabase_service_role_key
    if not key or key == settings.supabase_anon_key or key.startswith("sb_"):
        raise HTTPException(503, detail="Schedule persistence is not configured")
    with httpx.Client(timeout=8) as client:
        yield TrustedSchedule(settings.project_url, key, client)


def schedule_context(token, user_id, rest, trusted, assessment_revision=None):
    assessments = owned_rows(rest, token, user_id)
    require_revision(assessments[0] if assessments else None, assessment_revision)
    if not assessments:
        raise HTTPException(409, detail="Save your assessment first")
    assessment = assessments[0]
    generation = require_active_generation(rest, token, assessment)
    plan_id = generation["workout_plan_id"]
    days = rest.get("routine_day", token, {
        "select": "routine_day_id,workout_plan_id,day_order,title,target_minutes,target_muscle_groups",
        "workout_plan_id": f"eq.{plan_id}", "order": "day_order.asc",
    })
    if not days or any(day.get("workout_plan_id") != plan_id for day in days):
        raise HTTPException(503, detail="Original routine unavailable")
    prefs = rest.get("schedule_preference", token, {
        "select": "workout_plan_id,available_days,session_minutes,revision",
        "workout_plan_id": f"eq.{plan_id}", "limit": 2,
    })
    if not prefs:
        raise HTTPException(409, detail={
            "code": "SCHEDULE_NOT_INITIALIZED",
            "message": "Initialize your schedule first",
        })
    if len(prefs) != 1 or prefs[0].get("workout_plan_id") != plan_id:
        raise HTTPException(409, detail="Initialize your schedule first")
    today = date.fromisoformat(trusted.today(user_id))
    monday = today - timedelta(days=today.weekday())
    rows = rest.get("workout_schedule", token, {
        "select": "schedule_id,scheduled_date,routine_day_id,status,workout_duration,shortened_from_id,shortened_at",
        "workout_plan_id": f"eq.{plan_id}", "status": "neq.cancelled",
        "scheduled_date": f"gte.{today.isoformat()}",
        "order": "scheduled_date.asc",
    })
    end = monday + timedelta(days=13)
    rows = [row for row in rows if row["scheduled_date"] <= end.isoformat()]
    expected = [(today + timedelta(days=i)).isoformat()
                for i in range((end - today).days + 1)]
    actual = [r["scheduled_date"] for r in rows]
    if actual != expected:
        current = [value for value in expected if value < (monday + timedelta(days=7)).isoformat()]
        following = expected[len(current):]
        if len(actual) == len(set(actual)) and (
            actual in ([], current, following)
        ) and actual != expected:
            raise HTTPException(409, detail={
                "code": "SCHEDULE_HORIZON_INCOMPLETE",
                "message": "Schedule has missing dates; initialize to extend the horizon",
            })
        raise HTTPException(409, detail="Schedule has missing or duplicate dates; review required")
    return plan_id, sorted(days, key=lambda d: d["day_order"]), prefs[0], today, rows


def prior_availability(rest, token, assessment, plan_id, routine_count):
    """Use the latest prior preference only when assessment days didn't change."""
    page_size = 50
    offset = 0
    current_days = assessment["available_days"]
    while True:
        generations = rest.get("plan_generation", token, {
            "select": "workout_plan_id,assessment_snapshot",
            "assessment_id": f"eq.{assessment['assessment_id']}",
            "workout_plan_id": "not.is.null",
            "order": "version.desc", "limit": page_size, "offset": offset,
        })
        for generation in generations:
            other = generation.get("workout_plan_id")
            if not other or other == plan_id:
                continue
            preferences = rest.get("schedule_preference", token, {
                "select": "workout_plan_id,available_days",
                "workout_plan_id": f"eq.{other}", "limit": 2,
            })
            if len(preferences) == 1 and preferences[0].get("workout_plan_id") == other:
                prior_days = (generation.get("assessment_snapshot") or {}).get("available_days")
                available = preferences[0]["available_days"]
                if isinstance(prior_days, list) and set(prior_days) == set(current_days) and len(available) >= routine_count:
                    return available
                return current_days
        if len(generations) < page_size:
            return current_days
        offset += page_size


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


def missed_candidates(token, plan, today, rest):
    monday = today - timedelta(days=today.weekday())
    if today == monday:
        return []
    rows = rest.get("workout_schedule", token, {
        "select": "schedule_id,scheduled_date,routine_day_id,status,workout_duration,shortened_from_id,shortened_at",
        "workout_plan_id": f"eq.{plan}",
        "and": f"(scheduled_date.gte.{monday.isoformat()},scheduled_date.lt.{today.isoformat()})",
        "status": "neq.cancelled", "order": "scheduled_date.asc", "limit": 7,
    })
    return [row for row in rows if row["routine_day_id"] is not None
            and row["status"] in ("planned", "missed")
            and monday.isoformat() <= row["scheduled_date"] < today.isoformat()]


def schedule_streak(token, user_id, today, rest):
    # A regenerated plan can contain a rest day for the previous plan's
    # completion date. Count that completion once, even across versions.
    by_day = {}
    offset = 0
    page_size = 500
    try:
        while True:
            rows = rest.get("workout_schedule", token, {
                "select": "scheduled_date,schedule_type,status,workout_plan!inner(fitness_assessment!inner(user_id))",
                "workout_plan.fitness_assessment.user_id": f"eq.{user_id}",
                "status": "neq.cancelled",
                "scheduled_date": f"lte.{today.isoformat()}",
                "order": "scheduled_date.asc,schedule_id.asc", "limit": page_size, "offset": offset,
            })
            for row in rows:
                if row["status"] == "cancelled":
                    continue
                day = row["scheduled_date"]
                priority = (row["status"] == "completed", row["schedule_type"] == "workout",
                            row["status"] == "missed")
                if day not in by_day or priority > by_day[day][0]:
                    by_day[day] = (priority, row)
            if len(rows) < page_size:
                return streak([row for _, row in by_day.values()], today)
            offset += page_size
    except (ValueError, KeyError, TypeError):
        raise HTTPException(409, detail="Schedule history needs review") from None


@router.get("/schedule")
def get_schedule(account: tuple[str, str, dict] = Depends(current_profile),
                 rest: SupabaseREST = Depends(get_rest),
                 trusted: TrustedSchedule = Depends(get_trusted_schedule),
                 assessment_revision: Annotated[int | None, Query(alias="assessmentRevision", ge=1)] = None):
    token, user_id, _ = account
    try:
        plan, routine, pref, today, rows = schedule_context(token, user_id, rest, trusted, assessment_revision)
        return {"workoutPlanId": plan, "today": today.isoformat(), "revision": pref["revision"],
                "availability": {"days": pref["available_days"], "sessionMinutes": pref["session_minutes"]},
                "routine": routine, "occurrences": rows,
                "missedCandidates": missed_candidates(token, plan, today, rest),
                "streak": schedule_streak(token, user_id, today, rest)}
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
            "p_expected_revision": revision, "p_existing": [
                {key: item[key] for key in ("schedule_id", "scheduled_date",
                                            "routine_day_id", "status", "workout_duration")}
                for item in rows],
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
    assessment_revision: Annotated[int | None, Query(alias="assessmentRevision", ge=1)] = None,
) -> dict:
    if submission is not None:
        raise HTTPException(422, detail="Schedule uses only the saved workout and availability")
    token, user_id, _ = account
    try:
        assessments = owned_rows(rest, token, user_id)
        require_revision(assessments[0] if assessments else None, assessment_revision)
        if not assessments:
            raise HTTPException(409, detail="Save your assessment first")
        assessment = assessments[0]
        generation = require_active_generation(rest, token, assessment)
        plan_id = generation["workout_plan_id"]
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
        if len(preferences) == 1:
            available = preferences[0]["available_days"]
        else:
            available = prior_availability(rest, token, assessment, plan_id, len(days))

        if len(available) < len(days):
            raise HTTPException(
                422,
                detail="Availability must accommodate every routine day"
            )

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


def shortening_context(schedule_id: UUID, account, rest, trusted, *, allow_completed=False):
    token, user_id, _ = account
    plan, routine, pref, today, rows = schedule_context(token, user_id, rest, trusted)
    row = next((entry for entry in rows if entry["schedule_id"] == str(schedule_id)), None)
    if row is None and allow_completed:
        past = rest.get("workout_schedule", token, {
            "select": "schedule_id,workout_plan_id,scheduled_date,routine_day_id,status,workout_duration,shortened_from_id,shortened_at",
            "workout_plan_id": f"eq.{plan}", "schedule_id": f"eq.{schedule_id}", "limit": 1,
        })
        row = next((item for item in past if item["schedule_id"] == str(schedule_id)
                    and item["workout_plan_id"] == plan and item["status"] == "completed"), None)
    if row is None:
        raise HTTPException(404, detail="Scheduled workout not found")
    if row["routine_day_id"] is None or (
        row["status"] != "planned" and not (allow_completed and row["status"] == "completed")
    ):
        raise HTTPException(409, detail="Workout is not available for shortening")
    day = next((item for item in routine if item["routine_day_id"] == row["routine_day_id"]), None)
    if not day:
        raise HTTPException(409, detail="Original workout unavailable")
    snapshots = rest.get("plan_exercise", token, {
        "select": "plan_exercise_id,schedule_id,exercise_id,exercise_order,sets,repetitions,rest_seconds",
        "schedule_id": f"eq.{schedule_id}", "order": "exercise_order.asc",
    })
    if not snapshots or any(item["schedule_id"] != str(schedule_id) for item in snapshots):
        raise HTTPException(409, detail="Exercise snapshot unavailable")
    catalog = rest.get("exercise", token, {
       "select": "exercise_id,exercise_name,muscle_groups,instructions,equipment,safety_tips,exercise_type,recommended_rest_seconds",
        "exercise_id": f"in.({','.join(item['exercise_id'] for item in snapshots)})",
    })
    lookup = {item["exercise_id"]: item for item in catalog}
    if len(lookup) != len(snapshots):
        raise HTTPException(409, detail="Exercise catalog unavailable")
    entries = [{**item, "muscle_groups": lookup[item["exercise_id"]]["muscle_groups"],
                "name": lookup[item["exercise_id"]]["exercise_name"],
                 "exercise_type": lookup[item["exercise_id"]]["exercise_type"],
                "recommended_rest_seconds": lookup[item["exercise_id"]]["recommended_rest_seconds"],
                "cue": lookup[item["exercise_id"]].get("instructions") or "",
                "equipment": lookup[item["exercise_id"]].get("equipment") or "Bodyweight",
                "safetyTips": lookup[item["exercise_id"]].get("safety_tips") or ""}
               for item in snapshots]
    return plan, day, pref, today, row, snapshots, entries


def original_snapshot(day, account, rest):
    token, _, _ = account
    rows = rest.get("routine_exercise", token, {
        "select": "routine_day_id,exercise_id,exercise_order,sets,repetitions,rest_seconds",
        "routine_day_id": f"eq.{day['routine_day_id']}", "order": "exercise_order.asc",
    })
    if not rows or any(item["routine_day_id"] != day["routine_day_id"] for item in rows):
        raise HTTPException(409, detail="Original workout unavailable")
    return rows


def _proposal_rows(entries):
    return [{key: row[key] for key in ("exercise_id", "exercise_order", "sets",
                                       "repetitions", "rest_seconds")} for row in entries]


def move_context(schedule_id, body, account, rest, trusted):
    if not isinstance(body, dict) or not isinstance(body.get("targetDate"), str):
        raise HTTPException(422, detail="Choose a target date")
    target_string = body["targetDate"]
    try:
        target_date = date.fromisoformat(target_string)
    except ValueError:
        raise HTTPException(422, detail="Choose a valid target date") from None
    if target_string != target_date.isoformat():
        raise HTTPException(422, detail="Choose a valid target date")
    token, user_id, _ = account
    plan, routine, pref, today, rows = schedule_context(token, user_id, rest, trusted)
    sources = rows + missed_candidates(token, plan, today, rest)
    source = next((row for row in sources if row["schedule_id"] == str(schedule_id)), None)
    if source is None:
        raise HTTPException(404, detail="Scheduled workout not found")
    target = next((row for row in rows if row["scheduled_date"] == target_string), None)
    if target is None:
        raise HTTPException(409, detail="Target rest day unavailable")
    if source["routine_day_id"] not in {day["routine_day_id"] for day in routine}:
        raise HTTPException(409, detail="Original workout unavailable")
    try:
        choice = reschedule_preview(today, {
            **source, "schedule_type": "workout" if source["routine_day_id"] else "rest",
        }, {**target, "schedule_type": "workout" if target["routine_day_id"] else "rest"},
            pref["available_days"])
    except (ValueError, TypeError, KeyError):
        raise HTTPException(409, detail="Workout cannot move to that rest day") from None
    snapshots = rest.get("plan_exercise", token, {
        "select": "schedule_id,exercise_id,exercise_order,sets,repetitions,rest_seconds",
        "schedule_id": f"eq.{schedule_id}", "order": "exercise_order.asc",
    })
    if not snapshots or any(row["schedule_id"] != str(schedule_id) for row in snapshots):
        raise HTTPException(409, detail="Exercise snapshot unavailable")
    day = next(day for day in routine if day["routine_day_id"] == source["routine_day_id"])
    return plan, pref, today, source, target, snapshots, {
        **choice, "revision": pref["revision"], "scheduleId": str(schedule_id),
        "targetScheduleId": target["schedule_id"], "title": day["title"],
        "minutes": source["workout_duration"],
        "shortened": bool(source.get("shortened_from_id")),
    }


@router.post("/schedule/occurrences/{schedule_id}/reschedule-preview")
def move_preview(schedule_id: UUID, body: dict = Body(...),
                 account=Depends(current_profile), rest: SupabaseREST = Depends(get_rest),
                 trusted: TrustedSchedule = Depends(get_trusted_schedule)):
    if set(body) != {"targetDate"}:
        raise HTTPException(422, detail="Choose a target date")
    try:
        return move_context(schedule_id, body, account, rest, trusted)[-1]
    except httpx.HTTPStatusError as exc:
        schedule_failure(exc)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.post("/schedule/occurrences/{schedule_id}/reschedule")
def confirm_move(schedule_id: UUID, body: dict = Body(...),
                 account=Depends(current_profile), rest: SupabaseREST = Depends(get_rest),
                 trusted: TrustedSchedule = Depends(get_trusted_schedule)):
    if set(body) != {"targetDate", "revision", "acknowledgeOutsideAvailability"} \
            or type(body["revision"]) is not int or body["revision"] < 1 \
            or type(body["acknowledgeOutsideAvailability"]) is not bool:
        raise HTTPException(422, detail="Preview revision and confirmation required")
    try:
        plan, pref, today, source, target, snapshot, preview = move_context(
            schedule_id, body, account, rest, trusted)
        if body["revision"] != pref["revision"]:
            raise HTTPException(409, detail="Schedule changed; preview again")
        if preview["outsideAvailability"] and not body["acknowledgeOutsideAvailability"]:
            raise HTTPException(422, detail="Confirm the date outside availability")
        return trusted.reschedule({
            "p_user_id": account[1], "p_plan_id": plan, "p_today": today.isoformat(),
            "p_source_id": str(schedule_id), "p_source_date": source["scheduled_date"],
            "p_target_id": target["schedule_id"], "p_target_date": target["scheduled_date"],
            "p_expected_revision": pref["revision"], "p_source_snapshot": snapshot,
            "p_ack_outside_availability": body["acknowledgeOutsideAvailability"],
        })
    except httpx.HTTPStatusError as exc:
        schedule_failure(exc)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.get("/schedule/occurrences/{schedule_id}")
def get_occurrence(schedule_id: UUID, account=Depends(current_profile),
                    rest: SupabaseREST = Depends(get_rest),
                    trusted: TrustedSchedule = Depends(get_trusted_schedule)):
    try:
        _, day, pref, _, row, _, entries = shortening_context(
            schedule_id, account, rest, trusted, allow_completed=True)
        result = {"occurrence": row, "routine": day, "revision": pref["revision"],
                  "exercises": entries, "shortened": bool(row.get("shortened_from_id"))}
        if row["status"] == "completed":
            logs = rest.get("workout_log", account[0], {
                "select": "log_id,schedule_id,duration,completed_at,achievement_summary",
                "schedule_id": f"eq.{schedule_id}", "limit": 2,
            })
            if len(logs) != 1 or logs[0]["schedule_id"] != str(schedule_id):
                raise HTTPException(409, detail="Completion history unavailable")
            result["completion"] = {
                "duration_minutes": logs[0]["duration"],
                "completed_at": logs[0]["completed_at"],
                "log_id": logs[0].get("log_id"),
                "summary": logs[0].get("achievement_summary"),
                "streak": schedule_streak(account[0], account[1],
                                          date.fromisoformat(row["scheduled_date"]), rest),
            }
        return result
    except httpx.HTTPStatusError as exc:
        schedule_failure(exc)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.post("/schedule/occurrences/{schedule_id}/complete")
def complete_occurrence(schedule_id: UUID, body: dict = Body(...),
                        account=Depends(current_profile),
                        rest: SupabaseREST = Depends(get_rest),
                        trusted: TrustedSchedule = Depends(get_trusted_schedule)):
    if not {"revision", "durationMinutes"} <= set(body) \
            or set(body) - {"revision", "durationMinutes", "durationSeconds", "progress"} \
            or type(body["revision"]) is not int \
            or body["revision"] < 1 or (body["durationMinutes"] is not None
            and (type(body["durationMinutes"]) is not int
                 or not 1 <= body["durationMinutes"] <= 600)):
        raise HTTPException(422, detail="Preview revision and valid duration required")
    detailed = bool({"durationSeconds", "progress"} & set(body))
    if detailed:
        seconds = body.get("durationSeconds")
        progress = body.get("progress")
        if type(seconds) is not int or not 0 <= seconds <= 36000 \
                or type(progress) is not list or not 1 <= len(progress) <= 100:
            raise HTTPException(422, "Valid duration and exercise progress required")
        ids = set()
        for item in progress:
            if not isinstance(item, dict) or set(item) != {"id", "setsDone", "skipped"} \
                    or type(item["setsDone"]) is not int or not 0 <= item["setsDone"] <= 1000 \
                    or type(item["skipped"]) is not bool:
                raise HTTPException(422, "Invalid exercise progress")
            try:
                item_id = str(UUID(str(item["id"])))
            except ValueError:
                raise HTTPException(422, "Invalid exercise progress") from None
            if item_id in ids:
                raise HTTPException(422, "Duplicate exercise progress")
            ids.add(item_id)
    token, user_id, _ = account
    try:
        plan, _, pref, today, rows = schedule_context(token, user_id, rest, trusted)
        matching = next((row for row in rows if row["schedule_id"] == str(schedule_id)), None)
        if matching is None:
            past = rest.get("workout_schedule", token, {
                "select": "schedule_id,workout_plan_id,scheduled_date,routine_day_id,status",
                "workout_plan_id": f"eq.{plan}", "schedule_id": f"eq.{schedule_id}", "limit": 1,
            })
            matching = next((row for row in past if row["schedule_id"] == str(schedule_id)
                             and row["workout_plan_id"] == plan), None)
        if matching is None:
            raise HTTPException(404, detail="Scheduled workout not found")
        if matching["routine_day_id"] is None or (
            matching["status"] != "completed" and (
                matching["status"] != "planned"
                or matching["scheduled_date"] != today.isoformat())
        ):
            raise HTTPException(409, detail="Workout unavailable for completion")
        if matching["status"] == "planned" and body["revision"] != pref["revision"]:
            raise HTTPException(409, detail="Schedule changed; reload and retry")
        payload = {
            "p_user_id": user_id, "p_plan_id": plan, "p_today": today.isoformat(),
            "p_schedule_id": str(schedule_id), "p_expected_revision": body["revision"],
            "p_duration_minutes": body["durationMinutes"],
        }
        if detailed:
            result = trusted.complete_achievement({
                **payload, "p_duration_seconds": seconds, "p_progress": progress,
            })
        else:
            result = trusted.complete(payload)
        return {**result, "streak": schedule_streak(token, user_id, today, rest)}
    except httpx.HTTPStatusError as exc:
        schedule_failure(exc)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.post("/schedule/occurrences/{schedule_id}/shorten-preview")
def shorten_preview(schedule_id: UUID, body: dict = Body(...),
                    account=Depends(current_profile), rest: SupabaseREST = Depends(get_rest),
                    trusted: TrustedSchedule = Depends(get_trusted_schedule)):
    try:
        _, day, pref, _, row, _, entries = shortening_context(schedule_id, account, rest, trusted)
        if row.get("shortened_from_id"):
            raise HTTPException(409, detail="Restore this workout before shortening again")
        if set(body) != {"minutes"}:
            raise HTTPException(422, detail="Choose a supported time budget")
        try:
            result = preview_shortening(entries, day["target_muscle_groups"],
                                        body["minutes"], row["workout_duration"])
        except CannotShorten:
            return {"outcome": "cannot_safely_fit", "revision": pref["revision"],
                    "scheduleId": str(schedule_id), "reason": "Target muscles cannot fit safely"}
        except (ValueError, TypeError, KeyError) as exc:
            raise HTTPException(422, detail=str(exc)) from None
        names = {item["exercise_id"]: item["name"] for item in entries}
        return {**result, "skipped": [names[item] for item in result["skipped"]],
                "revision": pref["revision"], "scheduleId": str(schedule_id)}
    except httpx.HTTPStatusError as exc:
        schedule_failure(exc)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.put("/schedule/occurrences/{schedule_id}/shortened")
def confirm_shortened(schedule_id: UUID, body: dict = Body(...),
                      account=Depends(current_profile), rest: SupabaseREST = Depends(get_rest),
                      trusted: TrustedSchedule = Depends(get_trusted_schedule)):
    if set(body) != {"minutes", "revision"} or type(body["revision"]) is not int:
        raise HTTPException(422, detail="Preview revision and time budget required")
    try:
        plan, day, pref, today, row, source, entries = shortening_context(
            schedule_id, account, rest, trusted)
        if pref["revision"] != body["revision"] or row.get("shortened_from_id"):
            raise HTTPException(409, detail="Workout changed; preview again")
        try:
            result = preview_shortening(entries, day["target_muscle_groups"],
                                        body["minutes"], row["workout_duration"])
        except CannotShorten:
            raise HTTPException(422, detail="Workout cannot safely fit the budget") from None
        except (ValueError, TypeError, KeyError) as exc:
            raise HTTPException(422, detail=str(exc)) from None
        if result["outcome"] != "ready":
            raise HTTPException(409, detail="Workout already fits the budget")
        return trusted.shorten({
            "p_user_id": account[1], "p_plan_id": plan, "p_today": today.isoformat(),
            "p_schedule_id": str(schedule_id), "p_expected_revision": body["revision"],
            "p_source": source, "p_proposed": _proposal_rows(result["proposed"]),
            "p_minutes": result["estimatedMinutes"],
        })
    except httpx.HTTPStatusError as exc:
        schedule_failure(exc)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.post("/schedule/occurrences/{schedule_id}/restore-preview")
def restore_preview(schedule_id: UUID, account=Depends(current_profile),
                    rest: SupabaseREST = Depends(get_rest),
                    trusted: TrustedSchedule = Depends(get_trusted_schedule)):
    try:
        _, day, pref, _, row, source, current = shortening_context(
            schedule_id, account, rest, trusted)
        if not row.get("shortened_from_id"):
            raise HTTPException(409, detail="Workout is not shortened")
        original = original_snapshot(day, account, rest)
        catalog = rest.get("exercise", account[0], {
            "select": "exercise_id,exercise_name",
            "exercise_id": f"in.({','.join(item['exercise_id'] for item in original)})",
        })
        names = {item["exercise_id"]: item["exercise_name"] for item in catalog}
        if len(names) != len(original):
            raise HTTPException(409, detail="Original exercise catalog unavailable")
        try:
            original_estimate = estimated_minutes(original)
            current_estimate = estimated_minutes(source)
        except (UnsafeWorkout, KeyError, TypeError):
            raise HTTPException(409, detail="Workout estimate unavailable") from None
        return {"outcome": "ready", "revision": pref["revision"],
                "scheduleId": str(schedule_id),
                "proposed": [{**item, "name": names[item["exercise_id"]]} for item in original],
                "current": current,
                "originalEstimatedMinutes": original_estimate,
                "currentEstimatedMinutes": current_estimate}
    except httpx.HTTPStatusError as exc:
        schedule_failure(exc)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.post("/schedule/occurrences/{schedule_id}/restore")
def confirm_restore(schedule_id: UUID, body: dict = Body(...),
                    account=Depends(current_profile), rest: SupabaseREST = Depends(get_rest),
                    trusted: TrustedSchedule = Depends(get_trusted_schedule)):
    if set(body) != {"revision"} or type(body["revision"]) is not int:
        raise HTTPException(422, detail="Preview revision required")
    try:
        plan, day, pref, today, row, source, _ = shortening_context(
            schedule_id, account, rest, trusted)
        if not row.get("shortened_from_id") or pref["revision"] != body["revision"]:
            raise HTTPException(409, detail="Workout changed; preview again")
        original = original_snapshot(day, account, rest)
        return trusted.restore({
            "p_user_id": account[1], "p_plan_id": plan, "p_today": today.isoformat(),
            "p_schedule_id": str(schedule_id), "p_expected_revision": body["revision"],
            "p_source": source, "p_original": original,
            "p_minutes": day["target_minutes"],
        })
    except httpx.HTTPStatusError as exc:
        schedule_failure(exc)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None
