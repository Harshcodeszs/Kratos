from uuid import uuid4
from io import BytesIO
from types import SimpleNamespace

import httpx
import pytest
from PIL import Image
from fastapi.testclient import TestClient

from app.main import app
from app import profile
from app.supabase_client import SupabaseREST

USER = str(uuid4())
OTHER = str(uuid4())


@pytest.fixture
def client():
    requests = []
    row = {
        "user_id": USER, "full_name": None, "email": "first@example.test",
        "role": "user", "account_status": "active",
        "timezone": "UTC", "notifications_enabled": True,
    }

    def respond(request):
        requests.append(request)
        if request.url.path.endswith("/app_user"):
            if request.method == "PATCH":
                row.update(__import__("json").loads(request.content))
            return httpx.Response(200, json=[row])
        return httpx.Response(200, json=[])

    class Verifier:
        def verify(self, token):
            if token != "valid":
                raise ValueError("invalid")
            return USER

    with httpx.Client(transport=httpx.MockTransport(respond)) as http:
        app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
        app.dependency_overrides[profile.get_rest] = lambda: SupabaseREST(
            "https://demo.supabase.co", "publishable", http,
        )
        yield TestClient(app), requests, row
        app.dependency_overrides.clear()


def test_profile_routes_require_verified_bearer_token(client):
    http, requests, _ = client
    assert http.get("/api/me").status_code == 401
    assert http.get("/api/me", headers={"Authorization": "Bearer forged"}).status_code == 401
    assert requests == []


def test_me_uses_subject_filter_and_returns_only_server_profile(client):
    http, requests, _ = client
    result = http.get("/api/me", headers={"Authorization": "Bearer valid"})
    assert result.status_code == 200
    assert result.json() == {
        "id": USER, "name": None, "email": "first@example.test",
        "role": "user", "timezone": "UTC", "notificationsEnabled": True,
    }
    assert requests[0].url.params["user_id"] == f"eq.{USER}"
    assert requests[0].headers["authorization"] == "Bearer valid"
    assert "bio" not in requests[0].url.params["select"]


def test_profile_has_one_notification_setting_and_no_fake_plan(client):
    http, _, _ = client
    result = http.get("/api/me/profile", headers={"Authorization": "Bearer valid"})
    assert result.status_code == 200
    assert result.json() == {
        "name": None, "email": "first@example.test", "timezone": "UTC",
        "notificationsEnabled": True,
        "details": {"avatar": None, "avatarPath": None, "bio": "", "since": None,
                    "coverBg": "crimson-glow"},
    }


def test_patch_allows_only_own_validated_fields(client):
    http, requests, row = client
    result = http.patch("/api/me", headers={"Authorization": "Bearer valid"}, json={
        "name": " Pat Doe ", "timezone": "Asia/Manila", "notificationsEnabled": False,
    })
    assert result.status_code == 200
    assert result.json()["name"] == "Pat Doe"
    assert result.json()["notificationsEnabled"] is False
    assert row["full_name"] == "Pat Doe"
    assert next(request for request in requests if request.method == "PATCH").url.params["user_id"] == f"eq.{USER}"
    assert "email" not in row or row["email"] == "first@example.test"


def test_profile_update_saves_only_personal_details(client):
    http, requests, row = client
    result = http.patch("/api/me/profile", headers={"Authorization": "Bearer valid"}, json={
        "bio": " Training after work ", "coverBg": "ember", "trainingSince": "2025-04",
    })
    assert result.status_code == 200
    assert row["bio"] == "Training after work"
    assert row["cover_preset"] == "ember"
    assert row["training_since"] == "2025-04-01"
    assert result.json()["details"]["since"] == "2025-04"
    assert next(request for request in requests if request.method == "PATCH").url.params["user_id"] == f"eq.{USER}"


@pytest.mark.parametrize("payload", [
    {"role": "admin"}, {"name": "Changed"}, {"avatar": "https://attacker.invalid/photo"},
    {"avatarPath": f"{OTHER}/{uuid4()}.webp"}, {"coverBg": "https://untrusted.test/cover"},
    {"bio": "x" * 161}, {"trainingSince": "9999-12"}, {"trainingSince": "2025-13"},
])
def test_profile_update_rejects_privileged_or_invalid_details(client, payload):
    http, requests, _ = client
    result = http.patch("/api/me/profile", headers={"Authorization": "Bearer valid"}, json=payload)
    assert result.status_code in (403, 422)
    assert not any(request.method == "PATCH" for request in requests)


