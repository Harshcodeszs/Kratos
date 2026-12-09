from collections.abc import Iterator
from datetime import date
from functools import lru_cache
import re
from uuid import uuid4

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator
from starlette.concurrency import run_in_threadpool

from .auth import TokenVerifier
from .avatar_storage import MAX_INPUT_BYTES, object_exists, prepare_avatar, remove, signed_url, upload
from .config import Settings
from .supabase_client import SupabaseREST

router = APIRouter(prefix="/api")
_COVERS = {"crimson-glow", "ember", "night", "steel-red"}
_AVATAR_PATH = re.compile(r"[0-9a-f-]{36}/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}[.]webp\Z")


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


def avatar_write_key(settings: Settings) -> str:
    key = settings.supabase_service_role_key
    if not key or key == settings.supabase_anon_key or key.startswith("sb_"):
        raise HTTPException(503, detail="Avatar persistence is not configured")
    return key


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


def personal_row(account: tuple[str, str, dict], rest: SupabaseREST) -> dict:
    token, user_id, _ = account
    try:
        rows = rest.get("app_user", token, {
            "select": "user_id,avatar_path,bio,cover_preset,training_since",
            "user_id": f"eq.{user_id}", "limit": 1,
        })
    except httpx.HTTPError:
        raise HTTPException(503, detail="Profile unavailable") from None
    if len(rows) != 1 or rows[0].get("user_id") != user_id:
        raise HTTPException(403, detail="Profile unavailable")
    return rows[0]


def personal_response(account: tuple[str, str, dict], rest: SupabaseREST) -> dict:
    token, user_id, identity = account
    row = personal_row(account, rest)
    path = row.get("avatar_path")
    avatar = None
    if path:
        if not _AVATAR_PATH.fullmatch(path) or not path.startswith(f"{user_id}/"):
            raise HTTPException(503, detail="Avatar unavailable")
        try:
            avatar = signed_url(rest.http, rest.url, rest.anon_key, token, path)
        except (httpx.HTTPError, ValueError):
            raise HTTPException(503, detail="Avatar unavailable") from None
    since = row.get("training_since")
    return {**response_profile(identity), "details": {
        "avatar": avatar, "avatarPath": path, "bio": row.get("bio") or "",
        "since": str(since)[:7] if since else None,
        "coverBg": row.get("cover_preset") or "crimson-glow",
    }}


@router.get("/me/profile")
def profile(account: tuple[str, str, dict] = Depends(current_profile),
            rest: SupabaseREST = Depends(get_rest)) -> dict:
    return personal_response(account, rest)


class PersonalUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    bio: str | None = None
    coverBg: str | None = None
    trainingSince: str | None = None
    avatarPath: str | None = None

    @field_validator("bio")
    @classmethod
    def check_bio(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("Bio cannot be null")
        value = value.strip()
        if len(value) > 160:
            raise ValueError("Bio is too long")
        return value

    @field_validator("coverBg")
    @classmethod
    def check_cover(cls, value: str | None) -> str:
        if value not in _COVERS:
            raise ValueError("Unknown cover preset")
        return value

    @field_validator("trainingSince")
    @classmethod
    def check_since(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", value):
            raise ValueError("Invalid training month")
        month = date.fromisoformat(f"{value}-01")
        if month > date.today() or month.year < date.today().year - 60:
            raise ValueError("Invalid training month")
        return month.isoformat()


@router.patch("/me/profile")
def update_personal(changes: PersonalUpdate,
                    account: tuple[str, str, dict] = Depends(current_profile),
                    rest: SupabaseREST = Depends(get_rest),
                    settings: Settings = Depends(get_settings)) -> dict:
    token, user_id, _ = account
    old = personal_row(account, rest)
    fields = {"bio": "bio", "coverBg": "cover_preset",
              "trainingSince": "training_since", "avatarPath": "avatar_path"}
    values = {fields[k]: v for k, v in changes.model_dump(exclude_unset=True).items()}
    if not values:
        raise HTTPException(422, detail="No fields to update")
    path = values.get("avatar_path")
    if path is not None and "avatar_path" in values:
        if not _AVATAR_PATH.fullmatch(path) or not path.startswith(f"{user_id}/"):
            raise HTTPException(422, detail={"code": "VALIDATION", "fields": {"avatar": "Invalid picture"}})
        try:
            if not object_exists(rest.http, rest.url, rest.anon_key, token, path):
                raise HTTPException(422, detail={"code": "VALIDATION", "fields": {"avatar": "Picture not found"}})
        except httpx.HTTPError:
            raise HTTPException(503, detail="Avatar unavailable") from None
    try:
        if "avatar_path" in values:
            # A trusted write is necessary only when attaching/removing an avatar.
            # Keep the allowlist above and filter both owner and active status.
            key = avatar_write_key(settings)
            writer = SupabaseREST(rest.url, key, rest.http)
            rows = writer.patch("app_user", key, {
                "user_id": f"eq.{user_id}", "account_status": "eq.active",
            }, values)
        else:
            rows = rest.patch("app_user", token, {"user_id": f"eq.{user_id}"}, values)
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in (400, 409):
            raise HTTPException(422, detail="Invalid profile values") from None
        if exc.response.status_code in (401, 403):
            raise HTTPException(exc.response.status_code, detail="Profile update denied") from None
        raise HTTPException(503, detail="Profile service unavailable") from None
    except httpx.HTTPError:
        raise HTTPException(503, detail="Profile service unavailable") from None
    if len(rows) != 1 or rows[0].get("user_id") != user_id:
        raise HTTPException(403, detail="Profile update denied")
    old_path = old.get("avatar_path")
    if ("avatar_path" in values and old_path and old_path != path
            and _AVATAR_PATH.fullmatch(old_path) and old_path.startswith(f"{user_id}/")):
        try:
            remove(rest.http, rest.url, key, key, old_path)
        except httpx.HTTPError:
            pass  # A failed cleanup must not roll back an already saved profile.
    return personal_response(account, rest)


@router.post("/me/avatar")
async def upload_personal_avatar(request: Request,
                                 account: tuple[str, str, dict] = Depends(current_profile),
                                 rest: SupabaseREST = Depends(get_rest),
                                 settings: Settings = Depends(get_settings)) -> dict:
    token, user_id, _ = account
    key = avatar_write_key(settings)
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type not in ("image/jpeg", "image/png", "image/webp", "image/gif"):
        raise HTTPException(422, detail={"code": "INVALID_TYPE", "message": "Use an image"})
    if int(request.headers.get("content-length") or 0) > MAX_INPUT_BYTES:
        raise HTTPException(413, detail={"code": "TOO_LARGE", "message": "Photo exceeds 5 MB"})
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_INPUT_BYTES:
            raise HTTPException(413, detail={"code": "TOO_LARGE", "message": "Photo exceeds 5 MB"})
    try:
        image = await run_in_threadpool(prepare_avatar, bytes(data), content_type)
    except ValueError:
        raise HTTPException(422, detail={"code": "INVALID_TYPE", "message": "Invalid image"}) from None
    path = f"{user_id}/{uuid4()}.webp"
    try:
        await run_in_threadpool(upload, rest.http, rest.url, key, key, path, image)
        url = await run_in_threadpool(signed_url, rest.http, rest.url, rest.anon_key, token, path)
    except httpx.HTTPError:
        raise HTTPException(503, detail={"code": "UPLOAD_FAILED", "message": "Photo unavailable"}) from None
    return {"path": path, "url": url}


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
