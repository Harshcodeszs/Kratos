"""In-memory migration-017 backend used by API tests (no network, no real DB)."""

from threading import Lock
from uuid import uuid4

import httpx

PT = {
    "stale": ("PT409", "Generation is stale"),
    "nutrition_saved": ("PT409", "Generation nutrition already saved"),
    "workout_saved": ("PT409", "Generation workout already saved"),
    "in_progress": ("PT409", "A generation is already in progress"),
    "not_ready": ("PT409", "Generation is not ready"),
    "changed": ("PT409", "Assessment changed or is ineligible"),
    "invalid": ("PT422", "Invalid nutrition targets"),
}


def rpc_error(kind: str) -> httpx.HTTPStatusError:
    code, message = PT[kind]
    status = 422 if code == "PT422" else 409
    request = httpx.Request("POST", "https://demo.test/rest/v1/rpc/test")
    return httpx.HTTPStatusError(
        "rpc failed", request=request,
        response=httpx.Response(status, json={"code": code, "message": message},
                                request=request),
    )


def _match(value, expression: str) -> bool:
    if expression == "not.is.null":
        return value is not None
    if expression.startswith("eq."):
        return str(value) == expression[3:]
    if expression.startswith("in.(") and expression.endswith(")"):
        return str(value) in expression[4:-1].split(",")
    raise AssertionError(f"Unsupported filter {expression}")


