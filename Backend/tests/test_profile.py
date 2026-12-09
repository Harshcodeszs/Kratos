from uuid import uuid4

import httpx
import pytest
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


def test_profile_has_one_notification_setting_and_no_fake_plan(client):
    http, _, _ = client
    result = http.get("/api/me/profile", headers={"Authorization": "Bearer valid"})
    assert result.status_code == 200
    assert result.json() == {
        "name": None, "email": "first@example.test", "timezone": "UTC",
        "notificationsEnabled": True,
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
    assert requests[-1].url.params["user_id"] == f"eq.{USER}"
    assert "email" not in row or row["email"] == "first@example.test"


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
