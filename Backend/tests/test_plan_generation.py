"""Unit checks for the migration-017 lifecycle helpers in app.plan_generation."""

import logging
from uuid import uuid4

import httpx
import pytest
from fastapi import HTTPException

from app import plan_generation as pg
from plan_generation_stub import (
    GenerationBackend, GenerationRest, GenerationTrusted, rpc_error,
)

USER = str(uuid4())
ASSESSMENT = str(uuid4())


def assessment(revision: int = 1) -> dict:
    return {"assessment_id": ASSESSMENT, "user_id": USER, "revision": revision}


def upstream(status: int, body) -> httpx.HTTPStatusError:
    request = httpx.Request("POST", "https://demo.test/rest/v1/rpc/test")
    return httpx.HTTPStatusError(
        "rpc failed", request=request,
        response=httpx.Response(status, json=body, request=request),
    )


def http_error(call) -> HTTPException:
    with pytest.raises(HTTPException) as caught:
        call()
    return caught.value


def detail(exc: HTTPException) -> dict:
    assert isinstance(exc.detail, dict)
    return exc.detail


class RowsRest:
    """A reader returning fixed rows and recording the last query."""

    def __init__(self, rows):
        self.rows = rows
        self.calls = []

    def get(self, table, token, params):
        self.calls.append((table, params))
        return list(self.rows)


# ---------------------------------------------------------------- read status


def test_read_status_prefers_open_generation_state():
    rest = RowsRest([{"generation_id": "any"}])
    assert pg.read_status(rest, "token", ASSESSMENT, {"state": "draft"}) == "draft"
    assert pg.read_status(rest, "token", ASSESSMENT, {"state": "active"}) == "active"
    assert rest.calls == []  # no history lookup when a pair is open


def test_read_status_marks_lost_pair_for_regeneration():
    rest = RowsRest([{"generation_id": "old"}])
    assert pg.read_status(rest, "token", ASSESSMENT, None) == "regeneration_required"
    assert rest.calls[0][0] == "plan_generation"


def test_read_status_is_none_before_any_generation():
    assert pg.read_status(RowsRest([]), "token", ASSESSMENT, None) is None


# ------------------------------------------------------------ open generation


def test_current_generation_returns_the_single_open_row():
    backend = GenerationBackend(USER, assessment())
    generation = backend.begin({
        "p_user_id": USER, "p_assessment_id": ASSESSMENT,
        "p_request_id": str(uuid4()), "p_revision": 1,
    })
    found = pg.current_generation(GenerationRest(backend), "token", ASSESSMENT)
    assert found["generation_id"] == generation["generation_id"]


def test_current_generation_rejects_two_open_pairs():
    rest = RowsRest([
        {"generation_id": "a", "assessment_id": ASSESSMENT, "state": "draft"},
        {"generation_id": "b", "assessment_id": ASSESSMENT, "state": "draft"},
    ])
    exc = http_error(lambda: pg.current_generation(rest, "token", ASSESSMENT))
    assert exc.status_code == 409
    assert detail(exc)["code"] == "GENERATION_CONFLICT"


def test_current_generation_denies_a_foreign_row_from_a_permissive_reader():
    rest = RowsRest([{"generation_id": "a", "assessment_id": str(uuid4()),
                      "state": "draft"}])
    exc = http_error(lambda: pg.current_generation(rest, "token", ASSESSMENT))
    assert exc.status_code == 403


def test_active_generation_requires_active_state_and_matching_revision():
    backend = GenerationBackend(USER, assessment())
    rest = GenerationRest(backend)
    generation = backend.begin({
        "p_user_id": USER, "p_assessment_id": ASSESSMENT,
        "p_request_id": str(uuid4()), "p_revision": 1,
    })
    assert pg.active_generation(rest, "token", assessment()) is None  # draft
    backend.generations[0]["state"] = "active"
    assert pg.active_generation(rest, "token", assessment(2)) is None  # changed
    assert pg.active_generation(rest, "token", assessment())["generation_id"] == (
        generation["generation_id"])