class GenerationBackend:
    """Shared state for the REST reader and the service-role RPC writer."""

    def __init__(self, user_id: str, assessment: dict | None, catalog: list[dict] | None = None):
        self.user_id = user_id
        self.assessment = assessment
        self.catalog = list(catalog or [])
        self.generations: list[dict] = []
        self.nutrition: list[dict] = []
        self.workout: list[dict] = []
        self.days: list[dict] = []
        self.exercises: list[dict] = []
        self.rpc_calls: list[str] = []
        self.lock = Lock()
        self.before_save = None
        self.fail_save = None
        self.account_status = "active"

    @property
    def revision(self) -> int:
        return int(self.assessment.get("revision", 1)) if self.assessment else 1

    # ------------------------------------------------------------- REST reads
    def get(self, table: str, token: str, params: dict) -> list[dict]:
        assert isinstance(token, str) and token
        if table == "app_user":
            return [{
                "user_id": self.user_id, "account_status": self.account_status,
                "full_name": "Pat", "email": "p@example.test", "role": "user",
                "timezone": "UTC", "notifications_enabled": True,
            }]
        if table == "fitness_assessment":
            # Ownership is enforced by the caller (owned_rows), so a
            # misowned row is surfaced the way a permissive reader would.
            return [self.assessment] if self.assessment else []
        if table == "plan_generation":
            rows = list(self.generations)
        elif table == "nutrition_plan":
            rows = list(self.nutrition)
        elif table == "workout_plan":
            rows = list(self.workout)
        elif table == "routine_day":
            rows = list(self.days)
        elif table == "routine_exercise":
            rows = list(self.exercises)
        elif table == "exercise":
            rows = list(self.catalog)
        else:
            raise AssertionError(f"Unexpected table {table}")
        for key, expression in params.items():
            if key in ("select", "order", "limit"):
                continue
            rows = [row for row in rows if _match(row.get(key), expression)]
        if params.get("order") == "version.desc":
            rows.sort(key=lambda row: row["version"], reverse=True)
        elif params.get("order") in ("day_order.asc", "exercise_order.asc"):
            field = params["order"].split(".", 1)[0]
            rows.sort(key=lambda row: row[field])
        limit = params.get("limit")
        return rows[:limit] if isinstance(limit, int) else rows

    # ------------------------------------------------------- service RPCs
    def _generation(self, generation_id: str) -> dict:
        for generation in self.generations:
            if generation["generation_id"] == generation_id:
                return generation
        raise rpc_error("changed")

    def begin(self, payload: dict) -> dict:
        self.rpc_calls.append("begin")
        with self.lock:
            for generation in self.generations:
                if generation.get("request_id") == payload["p_request_id"]:
                    return dict(generation)
            if int(payload["p_revision"]) != self.revision:
                raise rpc_error("changed")
            if any(item["state"] == "draft" for item in self.generations):
                raise rpc_error("in_progress")
            generation = {
                "generation_id": str(uuid4()), "assessment_id": self.assessment["assessment_id"],
                "version": len(self.generations) + 1, "request_id": payload["p_request_id"],
                "state": "draft", "assessment_revision": int(payload["p_revision"]),
                "assessment_snapshot": dict(self.assessment),
                "nutrition_id": None, "workout_plan_id": None, "workout_payload": None,
            }
            self.generations.append(generation)
            return dict(generation)

    def _draft(self, generation_id: str) -> dict:
        generation = self._generation(generation_id)
        if (generation["state"] != "draft"
                or generation["assessment_revision"] != self.revision):
            raise rpc_error("stale")
        return generation

    def save_nutrition(self, payload: dict) -> dict:
        self.rpc_calls.append("save_nutrition")
        if self.fail_save == "nutrition":
            self.fail_save = None
            raise rpc_error("invalid")
        with self.lock:
            generation = self._draft(payload["p_generation_id"])
            fields = ("bmr", "tdee", "daily_calories", "protein", "carbohydrates", "fat")
            values = {field: payload[f"p_{field}"] for field in fields}
            values["explanation"] = payload["p_explanation"]
            for row in self.nutrition:
                if row["generation_id"] == generation["generation_id"]:
                    if any(row[field] != values[field] for field in (*fields, "explanation")):
                        raise rpc_error("nutrition_saved")
                    return dict(row)
            row = {
                "nutrition_id": str(uuid4()),
                "assessment_id": self.assessment["assessment_id"],
                "generation_id": generation["generation_id"],
                **values,
            }
            self.nutrition.append(row)
            generation["nutrition_id"] = row["nutrition_id"]
            return dict(row)

    def save_workout(self, payload: dict) -> dict:
        self.rpc_calls.append("save_workout")
        if self.fail_save == "workout":
            self.fail_save = None
            raise rpc_error("invalid")
        with self.lock:
            generation = self._draft(payload["p_generation_id"])
            for plan in self.workout:
                if plan["generation_id"] == generation["generation_id"]:
                    if (plan["plan_name"] != payload["p_plan_name"]
                            or generation.get("workout_payload") != payload["p_days"]):
                        raise rpc_error("workout_saved")
                    return dict(plan)
            plan = {
                "workout_plan_id": str(uuid4()),
                "assessment_id": self.assessment["assessment_id"],
                "generation_id": generation["generation_id"],
                "plan_name": payload["p_plan_name"],
                "fitness_goal": self.assessment["fitness_goal"],
                "experience_level": self.assessment["experience_level"],
            }
            self.workout.append(plan)
            generation["workout_plan_id"] = plan["workout_plan_id"]
            generation["workout_payload"] = payload["p_days"]
            for day in payload["p_days"]:
                day_id = str(uuid4())
                self.days.append({
                    "routine_day_id": day_id, "workout_plan_id": plan["workout_plan_id"],
                    "day_order": day["day_order"], "title": day["title"],
                    "target_minutes": day["target_minutes"],
                    "target_muscle_groups": day["target_muscle_groups"],
                })
                for entry in day["exercises"]:
                    self.exercises.append({
                        "routine_day_id": day_id, "exercise_id": entry["exercise_id"],
                        "exercise_order": entry["exercise_order"], "sets": entry["sets"],
                        "repetitions": entry["repetitions"], "rest_seconds": entry["rest_seconds"],
                    })
            return dict(plan)

    def activate(self, payload: dict) -> dict:
        self.rpc_calls.append("activate")
        with self.lock:
            generation = self._generation(payload["p_generation_id"])
            if (generation["state"] == "active"
                    and generation["assessment_revision"] == self.revision):
                return dict(generation)
            if generation["state"] != "draft" or not generation["nutrition_id"] or not generation["workout_plan_id"]:
                raise rpc_error("not_ready")
            for other in self.generations:
                if other["assessment_id"] == generation["assessment_id"] and other is not generation:
                    if other["state"] == "active":
                        other["state"] = "stale"
            generation["state"] = "active"
            return dict(generation)

    def abandon(self, payload: dict) -> dict:
        self.rpc_calls.append("abandon")
        with self.lock:
            generation = self._generation(payload["p_generation_id"])
            if generation["state"] == "abandoned":
                return dict(generation)
            if generation["state"] != "draft":
                raise rpc_error("stale")
            generation["state"] = "abandoned"
            return dict(generation)


class GenerationRest:
    """User-scoped reader over GenerationBackend."""

    def __init__(self, backend: GenerationBackend):
        self.backend = backend

    def get(self, table, token, params=None):
        return self.backend.get(table, token, params or {"select": "*"})


class GenerationTrusted:
    """Service-role writer over GenerationBackend, matching TrustedGeneration."""

    def __init__(self, backend: GenerationBackend):
        self.backend = backend

    def begin(self, payload):
        return self.backend.begin(payload)

    def save_nutrition(self, payload):
        if self.backend.before_save:
            self.backend.before_save()
        return self.backend.save_nutrition(payload)

    def save_workout(self, payload):
        if self.backend.before_save:
            self.backend.before_save()
        return self.backend.save_workout(payload)

    def activate(self, payload):
        return self.backend.activate(payload)

    def abandon(self, payload):
        return self.backend.abandon(payload)
