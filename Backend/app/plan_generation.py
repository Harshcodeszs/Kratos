"""Migration-017 plan generation lifecycle.

Nutrition and workout plans are stored as one versioned pair. A draft can be
resumed after a failure; only ``activate_plan_generation`` makes the pair
current, cancels the previous plan's future occurrences and keeps history.
"""

from collections.abc import Iterator
import logging
from uuid import uuid4

import httpx
from fastapi import HTTPException

from .assessment import stale_assessment
from .profile import get_settings
from .supabase_client import SupabaseREST, TrustedGeneration

logger = logging.getLogger(__name__)

_FIELDS = (
    "generation_id,assessment_id,version,state,assessment_revision,"
    "nutrition_id,workout_plan_id,created_at,activated_at"
)
_OPEN_STATES = "in.(active,draft)"
_STALE_MESSAGES = frozenset({
    "Generation is stale",
    "Assessment changed or is ineligible",
    "Generation request is no longer current",
})
_CONFLICT_MESSAGES = frozenset({
    "Generation nutrition already saved",
    "Generation workout already saved",
    "A generation is already in progress",
})


def get_trusted_generation() -> Iterator[TrustedGeneration]:
    settings = get_settings()
    key = settings.supabase_service_role_key
    if not key or key == settings.supabase_anon_key or key.startswith("sb_"):
        raise HTTPException(503, detail="Plan generation is not configured")
    with httpx.Client(timeout=8) as client:
        yield TrustedGeneration(settings.project_url, key, client)


def _error(exc: httpx.HTTPStatusError) -> tuple[str | None, str | None]:
    try:
        body = exc.response.json()
    except ValueError:
        return None, None
    if not isinstance(body, dict):
        return None, None
    code = body.get("code")
    message = body.get("message")
    return (
        code if isinstance(code, str) else None,
        message if isinstance(message, str) else None,
    )


def generation_failure(exc: httpx.HTTPStatusError) -> HTTPException:
    """Map only reviewed SQLSTATEs; never forward upstream text to clients."""
    code, message = _error(exc)
    logger.warning(
        "Plan generation RPC status=%s code=%s",
        exc.response.status_code,
        code if code in {"PT403", "PT404", "PT409", "PT422", "23505"} else "unknown",
    )
    if code == "PT403":
        return HTTPException(403, detail={"code": "GENERATION_ACCESS_DENIED",
                                          "message": "Plan generation is unavailable"})
    if code == "PT404":
        return HTTPException(404, detail={"code": "GENERATION_NOT_FOUND",
                                          "message": "Plan generation was not found"})
    if code == "PT422":
        return HTTPException(422, detail={"code": "GENERATION_INVALID",
                                          "message": "Plan generation was refused"})
    if code == "PT409":
        if message in _STALE_MESSAGES:
            return HTTPException(409, detail={"code": "STALE_ASSESSMENT",
                                              "message": "Your assessment changed; regenerate your plans"})
        if message in _CONFLICT_MESSAGES:
            return HTTPException(409, detail={"code": "GENERATION_CONFLICT",
                                              "message": "Plan generation changed; reload and retry"})
        return HTTPException(409, detail={"code": "GENERATION_NOT_READY",
                                          "message": "Plans are still being prepared"})
    if code == "23505":
        return HTTPException(409, detail={"code": "GENERATION_CONFLICT",
                                          "message": "Plan generation changed; reload and retry"})
    return HTTPException(503, detail="Plan generation is unavailable")


def current_generation(rest: SupabaseREST, token: str, assessment_id: str) -> dict | None:
    """The active pair for this assessment, or the resumable draft."""
    rows = rest.get("plan_generation", token, {
        "select": _FIELDS,
        "assessment_id": f"eq.{assessment_id}",
        "state": _OPEN_STATES,
        "order": "version.desc",
        "limit": 2,
    })
    if len(rows) > 1:
        raise HTTPException(409, detail={"code": "GENERATION_CONFLICT",
                                         "message": "More than one plan generation is open"})
    if not rows:
        return None
    if rows[0].get("assessment_id") != assessment_id:
        raise HTTPException(403, detail="Plan generation access denied")
    return rows[0]