def test_require_active_generation_raises_regeneration_detail():
    backend = GenerationBackend(USER, assessment())
    rest = GenerationRest(backend)
    exc = http_error(lambda: pg.require_active_generation(rest, "token", assessment()))
    assert exc.status_code == 409
    assert detail(exc)["code"] == "PLAN_REGENERATION_REQUIRED"

    generation = backend.begin({
        "p_user_id": USER, "p_assessment_id": ASSESSMENT,
        "p_request_id": str(uuid4()), "p_revision": 1,
    })
    backend.generations[0]["state"] = "active"  # active but no workout yet
    assert not generation["workout_plan_id"]
    exc = http_error(lambda: pg.require_active_generation(rest, "token", assessment()))
    assert exc.status_code == 409
    assert detail(exc)["code"] == "PLAN_REGENERATION_REQUIRED"


# -------------------------------------------------------------------- drafts


def test_ensure_draft_resumes_an_existing_current_draft():
    backend = GenerationBackend(USER, assessment())
    generation = backend.begin({
        "p_user_id": USER, "p_assessment_id": ASSESSMENT,
        "p_request_id": str(uuid4()), "p_revision": 1,
    })
    resumed = pg.ensure_draft(GenerationRest(backend), "token", USER,
                              assessment(), GenerationTrusted(backend))
    assert resumed["generation_id"] == generation["generation_id"]
    assert backend.rpc_calls == ["begin"]  # no second begin


def test_ensure_draft_abandons_a_draft_from_an_older_revision():
    backend = GenerationBackend(USER, assessment(revision=2))
    backend.generations.append({
        "generation_id": str(uuid4()), "assessment_id": ASSESSMENT, "version": 1,
        "request_id": str(uuid4()), "state": "draft", "assessment_revision": 1,
        "nutrition_id": None, "workout_plan_id": None,
    })
    fresh = pg.ensure_draft(GenerationRest(backend), "token", USER,
                            assessment(revision=2), GenerationTrusted(backend))
    assert backend.rpc_calls == ["abandon", "begin"]
    assert fresh["assessment_revision"] == 2
    assert fresh["state"] == "draft"


def test_ensure_draft_recovers_when_begin_loses_the_race():
    backend = GenerationBackend(USER, assessment())

    class RacingTrusted(GenerationTrusted):
        def begin(self, payload):
            self.backend.begin(payload)  # concurrent request created it
            raise rpc_error("in_progress")

    resumed = pg.ensure_draft(GenerationRest(backend), "token", USER,
                              assessment(), RacingTrusted(backend))
    assert resumed["state"] == "draft"
    assert len(backend.generations) == 1


def test_ensure_draft_maps_stale_assessment_failure():
    backend = GenerationBackend(USER, assessment())

    class StaleTrusted(GenerationTrusted):
        def begin(self, payload):
            raise rpc_error("changed")

    exc = http_error(lambda: pg.ensure_draft(
        GenerationRest(backend), "token", USER, assessment(), StaleTrusted(backend)))
    assert exc.status_code == 409
    assert detail(exc)["code"] == "STALE_ASSESSMENT"


def test_older_request_does_not_abandon_the_newer_revisions_draft():
    backend = GenerationBackend(USER, assessment(revision=2))
    backend.begin({
        "p_user_id": USER, "p_assessment_id": ASSESSMENT,
        "p_request_id": str(uuid4()), "p_revision": 2,
    })
    exc = http_error(lambda: pg.ensure_draft(
        GenerationRest(backend), "token", USER, assessment(), GenerationTrusted(backend)))
    assert detail(exc)["code"] == "STALE_ASSESSMENT"
    assert backend.generations[0]["state"] == "draft"
    assert backend.rpc_calls == ["begin"]


def test_abandon_generation_suppresses_upstream_errors():
    class Down:
        def abandon(self, payload):
            raise httpx.ConnectError("down")

    assert pg.abandon_generation(USER, str(uuid4()), Down()) is None


# ---------------------------------------------------------------- saved reads


def test_saved_plan_returns_none_without_a_pointer():
    rest = RowsRest([{"assessment_id": ASSESSMENT}])
    assert pg.saved_plan(rest, "token", "nutrition_plan", "nutrition_id",
                         None, ASSESSMENT) is None
    assert pg.saved_plan(rest, "token", "nutrition_plan", "nutrition_id",
                         {"nutrition_id": None}, ASSESSMENT) is None
    assert rest.calls == []


