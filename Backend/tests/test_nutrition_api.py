from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app import nutrition, profile
from app.main import app
from app.nutrition_guidance import FALLBACK
from app.plan_generation import generation_failure
from app.supabase_client import TrustedGeneration
from app.supabase_client import SupabaseREST
from plan_generation_stub import GenerationBackend, GenerationRest, GenerationTrusted

USER, OTHER, ASSESSMENT = (str(uuid4()) for _ in range(3))


def assessment() -> dict:
    return {
        "assessment_id": ASSESSMENT, "user_id": USER, "revision": 1,
        "updated_at": "2026-12-05T12:00:00Z",
        "age": 30, "sex": "female", "weight": 70, "height": 170,
        "activity_level": "moderate", "fitness_goal": "maintenance",
        "experience_level": "beginner", "physical_limitations": [],
    }


@pytest.fixture
def client():
    backend = GenerationBackend(USER, assessment())
    state = {"backend": backend}

    class Verifier:
        def verify(self, token):
            if token != "valid":
                raise ValueError("bad token")
            return USER

    with httpx.Client() as http:
        app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
        app.dependency_overrides[profile.get_rest] = lambda: GenerationRest(backend)
        app.dependency_overrides[nutrition.get_trusted_generation] = lambda: GenerationTrusted(backend)
        app.dependency_overrides[nutrition.get_guidance] = lambda: (None, http)
        try:
            yield TestClient(app), state
        finally:
            app.dependency_overrides.clear()


HEADERS = {"Authorization": "Bearer valid"}


def test_stale_assessment_revision_cannot_start_nutrition_generation(client):
    http, state = client
    response = http.post("/api/nutrition-plan?assessmentRevision=2", headers=HEADERS)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "STALE_ASSESSMENT"
    assert not state["backend"].rpc_calls


def test_get_requires_saved_assessment_and_does_not_generate(client):
    http, state = client
    assert http.get("/api/nutrition-plan", headers=HEADERS).json() == {"plan": None, "status": None}
    assert state["backend"].nutrition == []
    state["backend"].assessment = None
    assert http.post("/api/nutrition-plan", headers=HEADERS).status_code == 409
    assert state["backend"].rpc_calls == []


def test_generation_is_idempotent_and_uses_no_client_numeric_fields(client):
    http, state = client
    result = http.post("/api/nutrition-plan", headers=HEADERS)
    assert result.status_code == 200
    assert result.json()["plan"]["bmr"] == 1451.5
    assert result.json()["plan"]["explanation"] == FALLBACK
    assert result.json()["status"] == "draft"  # workout half still missing
    assert http.post("/api/nutrition-plan", headers=HEADERS).json() == result.json()
    assert len(state["backend"].nutrition) == 1
    assert state["backend"].rpc_calls == ["begin", "save_nutrition"]
    assert http.post("/api/nutrition-plan", json={"calories": 100}, headers=HEADERS).status_code == 422


def test_get_returns_regeneration_required_when_active_generation_went_stale(client):
    http, state = client
    assert http.post("/api/nutrition-plan", headers=HEADERS).status_code == 200
    state["backend"].assessment["revision"] = 2
    body = http.get("/api/nutrition-plan", headers=HEADERS).json()
    assert body == {"plan": None, "status": "regeneration_required"}


def test_unauthenticated_disabled_minor_and_misowned_accounts_cannot_generate(client):
    http, state = client
    backend = state["backend"]
    assert http.post("/api/nutrition-plan").status_code == 401
    backend.account_status = "disabled"
    assert http.post("/api/nutrition-plan", headers=HEADERS).status_code == 403
    backend.account_status = "active"
    backend.assessment["age"] = 17
    assert http.post("/api/nutrition-plan", headers=HEADERS).status_code == 422
    backend.assessment["age"] = 30
    backend.assessment["user_id"] = OTHER
    assert http.post("/api/nutrition-plan", headers=HEADERS).status_code == 403
    assert backend.nutrition == []


def test_concurrent_requests_resolve_to_one_plan(client):
    http, state = client
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: http.post(
            "/api/nutrition-plan", headers=HEADERS), range(2)))
    assert all(response.status_code == 200 for response in responses)
    assert responses[0].json() == responses[1].json()
    assert len(state["backend"].nutrition) == 1


