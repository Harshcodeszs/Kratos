
from uuid import UUID, uuid4

import httpx
from datetime import datetime
from fastapi import Query
from . import avatar_storage
from fastapi import APIRouter, Depends, HTTPException, File, Response, UploadFile
from pydantic import BaseModel, ConfigDict, StrictBool, StrictStr
from pydantic import Field, StrictFloat, StrictInt
from typing import Literal
from starlette.concurrency import run_in_threadpool

from . import community_storage
from .profile import current_profile, get_rest, avatar_write_key, get_settings
from .supabase_client import SupabaseREST, TrustedCommunity
router = APIRouter(prefix="/api")
from .config import Settings


@router.get("/community/me/posts")
def get_my_posts(
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    settings: Settings = Depends(get_settings),
) -> dict:
    token, user_id, _ = account

    try:
        result = rest.rpc(
            "get_my_community_profile_posts",
            token,
            {"p_limit": 100},
        )

    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in (401, 403):
            raise HTTPException(
                exc.response.status_code,
                "Community access denied",
            ) from None

        raise HTTPException(
            503, "Community service unavailable"
        ) from None

    except httpx.HTTPError:
        raise HTTPException(
            503, "Community service unavailable"
        ) from None

    except (ValueError, TypeError):
        raise HTTPException(
            502, "Invalid community response"
        ) from None

    if (
        not isinstance(result, dict)
        or not isinstance(result.get("posts"), list)
        or not isinstance(result.get("postCount"), int)
    ):
        raise HTTPException(502, "Invalid community response")

    cache = {}
    for post in result["posts"]:
        if not isinstance(post, dict):
            raise HTTPException(502, "Invalid community response")

        url = sign_community_image(
            rest, settings, user_id, post.get("imagePath"), community_storage, cache
        )
        post["image"] = {"src": url, "alt": "Photo shared with this post"} if url else None

    return result


class AchievementFraming(BaseModel):
    model_config = ConfigDict(extra="forbid")
    x: StrictFloat | StrictInt = Field(default=50, ge=0, le=100, allow_inf_nan=False)
    y: StrictFloat | StrictInt = Field(default=50, ge=0, le=100, allow_inf_nan=False)
    zoom: StrictFloat | StrictInt = Field(default=1, ge=1, le=2.5, allow_inf_nan=False)


class AchievementCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    logId: UUID
    template: Literal["perf", "min", "streak"]
    photo: AchievementFraming = Field(default_factory=AchievementFraming)


def achievement_rpc(rest, settings, name, payload):
    """Trusted RPCs always validate the authenticated owner again in SQL."""
    key = avatar_write_key(settings)
    try:
        return rest.rpc(name, key, payload)
    except httpx.HTTPStatusError as exc:
        try:
            code = exc.response.json().get("code")
        except (ValueError, AttributeError):
            code = None
        status = {"PT403": 403, "PT404": 404, "PT409": 409, "PT422": 422}.get(code, 503)
        raise HTTPException(status, "Workout or photo unavailable. Check your selection and retry.") from None
    except (httpx.HTTPError, ValueError):
        raise HTTPException(503, "Achievement service unavailable") from None