def test_saved_plan_returns_the_owned_row():
    row = {"nutrition_id": "nid", "assessment_id": ASSESSMENT}
    rest = RowsRest([row])
    assert pg.saved_plan(rest, "token", "nutrition_plan", "nutrition_id",
                         {"nutrition_id": "nid"}, ASSESSMENT) == row


@pytest.mark.parametrize("rows", [
    [{"nutrition_id": "a", "assessment_id": ASSESSMENT},
     {"nutrition_id": "b", "assessment_id": ASSESSMENT}],
    [{"nutrition_id": "a", "assessment_id": str(uuid4())}],
])
def test_saved_plan_refuses_ambiguous_or_foreign_rows(rows):
    exc = http_error(lambda: pg.saved_plan(
        RowsRest(rows), "token", "nutrition_plan", "nutrition_id",
        {"nutrition_id": "a"}, ASSESSMENT))
    assert exc.status_code == 503


# ------------------------------------------------------------------ failures


@pytest.mark.parametrize(("status", "body", "expected_status", "expected_code"), [
    (403, {"code": "PT403", "message": "nope"}, 403, "GENERATION_ACCESS_DENIED"),
    (404, {"code": "PT404", "message": "nope"}, 404, "GENERATION_NOT_FOUND"),
    (422, {"code": "PT422", "message": "nope"}, 422, "GENERATION_INVALID"),
    (409, {"code": "PT409", "message": "Generation is stale"}, 409, "STALE_ASSESSMENT"),
    (409, {"code": "PT409", "message": "Assessment changed or is ineligible"},
     409, "STALE_ASSESSMENT"),
    (409, {"code": "PT409", "message": "Generation request is no longer current"},
     409, "STALE_ASSESSMENT"),
    (409, {"code": "PT409", "message": "Generation nutrition already saved"},
     409, "GENERATION_CONFLICT"),
    (409, {"code": "PT409", "message": "Generation workout already saved"},
     409, "GENERATION_CONFLICT"),
    (409, {"code": "PT409", "message": "A generation is already in progress"},
     409, "GENERATION_CONFLICT"),
    (409, {"code": "PT409", "message": "Generation is not ready"},
     409, "GENERATION_NOT_READY"),
    (409, {"code": "23505", "message": "duplicate"}, 409, "GENERATION_CONFLICT"),
    (500, {"code": "XX999", "message": "boom"}, 503, None),
])
def test_generation_failure_mapping(status, body, expected_status, expected_code):
    exc = pg.generation_failure(upstream(status, body))
    assert exc.status_code == expected_status
    if expected_code is None:
        assert isinstance(exc.detail, str)
    else:
        assert detail(exc)["code"] == expected_code


def test_generation_failure_never_forwards_upstream_text(caplog):
    with caplog.at_level(logging.WARNING, logger="app.plan_generation"):
        exc = pg.generation_failure(
            upstream(400, {"code": "XX999", "message": "sensitive upstream detail"}))
    assert exc.status_code == 503
    assert "XX999" not in caplog.text
    assert "sensitive upstream detail" not in caplog.text
    assert "code=unknown" in caplog.text


def test_generation_failure_logs_reviewed_code():
    import io

    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    logger = logging.getLogger("app.plan_generation")
    logger.addHandler(handler)
    try:
        pg.generation_failure(upstream(409, {"code": "PT409",
                                             "message": "Generation is stale"}))
    finally:
        logger.removeHandler(handler)
    assert "code=PT409" in stream.getvalue()
    assert "Generation is stale" not in stream.getvalue()


# ------------------------------------------------------------------ activate


def test_activate_generation_returns_none_when_not_ready():
    class NotReady:
        def activate(self, payload):
            raise rpc_error("not_ready")

    assert pg.activate_generation(USER, str(uuid4()), NotReady()) is None


def test_activate_generation_maps_real_failures():
    class Denied:
        def activate(self, payload):
            raise rpc_error("stale")

    exc = http_error(lambda: pg.activate_generation(USER, str(uuid4()), Denied()))
    assert exc.status_code == 409
    assert detail(exc)["code"] == "STALE_ASSESSMENT"
