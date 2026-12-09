from concurrent.futures import ThreadPoolExecutor
from threading import Lock
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app import nutrition, profile
from app.main import app
from app.nutrition_guidance import FALLBACK
from app.supabase_client import SupabaseREST, TrustedNutrition

USER, OTHER, ASSESSMENT = (str(uuid4()) for _ in range(3))


@pytest.fixture
def client():
    state = {"assessment": {
        "assessment_id": ASSESSMENT, "user_id": USER, "updated_at": "2026-12-05T12:00:00Z",
        "age": 30, "sex": "female", "weight": 70, "height": 170,
        "activity_level": "moderate", "fitness_goal": "maintenance",
        "experience_level": "beginner",
    }, "plan": None, "active": True, "writes": 0}
    seen = []
    lock = Lock()

    def respond(request):
        seen.append(request)
        if request.url.path.endswith("/app_user"):
            return httpx.Response(200, json=[{
                "user_id": USER, "account_status": "active" if state["active"] else "disabled",
                "full_name": "Pat", "email": "p@example.test", "role": "user",
                "timezone": "UTC", "notifications_enabled": True,
            }])
        if request.url.path.endswith("/fitness_assessment"):
            return httpx.Response(200, json=[state["assessment"]] if state["assessment"] else [])
        if request.url.path.endswith("/nutrition_plan"):
            return httpx.Response(200, json=[state["plan"]] if state["plan"] else [])
        raise AssertionError(f"Unexpected user-scoped request {request.url}")

    class Verifier:
        def verify(self, token):
            if token != "valid":
                raise ValueError("bad token")
            return USER

    class Trusted:
        def save(self, payload):
            with lock:
                if state["assessment"]["updated_at"] != payload["p_assessment_updated_at"]:
                    raise httpx.HTTPStatusError(
                        "stale", request=httpx.Request("POST", "https://example.test"),
                        response=httpx.Response(409),
                    )
                if not state["plan"]:
                    state["writes"] += 1
                    state["plan"] = {
                        "nutrition_id": str(uuid4()), "assessment_id": ASSESSMENT,
                        **{field: payload[f"p_{field}"] for field in
                           ("bmr", "tdee", "daily_calories", "protein", "carbohydrates", "fat", "explanation")},
                    }
                return state["plan"]

    with httpx.Client(transport=httpx.MockTransport(respond)) as http:
        app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
        app.dependency_overrides[profile.get_rest] = lambda: SupabaseREST("https://demo.supabase.co", "public", http)
        app.dependency_overrides[nutrition.get_trusted] = lambda: Trusted()
        app.dependency_overrides[nutrition.get_guidance] = lambda: (None, http)
        try:
            yield TestClient(app), state, seen
        finally:
            app.dependency_overrides.clear()


def test_get_requires_saved_assessment_and_does_not_generate(client):
    http, state, seen = client
    assert http.get("/api/nutrition-plan", headers={"Authorization": "Bearer valid"}).json() == {"plan": None}
    assert state["writes"] == 0
    state["assessment"] = None
    assert http.post("/api/nutrition-plan", headers={"Authorization": "Bearer valid"}).status_code == 409
    assert state["writes"] == 0


def test_generation_is_idempotent_and_uses_no_client_numeric_fields(client):
    http, state, seen = client
    headers = {"Authorization": "Bearer valid"}
    result = http.post("/api/nutrition-plan", headers=headers)
    assert result.status_code == 200
    assert result.json()["plan"]["bmr"] == 1451.5
    assert result.json()["plan"]["explanation"] == FALLBACK
    assert http.post("/api/nutrition-plan", headers=headers).json() == result.json()
    assert state["writes"] == 1
    assert not any(r.method != "GET" for r in seen)
    assert http.post("/api/nutrition-plan", json={"calories": 100}, headers=headers).status_code == 422


def test_unauthenticated_disabled_minor_and_misowned_accounts_cannot_generate(client):
    http, state, _ = client
    assert http.post("/api/nutrition-plan").status_code == 401
    state["active"] = False
    assert http.post("/api/nutrition-plan", headers={"Authorization": "Bearer valid"}).status_code == 403
    state["active"] = True
    state["assessment"]["age"] = 17
    assert http.post("/api/nutrition-plan", headers={"Authorization": "Bearer valid"}).status_code == 422
    state["assessment"]["age"] = 30
    state["assessment"]["user_id"] = OTHER
    assert http.post("/api/nutrition-plan", headers={"Authorization": "Bearer valid"}).status_code == 403
    assert state["writes"] == 0


def test_concurrent_requests_resolve_to_one_plan(client):
    http, state, _ = client
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: http.post(
            "/api/nutrition-plan", headers={"Authorization": "Bearer valid"}), range(2)))
    assert all(response.status_code == 200 for response in responses)
    assert responses[0].json() == responses[1].json()
    assert state["writes"] == 1


def test_stale_assessment_is_rejected_by_transactional_writer(client):
    http, state, _ = client
    class ChangingWriter:
        def save(self, payload):
            state["assessment"]["updated_at"] = "2026-12-05T12:01:00Z"
            raise httpx.HTTPStatusError("stale", request=httpx.Request("POST", "https://demo.test"),
                                        response=httpx.Response(409))
    app.dependency_overrides[nutrition.get_trusted] = lambda: ChangingWriter()
    assert http.post("/api/nutrition-plan", headers={"Authorization": "Bearer valid"}).status_code == 409
    assert state["plan"] is None