@router.get("/community/workout-achievements")
def get_eligible_workout_achievements(response: Response,
                                    cursor: str | None = Query(None, max_length=150),
                                    limit: int = Query(10, ge=1, le=20),
                                    account=Depends(current_profile), rest=Depends(get_rest),
                                    settings=Depends(get_settings)):
    response.headers["Cache-Control"] = "private, no-store"
    payload = {"p_user_id": account[1], "p_limit": limit, "p_cursor_at": None, "p_cursor_id": None}
    if cursor is not None:
        try:
            stamp, log_id = cursor.split("|")
            parsed = datetime.fromisoformat(stamp)
            if parsed.utcoffset() is None:
                raise ValueError("Timezone required")
            payload.update(p_cursor_at=parsed.isoformat(), p_cursor_id=str(UUID(log_id)))
        except (ValueError, TypeError):
            raise HTTPException(422, "Invalid workout cursor") from None
    result = achievement_rpc(rest, settings, "list_eligible_workout_achievements", payload)
    try:
        items = result["items"]
        if not isinstance(items, list) or len(items) > limit:
            raise ValueError("Invalid items")
        for item in items:
            UUID(item["logId"])
            if not isinstance(item["summary"], dict):
                raise ValueError("Invalid summary")
        next_cursor = result.get("nextCursor")
        if next_cursor is not None:
            stamp = next_cursor["completedAt"]
            if datetime.fromisoformat(stamp).utcoffset() is None:
                raise ValueError("Invalid cursor timezone")
            next_cursor = f"{stamp}|{UUID(next_cursor['id'])}"
    except (KeyError, ValueError, TypeError, AttributeError):
        raise HTTPException(502, "Invalid eligible workouts response") from None
    return {"items": items, "nextCursor": next_cursor}


@router.get("/community/workout-achievements/{log_id}")
def get_workout_achievement(log_id: UUID, response: Response,
                           account=Depends(current_profile), rest=Depends(get_rest),
                           settings=Depends(get_settings)):
    response.headers["Cache-Control"] = "private, no-store"
    return achievement_rpc(rest, settings, "read_workout_achievement",
                           {"p_user_id": account[1], "p_log_id": str(log_id)})


class PostCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: StrictStr
    photoId: StrictStr | None = None
    streakBadge: StrictBool = False
    achievement: AchievementCreate | None = None


@router.post("/community/posts", status_code=201)
def create_post(
    payload: PostCreate,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    settings: Settings = Depends(get_settings),
) -> dict:
    token, user_id, identity = account
    caption = payload.text.strip()
    image = None

    if payload.streakBadge:
        raise HTTPException(422, "Streak badges are not supported yet")

    if len(caption) > 500:
        raise HTTPException(422, "Caption exceeds 500 characters")

    if payload.achievement is not None:
        achievement = payload.achievement
        existing = achievement_rpc(rest, settings, "read_workout_achievement",
                                   {"p_user_id": user_id, "p_log_id": str(achievement.logId)})
        if existing["publication"]["state"] != "unshared":
            return {"publication": {**existing["publication"], "created": False}}
        if payload.photoId is not None:
            try:
                photo_id = str(UUID(payload.photoId))
            except ValueError:
                raise HTTPException(422, "Invalid photo ID") from None
            key = avatar_write_key(settings)
            try:
                photo = TrustedCommunity(rest.url, key, rest.http).get_pending_photo(user_id, photo_id)
                path = f"{user_id}/{photo_id}.webp"
                if not photo or photo.get("image_path") != path:
                    retry = achievement_rpc(rest, settings, "read_workout_achievement",
                                            {"p_user_id": user_id, "p_log_id": str(achievement.logId)})
                    if retry["publication"]["state"] != "unshared":
                        return {"publication": {**retry["publication"], "created": False}}
                    raise HTTPException(409, "Photo unavailable")
                if not community_storage.object_exists(rest.http, rest.url, key, key, path):
                    raise HTTPException(409, "Photo unavailable")
            except httpx.HTTPError:
                raise HTTPException(503, "Photo service unavailable") from None
        else:
            photo_id = None
        result = achievement_rpc(rest, settings, "publish_workout_achievement", {
            "p_user_id": user_id, "p_log_id": str(achievement.logId),
            "p_template": achievement.template, "p_caption": caption, "p_photo_id": photo_id,
            "p_x": achievement.photo.x, "p_y": achievement.photo.y, "p_zoom": achievement.photo.zoom,
        })
        return {"publication": result}

    if not caption and payload.photoId is None:
        raise HTTPException(422, "A caption or photo is required")

    try:
        if payload.photoId is not None:
            try:
                photo_id = str(UUID(payload.photoId))
            except ValueError:
                raise HTTPException(422, "Invalid photo ID") from None

            key = avatar_write_key(settings)
            trusted = TrustedCommunity(rest.url, key, rest.http)

            photo = trusted.get_pending_photo(user_id, photo_id)

            if not photo:
                raise HTTPException(404, "Photo unavailable")

            if not isinstance(photo, dict) or not isinstance(
                photo.get("image_path"), str
            ):
                raise HTTPException(502, "Invalid community response")

            path = f"{user_id}/{photo_id}.webp"

            if photo["image_path"] != path:
                raise HTTPException(403, "Invalid photo ownership")

            if not community_storage.object_exists(
                rest.http, rest.url, key, key, path
            ):
                raise HTTPException(404, "Photo unavailable")

            url = community_storage.signed_url(
                rest.http, rest.url, key, key, path
            )

            image = {
                "src": url,
                "alt": "Photo shared with this post",
            }

            result = trusted.create_photo_post({
                "p_user_id": user_id,
                "p_photo_id": photo_id,
                "p_caption": caption,
            })

        else:
            result = rest.rpc(
                "create_community_post",
                token,
                {"p_caption": caption},
            )

        post_id = str(UUID(str(result)))

    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in (401, 403):
            raise HTTPException(403, "Community access denied") from None

        raise HTTPException(503, "Unable to create post") from None

    except httpx.HTTPError:
        raise HTTPException(503, "Community service unavailable") from None

    except (ValueError, TypeError):
        raise HTTPException(502, "Invalid community response") from None

    return {
        "post": {
            "id": post_id,
            "authorId": user_id,
            "author": identity["full_name"],
            "when": "Just now",
            "topic": "Community",
            "mine": True,
            "inFeed": True,
            "text": caption,
            "image": image,
            "streak": None,
            "likes": 0,
            "liked": False,
            "edited": False,
            "comments": [],
        }
    }

