from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app import profile, supplement
from app.main import app


USER, ASSESSMENT = str(uuid4()), str(uuid4())
CONDITIONAL = ("protein", "creatine", "electrolytes")
EDUCATIONAL = ("caffeine", "omega-3", "vitamin-d", "magnesium", "multivitamins")


@pytest.fixture
def guide():
    assessment = {
        "user_id": USER, "assessment_id": ASSESSMENT, "revision": 5, "age": 25,
        "fitness_goal": "conditioning", "experience_level": "beginner",
    }
    catalog = [{
        "supplement_id": str(uuid4()), "guide_key": key, "supplement_name": key,
        "guide_type": "conditional" if key in CONDITIONAL else "educational",
        "description": "Overview", "benefits": "Purpose", "common_use": "Context",
        "safety_precautions": "Safety information", "source_title": "Reference",
        "source_url": "https://example.test/source",
    } for key in (*CONDITIONAL, *EDUCATIONAL)]
    writes = []
    outcomes = {}

    class Rest:
        def get(self, table, token, params=None):
            if table == "app_user":
                return [{"user_id": USER, "account_status": "disabled"}]
            if table == "fitness_assessment":
                return [assessment]
            if table == "supplement":
                return catalog
            if table == "supplement_recommendation":
                assert params["assessment_id"] == f"eq.{ASSESSMENT}"
                return [{
                    "supplement_id": row["supplement_id"],
                    "assessment_revision": revision, "recommendation_reason": decisions[row["guide_key"]],
                } for revision, decisions in outcomes.items() for row in catalog if row["guide_key"] in decisions]
            raise AssertionError(table)

    class Trusted:
        def refresh(self, values):
            writes.append(values)
            outcomes.clear()
            outcomes[values["p_expected_revision"]] = values["p_decisions"]

    def account():
        return ("test-token", USER, {})

    app.dependency_overrides.update({
        profile.current_profile: account,
        profile.get_rest: Rest,
        supplement.get_trusted_supplement: Trusted,
    })
    try:
        yield TestClient(app), assessment, catalog, writes, outcomes
    finally:
        app.dependency_overrides.clear()


def test_catalog_eight_statuses_and_stale_read(guide):
    client, assessment, _, _, outcomes = guide
    outcomes[4] = {"protein": "confirmed_need"}
    outcomes[None] = {"creatine": "confirmed_need"}
    response = client.get("/api/supplements")
    assert response.status_code == 200
    data = response.json()
    assert data["assessmentRevision"] == 5
    assert len(data["items"]) == 8
    assert data["items"][0]["key"] == "electrolytes"
    by_key = {row["key"]: row for row in data["items"]}
    assert all(by_key[key]["status"] == "educational_only" for key in EDUCATIONAL)
    assert all(by_key[key]["reason"] == "screening_incomplete" for key in CONDITIONAL)
    assert by_key["protein"]["status"] == "not_currently_indicated"
    detail = client.get(f'/api/supplements/{by_key["protein"]["id"]}').json()
    assert detail["status"] == by_key["protein"]["status"]
    assert detail["source"]["url"] == "https://example.test/source"
    assert "how" not in detail
    assessment["experience_level"] = "experienced"
    assert client.get(f'/api/supplements/{by_key["protein"]["id"]}').json()["how"] == ["Context"]


@pytest.mark.parametrize(("goal", "first_item"), [
    ("lean-bulk", "protein"),
    ("cutting", "protein"),
    ("conditioning", "electrolytes"),
    ("maintenance", "vitamin-d"),
])
def test_goal_prioritizes_catalog_without_changing_eligibility(guide, goal, first_item):
    client, assessment, _, _, outcomes = guide
    assessment["fitness_goal"] = goal
    outcomes[5] = {"creatine": "confirmed_need", "caffeine": "confirmed_need"}
    items = client.get("/api/supplements").json()["items"]
    assert items[0]["key"] == first_item
    assert [item["key"] for item in items if item["status"] == "may_be_relevant"] == ["creatine"]
    assert all(item["status"] == "educational_only" for item in items if item["key"] in EDUCATIONAL)


