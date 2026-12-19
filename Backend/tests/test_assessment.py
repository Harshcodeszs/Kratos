from copy import deepcopy
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app import profile, assessment
from app.supabase_client import SupabaseREST

USER = str(uuid4())
OTHER = str(uuid4())
ANSWERS = {
    "age": 24, "sex": "female", "heightCm": 168, "weightKg": 64.5,
    "activity": "moderate", "goal": "conditioning", "experience": "beginner",
    "sessionMinutes": 45, "days": ["mon", "wed", "fri"],
    "equipment": "limited", "equipmentMajor": ["dumbbells", "bench"],
    "dumbbellMax": "kg-20", "preferredTime": "18:30",
}


@pytest.fixture
def client():
    seen = []
    database = {"profile": {
        "user_id": USER, "full_name": "Pat", "email": "pat@example.test",
        "role": "user", "account_status": "active", "timezone": "UTC",
        "notifications_enabled": True,
    }, "assessment": None, "dependent": False}

    def respond(request):
        seen.append(request)
        if request.url.path.endswith("/app_user"):
            return httpx.Response(200, json=[database["profile"]])
        if request.url.path.endswith("/fitness_assessment"):
            if request.method == "GET":
                return httpx.Response(200, json=[database["assessment"]] if database["assessment"] else [])
            values = __import__("json").loads(request.content)
            if request.method == "POST":
                database["assessment"] = {"assessment_id": str(uuid4()), "revision": 1, **values}
                return httpx.Response(201, json=[database["assessment"]])
            row = database["assessment"]
            if database.pop("concurrent_save", False):
                row.update(fitness_goal="cutting", revision=row["revision"] + 1)
            if "revision" in request.url.params and request.url.params["revision"] != f"eq.{row['revision']}":
                return httpx.Response(200, json=[])
            if any(row.get(key) != value for key, value in values.items()):
                row.update(values, revision=row["revision"] + 1)
            return httpx.Response(200, json=[database["assessment"]])
        if request.url.path.endswith(("/nutrition_plan", "/workout_plan")):
            return httpx.Response(200, json=[{"id": "already-generated"}] if database["dependent"] else [])
        return httpx.Response(404)

    class Verifier:
        def verify(self, token):
            if token != "valid":
                raise ValueError("bad token")
            return USER

    with httpx.Client(transport=httpx.MockTransport(respond)) as http:
        app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
        app.dependency_overrides[profile.get_rest] = lambda: SupabaseREST("https://demo.supabase.co", "public", http)
        try:
            yield TestClient(app), seen, database
        finally:
            app.dependency_overrides.clear()


def auth():
    return {"Authorization": "Bearer valid"}


def test_limitations_update_allowed_even_when_plans_exist(client):
    http, seen, database = client
    assert http.put("/api/assessment", json={"answers": ANSWERS}, headers=auth()).status_code == 200
    result = http.patch("/api/assessment/limitations",
                        json={"physicalLimitations": ["avoid_impact"], "expectedRevision": 1}, headers=auth())
    assert result.status_code == 200
    assert result.json()["physicalLimitations"] == ["avoid_impact"]
    assert seen[-1].method == "PATCH"
    assert __import__("json").loads(seen[-1].content) == {"physical_limitations": ["avoid_impact"]}
    assert http.patch("/api/assessment/limitations",
                       json={"physicalLimitations": ["unknown"], "expectedRevision": 2}, headers=auth()).status_code == 422
    # Plans may exist; the regeneration trigger stales them, not the edit gate.
    database["dependent"] = True
    result = http.patch("/api/assessment/limitations",
                        json={"physicalLimitations": [], "expectedRevision": 2}, headers=auth())
    assert result.status_code == 200
    assert result.json()["physicalLimitations"] == []


def test_get_exposes_saved_limitations_for_workout_confirmation(client):
    http, _, database = client
    assert http.put("/api/assessment", json={"answers": ANSWERS}, headers=auth()).status_code == 200
    database["assessment"]["physical_limitations"] = ["avoid_floor"]
    assert http.get("/api/assessment", headers=auth()).json()["answers"]["physicalLimitations"] == ["avoid_floor"]


