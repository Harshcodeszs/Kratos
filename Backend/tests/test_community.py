
import json
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app import community, profile
from app.supabase_client import SupabaseREST

USER = str(uuid4())
MEMBER = str(uuid4())


def member_path(member_id=MEMBER):
    return f"/api/community/authors/{member_id}/profile"

SAMPLE = {
    "postCount": 1,
    "posts": [{
        "id": str(uuid4()),
        "caption": "My first workout!",
        "imagePath": None,
        "image": None,
        "createdAt": "2026-12-09T10:00:00+00:00",
        "edited": False,
        "streak": 3,
        "likes": 5,
        "liked": True,
        "comments": [],
    }],
}


def test_member_requires_authentication(client):
    http, requests, _ = client
    assert http.get(member_path()).status_code == 401
    assert requests == []


@pytest.mark.parametrize(("status", "code", "expected"), [
    (400, "P0002", 404), (404, "PGRST202", 503), (403, "42501", 403),
])
def test_member_rpc_failure_is_sanitized(client, monkeypatch, status, code, expected):
    http, _, state = client
    monkeypatch.setattr(community, "avatar_write_key", lambda _: "service-test-key")
    state.update(status=status, member_payload={"code": code, "message": "private details"})
    response = http.get(member_path(), headers={"Authorization": "Bearer valid"})
    assert response.status_code == expected
    assert "private details" not in response.text


def test_member_only_signs_owned_paths_and_returns_allowlisted_fields(client, monkeypatch):
    http, requests, state = client
    avatar = f"{MEMBER}/{uuid4()}.webp"
    mismatch = f"{USER}/{uuid4()}.webp"
    post_id = str(uuid4())
    created = "2026-12-09T10:00:00+00:00"
    state["member_payload"] = {
        "profile": {"id": MEMBER, "name": "Member", "bio": "Training", "coverBg": "night",
                    "trainingSince": "2025-04", "avatarPath": avatar, "postCount": 11,
                    "email": "private@example.test", "fitnessAssessment": {"weight": 70}},
        "posts": [{"id": post_id, "authorId": MEMBER, "caption": "A visible post",
                   "imagePath": mismatch, "createdAt": created}],
        "nextCursor": {"id": post_id, "createdAt": created},
    }
    monkeypatch.setattr(community, "avatar_write_key", lambda _: "service-test-key")
    monkeypatch.setattr(community.avatar_storage, "signed_url", lambda *args: "https://signed.example/avatar")
    monkeypatch.setattr(community.community_storage, "signed_url", lambda *args: pytest.fail("Cross-owner path signed"))
    response = http.get(member_path(), headers={"Authorization": "Bearer valid"},
                        params={"cursor": f"{created}|{post_id}"})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "private, no-store"
    result = response.json()
    assert result["profile"] == {"id": MEMBER, "name": "Member", "bio": "Training",
                                 "coverBg": "night", "trainingSince": "2025-04",
                                 "avatar": "https://signed.example/avatar", "postCount": 11}
    assert result["posts"][0]["image"] is None
    assert result["posts"][0]["text"] == "A visible post"
    assert result["nextCursor"] == f"{created}|{post_id}"
    assert avatar not in response.text and mismatch not in response.text
    rpc = requests[-1]
    assert rpc.headers["authorization"] == "Bearer service-test-key"
    assert json.loads(rpc.content) == {"p_viewer_id": USER, "p_member_id": MEMBER,
                                      "p_cursor_at": created, "p_cursor_id": post_id}


def test_invalid_member_cursor_never_calls_the_privileged_rpc(client):
    http, requests, _ = client
    response = http.get(member_path(), headers={"Authorization": "Bearer valid"}, params={"cursor": "bad"})
    assert response.status_code == 422
    assert not any("/rpc/" in request.url.path for request in requests)