def is_current(generation: dict, assessment: dict) -> bool:
    return int(generation["assessment_revision"]) == int(assessment["revision"])


def has_any_generation(rest: SupabaseREST, token: str, assessment_id: str) -> bool:
    """Whether this assessment has ever produced a generation (any state)."""
    rows = rest.get("plan_generation", token, {
        "select": "generation_id",
        "assessment_id": f"eq.{assessment_id}",
        "limit": 1,
    })
    return bool(rows)


def readable_generation(
    rest: SupabaseREST, token: str, assessment: dict,
) -> dict | None:
    """An open generation that still matches the assessment revision."""
    generation = current_generation(rest, token, assessment["assessment_id"])
    if generation and is_current(generation, assessment):
        return generation
    return None


def read_status(
    rest: SupabaseREST, token: str, assessment_id: str, generation: dict | None,
) -> str | None:
    """State for a plan read; a lost active pair needs explicit regeneration."""
    if generation:
        return generation["state"]
    return "regeneration_required" if has_any_generation(rest, token, assessment_id) else None


def active_generation(rest: SupabaseREST, token: str, assessment: dict) -> dict | None:
    """The active pair only when it matches the current assessment revision."""
    generation = current_generation(rest, token, assessment["assessment_id"])
    if generation and generation["state"] == "active" and is_current(generation, assessment):
        return generation
    return None


def require_active_generation(rest: SupabaseREST, token: str, assessment: dict) -> dict:
    generation = active_generation(rest, token, assessment)
    if not generation or not generation.get("workout_plan_id"):
        raise HTTPException(409, detail={
            "code": "PLAN_REGENERATION_REQUIRED",
            "message": "Regenerate your nutrition and workout plans to continue",
        })
    return generation


def abandon_generation(user_id: str, generation_id: str, trusted: TrustedGeneration) -> None:
    try:
        trusted.abandon({"p_user_id": user_id, "p_generation_id": generation_id})
    except httpx.HTTPError:
        pass  # begin will refuse and the caller sees a conflict instead.


def ensure_draft(
    rest: SupabaseREST, token: str, user_id: str,
    assessment: dict, trusted: TrustedGeneration,
) -> dict:
    """Resume the current draft or open a new one; never returns an active pair."""
    generation = current_generation(rest, token, assessment["assessment_id"])
    if generation:
        if generation["assessment_revision"] > assessment["revision"]:
            raise stale_assessment()
        if generation["state"] == "draft":
            if is_current(generation, assessment):
                return generation
            # The assessment trigger normally supersedes older drafts.
            abandon_generation(user_id, generation["generation_id"], trusted)
    try:
        return trusted.begin({
            "p_user_id": user_id,
            "p_assessment_id": assessment["assessment_id"],
            "p_request_id": _request_id(),
            "p_revision": int(assessment["revision"]),
        })
    except httpx.HTTPStatusError as exc:
        code, message = _error(exc)
        if code == "PT409" and message == "A generation is already in progress":
            generation = current_generation(rest, token, assessment["assessment_id"])
            if generation and is_current(generation, assessment):
                return generation
        raise generation_failure(exc) from None


def _request_id() -> str:
    return str(uuid4())


def saved_plan(
    rest: SupabaseREST, token: str, table: str, id_field: str,
    generation: dict | None, assessment_id: str,
) -> dict | None:
    if not generation or not generation.get(id_field):
        return None
    rows = rest.get(table, token, {
        "select": "*", id_field: f"eq.{generation[id_field]}", "limit": 2,
    })
    if len(rows) > 1 or (rows and rows[0].get("assessment_id") != assessment_id):
        raise HTTPException(503, detail="Saved plan is unavailable")
    return rows[0] if rows else None


def activate_generation(
    user_id: str, generation_id: str, trusted: TrustedGeneration,
) -> dict | None:
    """Activate a complete pair; return None when another request is mid-save."""
    try:
        return trusted.activate({
            "p_user_id": user_id, "p_generation_id": generation_id,
        })
    except httpx.HTTPStatusError as exc:
        code, message = _error(exc)
        if code == "PT409" and message == "Generation is not ready":
            return None
        raise generation_failure(exc) from None
