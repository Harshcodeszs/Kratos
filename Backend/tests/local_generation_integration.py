"""Explicit local-only end-to-end check for the versioned plan lifecycle.

Run from ``Backend``::

    .venv\\Scripts\\python.exe tests\\local_generation_integration.py

Creates a scratch database inside the existing ``kratos-schedule-lab`` cluster,
clones the current local schema from ``postgres`` (001-014), applies 015-017 and 027,
starts a transient PostgREST container against the scratch database, then
drives the real FastAPI app. Groq and the auth server are replaced with local
stand-ins; every database read/write goes through PostgREST and PostgreSQL.

Never connects to Cloud Supabase. Removes its database and container on exit.
"""

import base64
import hashlib
import hmac
import json
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient



ROOT = Path(__file__).parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
DB_CONTAINER = "supabase_db_kratos-schedule-lab"
RUN_ID = uuid4().hex[:8]
REST_CONTAINER = f"kratos-e2e-rest-{RUN_ID}"
SCRATCH_DB = f"kratos_e2e_{RUN_ID}"
HOST_PORT = 54499
BASE_URL = f"http://127.0.0.1:{HOST_PORT}"
JWT_SECRET = "super-secret-jwt-token-with-at-least-32-characters-long"
MIGRATIONS = ("015_exercise_training_metadata.sql", "016_supplement_guidance.sql",
              "017_assessment_regeneration.sql", "027_assessment_rebuild_retries.sql")


def run(command, *, input_bytes=None, ok=True):
    result = subprocess.run(command, input=input_bytes, capture_output=True)
    if ok and result.returncode != 0:
        raise AssertionError(
            f"{' '.join(command)} failed:\n{result.stderr.decode('utf-8', 'replace')[-4000:]}"
        )
    return result


def docker(*args, **kwargs):
    return run(["docker", *args], **kwargs)


def psql(sql, *, database=SCRATCH_DB, ok=True):
    return docker(
        "exec", "-i", DB_CONTAINER, "psql", "-U", "supabase_admin", "-d", database,
        "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1",
        input_bytes=sql.encode("utf-8"), ok=ok,
    ).stdout.decode("utf-8", "replace")


def scalar(sql, **kwargs):
    return psql(sql, **kwargs).strip()


def b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def mint(role: str, subject: str | None = None) -> str:
    header = b64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    claims = {"role": role, "aud": "authenticated", "iss": "supabase",
              "exp": int(time.time()) + 3600}
    if subject:
        claims["sub"] = subject
    payload = b64url(json.dumps(claims).encode())
    signature = b64url(hmac.new(JWT_SECRET.encode(), f"{header}.{payload}".encode(),
                                hashlib.sha256).digest())
    return f"{header}.{payload}.{signature}"


def migration_sql(name: str) -> bytes:
    return (ROOT / "migrations" / name).read_text(encoding="utf-8").encode("utf-8")


def wait_for_rest():
    deadline = time.time() + 60
    while time.time() < deadline:
        try:
            response = httpx.get(f"{BASE_URL}/", timeout=2)
            if response.status_code == 200:
                return
        except httpx.HTTPError:
            pass
        time.sleep(0.5)
    raise AssertionError("Transient PostgREST did not become ready")


def start_stack():
    network = docker("inspect", DB_CONTAINER, "--format",
                     "{{range .NetworkSettings.Networks}}{{.NetworkID}}{{end}}"
                     ).stdout.decode().strip()
    image = docker("inspect", "supabase_rest_kratos-schedule-lab", "--format",
                   "{{.Config.Image}}").stdout.decode().strip()
    psql(f'create database "{SCRATCH_DB}";', database="postgres")
    dump = docker("exec", DB_CONTAINER, "pg_dump", "-U", "supabase_admin",
                  "-d", "postgres").stdout
    run(["docker", "exec", "-i", DB_CONTAINER, "psql", "-U", "supabase_admin",
         "-d", SCRATCH_DB, "-X", "-v", "ON_ERROR_STOP=1"], input_bytes=dump)
    psql(
    migration_sql("017_assessment_regeneration.sql").decode("utf-8"),
    database=SCRATCH_DB,
)
    docker("rm", "-f", REST_CONTAINER, ok=False)
    docker("run", "-d", "--rm", "--name", REST_CONTAINER, "--network", network,
           "-p", f"127.0.0.1:{HOST_PORT}:3000",
           "-e", f"PGRST_DB_URI=postgresql://authenticator:postgres@"
                 f"supabase_db_kratos-schedule-lab:5432/{SCRATCH_DB}",
           "-e", "PGRST_DB_SCHEMAS=public",
           "-e", "PGRST_DB_EXTRA_SEARCH_PATH=public,extensions",
           "-e", "PGRST_DB_ANON_ROLE=anon",
           "-e", f"PGRST_JWT_SECRET={JWT_SECRET}",
           image)
    wait_for_rest()


