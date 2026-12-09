# Kratos Athleta — Backend

Kratos is a web-based personal fitness guidance system that provides personalized nutrition plans, AI-generated workout routines, adaptive workout scheduling, supplement guidance, and community interaction.

## Technology Stack

- **Frontend:** Vanilla HTML, CSS, and JavaScript
- **Backend:** Python FastAPI
- **Database:** Supabase PostgreSQL
- **Authentication:** Supabase Auth
- **Storage:** Supabase Storage
- **AI Provider:** Groq
- **AI Model:** OpenAI GPT-OSS 20B
- **Testing:** Pytest and Node.js
- **Local Development:** Docker and Supabase CLI
- **Frontend Deployment:** Vercel
- **Backend Deployment:** Render

## System Architecture

```text
Frontend
    ↓
JavaScript Service Layer
    ↓
FastAPI REST API
    ├── Authentication and authorization
    ├── Input validation
    ├── Fitness assessment
    ├── Nutrition calculator
    ├── AI workout generation
    │     ├── Groq API (GPT-OSS 20B)
    │     └── Python output validation
    ├── Plan regeneration
    ├── Adaptive scheduling
    ├── Supplement guidance
    ├── Profile management
    └── Community management
          ↓
Supabase
    ├── PostgreSQL
    ├── Authentication
    ├── Private storage
    ├── Stored database routines
    └── Row-Level Security
```

## Folder Structure

```text
Kratos/
├── Backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── config.py
│   │   ├── auth.py
│   │   ├── supabase_client.py
│   │   ├── assessment.py
│   │   ├── nutrition.py
│   │   ├── nutrition_guidance.py
│   │   ├── workout.py
│   │   ├── workout_generation.py
│   │   ├── plan_generation.py
│   │   ├── schedule.py
│   │   ├── supplement.py
│   │   ├── profile.py
│   │   ├── avatar_storage.py
│   │   ├── community.py
│   │   ├── community_storage.py
│   │   └── community_cleanup.py
│   ├── migrations/
│   ├── tests/
│   ├── requirements.txt
│   ├── .env
│   └── readme.md
├── Frontend/
│   ├── css/
│   ├── js/
│   └── pages/
└── docs/
    ├── PROJECT_PLAN.md
    ├── WEBSITE_FLOW.md
    ├── ERD.md
    ├── FEATURE_TRACKER.md
    ├── PHASES.md
    ├── CHECKLIST.md
    └── MEMORY.md
```

## Running the Backend

From the project root:

```powershell
cd Backend
```

Activate the existing Python virtual environment, then install dependencies:

```powershell
pip install -r requirements.txt
uvicorn app.main:app --reload
```

- **API:** http://localhost:8000
- **API Documentation:** http://localhost:8000/docs
- **Health Check:** http://localhost:8000/api/health

Run the frontend separately using VS Code Live Server.

For local database testing, start the configured local Supabase project using Docker and Supabase CLI.

## Environment Variables

```env
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
GROQ_API_KEY=
```

Configure the appropriate environment variables for local development and production.

Never commit environment files or expose private API keys and service-role credentials to the frontend.

## Implemented API Endpoints

### Authentication and Profile

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Backend health check |
| GET | `/api/me` | Authenticated user |
| GET | `/api/me/profile` | Retrieve profile |
| PATCH | `/api/me` | Update profile |
| POST | `/api/me/avatar` | Upload profile avatar |

### Assessment and Plans

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/assessment` | Retrieve assessment |
| PUT | `/api/assessment` | Save assessment |
| GET | `/api/nutrition-plan` | Retrieve nutrition plan |
| POST | `/api/nutrition-plan` | Generate nutrition plan |
| GET | `/api/workout-plan` | Retrieve workout routine |
| POST | `/api/workout-plan` | Generate workout routine |

### Supplement Guidance

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/supplements` | Retrieve supplement recommendations |

Additional assessment regeneration, scheduling, and supplement operations are documented in the FastAPI OpenAPI documentation.

