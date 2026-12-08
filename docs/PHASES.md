# Kratos – Development Phases

## Development approach

Prioritize the core MVP. Preserve the existing frontend design and service layer. Supporting features remain deferred, not removed from the approved system scope.

Workflow: Plan → Review → Understand → Approve → Build → Test.

## Preparation — Completed

- System plan, website flow and Supabase ERD.
- Frontend audit, synchronization and manual testing.
- Feature tracker creation.

## Phase 1 — FastAPI and Supabase Foundation

**Status:** Completed foundation milestone; final cleanup verification pending.

- FastAPI structure, configuration, JWT verification and Supabase HTTP adapter.
- All 14 application tables, constraints, triggers and restrictive RLS.
- Health endpoint and 18 passing local tests.
- Live connectivity, signup profile creation and profile isolation tested.
- Confirm both temporary Auth users and profiles are absent; re-enable email confirmation.
- Defer email-change trigger and populated-table RLS verification to relevant integration phases.

## Phase 2 — Authentication and Profile Integration

**Status:** Completed

- Integrate Supabase registration, email verification, login, logout, and password recovery.
- Use real access tokens with FastAPI; enforce ownership and roles server-side.
- Connect essential profile settings and timezone.
- Complete backend and frontend automated testing.
- Verify basic authentication and profile updates.

## Phase 3 — Fitness Assessment

**Status:** Completed — migration applied and manual assessment testing confirmed by the owner.

- Persist assessment data using the approved ERD contract, with validated goals, durations, weekdays, equipment and preferred workout time.
- Support saved-answer edits; regeneration of dependent plans remains deferred until those features exist.
- Outstanding security verification: test populated two-user assessment isolation and insert/update restrictions; keep other pending automated and live security checks in the feature tracker.

## Phase 4 — Nutrition Calculator

**Status:** Completed — owner confirmed manual nutrition generation, Groq API activity, database persistence and frontend integration.

- Calculate validated adult BMR, TDEE, calories and macros using Python formulas; refuse personalized targets for minors or unsupported results.
- Use GroqCloud GPT-OSS 20B for validated beginner-friendly explanations, with deterministic fallback; persist numeric targets in Supabase.
- Keep meals, PDF export, workout generation and scheduling outside this phase.
- Outstanding verification: populated two-user nutrition RLS/write rules, disabled-account access, and live concurrent generation versus assessment edits; retain other pending security checks in the feature tracker.

## Phase 5 — AI Workout Generation

**Status:** Testing — implementation prepared; migration not applied and manual verification pending.

- Integrate GroqCloud GPT-OSS 20B (`openai/gpt-oss-20b`).
- Generate routines from goals, experience, equipment, availability and duration.
- Validate exercises against the catalog, enforce safety rules and persist the plan.
- Test structured output, invalid responses, API failures and user isolation.
- Save undated original routine days/exercises separately from scheduled occurrences. Confirm movement restrictions before generation; store only approved restriction codes. Repeat reads and clicks avoid new AI requests; concurrent independent requests can still call Groq more than once before the transactional save.
- Migration `006_workout_routines.sql` and the starter catalog require owner review and manual application before live generation.

## Phase 6 — Adaptive Scheduling and Workout Completion

**Status:** Completed for MVP (owner-approved). Deliverables 1–5 are Completed. The owner confirmed Cloud migrations 007–011, including migration 011 permissions and Cloud SQL showing the saved completion and actual duration. Manual browser checks passed for completion, refresh, streaks and missed-workout recovery. Cloud outcomes are owner-reported, not an independent AI audit.

- Create dated workout schedules with recovery days.
- Support deterministic rescheduling and shorter alternatives that keep original target muscles and fitness goals without modifying the original routine.
- Defer regeneration, undo, and historical routine versioning decisions to a later approved phase.
- Preview and confirm availability changes and missed-workout rescheduling.
- Keep in-progress workout sessions device-local.
- Persist completed workouts and calculate streaks on the backend.
- Preserve historical logs and prevent duplicate completions.
- Test schedule transitions, atomic updates and RLS with populated records.
- Remaining verification: advanced Cloud concurrency and negative-path/populated-user schedule policy checks were tested locally but not independently repeated in Cloud; backup restoration has not been tested. The privileged-deletion initialization edge case remains an accepted limitation.
- Deliverable 4 supports same-week one-time moves (including today and next week), same-week missed recovery, and an explicit exception for dates outside saved availability; unchanged availability submissions preserve manual moves. The owner confirmed Cloud migration 010, permission checks and browser smoke tests, and later confirmed missed-workout recovery in the browser.

## Phase 7 — Dashboard and Core MVP Verification

**Status:** Planned.

- Connect dashboard to actual nutrition, workout, schedule and streak data.
- Verify profile and assessment updates across integrated features.
- Disable mock behavior for integrated production flows; hide unfinished features from production users.
- Test the complete registration-to-workout flow, mobile behavior, errors and security.

**MVP milestone:** Users can determine what to eat, how to train and when to train.

# Stop muna here

## Phase 8 — Supporting Features (Deferred)

**Status:** Planned; integrate only after the core MVP works.

- Supplement guide and direct admin supplement CRUD.
- Community posts, images, likes, comments, own-comment deletion and post reporting.
- Admin user/exercise management and post moderation.
- PDF export using ReportLab.
- Email reminders using preferred workout time and timezone; proposed Supabase Cron and Google SMTP.
- Account data export and deletion, including safe dependent-record cleanup.

Following users, saved posts, comment reporting and admin nutrition-content management remain outside the active scope.

## Phase 9 — Deployment and Release

**Status:** Planned.

- Deploy frontend to Vercel and FastAPI to Render; use Supabase for Auth, database and storage.
- Configure production secrets, allowed origins, rate limits and access policies.
- Verify free-tier quotas, AI reliability, health guidance, legal text and email delivery.
- Release the core MVP independently if supporting features are not ready.

## Tracking Rules

- Maintain `docs/FEATURE_TRACKER.md` as the implementation status record.
- Review each phase in Plan Mode; use Build Mode only after approval.
- Record changed files, tests, deviations and remaining issues.
- Mark integrated features Completed only after required testing and user approval.
- Apply security throughout development, not only at release.

## Planning Notes

This roadmap expands the previously agreed core MVP order into numbered phases. Phase 8 is optional for the initial release. Phase 1 status reflects the agent's reported verification, not an independent audit. Live cleanup, email confirmation, email-change behavior and populated-table policies still require the relevant confirmations or tests.