@router.post("/community/photos", status_code=201)
async def upload_community_photo(
    photo: UploadFile = File(...),
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    settings: Settings = Depends(get_settings),
) -> dict:
    _, user_id, _ = account
    key = avatar_write_key(settings)

    try:
        data = await photo.read(
            community_storage.MAX_INPUT_BYTES + 1
        )

        if len(data) > community_storage.MAX_INPUT_BYTES:
            raise HTTPException(413, "Photo exceeds 5 MB")

        image = await run_in_threadpool(
            community_storage.prepare_photo,
            data,
            photo.content_type or "",
        )

    except ValueError:
        raise HTTPException(422, "Invalid image") from None

    finally:
        await photo.close()

    photo_id = str(uuid4())
    path = f"{user_id}/{photo_id}.webp"
    trusted = TrustedCommunity(rest.url, key, rest.http)

    try:
        await run_in_threadpool(
            trusted.register_photo,
            {
                "photo_id": photo_id,
                "user_id": user_id,
                "image_path": path,
            },
        )

        await run_in_threadpool(
            community_storage.upload,
            rest.http, rest.url, key, key, path, image,
        )

        url = await run_in_threadpool(
            community_storage.signed_url,
            rest.http, rest.url, key, key, path,
        )

    except (httpx.HTTPError, ValueError):
        raise HTTPException(
            503, "Photo upload unavailable"
        ) from None

    return {"id": photo_id, "url": url}

class PostUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: StrictStr


@router.patch("/community/posts/{post_id}")
def update_post(
    post_id: UUID,
    payload: PostUpdate,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
) -> dict:
    token, _, _ = account
    caption = payload.text.strip()

    if len(caption) > 500:
        raise HTTPException(422, "Caption exceeds 500 characters")

    try:
        result = rest.rpc(
            "update_community_post",
            token,
            {
                "p_post_id": str(post_id),
                "p_caption": caption,
            },
        )
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in (401, 403):
            raise HTTPException(403, "Access denied") from None
        raise HTTPException(503, "Unable to update post") from None
    except httpx.HTTPError:
        raise HTTPException(503, "Community unavailable") from None
    except (ValueError, TypeError):
        raise HTTPException(502, "Invalid community response") from None

    if result is False:
        raise HTTPException(409, "Post unavailable or no valid changes")

    if result is not True:
        raise HTTPException(502, "Invalid community response")

    return {
        "post": {
            "id": str(post_id),
            "text": caption,
            "edited": True,
        }
    }

