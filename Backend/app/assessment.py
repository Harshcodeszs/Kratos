from decimal import Decimal
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_validator, model_validator

from .profile import current_profile, get_rest
from .supabase_client import SupabaseREST
from .workout_generation import EQUIPMENT_CODES, FULL_GYM_BASE, LIMITATIONS

router = APIRouter(prefix="/api")
Day = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
Major = Literal[
    "dumbbells", "barbell", "kettlebell", "bench", "rack", "cable",
    "leg_press", "smith_machine", "pullup", "dip_bars", "mat",
    "resistance_bands", "stability_ball", "treadmill", "bike",
    "rowing_machine", "jump_rope", "custom", "none",
]
MaxWeight = Literal["kg-10", "kg-20", "kg-30", "kg-30-plus", "adjustable"]
EQUIPMENT_ALIASES = {
    "cable machine": "cable", "stationary bike": "bike",
    "resistance band": "resistance_bands", "resistance bands": "resistance_bands",
    "rowing machine": "rowing_machine", "rower": "rowing_machine",
    "squat rack": "rack", "pull-up bar": "pullup", "pull up bar": "pullup",
    "exercise mat": "mat", "yoga mat": "mat", "dumbbell": "dumbbells",
    "stationary bicycle": "bike", "exercise bike": "bike",
}


class Answers(BaseModel):
    model_config = ConfigDict(extra="forbid")

    age: Annotated[StrictInt, Field(ge=18, le=65)]
    sex: Literal["male", "female"]
    heightCm: Annotated[StrictInt, Field(ge=100, le=250)]
    weightKg: Annotated[Decimal, Field(ge=30, le=300, max_digits=5, decimal_places=2)]
    activity: Literal["sedentary", "light", "moderate", "very"]
    goal: Literal["lean-bulk", "cutting", "conditioning", "maintenance"]
    experience: Literal["beginner", "some", "experienced"]
    sessionMinutes: Literal[30, 45, 60, 75]
    days: Annotated[list[Day], Field(min_length=1, max_length=7)]
    equipment: Literal["full-gym", "limited", "dumbbells-mat", "bodyweight", "custom"]
    equipmentCustom: str | None = None
    equipmentMajor: list[Major] | None = None
    equipmentMajorCustom: str | None = None
    dumbbellMax: MaxWeight | None = None
    preferredTime: str

    @field_validator("equipmentMajor", mode="before")
    @classmethod
    def normalize_selected_equipment(cls, value):
        if not isinstance(value, list):
            return value
        return [EQUIPMENT_ALIASES.get(item.strip().lower(), item) if isinstance(item, str)
                else item for item in value]

    @field_validator("preferredTime")
    @classmethod
    def valid_time(cls, value: str) -> str:
        import re
        if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", value):
            raise ValueError("Use HH:MM time")
        return value

    @model_validator(mode="after")
    def validate_choices(self):
        if len(set(self.days)) != len(self.days):
            raise ValueError("Days must be distinct")
        if self.equipment == "custom":
            if not self.equipmentCustom or not 3 <= len(self.equipmentCustom.strip()) <= 200:
                raise ValueError("Describe custom equipment")
        elif self.equipmentCustom is not None:
            raise ValueError("Unexpected custom equipment")
        major = self.equipmentMajor
        if self.equipment in ("limited", "custom"):
            if not major or len(set(major)) != len(major) or ("none" in major and len(major) != 1):
                raise ValueError("Invalid major equipment")
        elif self.equipment == "full-gym" and major is not None:
            if (not major or len(set(major)) != len(major)
                    or any(item not in (EQUIPMENT_CODES - FULL_GYM_BASE) | {"custom", "none"} for item in major)
                    or ("none" in major and len(major) != 1)):
                raise ValueError("Select only additional full-gym equipment")
        elif major is not None:
            raise ValueError("Unexpected major equipment")
        if major and "custom" in major:
            if not self.equipmentMajorCustom or not 3 <= len(self.equipmentMajorCustom.strip()) <= 200:
                raise ValueError("Describe other major equipment")
        elif self.equipmentMajorCustom is not None:
            raise ValueError("Unexpected other major equipment")
        if self.equipment == "dumbbells-mat" or (major and "dumbbells" in major):
            if self.dumbbellMax is None:
                raise ValueError("Choose maximum dumbbell weight")
        elif self.dumbbellMax is not None:
            raise ValueError("Unexpected dumbbell weight")
        return self

    def database_values(self) -> dict:
        values = {
            "age": self.age, "sex": self.sex,
            "height": self.heightCm, "weight": float(self.weightKg),
            "activity_level": self.activity, "fitness_goal": self.goal,
            "experience_level": self.experience, "preferred_duration": self.sessionMinutes,
            "preferred_workout_time": self.preferredTime, "available_days": self.days,
            "available_equipment": {
                key: value for key, value in self.model_dump().items()
                if key in ("equipment", "equipmentCustom", "equipmentMajor", "equipmentMajorCustom", "dumbbellMax")
                and value is not None
            },
        }
        return values