def test_trusted_writer_calls_only_approved_rpc_with_server_key():
    seen = []
    def respond(request):
        seen.append(request)
        return httpx.Response(200, json={"nutrition_id": "id"})
    with httpx.Client(transport=httpx.MockTransport(respond)) as http:
        result = TrustedNutrition("https://demo.supabase.co", "private-key", http).save(
            {"p_user_id": USER, "p_assessment_id": ASSESSMENT})
    assert result == {"nutrition_id": "id"}
    assert seen[0].url.path == "/rest/v1/rpc/save_nutrition_plan"
    assert seen[0].headers["apikey"] == "private-key"
    assert seen[0].headers["authorization"] == "Bearer private-key"


@pytest.mark.parametrize(("upstream", "expected"), [
    ({"code": "PT403", "message": "Trusted backend required"},
     "status=403 code=PT403 message=Trusted backend required"),
    ({"code": "PT403", "message": "Assessment unavailable"},
     "status=403 code=PT403 message=Assessment unavailable"),
    ({"code": "42501", "message": "permission denied for function save_nutrition_plan"},
     "status=403 code=42501 message=permission denied for function save_nutrition_plan"),
])
def test_trusted_rpc_failure_logs_only_known_non_sensitive_postgrest_diagnostics(
    client, caplog, upstream, expected,
):
    http, state, _ = client

    class RejectingWriter:
        def save(self, payload):
            request = httpx.Request(
                "POST", "https://demo.test/private?token=do-not-log",
                headers={"Authorization": "Bearer do-not-log"},
            )
            raise httpx.HTTPStatusError(
                "never log this exception", request=request,
                response=httpx.Response(403, json=upstream, request=request),
            )

    app.dependency_overrides[nutrition.get_trusted] = lambda: RejectingWriter()
    with caplog.at_level("WARNING", logger="app.nutrition"):
        response = http.post("/api/nutrition-plan", headers={"Authorization": "Bearer valid"})
    assert response.status_code == 403
    assert response.json() == {"detail": "Nutrition generation refused"}
    assert [r.getMessage() for r in caplog.records if r.name == "app.nutrition"] == [
        f"Nutrition RPC {expected}"
    ]
    assert state["plan"] is None
    assert "do-not-log" not in caplog.text
    assert "never log this exception" not in caplog.text


@pytest.mark.parametrize("upstream", [
    {"code": "secret_token", "message": "Bad header: Bearer do-not-log email=private@example.test"},
    {"code": "PT403", "message": "Assessment unavailable for private@example.test"},
    ["unexpected", "list"],
])
def test_trusted_rpc_failure_redacts_unrecognized_message_and_code(client, caplog, upstream):
    http, _, _ = client

    class RejectingWriter:
        def save(self, payload):
            request = httpx.Request("POST", "https://demo.test")
            raise httpx.HTTPStatusError(
                "secret exception", request=request,
                response=httpx.Response(403, json=upstream, request=request),
            )

    app.dependency_overrides[nutrition.get_trusted] = lambda: RejectingWriter()
    with caplog.at_level("WARNING", logger="app.nutrition"):
        response = http.post("/api/nutrition-plan", headers={"Authorization": "Bearer valid"})
    assert response.status_code == 403
    expected_code = "PT403" if isinstance(upstream, dict) and upstream.get("code") == "PT403" else "[redacted]"
    assert [r.getMessage() for r in caplog.records if r.name == "app.nutrition"] == [
        f"Nutrition RPC status=403 code={expected_code} message=[redacted]"
    ]
    assert "do-not-log" not in caplog.text
    assert "private@example.test" not in caplog.text
    assert "secret_token" not in caplog.text


def test_trusted_rpc_failure_keeps_structured_postgrest_code_but_redacts_unknown_message(client, caplog):
    http, _, _ = client

    class RejectingWriter:
        def save(self, payload):
            request = httpx.Request("POST", "https://demo.test")
            raise httpx.HTTPStatusError(
                "secret exception", request=request,
                response=httpx.Response(403, json={
                    "code": "PGRST301", "message": "private@example.test Bearer do-not-log",
                }, request=request),
            )

    app.dependency_overrides[nutrition.get_trusted] = lambda: RejectingWriter()
    with caplog.at_level("WARNING", logger="app.nutrition"):
        response = http.post("/api/nutrition-plan", headers={"Authorization": "Bearer valid"})
    assert response.status_code == 403
    assert [r.getMessage() for r in caplog.records if r.name == "app.nutrition"] == [
        "Nutrition RPC status=403 code=PGRST301 message=[redacted]"
    ]
    assert "do-not-log" not in caplog.text


def test_trusted_rpc_failure_with_non_json_body_never_logs_body(client, caplog):
    http, _, _ = client

    class RejectingWriter:
        def save(self, payload):
            request = httpx.Request("POST", "https://demo.test")
            raise httpx.HTTPStatusError(
                "secret exception", request=request,
                response=httpx.Response(403, text="Bearer do-not-log private@example.test", request=request),
            )

    app.dependency_overrides[nutrition.get_trusted] = lambda: RejectingWriter()
    with caplog.at_level("WARNING", logger="app.nutrition"):
        response = http.post("/api/nutrition-plan", headers={"Authorization": "Bearer valid"})
    assert response.status_code == 403
    assert [r.getMessage() for r in caplog.records if r.name == "app.nutrition"] == [
        "Nutrition RPC status=403 code=[redacted] message=[redacted]"
    ]
    assert "do-not-log" not in caplog.text