def test_stale_assessment_is_rejected_by_transactional_writer(client):
    http, state = client
    backend = state["backend"]
    backend.before_save = lambda: backend.assessment.__setitem__("revision", 2)
    response = http.post("/api/nutrition-plan", headers=HEADERS)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "STALE_ASSESSMENT"
    assert backend.nutrition == []


def test_trusted_generation_calls_only_approved_rpc_with_server_key():
    seen = []
    def respond(request):
        seen.append(request)
        return httpx.Response(200, json={"generation_id": "id"})
    with httpx.Client(transport=httpx.MockTransport(respond)) as http:
        result = TrustedGeneration("https://demo.supabase.co", "private-key", http).begin(
            {"p_user_id": USER, "p_assessment_id": ASSESSMENT,
             "p_request_id": str(uuid4()), "p_revision": 1})
    assert result == {"generation_id": "id"}
    assert seen[0].url.path == "/rest/v1/rpc/begin_plan_generation"
    assert seen[0].headers["apikey"] == "private-key"
    assert seen[0].headers["authorization"] == "Bearer private-key"


def http_error(status_code, body, text=None):
    request = httpx.Request(
        "POST", "https://demo.test/private?token=do-not-log",
        headers={"Authorization": "Bearer do-not-log"},
    )
    response = (httpx.Response(status_code, text=text, request=request)
                if text is not None else httpx.Response(status_code, json=body, request=request))
    return httpx.HTTPStatusError("never log this exception", request=request, response=response)


@pytest.mark.parametrize(("body", "expected_status", "expected_code"), [
    ({"code": "PT403", "message": "Trusted backend required"}, 403, "GENERATION_ACCESS_DENIED"),
    ({"code": "PT404", "message": "Generation unavailable"}, 404, "GENERATION_NOT_FOUND"),
    ({"code": "PT422", "message": "Invalid nutrition targets"}, 422, "GENERATION_INVALID"),
    ({"code": "PT409", "message": "Generation is stale"}, 409, "STALE_ASSESSMENT"),
    ({"code": "PT409", "message": "Assessment changed or is ineligible"}, 409, "STALE_ASSESSMENT"),
    ({"code": "PT409", "message": "Generation nutrition already saved"}, 409, "GENERATION_CONFLICT"),
    ({"code": "PT409", "message": "A generation is already in progress"}, 409, "GENERATION_CONFLICT"),
    ({"code": "PT409", "message": "something unexpected"}, 409, "GENERATION_NOT_READY"),
    ({"code": "23505", "message": "duplicate key value"}, 409, "GENERATION_CONFLICT"),
    ({"code": "42501", "message": "permission denied"}, 503, None),
])
def test_generation_failure_maps_reviewed_sqlstates(body, expected_status, expected_code):
    error = generation_failure(http_error(403, body))
    assert error.status_code == expected_status
    if expected_code is None:
        assert error.detail == "Plan generation is unavailable"
    else:
        assert error.detail["code"] == expected_code


def test_generation_failure_never_logs_upstream_secrets_or_bodies(caplog):
    body = {"code": "PGRST301", "message": "private@example.test Bearer do-not-log"}
    with caplog.at_level("WARNING", logger="app.plan_generation"):
        error = generation_failure(http_error(403, body))
    assert error.status_code == 503
    assert [r.getMessage() for r in caplog.records if r.name == "app.plan_generation"] == [
        "Plan generation RPC status=403 code=unknown"
    ]
    assert "do-not-log" not in caplog.text
    assert "private@example.test" not in caplog.text
    assert "never log this exception" not in caplog.text


def test_generation_failure_non_json_body_never_logs_body(caplog):
    with caplog.at_level("WARNING", logger="app.plan_generation"):
        error = generation_failure(http_error(403, None, text="Bearer do-not-log private@example.test"))
    assert error.status_code == 503
    assert [r.getMessage() for r in caplog.records if r.name == "app.plan_generation"] == [
        "Plan generation RPC status=403 code=unknown"
    ]
    assert "do-not-log" not in caplog.text
    assert "private@example.test" not in caplog.text
