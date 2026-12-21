"""Local-only export tests: a fresh FastAPI app, fake verifier and GET-only REST."""
from copy import deepcopy
from io import BytesIO

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app import plan_pdf, profile
from app.pdf_export.document import render_pdf, PdfLimitError
from pdf_fixtures import sample_document


class ReadOnlyRest:
    def __init__(self):
        self.calls = []
        self.disabled = False
        self.stale = False
        self.reads = 0
        self.generation = {
            "generation_id": "pair", "assessment_id": "assessment", "version": 1,
            "state": "active", "assessment_revision": 7,
            "nutrition_id": "nutrition", "workout_plan_id": "workout",
        }
        self.assessment = {"assessment_id": "assessment", "user_id": "owner", "revision": 7,
                           "fitness_goal": "maintenance", "experience_level": "some"}
        self.nutrition = {**sample_document()["nutrition"], "nutrition_id": "nutrition",
                          "assessment_id": "assessment"}

    def get(self, table, token, params):
        assert token == "local-token"
        self.calls.append((table, params))
        if table == "app_user":
            assert params["user_id"] == "eq.owner"
            return [{"user_id": "owner", "full_name": "Local <User>", "timezone": "UTC",
                     "account_status": "disabled" if self.disabled else "active", "role": "user"}]
        if table == "fitness_assessment":
            assert params["user_id"] == "eq.owner"
            self.reads += 1
            return [{**self.assessment, "revision": 8 if self.stale and self.reads > 1 else 7}]
        if table == "plan_generation":
            assert params["assessment_id"] == "eq.assessment"
            return [deepcopy(self.generation)]
        if table == "nutrition_plan":
            assert params["nutrition_id"] == "eq.nutrition"
            return [deepcopy(self.nutrition)]
        if table == "workout_plan":
            assert params["workout_plan_id"] == "eq.workout"
            return [{"workout_plan_id": "workout", "assessment_id": "assessment"}]
        raise AssertionError(f"Unexpected database read: {table}")


@pytest.fixture
def client(monkeypatch):
    app = FastAPI()
    app.include_router(plan_pdf.router)  # Never start the production lifespan/cleanup loop.
    rest = ReadOnlyRest()

    class Verifier:
        def verify(self, token):
            if token != "local-token":
                raise ValueError("Invalid")
            return "owner"

    app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
    app.dependency_overrides[profile.get_rest] = lambda: rest
    # Exercise route/generation validation; the workout reader has its own catalog contract.
    monkeypatch.setattr(plan_pdf, "read_workout", lambda *_: sample_document()["workout"])
    return TestClient(app), rest


HEADERS = {"Authorization": "Bearer local-token"}
URL = "/api/plan/pdf?nutrition=1&workout=0&assessmentRevision=7"


@pytest.mark.parametrize("nutrition,workout", [(1, 0), (0, 1), (1, 1)])
def test_active_variants_are_pdf_attachments_and_do_not_write(client, nutrition, workout):
    http, rest = client
    response = http.get(f"/api/plan/pdf?nutrition={nutrition}&workout={workout}&assessmentRevision=7", headers=HEADERS)
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["cache-control"] == "no-store"
    assert "attachment;" in response.headers["content-disposition"]
    text = "\n".join(page.extract_text() for page in PdfReader(BytesIO(response.content)).pages)
    assert "Local <User>" in text
    assert ("2,047" in text) == bool(nutrition)
    assert ("Dumbbell row" in text) == bool(workout)
    assert rest.reads >= 2


def test_auth_and_active_account_required(client):
    http, rest = client
    assert http.get(URL).status_code == 401
    assert http.get(URL, headers={"Authorization": "Bearer wrong"}).status_code == 401
    rest.disabled = True
    assert http.get(URL, headers=HEADERS).status_code == 403


@pytest.mark.parametrize("state", ["draft", "abandoned", "superseded"])
def test_nonactive_generations_never_export(client, state):
    http, rest = client
    rest.generation["state"] = state
    assert http.get(URL, headers=HEADERS).status_code == 409


def test_revision_and_generation_races_never_return_pdf(client, monkeypatch):
    http, rest = client
    assert http.get(URL.replace("Revision=7", "Revision=6"), headers=HEADERS).status_code == 409
    rest.stale = True
    assert http.get(URL, headers=HEADERS).status_code == 409
    rest.stale = False
    render = plan_pdf.render_pdf

    def change_pair(*args, **kwargs):
        result = render(*args, **kwargs)
        rest.generation["generation_id"] = "replacement"
        return result

    monkeypatch.setattr(plan_pdf, "render_pdf", change_pair)
    assert http.get(URL, headers=HEADERS).status_code == 409