@pytest.mark.parametrize("signing_works", [True, False])
def test_member_post_media_is_optional_even_for_an_authorized_path(client, monkeypatch, signing_works):
    http, _, state = client
    photo = f"{MEMBER}/{uuid4()}.webp"
    state["member_payload"] = {
        "profile": {"id": MEMBER, "name": "Member", "postCount": 1},
        "posts": [{"id": str(uuid4()), "authorId": MEMBER, "caption": "Keep this post", "imagePath": photo}],
        "nextCursor": None,
    }
    monkeypatch.setattr(community, "avatar_write_key", lambda _: "service-test-key")

    def sign(*args):
        assert args[-1] == photo
        if not signing_works:
            raise httpx.ConnectError("Storage unavailable")
        return "https://signed.example/photo"

    monkeypatch.setattr(community.community_storage, "signed_url", sign)
    response = http.get(member_path(), headers={"Authorization": "Bearer valid"})
    assert response.status_code == 200
    post = response.json()["posts"][0]
    assert post["text"] == "Keep this post"
    assert post["image"] == ({"src": "https://signed.example/photo", "alt": "Community post photo"} if signing_works else None)


@pytest.mark.parametrize("storage_response", [[], {"signedURL": 7}])
def test_malformed_member_avatar_response_keeps_the_profile_visible(client, monkeypatch, storage_response):
    http, _, state = client
    state["member_payload"] = {
        "profile": {"id": MEMBER, "name": "Member", "avatarPath": f"{MEMBER}/{uuid4()}.webp"},
        "posts": [],
        "nextCursor": None,
    }
    state["avatar_signature"] = storage_response
    monkeypatch.setattr(community, "avatar_write_key", lambda _: "service-test-key")
    response = http.get(member_path(), headers={"Authorization": "Bearer valid"})
    assert response.status_code == 200
    assert response.json()["profile"]["name"] == "Member"
    assert response.json()["profile"]["avatar"] is None


@pytest.mark.parametrize("signing_configured", [True, False])
def test_own_profile_photo_signing_does_not_hide_the_post(client, monkeypatch, signing_configured):
    http, _, state = client
    path = f"{USER}/{uuid4()}.webp"
    state["payload"] = {**SAMPLE, "posts": [{**SAMPLE["posts"][0], "imagePath": path}]}

    def key(_):
        if not signing_configured:
            raise community.HTTPException(503, "Signing unavailable")
        return "test-key"

    def sign(_http, _url, _key, _token, photo_path):
        assert photo_path == path
        return "https://signed.example/photo"

    monkeypatch.setattr(community, "avatar_write_key", key)
    monkeypatch.setattr(community.community_storage, "signed_url", sign)
    response = http.get("/api/community/me/posts", headers={"Authorization": "Bearer valid"})
    assert response.status_code == 200
    post = response.json()["posts"][0]
    assert post["caption"] == SAMPLE["posts"][0]["caption"]
    if signing_configured:
        assert post["image"]["src"] == "https://signed.example/photo"
    else:
        assert post["image"] is None


@pytest.fixture
def client():
    requests = []
    state = {"payload": SAMPLE, "status": 200}

    row = {
        "user_id": USER,
        "full_name": "Test User",
        "account_status": "active",
        "email": "private@example.test",
    }

    def respond(request):
        requests.append(request)

        if "/object/sign/profile-avatars/" in request.url.path:
            return httpx.Response(200, json=state["avatar_signature"])

        if request.url.path.endswith("/app_user"):
            return httpx.Response(200, json=[row])

        if request.url.path.endswith(
            "/rpc/get_my_community_profile_posts"
        ):
            if state["status"] != 200:
                return httpx.Response(
                    state["status"],
                    text="Private database error",
                )
            return httpx.Response(200, json=state["payload"])

        if request.url.path.endswith("/rpc/create_community_post"):
            if state["status"] != 200:
                return httpx.Response(
                    state["status"],
                    text="Private database error",
                )
            return httpx.Response(200, json=SAMPLE["posts"][0]["id"])

        if request.url.path.endswith("/community_photo_upload"):
            return httpx.Response(200, json=[])

        feed_rpcs = {
            "get_community_feed",
            "get_community_post",
        }

        if request.url.path.rsplit("/", 1)[-1] in feed_rpcs:
            return httpx.Response(
                state["status"],
                json=state.get("feed_payload"),
            )

        if request.url.path.endswith("/rpc/read_community_member_profile"):
            return httpx.Response(state["status"], json=state.get("member_payload"))

        interaction_rpcs = {
            "update_community_post",
            "delete_community_post",
            "set_community_post_like",
            "add_community_comment",
            "delete_community_comment",
        }

        if request.url.path.rsplit("/", 1)[-1] in interaction_rpcs:
            if state["status"] != 200:
                return httpx.Response(
                    state["status"],
                    text="Private database error",
                )

            return httpx.Response(
                200,
                json=state.get("interaction_result", True),
            )

        return httpx.Response(404)


    class Verifier:
        def verify(self, token):
            if token != "valid":
                raise ValueError("Invalid token")
            return USER

    with httpx.Client(transport=httpx.MockTransport(respond)) as upstream:
        app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
        app.dependency_overrides[profile.get_rest] = lambda: SupabaseREST(
            "https://demo.supabase.co", "publishable", upstream
        )

        try:
            yield TestClient(app), requests, state
        finally:
            app.dependency_overrides.clear()