def test_disabled_account_cannot_update_personal_details(client):
    http, requests, row = client
    row["account_status"] = "disabled"
    result = http.patch("/api/me/profile", headers={"Authorization": "Bearer valid"},
                        json={"bio": "Private"})
    assert result.status_code == 403
    assert not any(request.method == "PATCH" for request in requests)


def test_avatar_upload_validates_real_image_and_owner_scope():
    requests = []
    row = {"user_id": USER, "full_name": "Pat", "email": "pat@example.test",
           "role": "user", "account_status": "active", "timezone": "UTC",
           "notifications_enabled": True, "avatar_path": None, "bio": "",
           "cover_preset": "crimson-glow", "training_since": None}

    def respond(request):
        requests.append(request)
        if request.url.path.endswith("/app_user"):
            return httpx.Response(200, json=[row])
        if "/object/sign/" in request.url.path:
            return httpx.Response(200, json={"signedURL":
                request.url.path.removeprefix("/storage/v1") + "?token=short"})
        if "/object/profile-avatars/" in request.url.path:
            return httpx.Response(200, json={})
        return httpx.Response(404)

    class Verifier:
        def verify(self, token):
            return USER

    with httpx.Client(transport=httpx.MockTransport(respond)) as upstream:
        app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
        app.dependency_overrides[profile.get_rest] = lambda: SupabaseREST(
            "https://demo.supabase.co", "publishable", upstream)
        app.dependency_overrides[profile.get_settings] = lambda: SimpleNamespace(
            supabase_service_role_key="test-service-role",
            supabase_anon_key="publishable",
        )
        try:
            http = TestClient(app)
            out = BytesIO()
            Image.new("RGB", (400, 400)).save(out, "PNG")
            headers = {"Authorization": "Bearer valid", "Content-Type": "image/png"}
            assert http.post("/api/me/avatar", headers=headers, content=b"not an image").status_code == 422
            assert http.post("/api/me/avatar", headers=headers, content=b"x" * (5 * 1024 * 1024 + 1)).status_code == 413
            response = http.post("/api/me/avatar", headers=headers, content=out.getvalue())
            assert response.status_code == 200
            assert response.json()["path"].startswith(f"{USER}/")
            assert response.json()["url"].startswith("https://demo.supabase.co/storage/v1/object/sign/")
            storage_upload = next(request for request in requests
                                  if "/object/profile-avatars/" in request.url.path)
            assert storage_upload.headers["authorization"] == "Bearer test-service-role"
            with Image.open(BytesIO(storage_upload.content)) as converted:
                assert converted.format == "WEBP"
                assert converted.size == (256, 256)
        finally:
            app.dependency_overrides.clear()


def test_profile_read_refreshes_private_avatar_url_without_storing_signed_token():
    photo = f"{USER}/{uuid4()}.webp"
    tokens = iter(["first", "second"])
    row = {"user_id": USER, "full_name": "Pat", "email": "pat@example.test",
           "role": "user", "account_status": "active", "timezone": "UTC",
           "notifications_enabled": True, "avatar_path": photo, "bio": "",
           "cover_preset": "night", "training_since": None}

    def respond(request):
        if request.url.path.endswith("/app_user"):
            return httpx.Response(200, json=[row])
        if "/object/sign/" in request.url.path:
            return httpx.Response(200, json={"signedURL":
                f"/object/sign/profile-avatars/{photo}?token={next(tokens)}"})
        return httpx.Response(404)

    class Verifier:
        def verify(self, token):
            return USER

    with httpx.Client(transport=httpx.MockTransport(respond)) as upstream:
        app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
        app.dependency_overrides[profile.get_rest] = lambda: SupabaseREST(
            "https://demo.supabase.co", "publishable", upstream)
        try:
            http = TestClient(app)
            first = http.get("/api/me/profile", headers={"Authorization": "Bearer valid"}).json()
            second = http.get("/api/me/profile", headers={"Authorization": "Bearer valid"}).json()
            assert first["details"]["avatar"].endswith("token=first")
            assert second["details"]["avatar"].endswith("token=second")
            assert first["details"]["avatarPath"] == photo
            assert row["avatar_path"] == photo
        finally:
            app.dependency_overrides.clear()