def test_missing_or_misowned_saved_plan_fails_closed(client):
    http, rest = client
    rest.nutrition["assessment_id"] = "other-owner"
    assert http.get(URL, headers=HEADERS).status_code == 503
    rest.generation["nutrition_id"] = None
    assert http.get(URL, headers=HEADERS).status_code == 409


def test_export_flags_and_revision_are_required_and_bounded(client):
    http, _ = client
    for query in ["nutrition=0&workout=0&assessmentRevision=7", "nutrition=2&workout=0&assessmentRevision=7",
                  "nutrition=1&workout=0", "nutrition=1&workout=0&assessmentRevision=0"]:
        assert http.get(f"/api/plan/pdf?{query}", headers=HEADERS).status_code == 422


@pytest.mark.parametrize("nutrition,workout", [(True, False), (False, True), (True, True)])
def test_templates_use_saved_values_a4_and_continuous_page_numbers(nutrition, workout):
    data = sample_document()
    data["name"] = 'Zoë <link href="https://invalid.example">Owner</link> & Co'
    output = render_pdf(data, nutrition=nutrition, workout=workout)
    reader = PdfReader(BytesIO(output))
    text = "\n".join(page.extract_text() for page in reader.pages)
    assert data["name"] in text  # Markup is printed literally, not interpreted.
    assert "Exported December 21, 2026" in text
    assert "Suggested" not in text and "Rest days:" not in text
    for index, page in enumerate(reader.pages, 1):
        assert abs(float(page.mediabox.width) - 595.28) < 1
        assert abs(float(page.mediabox.height) - 841.89) < 1
        assert f"Page {index} of {len(reader.pages)}" in page.extract_text()
        assert not page.get("/Annots"), "User markup must not introduce links or actions"


def test_overflow_adds_pages_and_repeats_exercise_headers_without_losing_last_row():
    data = sample_document(overflow=True)
    reader = PdfReader(BytesIO(render_pdf(data, nutrition=False, workout=True)))
    assert len(reader.pages) > 3
    text = "\n".join(page.extract_text() for page in reader.pages)
    assert "Final overflow exercise" in text
    assert text.count("EXERCISE AND HOW TO DO IT") > 3


def test_missing_duration_is_not_invented():
    data = sample_document()
    del data["workout"]["days"][0]["minutes"]
    text = "\n".join(page.extract_text() for page in PdfReader(BytesIO(
        render_pdf(data, nutrition=False, workout=True))).pages)
    assert "Not provided" in text


def test_resource_limits_reject_excessive_text_or_workout_size():
    data = sample_document()
    data["name"] = "x" * 4000
    with pytest.raises(PdfLimitError):
        render_pdf(data, nutrition=True, workout=False)
    data = sample_document()
    data["workout"]["days"] *= 8
    with pytest.raises(PdfLimitError):
        render_pdf(data, nutrition=False, workout=True)


def test_saved_line_breaks_are_escaped_and_unsupported_glyphs_fail_explicitly():
    data = sample_document()
    data["nutrition"]["explanation"] = "Saved <b>literal</b> guidance.\nSecond paragraph & notes."
    output = render_pdf(data, nutrition=True, workout=False)
    content = "\n".join(page.extract_text() for page in PdfReader(BytesIO(output)).pages)
    assert "<b>literal</b>" in content
    assert "Second paragraph & notes." in content
    data["name"] = "Unsupported \U0001f3cb"
    with pytest.raises(PdfLimitError, match="characters"):
        render_pdf(data, nutrition=True, workout=False)


def test_busy_renderer_and_page_limit_fail_closed(client, monkeypatch):
    http, _ = client
    from app.pdf_export import document
    assert plan_pdf._renders.acquire(False)
    assert plan_pdf._renders.acquire(False)
    try:
        assert http.get(URL, headers=HEADERS).status_code == 503
    finally:
        plan_pdf._renders.release()
        plan_pdf._renders.release()
    monkeypatch.setattr(document, "MAX_PAGES", 1)
    assert http.get(URL, headers=HEADERS).status_code == 422
