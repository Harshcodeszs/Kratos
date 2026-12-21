"""Authenticated active-plan export. All persistence access is read-only."""
from datetime import datetime
from threading import BoundedSemaphore
from typing import Annotated
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Response

from .assessment import owned_rows, require_revision, upstream_error
from .nutrition import goal_for
from .plan_generation import active_generation, saved_plan
from .profile import current_profile, get_rest
from .supabase_client import SupabaseREST
from .workout import read_saved as read_workout
from .pdf_export.document import render_pdf, PdfLimitError

router = APIRouter(prefix="/api")
_renders = BoundedSemaphore(2)


def conflict(code="PLAN_REGENERATION_REQUIRED", message="Only current active plans can be exported."):
    return HTTPException(409, detail={"code": code, "message": message})


def snapshot(rest, token, user_id, revision):
    rows = owned_rows(rest, token, user_id)
    assessment = rows[0] if rows else None
    require_revision(assessment, revision)
    generation = active_generation(rest, token, assessment) if assessment else None
    if not generation or not generation.get("nutrition_id") or not generation.get("workout_plan_id"):
        raise conflict()
    identity = tuple(generation[key] for key in ("generation_id", "nutrition_id", "workout_plan_id", "assessment_revision"))
    return assessment, generation, identity


@router.get("/plan/pdf")
def download_plan(
    assessment_revision: Annotated[int, Query(alias="assessmentRevision", ge=1)],
    nutrition: Annotated[int, Query(ge=0, le=1)] = 1,
    workout: Annotated[int, Query(ge=0, le=1)] = 1,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
):
    if not nutrition and not workout:
        raise HTTPException(422, detail={"code": "PDF_SELECTION", "message": "Choose at least one plan."})
    if not _renders.acquire(blocking=False):
        raise HTTPException(503, detail={"code": "PDF_BUSY", "message": "PDF export is busy. Please try again."})
    try:
        token, user_id, profile = account
        assessment, generation, identity = snapshot(rest, token, user_id, assessment_revision)
        goal = goal_for(assessment)
        exported = datetime.now(ZoneInfo(profile.get("timezone") or "UTC"))
        data = {"name": profile["full_name"], "goal": goal["label"], "experience": goal["level"],
                "exported": exported.strftime("%B %d, %Y").replace(" 0", " ")}
        for include, table, field, key in [
            (nutrition, "nutrition_plan", "nutrition_id", "nutrition"),
            (workout, "workout_plan", "workout_plan_id", "workout"),
        ]:
            if include:
                row = saved_plan(rest, token, table, field, generation, assessment["assessment_id"])
                if not row:
                    raise HTTPException(503, detail={"code": "PDF_PLAN_UNAVAILABLE", "message": "Saved plan is unavailable. Check your plan and try again."})
                data[key] = row if key == "nutrition" else read_workout(rest, token, row)
        output = render_pdf(data, nutrition=bool(nutrition), workout=bool(workout))
        if snapshot(rest, token, user_id, assessment_revision)[2] != identity:
            raise conflict("PLAN_CHANGED", "Your plans changed. Check them before exporting again.")
        kind = "fitness" if nutrition and workout else "nutrition" if nutrition else "workout"
        return Response(output, media_type="application/pdf", headers={
            "Content-Disposition": f'attachment; filename="kratos-{kind}-plan-{exported:%Y-%m-%d}.pdf"',
            "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
        })
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None
    except PdfLimitError as exc:
        raise HTTPException(422, detail={"code": "PDF_LIMIT", "message": str(exc)}) from None
    except (KeyError, TypeError, ValueError, OverflowError):
        raise HTTPException(503, detail={"code": "PDF_PLAN_UNAVAILABLE", "message": "Saved plan could not be exported. Check it and try again."}) from None
    finally:
        _renders.release()