def test_community_posts_require_verified_token(client):
    http, requests, _ = client

    assert http.get("/api/community/me/posts").status_code == 401

    result = http.get(
        "/api/community/me/posts",
        headers={"Authorization": "Bearer forged"},
    )

    assert result.status_code == 401
    assert requests == []


def test_community_posts_use_authenticated_rpc(client):
    http, requests, _ = client

    result = http.get(
        "/api/community/me/posts",
        headers={"Authorization": "Bearer valid"},
    )

    assert result.status_code == 200
    assert result.json() == SAMPLE

    rpc = next(
        r for r in requests
        if "/rpc/get_my_community_profile_posts" in r.url.path
    )

    assert rpc.method == "POST"
    assert rpc.headers["authorization"] == "Bearer valid"
    assert json.loads(rpc.content) == {"p_limit": 100}


@pytest.mark.parametrize("payload", [
    None,
    [],
    {"posts": "invalid", "postCount": 1},
    {"posts": [], "postCount": "invalid"},
])
def test_invalid_community_response_is_rejected(client, payload):
    http, _, state = client
    state["payload"] = payload

    result = http.get(
        "/api/community/me/posts",
        headers={"Authorization": "Bearer valid"},
    )

    assert result.status_code == 502


def test_community_upstream_failure_is_sanitized(client):
    http, _, state = client
    state["status"] = 503

    result = http.get(
        "/api/community/me/posts",
        headers={"Authorization": "Bearer valid"},
    )

    assert result.status_code == 503
    assert "Private database error" not in result.text


def test_create_community_post(client):
    http, requests, _ = client

    result = http.post(
        "/api/community/posts",
        headers={"Authorization": "Bearer valid"},
        json={"text": "  Completed my workout!  "},
    )

    assert result.status_code == 201

    post = result.json()["post"]
    assert post["id"] == SAMPLE["posts"][0]["id"]
    assert post["authorId"] == USER
    assert post["text"] == "Completed my workout!"
    assert post["likes"] == 0
    assert post["mine"] is True

    rpc = next(
        r for r in requests
        if "/rpc/create_community_post" in r.url.path
    )

    assert rpc.headers["authorization"] == "Bearer valid"
    assert json.loads(rpc.content) == {
        "p_caption": "Completed my workout!"
    }

@pytest.mark.parametrize("payload", [
    {"text": ""},
    {"text": "   "},
    {"text": "a" * 501},
    {"text": "Hello", "authorId": str(uuid4())},
    {"text": "Hello", "photoId": "photo123"},
    {"text": "Hello", "streakBadge": True},
    {"text": 123},
    {"text": "Hello", "streakBadge": "true"},
])
def test_create_post_rejects_invalid_payload(client, payload):
    http, requests, _ = client

    result = http.post(
        "/api/community/posts",
        headers={"Authorization": "Bearer valid"},
        json=payload,
    )

    assert result.status_code == 422
    assert not any(
        "/rpc/create_community_post" in r.url.path
        for r in requests
    )


@pytest.mark.parametrize("headers", [
    {},
    {"Authorization": "Bearer forged"},
])
def test_create_post_requires_authentication(client, headers):
    http, requests, _ = client

    result = http.post(
        "/api/community/posts",
        headers=headers,
        json={"text": "Hello"},
    )

    assert result.status_code == 401
    assert requests == []


def test_create_post_database_failure(client):
    http, _, state = client
    state["status"] = 503

    result = http.post(
        "/api/community/posts",
        headers={"Authorization": "Bearer valid"},
        json={"text": "Hello"},
    )

    assert result.status_code == 503
    assert "Private database error" not in result.text

