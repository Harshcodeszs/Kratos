# Kratos Athleta

**A Web-Based Personal Fitness Guidance System**

Kratos Athleta is a web-based fitness guidance system designed to help users manage their fitness journey through personalized nutrition plans, AI-generated workout routines, adaptive scheduling, supplement guidance, and community interaction.

The system combines deterministic fitness calculations, AI-assisted personalization, and structured database management to provide organized fitness guidance based on user assessments and preferences.

## Features

### 1. User Authentication and Profile
- User registration and login.
- Supabase authentication.
- Protected user accounts.
- Personal profile management.
- Profile customization and avatar uploads.

### 2. Fitness Assessment
- Personalized fitness assessment.
- Fitness goal selection.
- Experience and activity information.
- Equipment and workout preferences.
- Assessment updates and plan regeneration.

### 3. Nutrition Guidance
- BMR and TDEE calculations.
- Goal-based calorie recommendations.
- Macronutrient distribution.
- Personalized nutrition guidance.
- AI-generated nutrition explanations.

### 4. AI Workout Generation
- Personalized workout routines.
- Exercise selection based on equipment availability.
- Experience-based exercise recommendations.
- Movement restriction validation.
- AI-generated workout instructions.
- Python-based safety and suitability validation.

### 5. Adaptive Scheduling
- Personalized workout schedules.
- Preferred workout days.
- Session duration preferences.
- Timezone-aware scheduling.
- Workout completion tracking.
- Schedule adjustments based on user availability.

### 6. Supplement Guidance
- Goal-based supplement recommendations.
- Supplement information and usage guidance.
- Assessment-based suitability checks.

### 7. Community
- Community feed.
- For You and My Posts.
- Text and photo posts.
- Post editing and deletion.
- Likes and comments.
- Personal community post history.
- Private photo storage.

## Technology Stack

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Backend | Python FastAPI |
| Database | Supabase PostgreSQL |
| Authentication | Supabase Auth |
| Storage | Supabase Storage |
| AI Provider | Groq |
| AI Model | OpenAI GPT-OSS 20B |
| Testing | Pytest, Node.js |
| Frontend Hosting | Vercel |
| Backend Hosting | Render |

## System Architecture

```text
User
  ↓
Frontend (HTML, CSS, JavaScript)
  ↓
JavaScript Service Layer
  ↓
FastAPI Backend
  ├── Authentication
  ├── Fitness Assessment
  ├── Nutrition Calculator
  ├── AI Workout Generation
  ├── Adaptive Scheduling
  ├── Supplement Guidance
  ├── Profile Management
  └── Community Management
        ↓
   Supabase PostgreSQL
   Supabase Storage

AI Workout Generation
        ↓
     Groq API
        ↓
  GPT-OSS 20B
        ↓
 Python Validation
        ↓
  Validated Workout Plan
```

## Repository Structure

```text
Kratos/
├── Backend/
│   ├── app/
│   ├── migrations/
│   ├── tests/
│   ├── requirements.txt
│   └── readme.md
│
├── Frontend/
│   ├── css/
│   ├── js/
│   └── pages/
│
├── docs/
│   ├── PROJECT_PLAN.md
│   ├── WEBSITE_FLOW.md
│   ├── ERD.md
│   ├── FEATURE_TRACKER.md
│   ├── PHASES.md
│   ├── CHECKLIST.md
│   └── MEMORY.md
│
└── README.md
```

## Getting Started

### Prerequisites

- Python
- Node.js
- Docker
- Supabase CLI
- Git

### Backend Setup

```powershell
cd Backend

python -m venv .venv

.\.venv\Scripts\Activate.ps1

pip install -r requirements.txt
```

Configure the environment variables in `Backend/.env`:

```env
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
GROQ_API_KEY=
```

Start the backend:

```powershell
uvicorn app.main:app --reload
```

Backend endpoints:

- API: `http://localhost:8000`
- API Documentation: `http://localhost:8000/docs`
- Health Check: `http://localhost:8000/api/health`

### Frontend Setup

Open the `Frontend` directory using VS Code and launch the application through Live Server.

Configure the frontend API URL and mock mode according to the selected environment.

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

Latest confirmed backend result:

- **410 tests passed**
- 1 warning

The previously confirmed frontend result was 31 passed. A new full frontend regression run is pending.

## Development Progress

| Phase | Module | Status |
|---|---|---|
| 1 | Backend and Database Foundation | Completed |
| 2 | Authentication and Profile Integration | Completed |
| 3 | Fitness Assessment | Completed |
| 4 | Nutrition Calculator | Completed |
| 5 | AI Workout Generation | Completed |
| 6 | Adaptive Scheduling | Implemented locally |
| 7 | Dashboard and Core MVP | Core implemented |
| 7.5 | Frontend Finalization | In Progress |
| 8 | Supporting Features | Partially Completed |
| 9 | Deployment | Preparing |

## Current Limitations

- Production deployment and live application verification are pending.
- Other members' profiles and Following are unfinished.
- Saved posts, reporting, and streak sharing are deferred.
- Administrative functionality requires further integration.
- Some frontend functionality remains under development.
- Fitness recommendations rely on user-provided information and do not provide real-time physical activity tracking.

## Security

- Backend JWT verification.
- Protected API endpoints.
- Supabase Row-Level Security.
- Server-side validation.
- Resource ownership enforcement.
- Private storage for user images.
- Service-role credentials restricted to the backend.

Never commit `.env` files or private API keys.

## Project Documentation

Additional technical documentation is available in the `docs/` directory.

- [Project Plan](docs/PROJECT_PLAN.md)
- [Website Flow](docs/WEBSITE_FLOW.md)
- [Entity Relationship Diagram](docs/ERD.md)
- [Feature Tracker](docs/FEATURE_TRACKER.md)
- [Development Phases](docs/PHASES.md)
- [Project Checklist](docs/CHECKLIST.md)

## Architecture Philosophy

**Python controls the rules.**

**AI handles personalization.**

**Supabase manages persistent data.**

**Frontend handles presentation.**