def stop_stack():
    docker("rm", "-f", REST_CONTAINER, ok=False)
    psql(
        f'drop database if exists "{SCRATCH_DB}" with (force);',
        database="postgres",
        ok=False,
    )


def seed_user_and_assessment(user_id: str, assessment_id: str, email: str):
    psql(f"""
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) values (
      '00000000-0000-0000-0000-000000000000', '{user_id}', 'authenticated',
      'authenticated', '{email}', 'x', now(), '{{}}'::jsonb, '{{}}'::jsonb, now(), now()
    );

    update public.app_user
    set full_name = 'E2E User',
        role = 'user',
        account_status = 'active',
        notifications_enabled = true,
        timezone = 'UTC'
    where user_id = '{user_id}';

    insert into public.fitness_assessment (
      assessment_id, user_id, age, sex, weight, height, activity_level,
      fitness_goal, experience_level, preferred_duration, preferred_workout_time,
      available_days, available_equipment, physical_limitations
    ) values (
      '{assessment_id}', '{user_id}', 30, 'female', 70, 170, 'moderate',
      'maintenance', 'beginner', 30, '18:00',
      '["mon","wed"]'::jsonb, '{{"equipment":"bodyweight"}}'::jsonb, '{{}}'::text[]
    );
    """)


def pick_exercises() -> list[dict]:
    rows = psql("""
    select json_build_object('id', exercise_id, 'name', exercise_name,
                             'groups', muscle_groups)
    from public.exercise
    where difficulty_level = 'beginner'
      and cardinality(required_equipment) = 0
      and cardinality(movement_flags) = 0
      and cardinality(muscle_groups) > 0
      and muscle_groups && array['chest', 'back', 'legs']
      and exercise_type in ('compound', 'isolation', 'cardio', 'stability', 'mobility')
      and recommended_rest_seconds between 30 and 120
    order by exercise_name;
    """)
    catalog = [json.loads(line) for line in rows.splitlines() if line.strip()]
    chosen, used = [], set()
    for target in ("chest", "back", "legs"):
        for row in catalog:
            if target in row["groups"] and row["id"] not in used:
                chosen.append(row)
                used.add(row["id"])
                break
    assert len(chosen) == 3, f"Could not find bodyweight exercises: {catalog[:5]}"
    return chosen


def routine_for(exercises: list[dict]) -> dict:
    return {
        "plan_name": "E2E Full Body",
        "days": [{
            "day_order": 1, "title": "Full body",
            "target_muscle_groups": ["chest", "back", "legs"],
            "target_minutes": 30, "estimated_minutes": 30,
            "exercises": [
                {"exercise_id": row["id"], "exercise_order": index,
                 "sets": 2, "repetitions": "10", "rest_seconds": 60}
                for index, row in enumerate(exercises, 1)
            ],
        }],
    }


def check(condition, message):
    if not condition:
        raise AssertionError(message)


def local_rest_path(request: httpx.Request):
    request.url = request.url.copy_with(
        path=request.url.path.removeprefix("/rest/v1")
    )



def debug_rest_response(response: httpx.Response):
    if response.is_error:
        response.read()
        print("REST ERROR:", response.status_code, response.text)