def test_get_returns_empty_state_before_first_assessment(client):
    http, seen, _ = client
    result = http.get("/api/assessment", headers=auth())
    assert result.status_code == 200
    assert result.json() == {"answers": None}
    assert seen[-1].url.params["user_id"] == f"eq.{USER}"


def test_put_creates_only_own_complete_erdbound_assessment(client):
    http, seen, database = client
    result = http.put("/api/assessment", json={"answers": ANSWERS}, headers=auth())
    assert result.status_code == 200
    assert result.json() == {"answers": ANSWERS, "revision": 1}
    assert database["assessment"]["user_id"] == USER
    write = [r for r in seen if r.method == "POST"][0]
    assert write.headers["authorization"] == "Bearer valid"
    assert write.url.path.endswith("/fitness_assessment")
    assert __import__("json").loads(write.content)["available_equipment"] == {
        "equipment": "limited", "equipmentMajor": ["dumbbells", "bench"],
        "dumbbellMax": "kg-20",
    }
    assert not any(r.url.path.endswith("/nutrition_plan") for r in seen)


def test_put_updates_existing_assessment_without_changing_identity(client):
    http, seen, _ = client
    assert http.put("/api/assessment", json={"answers": ANSWERS}, headers=auth()).status_code == 200
    changed = {**ANSWERS, "goal": "maintenance", "days": ["sun"]}
    result = http.put("/api/assessment", json={"answers": changed, "expectedRevision": 1}, headers=auth())
    assert result.status_code == 200
    assert result.json()["answers"] == changed
    writes = [r for r in seen if r.method == "PATCH"]
    assert len(writes) == 1
    assert writes[0].url.params["user_id"] == f"eq.{USER}"
    assert writes[0].url.params["revision"] == "eq.1"
    assert "user_id" not in __import__("json").loads(writes[0].content)


def test_identical_resubmission_keeps_revision_and_stale_changes_do_not_write(client):
    http, seen, _ = client
    http.put("/api/assessment", json={"answers": ANSWERS}, headers=auth())
    changed = {**ANSWERS, "goal": "maintenance"}
    assert http.put("/api/assessment", json={"answers": changed, "expectedRevision": 1}, headers=auth()).json()["revision"] == 2
    retry = http.put("/api/assessment", json={"answers": changed, "expectedRevision": 2}, headers=auth())
    assert retry.json()["revision"] == 2
    for envelope in ({"expectedRevision": 1}, {}):
        response = http.put("/api/assessment", json={"answers": ANSWERS, **envelope}, headers=auth())
        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "STALE_ASSESSMENT"
    assert sum(r.method == "PATCH" for r in seen) == 2


def test_concurrent_save_between_read_and_patch_returns_conflict(client):
    http, _, database = client
    http.put("/api/assessment", json={"answers": ANSWERS}, headers=auth())
    database["concurrent_save"] = True
    response = http.put("/api/assessment", json={
        "answers": {**ANSWERS, "goal": "maintenance"}, "expectedRevision": 1,
    }, headers=auth())
    assert response.status_code == 409
    assert database["assessment"]["fitness_goal"] == "cutting"


def test_stale_movement_limits_do_not_replace_current_restrictions(client):
    http, _, database = client
    http.put("/api/assessment", json={"answers": ANSWERS}, headers=auth())
    database["assessment"].update(physical_limitations=["avoid_floor"], revision=2)
    response = http.patch("/api/assessment/limitations", json={
        "physicalLimitations": [], "expectedRevision": 1,
    }, headers=auth())
    assert response.status_code == 409
    assert database["assessment"]["physical_limitations"] == ["avoid_floor"]


def test_categorized_equipment_is_saved_without_rewriting_legacy_answers(client):
    http, seen, database = client
    assert http.put("/api/assessment", json={"answers": ANSWERS}, headers=auth()).status_code == 200
    saved = database["assessment"]["available_equipment"].copy()
    assert saved == {"equipment": "limited", "equipmentMajor": ["dumbbells", "bench"],
                     "dumbbellMax": "kg-20"}
    result = http.put("/api/assessment", json={"answers": {
        **ANSWERS, "equipment": "full-gym", "equipmentMajor": ["kettlebell", "rowing_machine"],
        "dumbbellMax": None,
    }, "expectedRevision": 1}, headers=auth())
    assert result.status_code == 200
    assert result.json()["answers"]["equipmentMajor"] == ["kettlebell", "rowing_machine"]
    assert database["assessment"]["available_equipment"] == {
        "equipment": "full-gym", "equipmentMajor": ["kettlebell", "rowing_machine"],
    }


