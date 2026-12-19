"""Deterministic guidance from reviewed catalog content and optional self-reports."""

from collections.abc import Iterator
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictInt, ValidationError

from .assessment import owned_rows, require_revision, stale_assessment, upstream_error
from .profile import current_profile, get_rest, get_settings
from .supabase_client import SupabaseREST, TrustedSupplement

router = APIRouter(prefix="/api")
Answer = Literal["yes", "no", "unsure"]
CONDITIONAL = {"protein", "creatine", "electrolytes"}
NAMES = {"protein": "Protein Powder", "creatine": "Creatine"}
GOALS = {
    "lean-bulk": ("Lean bulking", "protein creatine vitamin-d omega-3 magnesium multivitamins caffeine electrolytes"),
    "cutting": ("Cutting", "protein caffeine multivitamins electrolytes creatine vitamin-d omega-3 magnesium"),
    "conditioning": ("Conditioning", "electrolytes caffeine creatine protein omega-3 magnesium vitamin-d multivitamins"),
    "maintenance": ("Maintenance", "vitamin-d multivitamins omega-3 magnesium protein creatine electrolytes caffeine"),
}
LEVELS = {"beginner": "Beginner", "some": "Some experience", "experienced": "Experienced"}
STATUS = {
    "may_be_relevant": "May be relevant",
    "not_currently_indicated": "Not currently indicated",
    "educational_only": "Educational only",
    "professional_guidance_advised": "Professional guidance advised",
}
REASONS = {
    "confirmed_need": "may_be_relevant",
    "no_confirmed_need": "not_currently_indicated",
    "need_unconfirmed": "not_currently_indicated",
    "screening_incomplete": "not_currently_indicated",
    "consult_professional": "professional_guidance_advised",
}
MESSAGES = {
    "confirmed_need": "An optional guide for the need you reported. A completed check does not establish medical suitability.",
    "no_confirmed_need": "You reported that this need does not apply to you right now.",
    "need_unconfirmed": "You haven’t confirmed that this need applies to you.",
    "screening_incomplete": "Safety screening is incomplete. No personalized suggestion is available.",
    "consult_professional": "Ask a qualified healthcare professional before considering this supplement.",
    "education": "General information only. This item is never recommended by Kratos.",
}
DISCLAIMER = "Educational information only. This check does not establish medical suitability or replace professional advice."


class Needs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    protein: Answer | None = None
    creatine: Answer | None = None
    electrolytes: Answer | None = None


class Safety(Needs):
    general: Answer | None = None


class SupplementConfirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expectedRevision: Annotated[StrictInt, Field(ge=1, le=9223372036854775807)]
    needs: Needs = Field(default_factory=Needs)
    safety: Safety = Field(default_factory=Safety)


async def read_confirmation(request: Request) -> SupplementConfirmation:
    # FastAPI's default validation response includes the submitted input.
    # Parse here and return a fixed message so raw screening data is not echoed.
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 2048:
            raise HTTPException(413, detail="Screening form is too large")
        body.extend(chunk)
    try:
        return SupplementConfirmation.model_validate_json(body)
    except ValidationError:
        raise HTTPException(422, detail="Review the screening choices and try again") from None


def get_trusted_supplement() -> Iterator[TrustedSupplement]:
    settings = get_settings()
    key = settings.supabase_service_role_key
    if not key or key == settings.supabase_anon_key or key.startswith("sb_"):
        raise HTTPException(503, detail="Supplement service is not configured")
    with httpx.Client(timeout=8) as client:
        yield TrustedSupplement(settings.project_url, key, client)


def outcome(need: Answer | None, general: Answer | None, specific: Answer | None) -> str:
    if general in ("yes", "unsure") or specific in ("yes", "unsure"):
        return "consult_professional"
    if general is None or specific is None:
        return "screening_incomplete"
    if need == "no":
        return "no_confirmed_need"
    if need != "yes":
        return "need_unconfirmed"
    return "confirmed_need"


def assessment_for(rest, token, user_id):
    rows = owned_rows(rest, token, user_id)
    if not rows:
        raise HTTPException(409, detail={"code": "ASSESSMENT_REQUIRED", "message": "Save your assessment first"})
    return rows[0]