def main():
    from app import nutrition, plan_generation, profile, schedule, workout
    from app.main import app
    from app.supabase_client import SupabaseREST, TrustedGeneration, TrustedSchedule

    user_id, assessment_id = str(uuid4()), str(uuid4())
    email = f"e2e-{user_id[:8]}@example.test"
    anon_token, service_token = mint("anon"), mint("service_role")
    user_token = mint("authenticated", user_id)
    headers = {"Authorization": f"Bearer {user_token}"}
    http = httpx.Client(
    timeout=15,
   event_hooks={
    "request": [local_rest_path],
    "response": [debug_rest_response],
},
)
    trusted = TrustedGeneration(BASE_URL, service_token, http)
    original_generate = workout.generate

    print("== starting scratch database + transient PostgREST")
    try:
        start_stack()
        seed_user_and_assessment(user_id, assessment_id, email)
        exercises = pick_exercises()
        routine = routine_for(exercises)

        class Verifier:
            def verify(self, token):
                if token != user_token:
                    raise ValueError("bad token")
                return user_id

        original_generate = workout.generate
        workout.generate = lambda *args, **kwargs: json.loads(json.dumps(routine))
        app.dependency_overrides[profile.get_verifier] = lambda: Verifier()
        app.dependency_overrides[profile.get_rest] = lambda: SupabaseREST(
            BASE_URL, anon_token, http)
        app.dependency_overrides[nutrition.get_guidance] = lambda: (None, http)
        app.dependency_overrides[workout.get_workout_groq] = lambda: (None, http)
        for module in (nutrition, workout):
            app.dependency_overrides[module.get_trusted_generation] = lambda: trusted
        app.dependency_overrides[schedule.get_trusted_schedule] = lambda: TrustedSchedule(
            BASE_URL, service_token, http)
        client = TestClient(app)

        print("1. reads before any generation are empty")
        body = client.get("/api/nutrition-plan", headers=headers).json()
        check(body == {"plan": None, "status": None}, f"nutrition read: {body}")
        body = client.get("/api/workout-plan", headers=headers).json()
        check(body == {"plan": None, "status": None}, f"workout read: {body}")
        response = client.get("/api/schedule", headers=headers)
        check(response.status_code == 409
              and response.json()["detail"]["code"] == "PLAN_REGENERATION_REQUIRED",
              f"schedule read: {response.status_code} {response.text}")

        print("2. nutrition POST opens a draft without activating")
        response = client.post("/api/nutrition-plan", headers=headers)
        check(response.status_code == 200, f"nutrition POST: {response.text}")
        body = response.json()
        check(body["status"] == "draft" and body["plan"], f"nutrition draft: {body}")
        first_nutrition = body["plan"]["id"]
        psql(f"""
        insert into public.supplement_recommendation(assessment_id, supplement_id)
        select '{assessment_id}', supplement_id from public.supplement order by supplement_id limit 1;
        """)
        assessment = client.get("/api/assessment", headers=headers).json()
        revision = assessment["revision"]
        unchanged = {
            "answers": {key: value for key, value in assessment["answers"].items()
                        if key != "physicalLimitations"},
            "expectedRevision": revision,
        }
        response = client.put("/api/assessment", json=unchanged, headers=headers)
        check(response.status_code == 200 and response.json()["revision"] == revision,
              f"unchanged save altered revision: {response.text}")
        body = client.get("/api/nutrition-plan", headers=headers).json()
        check(body["status"] == "draft" and body["plan"]["id"] == first_nutrition,
              f"unchanged save discarded the draft: {body}")
        check(scalar(f"select count(*) from public.supplement_recommendation where assessment_id = '{assessment_id}';") == "1",
              "unchanged save removed supplement guidance")
        body = client.get("/api/workout-plan", headers=headers).json()
        check(body == {"plan": None, "status": "draft"}, f"workout draft read: {body}")

        print("3. workout POST completes and auto-activates the pair")
        response = client.post("/api/workout-plan", headers=headers)
        check(response.status_code == 200, f"workout POST: {response.text}")
        body = response.json()
        check(body["status"] == "active" and body["plan"], f"workout active: {body}")
        first_plan = body["plan"]["id"]
        body = client.get("/api/nutrition-plan", headers=headers).json()
        check(body["status"] == "active" and body["plan"]["id"] == first_nutrition,
              f"nutrition active: {body}")

        print("4. schedule initializes from the active pair")
        response = client.post("/api/schedule/initialize", headers=headers)
        check(response.status_code == 200, f"schedule init: {response.text}")
        body = client.get("/api/schedule", headers=headers).json()
        check(body["availability"]["days"] == ["mon", "wed"],
              f"initial availability: {body['availability']}")
        check(body["workoutPlanId"] == first_plan and body["occurrences"],
              "schedule did not return the active plan")

        print("5. assessment edit stales the pair and requires regeneration")
        psql(f"""
        update public.fitness_assessment
        set available_days = '["tue","thu"]'::jsonb
        where assessment_id = '{assessment_id}';
        """)
        revision = scalar(f"select revision from public.fitness_assessment "
                          f"where assessment_id = '{assessment_id}';")
        check(revision == "2", f"revision did not bump: {revision}")
        check(scalar(f"select count(*) from public.supplement_recommendation where assessment_id = '{assessment_id}';") == "0",
              "assessment edit retained stale supplement guidance")
        body = client.get("/api/nutrition-plan", headers=headers).json()
        check(body == {"plan": None, "status": "regeneration_required"},
              f"nutrition after edit: {body}")
        body = client.get("/api/workout-plan", headers=headers).json()
        check(body == {"plan": None, "status": "regeneration_required"},
              f"workout after edit: {body}")
        response = client.get("/api/schedule", headers=headers)
        check(response.status_code == 409
              and response.json()["detail"]["code"] == "PLAN_REGENERATION_REQUIRED",
              f"schedule after edit: {response.status_code} {response.text}")

        print("6. regeneration activates a new pair")
        response = client.post("/api/nutrition-plan", headers=headers)
        check(response.status_code == 200, f"nutrition regenerate: {response.text}")
        second_nutrition = response.json()["plan"]["id"]
        check(second_nutrition != first_nutrition, "nutrition was reused")
        response = client.post("/api/workout-plan", headers=headers)
        check(response.status_code == 200, f"workout regenerate: {response.text}")
        body = response.json()
        check(body["status"] == "active", f"workout regenerate status: {body}")
        second_plan = body["plan"]["id"]
        check(second_plan != first_plan, "workout plan was reused")

        print("7. newly selected availability is used and old future work is cancelled")
        response = client.post("/api/schedule/initialize", headers=headers)
        check(response.status_code == 200, f"schedule reinit: {response.text}")
        body = client.get("/api/schedule", headers=headers).json()
        check(body["availability"]["days"] == ["tue", "thu"],
              f"updated availability: {body['availability']}")
        active = scalar(f"""select count(*) from public.plan_generation
                            where assessment_id='{assessment_id}' and state='active';""")
        stale = scalar(f"""select count(*) from public.plan_generation
                           where assessment_id='{assessment_id}' and state='stale';""")
        check(active == "1" and stale == "1", f"generation states: active={active} stale={stale}")
        leftover = scalar(f"""select count(*) from public.workout_schedule
                              where workout_plan_id='{first_plan}' and status='planned';""")
        check(leftover == "0", f"old planned occurrences: {leftover}")
        linked = scalar(f"""select count(*) from public.plan_generation g
                            join public.nutrition_plan n on n.generation_id=g.generation_id
                            join public.workout_plan p on p.generation_id=g.generation_id
                            where g.state='active' and g.assessment_id='{assessment_id}';""")
        check(linked == "1", "active pair is not fully linked")

        print("8. same-request retry is idempotent, changed payload conflicts")
        request_id = str(uuid4())
        begin = {"p_user_id": user_id, "p_assessment_id": assessment_id,
                 "p_request_id": request_id, "p_revision": 2}
        draft = trusted.begin(begin)
        check(trusted.begin(begin)["generation_id"] == draft["generation_id"],
              "same request id created a second generation")
        pending = None
        try:
            trusted.begin({**begin, "p_request_id": str(uuid4())})
        except httpx.HTTPStatusError as exc:
            pending = (exc.response.json()["code"], exc.response.json()["message"])
        check(pending == ("PT409", "A generation is already in progress"),
              f"second draft was not refused: {pending}")
        nutrition_payload = {"p_user_id": user_id, "p_generation_id": draft["generation_id"],
                             "p_bmr": "1450", "p_tdee": "2250", "p_daily_calories": "2250",
                             "p_protein": "120", "p_carbohydrates": "250", "p_fat": "70",
                             "p_explanation": "e2e"}
        saved = trusted.save_nutrition(nutrition_payload)
        check(trusted.save_nutrition(nutrition_payload)["nutrition_id"]
              == saved["nutrition_id"], "identical nutrition retry was not idempotent")
        conflict = None
        try:
            trusted.save_nutrition({**nutrition_payload, "p_daily_calories": "2300"})
        except httpx.HTTPStatusError as exc:
            conflict = (exc.response.json()["code"], exc.response.json()["message"])
        check(conflict == ("PT409", "Generation nutrition already saved"),
              f"changed nutrition payload was accepted: {conflict}")

        print("9. concurrent begins cannot create a second draft")
        concurrent_request_ids = [str(uuid4()) for _ in range(4)]

        def attempt(request):
            with httpx.Client(
            timeout=15,
            event_hooks={"request": [local_rest_path]},
            ) as other:
                writer = TrustedGeneration(BASE_URL, service_token, other)
                try:
                    writer.begin({
                        "p_user_id": user_id, "p_assessment_id": assessment_id,
                        "p_request_id": request, "p_revision": 2,
                    })
                    return ("ok", None)
                except httpx.HTTPStatusError as exc:
                    body = exc.response.json()
                    return ("error", (body.get("code"), body.get("message")))

        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(attempt, concurrent_request_ids))
        check(all(status == "error"
                  and message == ("PT409", "A generation is already in progress")
                  for status, message in results),
              f"concurrent begins were not all refused: {results}")
        drafts = scalar(f"""select count(*) from public.plan_generation
                            where assessment_id='{assessment_id}'
                              and assessment_revision=2 and state='draft';""")
        check(drafts == "1", f"draft rows after concurrency: {drafts}")

        print("10. stale revision and stale draft are distinct refusals")
        draft_id = draft["generation_id"]
        psql(f"""
        update public.fitness_assessment set activity_level = 'light'
        where assessment_id = '{assessment_id}';
        """)
        state = scalar(f"select state from public.plan_generation "
                       f"where generation_id = '{draft_id}';")
        check(state in {"superseded", "stale"}, f"draft after edit: {state}")
        stale_save = None
        try:
            trusted.save_nutrition(nutrition_payload)
        except httpx.HTTPStatusError as exc:
            stale_save = (exc.response.json()["code"], exc.response.json()["message"])
        check(stale_save == ("PT409", "Generation is stale"),
              f"stale save: {stale_save}")
        stale_new_begin = None
        try:
            trusted.begin({**begin, "p_request_id": str(uuid4())})
        except httpx.HTTPStatusError as exc:
            stale_new_begin = (exc.response.json()["code"], exc.response.json()["message"])
        check(stale_new_begin == ("PT409", "Assessment changed or is ineligible"),
              f"stale begin: {stale_new_begin}")
        
        print("11. insufficient inherited availability falls back to assessment")

        psql(f"""
        update public.fitness_assessment
        set available_days = '["mon","wed","fri"]'::jsonb
        where assessment_id = '{assessment_id}';
        """)

        template = routine["days"][0]
        routine["days"] = [
            {**template, "day_order": i, "title": f"Full body {i}"}
            for i in range(1, 4)
        ]

        response = client.post("/api/nutrition-plan", headers=headers)
        check(response.status_code == 200, response.text)

        response = client.post("/api/workout-plan", headers=headers)
        check(response.status_code == 200, response.text)
        check(response.json()["status"] == "active", response.text)

        response = client.post("/api/schedule/initialize", headers=headers)
        check(response.status_code == 200, response.text)

        response = client.get("/api/schedule", headers=headers)
        check(response.status_code == 200, response.text)
        body = response.json()

        check(body["availability"]["days"] == ["mon", "wed", "fri"],
              f"fallback availability: {body['availability']}")
        check(len(body["routine"]) == 3, "Expected three routine days")
        print("\nE2E PASSED: 11 scenarios against real PostgreSQL + PostgREST")
    finally:
        workout.generate = original_generate
        app.dependency_overrides.clear()
        http.close()
        stop_stack()


if __name__ == "__main__":
    try:
        main()
    except AssertionError as exc:
        print(f"\nE2E FAILED: {exc}", file=sys.stderr)
        raise SystemExit(1)


