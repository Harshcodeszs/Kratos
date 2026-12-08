import re

import httpx

_TABLE = re.compile(r"[a-z][a-z0-9_]*\Z")


class SupabaseREST:
    """User-scoped PostgREST access; no global mutable Authorization header."""

    def __init__(self, url: str, anon_key: str, http: httpx.Client):
        self.url = url.rstrip("/")
        self.anon_key = anon_key
        self.http = http

    def get(self, table: str, token: str, params: dict | None = None) -> list[dict]:
        if not _TABLE.fullmatch(table):
            raise ValueError("Invalid table name")
        response = self.http.get(
            f"{self.url}/rest/v1/{table}",
            params=params or {"select": "*"},
            headers={"apikey": self.anon_key, "Authorization": f"Bearer {token}"},
        )
        response.raise_for_status()
        return response.json()

    def patch(self, table: str, token: str, params: dict, values: dict) -> list[dict]:
        if not _TABLE.fullmatch(table):
            raise ValueError("Invalid table name")
        response = self.http.patch(
            f"{self.url}/rest/v1/{table}",
            params=params,
            json=values,
            headers={
                "apikey": self.anon_key,
                "Authorization": f"Bearer {token}",
                "Prefer": "return=representation",
            },
        )
        response.raise_for_status()
        return response.json()

    def post(self, table: str, token: str, values: dict) -> list[dict]:
        if not _TABLE.fullmatch(table):
            raise ValueError("Invalid table name")
        response = self.http.post(
            f"{self.url}/rest/v1/{table}",
            json=values,
            headers={
                "apikey": self.anon_key,
                "Authorization": f"Bearer {token}",
                "Prefer": "return=representation",
            },
        )
        response.raise_for_status()
        return response.json()


class TrustedNutrition:
    """Service credential is used only for the reviewed transactional nutrition RPC."""

    def __init__(self, url: str, key: str, http: httpx.Client):
        self.url = url.rstrip("/")
        self.key = key
        self.http = http

    def save(self, payload: dict) -> dict:
        response = self.http.post(
            f"{self.url}/rest/v1/rpc/save_nutrition_plan",
            json=payload,
            headers={"apikey": self.key, "Authorization": f"Bearer {self.key}"},
        )
        response.raise_for_status()
        return response.json()


class TrustedWorkout:
    """Service credential is limited to the reviewed workout save RPC."""

    def __init__(self, url: str, key: str, http: httpx.Client):
        self.url = url.rstrip("/")
        self.key = key
        self.http = http

    def save(self, payload: dict) -> dict:
        response = self.http.post(
            f"{self.url}/rest/v1/rpc/save_workout_routine",
            json=payload,
            headers={"apikey": self.key, "Authorization": f"Bearer {self.key}"},
        )
        response.raise_for_status()
        return response.json()


class TrustedSchedule:
    """Service-only, owner-checking scheduling RPCs; never a browser credential."""

    def __init__(self, url: str, key: str, http: httpx.Client):
        self.url = url.rstrip("/")
        self.key = key
        self.http = http

    def _post(self, name: str, payload: dict):
        response = self.http.post(
            f"{self.url}/rest/v1/rpc/{name}", json=payload,
            headers={"apikey": self.key, "Authorization": f"Bearer {self.key}"},
        )
        response.raise_for_status()
        return response.json()

    def today(self, user_id: str) -> str:
        return self._post("schedule_local_today", {"p_user_id": user_id})

    def initialize(self, payload: dict) -> dict:
        return self._post("initialize_workout_schedule", payload)

    def adjust(self, payload: dict) -> dict:
        return self._post("adjust_workout_schedule", payload)

    def shorten(self, payload: dict) -> dict:
        return self._post("shorten_workout_occurrence", payload)

    def restore(self, payload: dict) -> dict:
        return self._post("restore_workout_occurrence", payload)

    def reschedule(self, payload: dict) -> dict:
        return self._post("reschedule_workout_occurrence", payload)

    def complete(self, payload: dict) -> dict:
        return self._post("complete_workout_occurrence", payload)
