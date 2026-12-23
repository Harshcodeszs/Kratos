"""No lifespan, network or hosted cleanup: isolate routers and fake dependencies."""
from uuid import uuid4
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app import community, profile


@pytest.fixture
def client(monkeypatch):
    calls = []
    class Rest:
        url = "http://local.invalid"
        http = None
        def rpc(self, name, token, payload):
            calls.append((name, token, payload))
            if name == "list_eligible_workout_achievements":
                return {"items": [], "nextCursor": {"completedAt": "2026-12-22T10:00:00.123456+00:00", "id": "00000000-0000-4000-8000-000000000001"}}
            if name == "read_workout_achievement":
                return {"logId": payload["p_log_id"], "summary": {"title": "Saved"},
                        "publication": {"state": "unshared", "postId": None}}
            return {"postId": str(uuid4()), "state": "visible", "created": True}
    app = FastAPI()
    app.include_router(community.router)
    app.dependency_overrides[profile.current_profile] = lambda: ("token", str(uuid4()), {"full_name": "Local"})
    app.dependency_overrides[profile.get_rest] = lambda: Rest()
    app.dependency_overrides[profile.get_settings] = lambda: object()
    monkeypatch.setattr(community, "avatar_write_key", lambda _: "local-service")
    return TestClient(app), calls


def test_preview_uses_service_rpc_with_authenticated_owner_and_no_store(client):
    http, calls = client
    log = str(uuid4())
    response = http.get(f"/api/community/workout-achievements/{log}")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "private, no-store"
    assert calls[0][0:2] == ("read_workout_achievement", "local-service")
    assert calls[0][2]["p_log_id"] == log


@pytest.mark.parametrize("photo", [
    {"x": -1, "y": 50, "zoom": 1}, {"x": 50, "y": 50, "zoom": 3},
    {"x": "50", "y": 50, "zoom": 1}, {"x": True, "y": 50, "zoom": 1},
])
def test_achievement_rejects_invalid_framing_before_rpc(client, photo):
    http, calls = client
    response = http.post("/api/community/posts", json={
        "text": "", "achievement": {"logId": str(uuid4()), "template": "perf", "photo": photo},
    })
    assert response.status_code == 422
    assert calls == []


def test_achievement_can_publish_without_caption_or_photo(client):
    http, calls = client
    response = http.post("/api/community/posts", json={
        "text": "", "achievement": {"logId": str(uuid4()), "template": "min"},
    })
    assert response.status_code == 201
    assert response.json()["publication"]["state"] == "visible"
    assert calls[-1][0] == "publish_workout_achievement"


def test_deleted_duplicate_short_circuits_photo_lookup_and_never_exposes_hidden_post(client, monkeypatch):
    http, calls = client
    monkeypatch.setattr(community, "achievement_rpc", lambda *args: {
        "publication": {"state": "removed", "postId": None}})
    monkeypatch.setattr(community.TrustedCommunity, "get_pending_photo", lambda *args: pytest.fail("Do not reattach on retry"))
    response = http.post("/api/community/posts", json={"text": "", "photoId": str(uuid4()),
        "achievement": {"logId": str(uuid4()), "template": "perf"}})
    assert response.status_code == 201
    assert response.json() == {"publication": {"state": "removed", "postId": None, "created": False}}
    assert calls == []


@pytest.mark.parametrize("achievement", [
    {"logId": str(uuid4()), "template": "unknown"},
    {"logId": str(uuid4()), "template": "min", "summary": {"setsDone": 999}},
    {"logId": str(uuid4()), "template": "min", "photo": {"x": None}},
])
def test_rejects_forged_stats_and_unknown_template(client, achievement):
    http, calls = client
    assert http.post("/api/community/posts", json={"text": "", "achievement": achievement}).status_code == 422
    assert calls == []


def test_eligible_get_is_private_owner_scoped_and_preserves_cursor_precision(client):
    http, calls = client
    cursor = "2026-12-22T10:00:00.123456+00:00|00000000-0000-4000-8000-000000000001"
    response = http.get("/api/community/workout-achievements", params={"limit": 3, "cursor": cursor})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "private, no-store"
    assert response.json()["nextCursor"] == cursor
    name, token, payload = calls[-1]
    assert name == "list_eligible_workout_achievements" and token == "local-service"
    assert payload["p_limit"] == 3 and payload["p_cursor_at"] == cursor.split("|")[0]
    assert payload["p_user_id"] and payload["p_cursor_id"] == cursor.split("|")[1]


@pytest.mark.parametrize("params", [{"limit": 0}, {"limit": 21}, {"cursor": "bad"},
    {"cursor": f"2026-01-01T00:00:00|{uuid4()}"}, {"cursor": f"not-a-date|{uuid4()}"}])
def test_eligible_invalid_cursor_and_limit_never_call_rpc(client, params):
    http, calls = client
    assert http.get("/api/community/workout-achievements", params=params).status_code == 422
    assert calls == []
