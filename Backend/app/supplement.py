"""Rule-based supplement guidance using reviewed catalog content."""

from collections.abc import Iterator

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, StrictBool

from .assessment import owned_rows, upstream_error
from .profile import current_profile, get_rest, get_settings
from .supabase_client import SupabaseREST, TrustedSupplement

router = APIRouter(prefix="/api")


class SupplementConfirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    protein_gap_verified: StrictBool
    creatine_relevant_verified: StrictBool


def get_trusted_supplement() -> Iterator[TrustedSupplement]:
    settings = get_settings()
    key = settings.supabase_service_role_key

    if not key or key == settings.supabase_anon_key or key.startswith("sb_"):
        raise HTTPException(
            503, detail="Supplement service is not configured"
        )

    with httpx.Client(timeout=8) as client:
        yield TrustedSupplement(settings.project_url, key, client)



GOALS = {
    "lean-bulk": "Lean bulking",
    "cutting": "Cutting",
    "conditioning": "Conditioning",
    "maintenance": "Maintenance",
}


@router.get("/supplements")
def read_supplements(
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
) -> dict:
    token, user_id, _ = account

    try:
        assessments = owned_rows(rest, token, user_id)

        if not assessments:
            raise HTTPException(409, detail="Save your assessment first")

        assessment = assessments[0]
        adult = assessment["age"] >= 18

        catalog = rest.get("supplement", token)

        recommendations = rest.get(
            "supplement_recommendation",
            token,
            {
                "select": "supplement_id",
                "assessment_id": f'eq.{assessment["assessment_id"]}',
            },
        ) if adult else []

        recommended = {
            row["supplement_id"] for row in recommendations
        }

        return {
            "goal": GOALS[assessment["fitness_goal"]],
            "eligible": adult,
            "banner": "Supplements are optional. Prioritize food, sleep, and consistent training.",
            "checklist": [
                "Prioritize a balanced diet.",
                "Check whether you actually need a supplement.",
                "Review ingredients and safety precautions.",
                "Consult a qualified healthcare professional when unsure.",
            ],
            "items": [
                {
                    "id": row["supplement_id"],
                    "name": row["supplement_name"],
                    "tag": (
                        "Conditional recommendation"
                        if row["supplement_id"] in recommended
                        else "Educational guide"
                    ),
                    "why": row["benefits"] or "",
                    "safety": row["safety_precautions"] or "",
                }
                for row in catalog
            ],
        }

    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None

    
@router.get("/supplements/{supplement_id}")
def read_supplement(
    supplement_id: str,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
) -> dict:
    guide = read_supplements(account, rest)
    token, _, _ = account

    item = next(
        (s for s in guide["items"] if s["id"] == supplement_id),
        None,
    )

    if not item:
        raise HTTPException(404, detail="Supplement not found")

    try:
        rows = rest.get(
            "supplement",
            token,
            {"supplement_id": f"eq.{supplement_id}"},
        )

        if not rows:
            raise HTTPException(404, detail="Supplement not found")

        row = rows[0]

        return {
            "id": item["id"],
            "name": item["name"],
            "tag": item["tag"],
            "goal": guide["goal"],
            "whatItIs": [row["description"] or ""],
            "why": [row["benefits"] or ""],
            "how": [row["common_use"] or ""],
            "safety": [row["safety_precautions"] or ""],
            "clinician": [
                "Consult a qualified healthcare professional if you are under 18, pregnant, breastfeeding, taking medication, or managing a medical condition."
            ],
            "optionalNote": [
                "Supplements are optional and do not replace a balanced diet."
            ],
            "disclaimer": "Educational information only. Not medical advice.",
        }

    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


@router.post("/supplements/refresh")
def refresh_supplements(
    submission: SupplementConfirmation,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    trusted: TrustedSupplement = Depends(get_trusted_supplement),
) -> dict:
    token, user_id, _ = account

    try:
        assessments = owned_rows(rest, token, user_id)

        if not assessments:
            raise HTTPException(409, detail="Save your assessment first")

        assessment = assessments[0]

        if assessment["age"] < 18:
            raise HTTPException(
                403,
                detail="Only educational supplement guidance is available for minors",
            )

        trusted.refresh({
            "p_user_id": user_id,
            "p_assessment_id": assessment["assessment_id"],
            "p_protein_gap_verified": submission.protein_gap_verified,
            "p_creatine_relevant_verified": submission.creatine_relevant_verified,
        })

        return read_supplements(account, rest)

    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None