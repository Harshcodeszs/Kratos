from collections.abc import Iterator
from functools import lru_cache

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator

from .auth import TokenVerifier
from .config import Settings
from .supabase_client import SupabaseREST

router = APIRouter(prefix="/api")


@lru_cache
def get_settings() -> Settings:
    return Settings()


@lru_cache
def get_verifier() -> TokenVerifier:
    return TokenVerifier(get_settings().jwt_issuer)


def get_rest() -> Iterator[SupabaseREST]:
    settings = get_settings()
    with httpx.Client(timeout=8) as client:
        yield SupabaseREST(settings.project_url, settings.supabase_anon_key, client)


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(default=None, min_length=2, max_length=100)
    timezone: str | None = Field(default=None, min_length=1, max_length=64)
    notificationsEnabled: StrictBool | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str | None) -> str | None:
        if value is None:
            raise ValueError("Name cannot be null")
        name = value.strip()
        if len(name) < 2:
            raise ValueError("Name must have at least two characters")
        return name

    @field_validator("timezone")
    @classmethod
    def check_zone_shape(cls, value: str | None) -> str | None:
        # PostgreSQL's valid_iana_timezone() is the authority; its catalog
        # includes Etc/GMT+2 and other names a hand-written regex would miss.
        if value is None or not value.strip() or any(ch.isspace() or ord(ch) < 32 for ch in value):
            raise ValueError("Invalid timezone")
        return value

    @field_validator("notificationsEnabled")
    @classmethod
    def no_null_notifications(cls, value: bool | None) -> bool:
        if value is None:
            raise ValueError("Notification preference cannot be null")
        return value


def current_profile(
    authorization: str | None = Header(default=None),
    verifier: TokenVerifier = Depends(get_verifier),
    rest: SupabaseREST = Depends(get_rest),
) -> tuple[str, str, dict]:
    if not authorization or not authorization.startswith("Bearer ") or authorization.count(" ") != 1:
        raise HTTPException(401, detail="Authentication required")
    token = authorization[7:]
    try:
        user_id = verifier.verify(token)
    except ValueError:
        raise HTTPException(401, detail="Invalid session") from None
    try:
        rows = rest.get("app_user", token, {"select": "user_id,full_name,email,role,account_status,timezone,notifications_enabled", "user_id": f"eq.{user_id}"})
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 401:
            raise HTTPException(401, detail="Invalid session") from None
        if exc.response.status_code == 403:
            raise HTTPException(403, detail="Account unavailable") from None
        raise HTTPException(503, detail="Profile service unavailable") from None
    except httpx.HTTPError:
        raise HTTPException(503, detail="Profile service unavailable") from None
    if len(rows) != 1 or rows[0]["user_id"] != user_id or rows[0].get("account_status") != "active":
        raise HTTPException(403, detail="Account unavailable")
    return token, user_id, rows[0]


def response_profile(row: dict, *, include_id: bool = False) -> dict:
    result = {
        "name": row["full_name"], "email": row["email"],
        "timezone": row["timezone"],
        "notificationsEnabled": row["notifications_enabled"],
    }
    if include_id:
        result = {"id": row["user_id"], **result, "role": row["role"]}
    return result


@router.get("/me")
def me(account: tuple[str, str, dict] = Depends(current_profile)) -> dict:
    return response_profile(account[2], include_id=True)


@router.get("/me/profile")
def profile(account: tuple[str, str, dict] = Depends(current_profile)) -> dict:
    return response_profile(account[2])


@router.patch("/me")
def update_profile(
    changes: ProfileUpdate,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
) -> dict:
    token, user_id, _ = account
    fields = {"name": "full_name", "timezone": "timezone", "notificationsEnabled": "notifications_enabled"}
    values = {fields[k]: v for k, v in changes.model_dump(exclude_unset=True).items()}
    if not values:
        raise HTTPException(422, detail="No fields to update")
    try:
        rows = rest.patch("app_user", token, {"user_id": f"eq.{user_id}"}, values)
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in (400, 409):
            raise HTTPException(422, detail="Invalid profile values") from None
        if exc.response.status_code == 401:
            raise HTTPException(401, detail="Invalid session") from None
        if exc.response.status_code == 403:
            raise HTTPException(403, detail="Profile update denied") from None
        raise HTTPException(503, detail="Profile service unavailable") from None
    except httpx.HTTPError:
        raise HTTPException(503, detail="Profile service unavailable") from None
    if len(rows) != 1 or rows[0]["user_id"] != user_id:
        raise HTTPException(403, detail="Profile update denied")
    return response_profile(rows[0])
