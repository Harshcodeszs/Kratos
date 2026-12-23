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

    
    def rpc(self, function: str, token: str, payload: dict | None = None):
        if not _TABLE.fullmatch(function):
            raise ValueError("Invalid function name")

        response = self.http.post(
            f"{self.url}/rest/v1/rpc/{function}",
            json=payload or {},
            headers={
                "apikey": self.anon_key,
                "Authorization": f"Bearer {token}",
            },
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


class TrustedGeneration:
    """Service credential is limited to the reviewed migration-017 lifecycle RPCs."""

    def __init__(self, url: str, key: str, http: httpx.Client):
        self.url = url.rstrip("/")
        self.key = key
        self.http = http

    def _post(self, name: str, payload: dict):
        response = self.http.post(
            f"{self.url}/rest/v1/rpc/{name}",
            json=payload,
            headers={"apikey": self.key, "Authorization": f"Bearer {self.key}"},
        )
        response.raise_for_status()
        return response.json()

    def begin(self, payload: dict) -> dict:
        return self._post("begin_plan_generation", payload)

    def save_nutrition(self, payload: dict) -> dict:
        return self._post("save_generation_nutrition", payload)

    def save_workout(self, payload: dict) -> dict:
        return self._post("save_generation_workout", payload)

    def activate(self, payload: dict) -> dict:
        return self._post("activate_plan_generation", payload)

    def abandon(self, payload: dict) -> dict:
        return self._post("abandon_plan_generation", payload)

    def workout_regeneration_status(self, user_id: str) -> dict:
        return self._post("workout_regeneration_status", {"p_user_id": user_id})

    def begin_workout_regeneration(self, payload: dict) -> dict:
        return self._post("begin_workout_regeneration", payload)

    def finish_workout_regeneration(self, payload: dict) -> dict:
        return self._post("finish_workout_regeneration", payload)

    def fail_workout_regeneration(self, user_id: str, request_id: str) -> dict:
        return self._post("fail_workout_regeneration", {"p_user_id": user_id, "p_request_id": request_id})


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

    def complete_achievement(self, payload: dict) -> dict:
        return self._post("complete_workout_achievement", payload)
    


class TrustedSupplement:
    """Service-only supplement recommendation RPC."""

    def __init__(self, url: str, key: str, http: httpx.Client):
        self.url = url.rstrip("/")
        self.key = key
        self.http = http

    def refresh(self, payload: dict) -> int:
        response = self.http.post(
            f"{self.url}/rest/v1/rpc/refresh_supplement_guidance",
            json=payload,
            headers={
                "apikey": self.key,
                "Authorization": f"Bearer {self.key}",
            },
        )
        response.raise_for_status()
        return response.json()

class TrustedCommunity:
    """Service-only community photo operations."""

    def __init__(self, url: str, key: str, http: httpx.Client):
        self.url = url.rstrip("/")
        self.key = key
        self.http = http

    def _headers(self) -> dict:
        return {
            "apikey": self.key,
            "Authorization": f"Bearer {self.key}",
        }

    def register_photo(self, payload: dict) -> None:
        response = self.http.post(
            f"{self.url}/rest/v1/community_photo_upload",
            json=payload,
            headers={
                **self._headers(),
                "Prefer": "return=minimal",
            },
        )
        response.raise_for_status()

    def create_photo_post(self, payload: dict) -> str:
        response = self.http.post(
            f"{self.url}/rest/v1/rpc/create_community_photo_post",
            json=payload,
            headers=self._headers(),
        )
        response.raise_for_status()
        return response.json()

    def get_pending_photo(self, user_id: str, photo_id: str):
        response = self.http.get(
            f"{self.url}/rest/v1/community_photo_upload",
            params={
                "select": "photo_id,user_id,image_path,expires_at",
                "photo_id": f"eq.{photo_id}",
                "user_id": f"eq.{user_id}",
                "post_id": "is.null",
                "limit": "1",
            },
            headers=self._headers(),
        )
        response.raise_for_status()
        rows = response.json()
        return rows[0] if rows else None

    def get_expired_photos(self) -> list[dict]:
        response = self.http.post(
            f"{self.url}/rest/v1/rpc/get_expired_community_photos",
            json={},
            headers=self._headers(),
        )
        response.raise_for_status()
        return response.json()

    def finalize_photo_cleanup(self, photo_id: str) -> bool:
        response = self.http.post(
            f"{self.url}/rest/v1/rpc/finalize_community_photo_cleanup",
            json={"p_photo_id": photo_id},
            headers=self._headers(),
        )
        response.raise_for_status()
        return response.json()
