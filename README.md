# Kratos Athleta

A web-based personal fitness guidance system with personalized nutrition targets, AI-assisted workouts, adaptive scheduling, supplement guidance and community sharing.

Python handles calculations and validation. Groq provides workout personalization and nutrition explanations; Supabase stores account and fitness data.

## Features

- **Hybrid authentication:** Google OAuth and email/password registration, email confirmation, login and password recovery through Supabase Auth. FastAPI verifies access tokens and enforces account status and resource ownership.
- **Fitness assessment:** Goals, experience, equipment, availability and movement restrictions, with revision-aware plan rebuilding.
- **Nutrition guidance:** Deterministic BMR, TDEE, calorie and macronutrient calculations, with saved targets and explanatory guidance.
- **Workout planning:** AI-generated routines using a 150-exercise catalog, equipment filtering, structured output validation and duration optimization.
- **Workout regeneration:** Fresh exercises, different splits or routine refreshes, with nutrition preservation, guarded schedule replacement and retry limits.
- **Adaptive scheduling:** Availability preferences, timezone-aware dates, rescheduling, saved-workout shortening/restoration and completion tracking.
- **Fitness plan PDFs:** Download active nutrition, workout or combined plans without generating new plans or changing saved data.
- **Profiles and community:** Personal profiles, authenticated read-only member profiles, paginated feeds, text/photo posts, editing, deletion, likes and comments.
- **Workout achievements:** Share completed workouts from the completion screen or Community selector using Performance, Minimal or Streak templates, optional private photos and persisted completion statistics. Duplicate prevention includes deleted publications.
- **Responsive media:** Regular photos retain their original aspect ratios; achievement cards retain fixed 4:5 templates across feed, detail and profile views.
- **Supplement guidance:** Educational information and assessment-based screening, separate from unfinished administrative management.

## Technology stack

| Area | Technology |
|---|---|
| Frontend | HTML, CSS, vanilla JavaScript ES modules |
| Backend | Python, FastAPI, Pydantic, HTTPX |
| Database | Supabase PostgreSQL, SQL migrations and database routines |
| Authentication and images | Supabase Auth and private Storage |
| Authentication email delivery | Gmail SMTP configured through Supabase custom SMTP |
| AI | Groq API, `openai/gpt-oss-20b` |
| PDF and image processing | ReportLab, Pillow |
| Testing | pytest, Node.js test runner, mocked services and disposable local PostgreSQL databases |
| Hosting | Vercel frontend, Render backend, Supabase services |

## Architecture

```text
Browser
├── Supabase Auth: Google OAuth and email/password sessions
└── JavaScript service layer
    └── FastAPI: token verification, authorization and business rules
        ├── Supabase PostgreSQL: user-scoped reads and trusted transactions
        ├── Supabase Storage: private images and signed URLs
        ├── Groq: validated AI generation
        └── ReportLab: read-only PDF rendering
```

Service-role credentials remain on the backend. Database permissions, Row-Level Security and server-side ownership checks protect implemented operations.

## Repository structure

```text
Backend/
  app/                 API routes, business rules and PDF rendering
  migrations/          Active versioned SQL migrations
  migration-drafts/    Archived or superseded drafts
  tests/               Backend regression and local database tests
Frontend/
  assets/              Images, fonts and other static assets
  css/                 Shared components and page styles
  js/                  Pages, services and shared components
  pages/               Application and authentication pages
  tests/               Frontend automated tests
  tools/               Local verification tools
docs/                  Planning, feature status and session context
frontend-guide/        Design references, not the active application
```

## Local setup

### Prerequisites

- Python with virtual environment support
- Node.js for frontend tests
- A configured Supabase project
- A Groq API key for AI generation
- Docker and Supabase CLI for local database development/testing

### Backend

From the repository root (PowerShell):