def test_cannot_attach_another_users_photo(client, monkeypatch):
    from app import community

    monkeypatch.setattr(
        community,
        "avatar_write_key",
        lambda settings: "test-service-key",
    )

    http, requests, _ = client
    photo_id = str(uuid4())

    result = http.post(
        "/api/community/posts",
        headers={"Authorization": "Bearer valid"},
        json={
            "text": "Unauthorized photo",
            "photoId": photo_id,
        },
    )

    assert result.status_code == 404

    lookup = next(
        r for r in requests
        if r.url.path.endswith("/community_photo_upload")
    )

    assert lookup.url.params["user_id"] == f"eq.{USER}"
    assert lookup.url.params["photo_id"] == f"eq.{photo_id}"

    assert not any(
        "/rpc/create_community_photo_post" in r.url.path
        for r in requests
    )

AUTH = {"Authorization": "Bearer valid"}
POST_ID = SAMPLE["posts"][0]["id"]


def test_update_post(client):
    http, requests, _ = client
    result = http.patch(f"/api/community/posts/{POST_ID}", headers=AUTH,
                        json={"text": "Updated workout"})
    assert result.status_code == 200
    assert result.json()["post"]["edited"] is True
    rpc = requests[-1]
    assert rpc.url.path.endswith("/rpc/update_community_post")
    assert rpc.headers["authorization"] == "Bearer valid"
    assert json.loads(rpc.content) == {"p_post_id": POST_ID, "p_caption": "Updated workout"}


def test_delete_post(client):
    http, _, _ = client
    result = http.delete(f"/api/community/posts/{POST_ID}", headers=AUTH)
    assert result.status_code == 200
    assert result.json() == {"ok": True}


@pytest.mark.parametrize("on,count", [(True, 1), (False, 0)])
def test_like_post(client, on, count):
    http, requests, state = client
    state["interaction_result"] = count
    result = http.put(f"/api/community/posts/{POST_ID}/like", headers=AUTH, json={"on": on})
    assert result.status_code == 200
    assert result.json() == {"likes": count, "liked": on}
    assert json.loads(requests[-1].content) == {"p_post_id": POST_ID, "p_on": on}


def test_add_comment(client):
    http, _, state = client
    comment_id = str(uuid4())
    state["interaction_result"] = comment_id
    result = http.post(f"/api/community/posts/{POST_ID}/comments", headers=AUTH,
                       json={"text": "  Great workout!  "})
    assert result.status_code == 201
    comment = result.json()["comment"]
    assert comment["id"] == comment_id
    assert comment["authorId"] == USER
    assert comment["text"] == "Great workout!"
    assert comment["mine"] is True


def test_delete_comment(client):
    http, _, _ = client
    result = http.delete(f"/api/community/comments/{uuid4()}", headers=AUTH)
    assert result.status_code == 200
    assert result.json() == {"ok": True}


@pytest.mark.parametrize("method,path,payload", [
    ("PATCH", f"/api/community/posts/{POST_ID}", {"text": "Edit"}),
    ("DELETE", f"/api/community/posts/{POST_ID}", None),
    ("PUT", f"/api/community/posts/{POST_ID}/like", {"on": True}),
    ("POST", f"/api/community/posts/{POST_ID}/comments", {"text": "Hello"}),
    ("DELETE", f"/api/community/comments/{POST_ID}", None),
])
@pytest.mark.parametrize("headers", [
    {},
    {"Authorization": "Bearer forged"},
])
def test_interactions_require_auth(client, method, path, payload, headers):
    http, requests, _ = client

    result = http.request(
        method, path, headers=headers, json=payload
    )

    assert result.status_code == 401
    assert requests == []


@pytest.mark.parametrize("method,path,payload", [
    ("PATCH", f"/api/community/posts/{POST_ID}", {"text": "a" * 501}),
    ("PUT", f"/api/community/posts/{POST_ID}/like", {"on": "true"}),
    ("POST", f"/api/community/posts/{POST_ID}/comments", {"text": ""}),
    ("POST", f"/api/community/posts/{POST_ID}/comments", {"text": "   "}),
    ("POST", f"/api/community/posts/{POST_ID}/comments", {"text": "a" * 301}),
])
def test_interactions_reject_invalid_input(client, method, path, payload):
    http, requests, _ = client

    result = http.request(
        method, path, headers=AUTH, json=payload
    )

    assert result.status_code == 422
    assert not any("/rpc/" in r.url.path for r in requests)


