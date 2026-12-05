# Kratos API

Authentication, assessment, nutrition, and the prepared Phase 5 undated workout
routine endpoints live here. Phase 5 is not usable against Supabase until the
owner reviews and applies its migration; dated scheduling remains deferred.

## Local setup

Use Python 3.11 or newer. From `Backend/`, create a virtual environment and install
dependencies:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` in your local environment, or put them
in a private `Backend/.env` based on `.env.example`. The URL is your project URL;
the key is its **publishable/anon key**, not a service-role key. Do not put
credentials in frontend code or commit `.env`. No Supabase connection is needed
to run the public health check or unit tests.

Run from `Backend/`:

```powershell
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

Visit `http://127.0.0.1:8000/api/health` to see `{"status":"ok"}`. The health
route checks only whether the API is running, **not** Supabase connectivity.
Existing frontend configuration points at `localhost:3000` and still uses
`USE_MOCK=true`; it was intentionally not changed.

## Database migrations — owner-controlled

No SQL migration is run by Python or automatically at startup. After reviewing
the SQL, the project owner may run these files **in this order** in their
Supabase project using the SQL editor:

1. `migrations/001_schema.sql` — a **single transaction** creating all 14 ERD
   entities, constraints, Auth triggers, RLS policies, and restricted grants.
   `public.app_user` corresponds to ERD `USER`. No table is committed without
   its RLS protection.
 2. `migrations/002_access_policies.sql` — optional **read-only audit** after
    step 1; raises an error if any application table lacks RLS, anonymous roles
    have table access, or deferred feature tables have authenticated grants.
 3. `003_assessment_write_policies.sql`, `004_nutrition_transaction.sql`, and
    `005_nutrition_role_check.sql` — assessment and nutrition phases, already
    subject to the owner's separate approval and application history.
 4. `006_workout_routines.sql` — **not yet applied**. Adds the optional
    limitations field, undated routine tables, RLS, a reviewed exercise seed,
    and a trusted atomic save RPC. Review existing catalog names and policies
    before application; do not overwrite an existing catalog entry blindly.

For workout generation, configure `GROQ_API_KEY` and the server-only
`SUPABASE_SERVICE_ROLE_KEY` in the backend environment. Do not put either key
in frontend code. After applying migration 006, confirm restrictions on the
workout page before generating. Missing restrictions require an explicit
choice; unavailable equipment or unsafe output refuses generation rather
than saving a partial plan. `GET /api/workout-plan` reads the saved routine
without using Groq. `POST /api/workout-plan` reuses an existing plan, but
two independent concurrent requests can still each call Groq before the
transaction chooses one saved result.

`001_schema.sql` is a one-time migration, not a repeatable setup script.
`002_access_policies.sql` makes no schema or policy changes. The project owner
confirmed there are currently **no existing Auth users**, so no backfill is
needed on that assumption. Check again immediately before applying the SQL:
if Auth users have been added, their profiles need a separately reviewed
backfill because the signup trigger applies to **new** users only. If an
existing schema conflicts, stop and review it rather than overwriting tables.
The migration revokes grants on Kratos tables only, not unrelated `public`
tables; each future migration must also enable RLS and lock down its own
tables before committing.

Assessment storage expects `available_days` as one to seven distinct values
from `mon`–`sun`, and `available_equipment` as a JSON object carrying the
frontend contract keys (`equipment`, optional `equipmentCustom`,
`equipmentMajor`, `equipmentMajorCustom`, and `dumbbellMax`). The equipment
choice and conditional details are validated at the database boundary; the
frontend has not been changed. IANA-style timezone names are checked against
PostgreSQL's timezone catalog, including the `UTC` default. Schedule triggers
prevent a parent update from invalidating existing exercises or completed logs.

Supabase Auth must use asymmetric JWT signing (RS256 or ES256) for local JWKS
verification. `app/auth.py` checks signature, issuer, audience, expiry,
authenticated role, and user UUID. A legacy symmetric-signing project needs
an approved alternate verifier before authenticated routes are added.
`app/supabase_client.py` uses the anon key and a **per-request user token**;
it does not hold a service-role key. Later routes must first verify that
token and enforce account status. SQL RLS is restrictive by default:
supplement/community data and all direct client inserts/deletes remain closed
until their features are approved.

## Phase 1 boundaries

SQL has been prepared but **not applied**. Tests do not contact Supabase.
Live RLS behavior, signup triggers, database constraints, JWT key rotation,
and end-to-end authentication require separate permission and integration
testing against a configured project. A future workout-completion feature
will need a reviewed atomic server-side database operation; in-progress
set-by-set workout state stays device-local.