@router.delete("/community/posts/{post_id}")
def delete_post(
    post_id: UUID,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
) -> dict:
    token, _, _ = account

    try:
        result = rest.rpc(
            "delete_community_post",
            token,
            {"p_post_id": str(post_id)},
        )
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in (401, 403):
            raise HTTPException(403, "Access denied") from None
        raise HTTPException(503, "Unable to delete post") from None
    except httpx.HTTPError:
        raise HTTPException(503, "Community unavailable") from None
    except (ValueError, TypeError):
        raise HTTPException(502, "Invalid community response") from None

    if result is False:
        raise HTTPException(404, "Post unavailable")

    if result is not True:
        raise HTTPException(502, "Invalid community response")

    return {"ok": True}


class PostLikeUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    on: StrictBool


class CommentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: StrictStr


def interaction_rpc(rest, token, function, payload):
    try:
        return rest.rpc(function, token, payload)

    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in (401, 403):
            raise HTTPException(403, "Access denied") from None

        try:
            error = exc.response.json()
        except ValueError:
            error = {}

        if (
            exc.response.status_code == 404
            or (
                isinstance(error, dict)
                and error.get("code") == "P0002"
            )
        ):
            raise HTTPException(404, "Resource unavailable") from None

        raise HTTPException(503, "Interaction failed") from None

    except httpx.HTTPError:
        raise HTTPException(503, "Community unavailable") from None

    except (ValueError, TypeError):
        raise HTTPException(502, "Invalid community response") from None


@router.put("/community/posts/{post_id}/like")
def set_post_like(
    post_id: UUID,
    payload: PostLikeUpdate,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
):
    token, _, _ = account

    result = interaction_rpc(
        rest, token, "set_community_post_like",
        {"p_post_id": str(post_id), "p_on": payload.on},
    )

    if type(result) is not int or result < 0:
        raise HTTPException(502, "Invalid like count")

    return {"likes": result, "liked": payload.on}


@router.post("/community/posts/{post_id}/comments", status_code=201)
def add_post_comment(
    post_id: UUID,
    payload: CommentCreate,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
):
    token, user_id, identity = account
    text = payload.text.strip()

    if not 1 <= len(text) <= 300:
        raise HTTPException(422, "Comment must be 1–300 characters")

    result = interaction_rpc(
        rest, token, "add_community_comment",
        {"p_post_id": str(post_id), "p_text": text},
    )

    try:
        comment_id = str(UUID(str(result)))
    except (ValueError, TypeError):
        raise HTTPException(502, "Invalid comment response") from None

    return {
        "comment": {
            "id": comment_id,
            "authorId": user_id,
            "author": identity["full_name"],
            "text": text,
            "when": "Just now",
            "mine": True,
        }
    }


@router.delete("/community/comments/{comment_id}")
def delete_post_comment(
    comment_id: UUID,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
):
    token, _, _ = account

    result = interaction_rpc(
        rest, token, "delete_community_comment",
        {"p_comment_id": str(comment_id)},
    )

    if result is False:
        raise HTTPException(404, "Comment unavailable")

    if result is not True:
        raise HTTPException(502, "Invalid community response")

    return {"ok": True}

def sign_community_image(
    rest, settings, owner_id, path, storage, cache
):
    if not isinstance(path, str) or not owner_id:
        return None

    try:
        owner_id = str(UUID(str(owner_id)))
        image_id = str(
            UUID(path.split("/")[-1].removesuffix(".webp"))
        )

        if path != f"{owner_id}/{image_id}.webp":
            return None

        cache_key = (storage.__name__, path)

        if cache_key not in cache:
            key = avatar_write_key(settings)

            cache[cache_key] = storage.signed_url(
                rest.http, rest.url, key, key, path
            )

        return cache[cache_key]

    except (httpx.HTTPError, HTTPException, ValueError):
        return None