class Submission(BaseModel):
    model_config = ConfigDict(extra="forbid")
    answers: Answers
    expectedRevision: Annotated[StrictInt, Field(ge=1)] | None = None


class LimitationsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    physicalLimitations: Annotated[list[str], Field(max_length=4)]
    expectedRevision: Annotated[StrictInt, Field(ge=1)]

    @field_validator("physicalLimitations")
    @classmethod
    def check_limitations(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value) or set(value) - LIMITATIONS:
            raise ValueError("Choose distinct supported movement restrictions")
        return value


def as_answers(row: dict) -> dict:
    return {
        "age": row["age"], "sex": row["sex"], "heightCm": row["height"],
        "weightKg": float(row["weight"]), "activity": row["activity_level"],
        "goal": row["fitness_goal"], "experience": row["experience_level"],
        "sessionMinutes": row["preferred_duration"], "days": row["available_days"],
        **row["available_equipment"], "preferredTime": str(row["preferred_workout_time"])[:5],
        **({"physicalLimitations": row["physical_limitations"]}
           if "physical_limitations" in row else {}),
    }


@router.patch("/assessment/limitations")
def save_limitations(
    submission: LimitationsUpdate,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
) -> dict:
    token, user_id, _ = account
    try:
        rows = owned_rows(rest, token, user_id)
        if not rows:
            raise HTTPException(409, detail="Save your assessment first")
        require_revision(rows[0], submission.expectedRevision)
        assessment_id = rows[0]["assessment_id"]
        changed = rest.patch("fitness_assessment", token, {
            "assessment_id": f"eq.{assessment_id}", "user_id": f"eq.{user_id}",
            "revision": f"eq.{submission.expectedRevision}",
        }, {"physical_limitations": submission.physicalLimitations})
        if not changed:
            raise stale_assessment()
        if len(changed) != 1 or changed[0].get("user_id") != user_id:
            raise HTTPException(403, detail="Assessment update denied")
        return {"physicalLimitations": changed[0]["physical_limitations"], "revision": changed[0]["revision"]}
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None


def owned_rows(rest: SupabaseREST, token: str, user_id: str) -> list[dict]:
    rows = rest.get("fitness_assessment", token, {
        "select": "*", "user_id": f"eq.{user_id}", "limit": 2,
    })
    if len(rows) > 1 or any(row.get("user_id") != user_id for row in rows):
        raise HTTPException(403, detail="Assessment access denied")
    return rows


def require_revision(assessment: dict | None, expected: int | None) -> None:
    if expected is not None and (not assessment or assessment["revision"] != expected):
        raise stale_assessment()


def stale_assessment() -> HTTPException:
    return HTTPException(409, detail={
        "code": "STALE_ASSESSMENT",
        "message": "Your assessment changed. Reload it before trying again.",
    })


def assessment_response(row: dict) -> dict:
    return {"answers": as_answers(row), "revision": row["revision"]}


def upstream_error(exc: httpx.HTTPError) -> HTTPException:
    if isinstance(exc, httpx.HTTPStatusError):
        status = exc.response.status_code
        if status == 401:
            return HTTPException(401, detail="Invalid session")
        if status == 403:
            return HTTPException(403, detail="Assessment access denied")
        if status in (400, 422):
            return HTTPException(422, detail="Invalid assessment")
        if status == 409:
            return HTTPException(409, detail="Assessment changed; please retry")
    return HTTPException(503, detail="Assessment service unavailable")


@router.get("/assessment")
def read_assessment(
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
) -> dict:
    token, user_id, _ = account
    try:
        rows = owned_rows(rest, token, user_id)
    except httpx.HTTPError as exc:
        raise upstream_error(exc) from None
    return assessment_response(rows[0]) if rows else {"answers": None}


@router.put("/assessment")
def save_assessment(
    submission: Submission,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
) -> dict:
    token, user_id, _ = account
    try:
        existing = owned_rows(rest, token, user_id)
        values = submission.answers.database_values()
        expected = submission.expectedRevision
        if existing:
            if expected is None:
                raise stale_assessment()
            require_revision(existing[0], expected)
            rows = rest.patch("fitness_assessment", token, {
                "user_id": f"eq.{user_id}",
                "assessment_id": f"eq.{existing[0]['assessment_id']}",
                "revision": f"eq.{expected}",
            }, values)
            if not rows:
                raise stale_assessment()
        else:
            require_revision(None, expected)
            rows = rest.post("fitness_assessment", token, {"user_id": user_id, **values})
    except httpx.HTTPError as exc:
        if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 409:
            raise stale_assessment() from None
        raise upstream_error(exc) from None
    if len(rows) != 1 or rows[0].get("user_id") != user_id:
        raise HTTPException(403, detail="Assessment save denied")
    return assessment_response(rows[0])
