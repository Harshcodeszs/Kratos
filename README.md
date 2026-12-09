# Kratos Athleta — Backend

Kratos is a web-based fitness guidance system that provides personalized nutrition plans, AI-generated workout routines, and adaptive workout scheduling.

## Technology Stack

- **Frontend:** Vanilla HTML, CSS, and JavaScript
- **Backend:** Python FastAPI
- **Database:** Supabase PostgreSQL
- **Authentication:** Supabase Auth
- **AI Provider:** Groq
- **AI Model:** OpenAI GPT-OSS 20B
- **Testing:** Pytest and Node.js

## System Architecture

```text
Frontend
    ↓
Service Layer
    ↓
FastAPI REST API
    ├── Authentication and authorization
    ├── Input validation
    ├── Business logic
    ├── Nutrition calculator
    └── AI workout generation
          ↓
    Groq API (GPT-OSS 20B)
          ↓
    Python Output Validation
          ↓
Supabase PostgreSQL
```

## Folder Structure

```text
Backend/
├── app/
│   ├── main.py
│   ├── config.py
│   ├── auth.py
│   ├── supabase_client.py
│   ├── assessment.py
│   ├── nutrition.py
│   ├── nutrition_guidance.py
│   ├── workout.py
│   └── workout_generation.py
├── migrations/
├── tests/
├── .env
└── readme.md

docs/
├── PROJECT_PLAN.md
├── WEBSITE_FLOW.md
├── ERD.md
├── FEATURE_TRACKER.md
├── PHASES.md
└── CHECKLIST.md

frontend-guide/
└── Frontend/
```

## Running the Backend

```powershell
cd Backend
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload
```

- API: `http://localhost:8000`
- API documentation: `http://localhost:8000/docs`
- Health check: `http://localhost:8000/api/health`

Run the frontend separately using VS Code Live Server.

## Environment Variables

```env
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
GROQ_API_KEY=
```

Never commit environment variables or private API keys.

## Implemented API Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Backend health check |
| GET | `/api/me` | Authenticated user |
| GET | `/api/me/profile` | Retrieve profile |
| PATCH | `/api/me` | Update profile |
| GET | `/api/assessment` | Retrieve assessment |
| PUT | `/api/assessment` | Save assessment |
| GET | `/api/nutrition-plan` | Retrieve nutrition plan |
| POST | `/api/nutrition-plan` | Generate nutrition plan |
| GET | `/api/workout-plan` | Retrieve workout routine |
| POST | `/api/workout-plan` | Generate workout routine |

## Core Modules

### Authentication and Profile

- Supabase authentication and session management.
- Backend JWT verification.
- Account status and role verification.
- Protected profile operations.
- Row-Level Security.

### Fitness Assessment

- Collect and validate fitness information.
- Store one assessment per user.
- Provide the foundation for personalized plans.
- Prevent unsafe assessment changes when dependent plans exist.

### Nutrition Calculator

- Deterministic BMR and TDEE calculations.
- Goal-based calorie adjustments.
- Macronutrient calculations.
- AI-generated nutrition explanations.
- Deterministic fallback guidance.
- Persistent nutrition plans.

### AI Workout Generation

- Exercise catalog prefiltering.
- Equipment and movement-restriction compatibility.
- Experience-based exercise selection.
- Complete AI generation instructions.
- Strict JSON Schema structured output.
- Python safety and suitability validation.
- Estimated workout duration.
- Maximum two AI requests per generation.
- Transactional workout persistence.

Existing saved plans are retrieved without additional AI requests.

## Development Rules

- Python controls business logic and validation.
- AI handles personalization and explanations.
- Never trust unvalidated AI output.
- Apply deterministic filtering before AI generation.
- The second AI request serves only as a safety net.
- Never expose service-role keys to the frontend.
- Enforce authentication and ownership on protected endpoints.
- Use database migrations for schema changes.
- Preserve existing functionality when adding features.
- Run regression tests before committing.
- Update project documentation after completing each phase.

## Testing

Backend:

```powershell
cd Backend
python -m pytest
```

Frontend:

```powershell
cd frontend-guide/Frontend
node --test tests/*.test.mjs
```

Latest confirmed automated results:

- Backend: 155 passed
- Frontend: 31 passed
- Total: 186 passed

## Development Progress

| Phase | Module | Status |
|---|---|---|
| 1 | Backend and Database Foundation | Completed |
| 2 | Authentication and Profile Integration | Completed |
| 3 | Fitness Assessment | Completed |
| 4 | Nutrition Calculator | Completed |
| 5 | AI Workout Generation | Completed |
| 6 | Adaptive Scheduling | Pending |
| 7 | Dashboard and Core MVP | Pending |
| 7.5 | Frontend Finalization | Pending |
| 8 | Supporting Features | Pending |
| 9 | Deployment | Pending |

## Current Development Focus

Implement adaptive scheduling using deterministic Python logic without unnecessary AI requests.

Complete core MVP functionality before final UI/UX refinement.

## Known Limitations

- Workout regeneration is deferred.
- Exercise catalog expansion is planned.
- Remaining live security verification is documented.
- Password recovery requires further verification.
- Supporting features are not yet integrated with the backend.
- Some frontend pages still use mock data.

## Architecture Principle

Python controls the rules.

AI handles personalization.

Supabase manages persistent data.

Frontend handles presentation.