def format_community_post(post, rest, settings, cache):
    if not isinstance(post, dict):
        raise HTTPException(502, "Invalid community response")

    author_id = post.get("authorId")

    avatar = sign_community_image(
        rest, settings,
        author_id,
        post.get("authorAvatarPath"),
        avatar_storage,
        cache,
    )

    photo = sign_community_image(
        rest, settings,
        author_id,
        post.get("imagePath"),
        community_storage,
        cache,
    )

    comments = []

    for comment in post.get("comments", []):
        comments.append({
            "id": comment["id"],
            "authorId": comment.get("authorId"),
            "author": comment.get("author"),
            "authorAvatar": sign_community_image(
                rest, settings,
                comment.get("authorId"),
                comment.get("authorAvatarPath"),
                avatar_storage,
                cache,
            ),
            "text": comment.get("text", ""),
            "createdAt": comment.get("createdAt"),
            "when": format_community_date(
                comment.get("createdAt")
            ),
            "mine": comment.get("mine", False),
        })

    return {
        "id": post["id"],
        "authorId": author_id,
        "author": post.get("author"),
        "authorAvatar": avatar,
        "trainingSince": post.get("trainingSince"),
        "createdAt": post.get("createdAt"),
        "when": format_community_date(post.get("createdAt")),
        "topic": "Community",
        "text": post.get("caption") or "",
        "image": {
            "src": photo,
            "alt": "Community post photo",
        } if photo else None,
        "streak": post.get("streak"),
        "achievement": post.get("achievement"),
        "likes": post.get("likes", 0),
        "liked": post.get("liked", False),
        "mine": post.get("mine", False),
        "edited": post.get("edited", False),
        "comments": comments,
        "following": False,
        "saved": False,
        "inFeed": True,
    }


def format_community_date(value):
    if not value:
        return ""

    try:
        return datetime.fromisoformat(
            value.replace("Z", "+00:00")
        ).strftime("%b %d, %Y")
    except (ValueError, TypeError, AttributeError):
        return ""


@router.get("/community/authors/{member_id}/profile")
def get_member_profile(
    member_id: UUID,
    response: Response,
    cursor: str | None = Query(None, max_length=150),
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    settings: Settings = Depends(get_settings),
) -> dict:
    response.headers["Cache-Control"] = "private, no-store"
    payload = {
        "p_viewer_id": account[1],
        "p_member_id": str(member_id),
        "p_cursor_at": None,
        "p_cursor_id": None,
    }
    if cursor is not None:
        try:
            timestamp, post_id = cursor.split("|")
            timestamp = datetime.fromisoformat(timestamp)
            if timestamp.utcoffset() is None:
                raise ValueError("Timezone required")
            payload.update(p_cursor_at=timestamp.isoformat(), p_cursor_id=str(UUID(post_id)))
        except ValueError:
            raise HTTPException(422, "Invalid member post cursor") from None

    key = avatar_write_key(settings)
    try:
        result = SupabaseREST(rest.url, key, rest.http).rpc(
            "read_community_member_profile", key, payload
        )
    except httpx.HTTPStatusError as exc:
        try:
            error = exc.response.json()
        except ValueError:
            error = {}
        code = error.get("code") if isinstance(error, dict) else None
        if code == "P0002":
            raise HTTPException(404, "Member unavailable") from None
        if code == "42501":
            raise HTTPException(403, "Access denied") from None
        raise HTTPException(503, "Member profile service unavailable") from None
    except httpx.HTTPError:
        raise HTTPException(503, "Member profile service unavailable") from None
    except ValueError:
        raise HTTPException(502, "Invalid member profile response") from None

    member = result.get("profile") if isinstance(result, dict) else None
    if not isinstance(member, dict) or member.get("id") != str(member_id):
        raise HTTPException(502, "Invalid member profile response")
    posts = result.get("posts")
    if not isinstance(posts, list) or len(posts) > 10 or any(
        not isinstance(post, dict) or post.get("authorId") != str(member_id) or not post.get("id")
        for post in posts
    ):
        raise HTTPException(502, "Invalid member posts response")

    next_cursor = result.get("nextCursor")
    if next_cursor is not None:
        try:
            timestamp = datetime.fromisoformat(next_cursor["createdAt"])
            if timestamp.utcoffset() is None:
                raise ValueError("Timezone required")
            next_cursor = f"{timestamp.isoformat()}|{UUID(next_cursor['id'])}"
        except (KeyError, ValueError, TypeError, AttributeError):
            raise HTTPException(502, "Invalid member post cursor response") from None

    cache = {}
    cards = []
    for post in posts:
        photo = sign_community_image(
            rest, settings, member_id, post.get("imagePath"), community_storage, cache
        )
        cards.append({
            "id": post["id"],
            "when": format_community_date(post.get("createdAt")),
            "text": post.get("caption") or "",
            "image": {"src": photo, "alt": "Community post photo"} if photo else None,
            "edited": post.get("edited", False),
            "streak": post.get("streak"),
            "achievement": post.get("achievement"),
        })
    return {
        "profile": {
            "id": str(member_id),
            "name": member.get("name"),
            "avatar": sign_community_image(
                rest, settings, member_id, member.get("avatarPath"), avatar_storage, cache
            ),
            "bio": member.get("bio"),
            "coverBg": member.get("coverBg"),
            "trainingSince": member.get("trainingSince"),
            "postCount": member.get("postCount"),
        },
        "posts": cards,
        "nextCursor": next_cursor,
    }