### Community

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/community/posts` | Retrieve community feed |
| GET | `/api/community/me/posts` | Retrieve own profile posts |
| GET | `/api/community/posts/{post_id}` | Retrieve individual post |
| POST | `/api/community/posts` | Create post |
| POST | `/api/community/photos` | Upload post photo |
| PATCH | `/api/community/posts/{post_id}` | Edit own post |
| DELETE | `/api/community/posts/{post_id}` | Delete own post |
| PUT | `/api/community/posts/{post_id}/like` | Like or unlike post |
| POST | `/api/community/posts/{post_id}/comments` | Add comment |
| DELETE | `/api/community/comments/{comment_id}` | Delete own comment |

For the complete API reference, visit `/docs` on the running backend.

## Core Modules

### Authentication and Profile

- Supabase authentication and session management.
- Backend JWT verification.
- Account status and role verification.
- Protected profile operations.
- Editable personal information and biography.
- Profile avatar upload and retrieval.
- Private image storage and signed URLs.
- Row-Level Security.

### Fitness Assessment

- Collect and validate fitness information.
- Store one assessment per user.
- Provide the foundation for personalized plans.
- Support assessment updates and plan regeneration.
- Validate assessment compatibility with generated plans.

### Nutrition Calculator

- Deterministic BMR and TDEE calculations.
- Goal-based calorie adjustments.
- Macronutrient calculations.
- AI-generated nutrition explanations.
- Deterministic fallback guidance.
- Persistent nutrition plans.
- Nutrition plan regeneration.

### AI Workout Generation

- Exercise catalog prefiltering.
- Equipment and movement-restriction compatibility.
- Experience-based exercise selection.
- Structured AI generation instructions.
- Strict JSON Schema structured output.
- Python safety and suitability validation.
- Estimated workout duration.
- Maximum two AI requests per workout generation.
- Transactional workout persistence.

Existing saved plans are retrieved without additional AI requests.

### Plan Regeneration

- Regenerate plans following assessment updates.
- Manage active and previous plan generations.
- Preserve completed workout history.
- Prevent duplicate completed workouts on the same day.
- Preserve compatible workout availability preferences.
- Maintain consistency between assessment and generated plans.

### Adaptive Scheduling

- Deterministic workout scheduling.
- User-defined workout availability.
- Session duration preferences.
- Date-based workout schedules.
- Workout completion tracking.
- Schedule adjustment and workout shortening.
- Timezone-aware scheduling.
- Integration with regenerated workout plans.

Adaptive scheduling does not require additional AI requests.

### Dashboard

- Integration with personalized fitness data.
- Nutrition and workout plan access.
- Workout schedule access.
- Navigation to core fitness features.
- Integration with authenticated user information.

### Supplement Guidance

- Rule-based supplement recommendations.
- Recommendations based on fitness goals and assessment information.
- Supplement information and usage guidance.
- Assessment-based suitability checks.
- Recommendation refresh support.
- No additional AI requests required.

Supplement recommendations are informational and are not medical prescriptions.

### Community

- For You feed.
- My Posts feed.
- Cursor-based feed pagination.
- Individual post retrieval.
- Text and photo post creation.
- Post editing and deletion.
- Like and unlike functionality.
- Comment creation.
- Own-comment deletion.
- Community posts displayed on personal profiles.
- Persistent community interactions.
- Private photo storage.
- Signed image URLs.
- Automatic cleanup of expired, unattached photo uploads.

Unsupported community features remain disabled until their backend integration is completed.

## Database Migrations

The database is managed through versioned SQL migrations.

**Latest migration:** `025_community_feed.sql`

| Migration | Purpose |
|---|---|
| 017 | Assessment regeneration |
| 018 | Community profile posts |
| 019 | Community post creation |
| 020 | Community photo storage |
| 021 | Community photo cleanup |
| 022 | Community post management |
| 023 | Community interactions |
| 024 | Community photo cleanup safety |
| 025 | Community feed and pagination |

### Database Status

- Local Supabase migrations applied through 025.
- Cloud Supabase migrations applied through 025.
- Community database routines tested locally.
- Row-Level Security and ownership restrictions enforced for implemented operations.
- Production application verification pending.

Future database changes should use new versioned migrations instead of modifying migrations already applied to production.

## Security

- Supabase JWT verification.
- Protected API endpoints.
- Account status validation.
- Resource ownership enforcement.
- Database Row-Level Security.
- Restricted database routine permissions.
- Parameter and input validation.
- Server-side service-role credentials.
- Private image storage.
- Temporary signed image URLs.
- Image format, file size, and dimension validation.
- Transactional database operations.
- Safe cleanup of expired photo uploads.
- Structured AI output validation.

## Development Rules

- Python controls business logic and validation.
- AI handles workout personalization and explanations.
- Never trust unvalidated AI output.
- Apply deterministic filtering before AI generation.
- Use AI only when necessary.
- Never expose service-role keys to the frontend.
- Enforce authentication and ownership on protected endpoints.
- Use database migrations for schema changes.
- Preserve existing functionality when adding features.
- Run regression tests before committing.
- Update project documentation after completing each phase.

## Testing

### Backend

```powershell
cd Backend
python -m pytest -q
```

### Frontend

```powershell
cd Frontend
node --test tests/*.test.mjs
```

### Latest Confirmed Results

| Test Suite | Result |
|---|---|
| Backend | 410 passed |
| Backend warnings | 1 |
| Backend execution time | 12.31 seconds |
| Frontend | 31 passed — previous confirmed run |

The frontend automated test result predates the latest integration changes.

### Community Manual Testing

- [x] For You feed
- [x] My Posts
- [x] Text and photo post creation
- [x] Post editing and deletion
- [x] Like and unlike
- [x] Comment creation
- [x] Own-comment deletion
- [x] Persistence after refresh

Production testing remains pending.

## Development Progress

| Phase | Module | Status |
|---|---|---|
| 1 | Backend and Database Foundation | Completed |
| 2 | Authentication and Profile Integration | Completed |
| 3 | Fitness Assessment | Completed |
| 4 | Nutrition Calculator | Completed |
| 5 | AI Workout Generation | Completed |
| 6 | Adaptive Scheduling | Completed locally |
| 7 | Dashboard and Core MVP | Core implemented |
| 7.5 | Frontend Finalization | In Progress |
| 8 | Supporting Features | Partially Completed |
| 9 | Deployment | Preparing |

### Supporting Features

| Feature | Status |
|---|---|
| Supplement guidance | Implemented |
| Personal profile | Implemented |
| Community core | Completed locally |
| Other members' profiles | Pending |
| Following | Pending |
| Saved posts | Deferred |
| Post reporting | Pending |
| Comment reporting | Deferred |
| Workout streak sharing | Deferred |
| Email reminders | Deferred |
| Admin management | Pending |

## Deployment

### Backend — Render

- Configure the backend root directory.
- Install dependencies from `requirements.txt`.
- Configure production environment variables.
- Configure production CORS origins.

Start command:

```bash
uvicorn app.main:app --host 0.0.0.0 --port $PORT
```

### Frontend — Vercel

- Configure the frontend root directory.
- Configure the production backend API URL.
- Configure the production Supabase project.
- Disable mock mode.

### Database — Supabase

- Apply required migrations in sequence.
- Verify database routines and access permissions.
- Configure private storage buckets.
- Keep service-role credentials restricted to the backend.

### Deployment Checklist

- [x] Core backend implementation
- [x] Local Community integration
- [x] Backend regression testing
- [x] Cloud migrations through 025
- [x] Local Git checkpoint
- [ ] Merge development branch into main
- [ ] Deploy backend to Render
- [ ] Deploy frontend to Vercel
- [ ] Verify production environment configuration
- [ ] Verify production authentication
- [ ] Perform production smoke tests

## Current Development Focus

- Prepare the implemented system for production deployment.
- Verify cloud authentication, database operations, and storage.
- Complete frontend UI/UX refinement.
- Implement remaining Community features.
- Complete administrative functionality.

## Known Limitations

- Production application behavior has not yet been fully verified.
- Following and other members' profiles are not yet integrated.
- Saved posts, reporting, and streak sharing remain unfinished.
- Administrative functionality is not yet fully integrated.
- Email reminders are deferred.
- Exercise catalog expansion remains planned.
- Latest frontend automated regression testing is pending.
- Fitness guidance relies on user-provided information rather than wearable devices or real-time physical monitoring.
- AI-generated recommendations are guidance and do not replace professional medical or fitness advice.

## Architecture Principle

**Python controls the rules.**

**AI handles personalization.**

**Supabase manages persistent data.**

**Frontend handles presentation.**
