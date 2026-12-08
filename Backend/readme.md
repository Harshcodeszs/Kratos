# Kratos API

Authentication, assessment, nutrition, undated workout routines, and
Phase 6 scheduling and workout-completion endpoints live here.
Phase 6 migrations 007–011 were verified locally; the owner confirmed their
Cloud application and accepted all five deliverables for MVP. The owner also
confirmed migration 011 permissions, browser completion/refresh/streak and
missed-recovery checks, and Cloud SQL showing the saved completion and actual duration.
No database migration is applied by the API.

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
 4. `006_workout_routines.sql` — verified locally; cloud application **not
    independently confirmed**. Adds the optional limitations field, undated
    routine tables, RLS, a reviewed exercise seed, and a trusted atomic save
    RPC. Review existing catalog names and policies before cloud application;
    do not overwrite an existing catalog entry blindly.
  5. `007_adaptive_scheduling.sql` — **verified locally; owner reports manual
     cloud application and successful Deliverable 1 testing**. Requires 006;
     refuses to run if dated history already exists.
     Adds separate scheduling preferences, routine-day occurrence links,
     owner-only reads and trusted atomic week initialization. Review existing
     schedule rows and verify 006 before applying to any other project.
     Do not rerun it or run it automatically.
  6. `008_schedule_availability.sql` — **verified locally; owner reports manual
     cloud application**, expected service-only function permissions and unchanged
     migration baseline counts. Adds the trusted atomic availability-adjustment
     RPC; requires 007. Do not rerun or apply automatically.
  7. `009_workout_shortening.sql`, `010_workout_rescheduling.sql`, and
     `011_workout_completion.sql` — verified locally and confirmed applied in Cloud
     by the owner. Complete the migration sequence in order for other environments;
     do not rerun applied migrations. Migration 011 uses a service-only completion
     RPC, with permissions confirmed by the owner.

### Deliverable 1 — Completed

The owner confirmed cloud Postman initialization and stable schedule IDs on
repeat, with eight distinct timezone-correct dates (three workouts and five
rest days). Monday/Wednesday/Friday preferences use 75-minute sessions at
revision 1; all 15 saved exercise snapshots match their original routine,
with zero mismatches. Local two-user security, negative-path and concurrency
checks passed; those full checks were not repeated in cloud. Later Phase 6
deliverables are not part of this completion.

### Deliverable 2 — Completed

The owner confirmed cloud migration 008, function permissions, unchanged baseline
counts, manual cloud workflow and final integrity checks covering revision,
cancelled history, active-date uniqueness and exercise snapshots. Local
rollback-scoped ownership, conflict, fallback and replacement checks passed; a
committed concurrent winner/loser test passed on a disposable local fixture,
which was removed without changing retained data. Cloud results are
owner-reported, not an independent AI cloud audit. Full concurrent winner/loser,
negative-path and populated-user schedule policy checks were not independently
repeated in cloud. This was the Deliverable 2 verification boundary; the owner
subsequently approved all five Phase 6 deliverables for MVP. Advanced Cloud
concurrency and negative-path/populated-user policy checks remain deferred, and
backup restoration has not been tested.

### Known limitation — Deliverable 1

If a privileged service-role operation deletes the only remaining current-week
occurrence, a repeat initialization sees an empty week and recreates that row
instead of reporting a partial week. Authenticated clients have no delete
permission on `workout_schedule`. The owner accepted this behavior for
Deliverable 1; do not treat it as approval for general schedule deletion.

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

The original Phase 1 SQL was prepared before the local instance was provisioned.
Unit tests do not contact Supabase; separate local integration tests now do.
Live RLS behavior, signup triggers, database constraints, JWT key rotation,
and end-to-end authentication require separate permission and integration
testing against a configured project. A future workout-completion feature
will need a reviewed atomic server-side database operation; in-progress
set-by-set workout state stays device-local.