@router.get("/community/posts")
def get_community_feed(
    tab: str = Query("foryou"),
    cursor: str | None = Query(None, max_length=150),
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    settings: Settings = Depends(get_settings),
) -> dict:
    token, _, _ = account

    if tab not in ("foryou", "mine"):
        raise HTTPException(422, "Invalid feed tab")

    payload = {
        "p_tab": tab,
        "p_limit": 10,
        "p_cursor_at": None,
        "p_cursor_id": None,
    }

    if cursor is not None:
        try:
            created_at, post_id = cursor.split("|")
            timestamp = datetime.fromisoformat(created_at)

            if timestamp.tzinfo is None:
                raise ValueError("Timezone required")

            payload["p_cursor_at"] = timestamp.isoformat()
            payload["p_cursor_id"] = str(UUID(post_id))

        except (ValueError, TypeError):
            raise HTTPException(422, "Invalid feed cursor") from None

    result = interaction_rpc(
        rest, token, "get_community_feed", payload
    )

    if (
        not isinstance(result, dict)
        or not isinstance(result.get("posts"), list)
    ):
        raise HTTPException(502, "Invalid feed response")

    cache = {}

    posts = [
        format_community_post(post, rest, settings, cache)
        for post in result["posts"]
    ]

    next_cursor = result.get("nextCursor")

    if next_cursor is not None:
        try:
            next_cursor = (
                f"{next_cursor['createdAt']}|"
                f"{UUID(next_cursor['id'])}"
            )
        except (KeyError, ValueError, TypeError, AttributeError):
            raise HTTPException(502, "Invalid cursor response") from None

    return {
        "posts": posts,
        "nextCursor": next_cursor,
        "summary": result.get("summary"),
    }


@router.get("/community/posts/{post_id}")
def get_community_post(
    post_id: UUID,
    account: tuple[str, str, dict] = Depends(current_profile),
    rest: SupabaseREST = Depends(get_rest),
    settings: Settings = Depends(get_settings),
) -> dict:
    token, _, _ = account

    result = interaction_rpc(
        rest,
        token,
        "get_community_post",
        {"p_post_id": str(post_id)},
    )

    if (
        not isinstance(result, dict)
        or not isinstance(result.get("post"), dict)
    ):
        raise HTTPException(502, "Invalid post response")

    return {
        "post": format_community_post(
            result["post"], rest, settings, {}
        )
    }