@pytest.mark.parametrize("method,path,payload,expected", [
    ("PATCH", f"/api/community/posts/{POST_ID}", {"text": "Edit"}, 409),
    ("DELETE", f"/api/community/posts/{POST_ID}", None, 404),
    ("DELETE", f"/api/community/comments/{POST_ID}", None, 404),
])
def test_interaction_ownership_rejection(client, method, path, payload, expected):
    http, _, state = client
    state["interaction_result"] = False

    result = http.request(
        method, path, headers=AUTH, json=payload
    )

    assert result.status_code == expected



@pytest.mark.parametrize("status,payload,expected", [
    (200, {}, True),
    (404, {}, False),
    (400, {"code": "NoSuchKey"}, False),
    (400, {"code": "InvalidRequest"}, None),
    (403, {}, None),
    (503, {}, None),
])
def test_community_photo_exists(status, payload, expected):
    from app.community_storage import object_exists

    def respond(request):
        return httpx.Response(status, json=payload)

    with httpx.Client(
        transport=httpx.MockTransport(respond)
    ) as http:
        args = (
            http,
            "https://demo.supabase.co",
            "test-key",
            "test-token",
            "user/photo.webp",
        )

        if expected is None:
            with pytest.raises(httpx.HTTPStatusError):
                object_exists(*args)
        else:
            assert object_exists(*args) is expected


FEED_POST = {
    **SAMPLE["posts"][0],
    "authorId": USER,
    "author": "Test User",
    "authorAvatarPath": None,
    "mine": True,
}

FEED_AUTH = {"Authorization": "Bearer valid"}


def test_feed_requires_authentication(client):
    http, _, _ = client

    assert http.get("/api/community/posts").status_code == 401


@pytest.mark.parametrize("tab", ["foryou", "mine"])
def test_feed_returns_posts(client, tab):
    http, requests, state = client

    state["feed_payload"] = {
        "posts": [FEED_POST],
        "nextCursor": None,
        "summary": None,
    }

    response = http.get(
        f"/api/community/posts?tab={tab}",
        headers=FEED_AUTH,
    )

    assert response.status_code == 200

    post = response.json()["posts"][0]

    assert post["text"] == FEED_POST["caption"]
    assert post["author"] == "Test User"
    assert post["mine"] is True
    assert "authorAvatarPath" not in post
    assert "imagePath" not in post

    rpc = next(
        r for r in requests
        if r.url.path.endswith("/rpc/get_community_feed")
    )

    assert json.loads(rpc.content)["p_tab"] == tab


def test_feed_pagination(client):
    http, requests, state = client

    state["feed_payload"] = {
        "posts": [FEED_POST],
        "nextCursor": {
            "createdAt": FEED_POST["createdAt"],
            "id": FEED_POST["id"],
        },
        "summary": None,
    }

    response = http.get(
        "/api/community/posts",
        headers=FEED_AUTH,
    )

    assert response.status_code == 200
    cursor = response.json()["nextCursor"]

    response = http.get(
        "/api/community/posts",
        params={"cursor": cursor},
        headers=FEED_AUTH,
    )

    assert response.status_code == 200

    payload = json.loads(requests[-1].content)

    assert payload["p_cursor_id"] == FEED_POST["id"]
    assert payload["p_cursor_at"] == FEED_POST["createdAt"]


@pytest.mark.parametrize("query", [
    "tab=following",
    "tab=invalid",
    "cursor=invalid",
])
def test_feed_rejects_invalid_parameters(client, query):
    http, _, _ = client

    response = http.get(
        f"/api/community/posts?{query}",
        headers=FEED_AUTH,
    )

    assert response.status_code == 422


def test_get_single_community_post(client):
    http, _, state = client

    state["feed_payload"] = {"post": FEED_POST}

    response = http.get(
        f"/api/community/posts/{FEED_POST['id']}",
        headers=FEED_AUTH,
    )

    assert response.status_code == 200
    assert response.json()["post"]["id"] == FEED_POST["id"]


def test_unavailable_community_post(client):
    http, _, state = client

    state["status"] = 400
    state["feed_payload"] = {"code": "P0002"}

    response = http.get(
        f"/api/community/posts/{FEED_POST['id']}",
        headers=FEED_AUTH,
    )

    assert response.status_code == 404


def test_feed_invalid_upstream_response(client):
    http, _, state = client

    state["feed_payload"] = {"posts": "invalid"}

    response = http.get(
        "/api/community/posts",
        headers=FEED_AUTH,
    )

    assert response.status_code == 502