def test_database_supported_iana_names_are_not_blocked_by_a_partial_regex(client):
    http, _, row = client
    result = http.patch("/api/me", headers={"Authorization": "Bearer valid"},
                        json={"timezone": "Etc/GMT+2"})
    assert result.status_code == 200
    assert row["timezone"] == "Etc/GMT+2"


def test_database_rejects_unknown_well_formed_timezone_without_exposing_error(client):
    http, _, _ = client
    original = app.dependency_overrides[profile.get_rest]

    def bad_timezone():
        class Reject:
            def get(self, *args, **kwargs):
                return [{"user_id": USER, "full_name": "Pat", "email": "pat@example.test",
                         "role": "user", "account_status": "active", "timezone": "UTC",
                         "notifications_enabled": True}]

            def patch(self, *args, **kwargs):
                request = httpx.Request("PATCH", "https://demo.supabase.co/rest/v1/app_user")
                response = httpx.Response(400, request=request, text="database detail")
                raise httpx.HTTPStatusError("database detail", request=request, response=response)

        return Reject()

    app.dependency_overrides[profile.get_rest] = bad_timezone
    try:
        result = http.patch("/api/me", headers={"Authorization": "Bearer valid"},
                            json={"timezone": "Invalid/Zone"})
        assert result.status_code == 422
        assert "database detail" not in result.text
    finally:
        app.dependency_overrides[profile.get_rest] = original


@pytest.mark.parametrize("payload", [
    {"role": "admin"}, {"account_status": "active"}, {"user_id": OTHER},
    {"email": "other@example.test"}, {"name": " "}, {"timezone": "Not AZone"},
    {"notificationsEnabled": "yes"},
])
def test_patch_rejects_privileged_or_invalid_input_without_writing(client, payload):
    http, requests, _ = client
    result = http.patch("/api/me", headers={"Authorization": "Bearer valid"}, json=payload)
    assert result.status_code == 422
    assert all(r.method != "PATCH" for r in requests)


def test_disabled_and_missing_profiles_cannot_use_api(client):
    http, requests, row = client
    row["account_status"] = "disabled"
    assert http.get("/api/me", headers={"Authorization": "Bearer valid"}).status_code == 403
    assert http.patch("/api/me", headers={"Authorization": "Bearer valid"},
                      json={"name": "New Name"}).status_code == 403
    assert all(r.method != "PATCH" for r in requests)


def test_profile_response_cannot_use_another_identity_even_if_upstream_misbehaves(client):
    http, _, _ = client
    class OtherVerifier:
        def verify(self, token):
            return OTHER

    original = app.dependency_overrides[profile.get_verifier]
    app.dependency_overrides[profile.get_verifier] = lambda: OtherVerifier()
    try:
        assert http.get("/api/me", headers={"Authorization": "Bearer valid"}).status_code == 403
    finally:
        app.dependency_overrides[profile.get_verifier] = original


def test_upstream_failure_does_not_leak_credentials():
    class Verifier:
        def verify(self, token):
            return USER

    def fail(_):
        return httpx.Response(503, text="Authorization: Bearer sensitive-token")

    with httpx.Client(transport=httpx.MockTransport(fail)) as http:
        app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
        app.dependency_overrides[profile.get_rest] = lambda: SupabaseREST("https://demo.supabase.co", "public", http)
        try:
            response = TestClient(app).get("/api/me", headers={"Authorization": "Bearer valid"})
            assert response.status_code == 503
            assert "sensitive-token" not in response.text
        finally:
            app.dependency_overrides.clear()


def test_revoked_or_expired_upstream_session_is_not_reported_as_service_outage():
    class Verifier:
        def verify(self, token):
            return USER

    with httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(401))) as http:
        app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
        app.dependency_overrides[profile.get_rest] = lambda: SupabaseREST("https://demo.supabase.co", "public", http)
        try:
            response = TestClient(app).get("/api/me", headers={"Authorization": "Bearer valid"})
            assert response.status_code == 401
        finally:
            app.dependency_overrides.clear()