def test_explicit_equipment_aliases_normalize_but_typos_and_free_text_never_grant_access(client):
    http, _, database = client
    answer = {**ANSWERS, "equipmentMajor": ["dumbbells", "resistance band", "rower"],
              "equipmentMajorCustom": None}
    result = http.put("/api/assessment", json={"answers": answer}, headers=auth())
    assert result.status_code == 200
    assert database["assessment"]["available_equipment"]["equipmentMajor"] == [
        "dumbbells", "resistance_bands", "rowing_machine"]
    for attempted in (["squat rak"], ["magic machine"]):
        result = http.put("/api/assessment", json={"answers": {
            **ANSWERS, "equipmentMajor": attempted, "dumbbellMax": None,
        }}, headers=auth())
        assert result.status_code == 422
    assert database["assessment"]["available_equipment"]["equipmentMajor"] == [
        "dumbbells", "resistance_bands", "rowing_machine"]


def test_updates_are_allowed_when_dependent_plans_exist(client):
    http, seen, database = client
    assert http.put("/api/assessment", json={"answers": ANSWERS}, headers=auth()).status_code == 200
    database["dependent"] = True
    changed = {**ANSWERS, "goal": "maintenance"}
    result = http.put("/api/assessment", json={"answers": changed, "expectedRevision": 1}, headers=auth())
    assert result.status_code == 200
    assert result.json()["answers"] == changed
    assert sum(r.method == "PATCH" for r in seen) == 1
    # Editing the assessment must not read the old one-plan tables directly;
    # the database trigger stales prior generations instead.
    assert not any(r.url.path.endswith(("/nutrition_plan", "/workout_plan")) for r in seen)


@pytest.mark.parametrize("patch", [
    {"age": 15}, {"heightCm": 99}, {"weightKg": 300.01},
    {"sex": "other"}, {"goal": "bulk"}, {"sessionMinutes": 25},
    {"days": []}, {"days": ["mon", "mon"]}, {"days": ["funday"]},
    {"preferredTime": "25:00"}, {"equipment": "limited", "equipmentMajor": ["none", "bench"]},
    {"equipment": "dumbbells-mat", "equipmentMajor": ["bench"]},
    {"equipment": "custom", "equipmentCustom": "x", "equipmentMajor": ["none"]},
    {"equipment": "limited", "equipmentMajor": ["dumbbells"], "dumbbellMax": None},
    {"equipment": "limited", "equipmentMajor": ["unreviewed"]},
    {"equipment": "full-gym", "equipmentMajor": ["dumbbells"], "dumbbellMax": None},
    {"hybridSplit": "balanced"}, {"cardioLocation": ["outdoor"]},
    {"user_id": OTHER},
])
def test_invalid_or_unsupported_input_never_writes(client, patch):
    http, seen, _ = client
    result = http.put("/api/assessment", json={"answers": {**ANSWERS, **patch}}, headers=auth())
    assert result.status_code == 422
    assert not any(r.method in ("POST", "PATCH") for r in seen)


def test_unauthenticated_and_disabled_accounts_cannot_access_assessment(client):
    http, seen, database = client
    assert http.get("/api/assessment").status_code == 401
    database["profile"]["account_status"] = "disabled"
    assert http.get("/api/assessment", headers=auth()).status_code == 403
    assert http.put("/api/assessment", json={"answers": ANSWERS}, headers=auth()).status_code == 403
    assert not any(r.method in ("POST", "PATCH") for r in seen)


def test_read_rejects_misowned_row_even_if_upstream_returns_it(client):
    http, _, database = client
    database["assessment"] = {"assessment_id": str(uuid4()), "user_id": OTHER}
    assert http.get("/api/assessment", headers=auth()).status_code == 403