@pytest.mark.parametrize(("level", "has_context", "has_evidence_note"), [
    ("beginner", False, False),
    ("some", True, False),
    ("experienced", True, True),
])
def test_experience_adjusts_detail_without_hiding_safety(guide, level, has_context, has_evidence_note):
    client, assessment, catalog, _, _ = guide
    assessment["experience_level"] = level
    protein_id = next(row["supplement_id"] for row in catalog if row["guide_key"] == "protein")
    data = client.get(f"/api/supplements/{protein_id}").json()
    assert ("how" in data) == has_context
    assert ("evidenceNote" in data) == has_evidence_note
    assert data["safety"] == ["Safety information"]
    assert data["status"] == "not_currently_indicated"


@pytest.mark.parametrize(("general", "protein_need", "protein_safety", "expected"), [
    (None, "yes", "no", "screening_incomplete"),
    ("no", "no", "no", "no_confirmed_need"),
    ("no", None, "no", "need_unconfirmed"),
    ("unsure", "yes", "no", "consult_professional"),
    ("no", "yes", "yes", "consult_professional"),
    ("no", "yes", "no", "confirmed_need"),
])
def test_refresh_only_writes_derived_outcomes(guide, general, protein_need, protein_safety, expected):
    client, assessment, _, writes, _ = guide
    assessment["fitness_goal"] = "maintenance"
    response = client.post("/api/supplements/refresh", json={
        "expectedRevision": 5, "needs": {"protein": protein_need},
        "safety": {"general": general, "protein": protein_safety},
    })
    assert response.status_code == 200
    assert writes == [{"p_user_id": USER, "p_assessment_id": ASSESSMENT, "p_expected_revision": 5,
                       "p_decisions": {"protein": expected, "creatine": "consult_professional" if general == "unsure" else "screening_incomplete",
                                       "electrolytes": "consult_professional" if general == "unsure" else "screening_incomplete"}}]


def test_unknown_payload_is_not_echoed_and_never_written(guide, caplog):
    client, _, _, writes, _ = guide
    response = client.post("/api/supplements/refresh", json={
        "expectedRevision": 5, "safety": {"general": "sensitive-marker"},
    })
    assert response.status_code == 422
    assert "sensitive-marker" not in response.text + caplog.text
    assert writes == []


def test_minor_and_stale_refresh_cannot_write(guide):
    client, assessment, _, writes, _ = guide
    assert client.post("/api/supplements/refresh", json={"expectedRevision": 4}).status_code == 409
    assessment["age"] = 17
    assert client.post("/api/supplements/refresh", json={"expectedRevision": 5}).status_code == 403
    body = client.get("/api/supplements").json()
    assert body["eligible"] is False
    assert all(row["status"] != "may_be_relevant" for row in body["items"])
    assert writes == []


def test_authentication_and_active_account_are_required(guide):
    client, _, _, writes, _ = guide
    del app.dependency_overrides[profile.current_profile]

    class Verifier:
        def verify(self, token):
            return USER

    app.dependency_overrides[profile.get_verifier] = Verifier
    assert client.get("/api/supplements").status_code == 401
    assert client.post("/api/supplements/refresh", headers={"Authorization": "Bearer test"},
                       json={"expectedRevision": 5}).status_code == 403
    assert writes == []


def test_database_revision_conflict_is_sanitized(guide):
    client, _, _, _, _ = guide

    class Stale:
        def refresh(self, values):
            request = httpx.Request("POST", "http://example.test")
            raise httpx.HTTPStatusError("private details", request=request,
                                        response=httpx.Response(409, request=request))

    app.dependency_overrides[supplement.get_trusted_supplement] = Stale
    response = client.post("/api/supplements/refresh", json={"expectedRevision": 5})
    assert response.json()["detail"]["code"] == "STALE_ASSESSMENT"
    assert "private details" not in response.text


def test_expansion_migration_keeps_a_revision_bound_service_writer():
    sql = (Path(__file__).parents[1] / "migrations" / "028_supplement_guide_expansion.sql").read_text()
    assert "revoke execute on function public.refresh_supplement_recommendations(uuid,uuid,boolean,boolean)" in sql
    assert "from public, anon, authenticated" in sql
    assert "v_revision is distinct from p_expected_revision" in sql
    assert "supplement_recommendation.assessment_revision = a.revision" in sql