def guidance(rest, token, user_id, expected_revision=None):
    assessment = assessment_for(rest, token, user_id)
    require_revision(assessment, expected_revision)
    revision = assessment["revision"]
    adult = assessment["age"] >= 18
    goal, order = GOALS[assessment["fitness_goal"]]
    keys = order.split()
    catalog = rest.get("supplement", token, {"guide_key": f"in.({','.join(keys)})"})
    rows = {row["guide_key"]: row for row in catalog}
    if set(rows) != set(keys) or any(
        row["guide_type"] != ("conditional" if key in CONDITIONAL else "educational")
        for key, row in rows.items()
    ):
        raise HTTPException(503, detail="Reviewed supplement catalog is unavailable")

    saved = rest.get("supplement_recommendation", token, {
        "select": "supplement_id,recommendation_reason,assessment_revision",
        "assessment_id": f'eq.{assessment["assessment_id"]}',
        "assessment_revision": f"eq.{revision}",
    }) if adult else []
    decisions = {
        row["supplement_id"]: row["recommendation_reason"]
        for row in saved if row["assessment_revision"] == revision and row["recommendation_reason"] in REASONS
    }
    if expected_revision is not None or decisions:
        require_revision(assessment_for(rest, token, user_id), revision)

    items = []
    for key in keys:
        row = rows[key]
        supplement_id = row["supplement_id"]
        if key not in CONDITIONAL:
            status, reason = "educational_only", "education"
        else:
            reason = decisions.get(supplement_id, "screening_incomplete") if adult else "consult_professional"
            status = REASONS[reason]
        items.append({
            "id": supplement_id, "key": key, "name": NAMES.get(key, row["supplement_name"]),
            "status": status, "tag": STATUS[status], "reason": reason, "guidance": MESSAGES[reason],
            "why": row["benefits"] or "", "safety": row["safety_precautions"] or "",
        })
    guide = {
        "goal": goal, "experience": assessment["experience_level"], "eligible": adult,
        "assessmentRevision": revision,
        "banner": "Supplements are optional. Prioritize food, sleep, and consistent training.",
        "checklist": [
            "Prioritize a balanced diet.", "Check whether you actually need a supplement.",
            "Review ingredients and safety precautions.",
            "Consult a qualified healthcare professional when unsure.",
        ],
        "items": items,
    }
    return guide, rows


@router.get("/supplements")
def read_supplements(
    response: Response,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
) -> dict:
    response.headers["Cache-Control"] = "no-store"
    try:
        return guidance(rest, account[0], account[1])[0]
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.get("/supplements/{supplement_id}")
def read_supplement(
    supplement_id: str, response: Response,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
) -> dict:
    response.headers["Cache-Control"] = "no-store"
    try:
        guide, catalog = guidance(rest, account[0], account[1])
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None
    item = next((entry for entry in guide["items"] if entry["id"] == supplement_id), None)
    if item is None:
        raise HTTPException(404, detail="Supplement not found")
    row = catalog[item["key"]]
    experience = guide["experience"]
    detail = {
        **item, "goal": guide["goal"], "experience": LEVELS.get(experience, "Beginner"),
        "whatItIs": [row["description"] or ""], "why": [item["why"]], "safety": [item["safety"]],
        "clinician": [
            "Consult a qualified healthcare professional if you are under 18, pregnant, breastfeeding, taking medication, or managing a medical condition."
        ],
        "optionalNote": ["Supplements are optional and do not replace a balanced diet."],
        "disclaimer": DISCLAIMER,
        "source": {"title": row["source_title"], "url": row["source_url"]},
    }
    if experience in ("some", "experienced"):
        detail["how"] = [row["common_use"] or ""]
    if experience == "experienced":
        detail["evidenceNote"] = "Evidence depends on the product, people studied, and activity tested. See the source for context and limitations."
    return detail


@router.post("/supplements/refresh")
def refresh_supplements(
    response: Response,
    account: tuple[str, str, dict] = Depends(current_profile),
    submission: SupplementConfirmation = Depends(read_confirmation),
    rest: SupabaseREST = Depends(get_rest),
    trusted: TrustedSupplement = Depends(get_trusted_supplement),
) -> dict:
    response.headers["Cache-Control"] = "no-store"
    token, user_id, _ = account
    try:
        assessment = assessment_for(rest, token, user_id)
        require_revision(assessment, submission.expectedRevision)
        if assessment["age"] < 18:
            raise HTTPException(403, detail="Only educational supplement guidance is available for minors")

        decisions = {
            key: outcome(getattr(submission.needs, key), submission.safety.general, getattr(submission.safety, key))
            for key in sorted(CONDITIONAL)
        }
        trusted.refresh({
            "p_user_id": user_id, "p_assessment_id": assessment["assessment_id"],
            "p_expected_revision": submission.expectedRevision, "p_decisions": decisions,
        })
        return guidance(rest, token, user_id, submission.expectedRevision)[0]
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 409:
            raise stale_assessment() from None
        raise upstream_error(exc) from None
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None