```powershell
cd Backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

For the full regression suite, also install:

```powershell
python -m pip install -r requirements-test.txt
```

`requirements.txt` contains the application dependencies, including Uvicorn, ReportLab and tzdata, as well as pytest. `requirements-test.txt` includes that file and adds pypdf for PDF verification.

Configure `Backend/.env`:

```dotenv
SUPABASE_URL=<project-url>
SUPABASE_ANON_KEY=<public-api-key>
SUPABASE_SERVICE_ROLE_KEY=<backend-only-service-role-key>
GROQ_API_KEY=<groq-api-key>
```

Use a development project for local work. Review and apply its required migrations through the project owner's migration process; do not automatically replay migrations against production.

Start the API from `Backend/` with the virtual environment active:

```powershell
python -m uvicorn app.main:app --reload
```

- [API documentation](http://127.0.0.1:8000/docs)
- [Health check](http://127.0.0.1:8000/api/health)

### Frontend

Configure [Frontend/js/core/config.js](Frontend/js/core/config.js) with the intended Supabase URL, publishable key and API address. Keep `USE_MOCK=false` for backend integration. Never place service-role or Groq keys in browser code.

From the repository root, in a separate terminal:

```powershell
python -m http.server 5500 --directory Frontend
```

Open [the local frontend](http://127.0.0.1:5500). VS Code Live Server on port 5500 is an alternative.

Configure Supabase's Google provider, email delivery and allowed authentication redirects for the selected environment, including the login, OAuth callback and password-reset pages. Production authentication email uses Gmail SMTP through Supabase. Keep frontend origins aligned with backend CORS.

## Verification and development status

Latest full regression, recorded on December 23, 2026:

| Suite | Result |
|---|---:|
| Backend | 516 passed |
| Frontend | 156 passed |
| **Total** | **672 passed** |

No failures or skips. Tests used local or mocked services, including disposable local databases. Existing Starlette deprecation and Node VM Modules warnings remain.

Run from the repository root in PowerShell, with the backend virtual environment active:

```powershell
cd Backend
python -m pytest tests -q
cd ..
node --experimental-vm-modules --test (Get-ChildItem 'Frontend/tests/*.test.mjs').FullName
```

The full backend suite requires the configured local Docker database container, `supabase_db_kratos-schedule-lab`. Use development configuration rather than production credentials.

### Acceptance boundaries

| Scope | Current evidence |
|---|---|
| Core assessment, nutrition, original workout generation, scheduling and dashboard | Owner-accepted at their documented MVP scope |
| Google OAuth, registration, confirmation, password login and recovery | Owner-verified in production |
| Avatar upload/display and saved-workout shortening/restoration | Owner-verified in production |
| PDF exports, workout achievement sharing, Community workout selection and responsive photos | Completed with owner manual acceptance locally |
| Workout regeneration | Implemented; Fresh exercises locally verified, remaining modes/final acceptance pending |
| Community member profiles, profile enhancements and several UI/guide refinements | Implemented; broader acceptance and hosted checks pending |

The owner confirms that the production migration state through **033** is applied and checked. Migration **026** was intentionally superseded and remains outside the active migration sequence. This records the owner's migration confirmation, not an independent, complete historical audit of every migration, database object, permission or data state. Local disposable-database checks provide separate evidence for the scenarios covered by those tests.

Schema readiness does not prove that the latest frontend/backend versions are deployed. This migration confirmation supersedes older migration-pending notes in project documentation, but does not close application deployment or hosted acceptance requirements.

## Remaining limitations

- Latest coordinated application deployment and version-specific production smoke tests remain pending.
- Following, saved posts, reporting/moderation integration and administrative CRUD remain unfinished or deferred.
- Automated reminders, account data export and account deletion are not available.
- In-progress workout sets remain device-local; in-session shortening is separate from implemented saved-workout shortening.
- Broader two-user authorization, Storage policy, session/recovery edge-case, accessibility and cross-browser release checks remain open.
- Workout duration estimates and AI recommendations require continued quality review. Guidance is not medical advice or real-time activity monitoring.

## Documentation

- [Project plan](docs/PROJECT_PLAN.md)
- [Website flow](docs/WEBSITE_FLOW.md)
- [Entity relationship diagram](docs/ERD.md)
- [Feature tracker](docs/FEATURE_TRACKER.md)
- [Development phases](docs/PHASES.md)
- [Project checklist](docs/CHECKLIST.md)
- [Session memory](docs/MEMORY.md)

Never commit environment files or private credentials.
