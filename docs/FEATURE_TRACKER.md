# Kratos Feature Tracker

## Status and scope

**Planned** — Approved but not implemented. **In Progress** — Partially implemented. **Testing** — Implemented and awaiting verification. **Completed** — Tested and approved by the project owner. **Blocked** — Cannot proceed because of an issue.

Statuses describe the approved scope of each feature, not just its screens. The synchronized mock frontend alone does not count as integrated. The Phase 1 foundation and Phase 3 assessment implementation have owner-confirmed milestones; Phase 2 verification and feature-specific security checks remain outstanding. Supporting features remain deferred until the core MVP works.

## Core MVP — implementation priority

| Priority | Feature | Current implementation | Overall status | Next milestone |
| --- | --- | --- | --- | --- |
| 0 | Backend and Supabase foundation | FastAPI health route, environment validation, JWT verifier, user-scoped Supabase HTTP adapter, and all 14 ERD tables are in place. Live checks confirmed database access, signup-created profiles, basic profile isolation, denied privileged edits and deferred-table reads, and invalid-timezone rejection. This is foundation verification, not complete application integration. | Completed | Keep feature-specific policy, trigger, and transaction tests with the features that use them; do not begin Phase 2 without owner approval. |
| 1 | Authentication and account access | Browser Auth REST flows, session refresh/logout, recovery-link handling and bearer-token FastAPI profile endpoints implemented. Backend checks the verified user and active account; real-mode prototype access is limited to profile settings. No live Phase 2 account flow was run. | Testing | Owner configures project URL, publishable key, redirect allowlist and frontend origin, then manually tests email confirmation, recovery, password/email changes, expiry and the email-change trigger with separately authorized accounts. |
| 2 | Fitness assessment | FastAPI read/save endpoints, ERD-field validation, owner-applied assessment write policies, and user-ID-scoped session drafts are implemented. The owner confirms the migration and manual assessment testing succeeded. Real-mode saves answers without generating plans; edits are refused if dependent plans already exist. | Completed | Still verify populated two-user assessment isolation and insert/update restrictions with separately authorized live records; retain any outstanding automated security checks. Phase 2 verification remains pending. |
| 3 | Nutrition calculations | Assessment includes placeholder calorie/protein calculations; the nutrition page displays fixed demo targets rather than a saved assessment-specific plan. | In Progress | Calculate and validate BMR, TDEE, calorie targets, and all macros in Python; test nutrition-plan ownership policies with populated records. |
| 4 | AI workout generation | Workout screens and simulated generation/regeneration exist; no GroqCloud request, validated AI routine, or persisted generated plan. | In Progress | Generate with GPT-OSS 20B, validate structured output and exercise choices, persist the plan, and test plan/exercise ownership policies with populated records. |
| 5 | Adaptive scheduling and workout completion | Mock previews, availability updates, session controls, and completion actions exist; schedule, workout, and streak data are not consistently shared or persisted. | In Progress | Implement confirmed dated schedules, completed-workout logs, and consistent streak rules; test schedule/log ownership and parent-update constraints with populated records; keep in-progress sets device-local. |
| 6 | Dashboard integration | Manually tested dashboard states display mock nutrition, workouts, schedule, and streak data. | In Progress | Read one consistent account-specific view of persisted plans, schedule, and completion history. |
| 7 | Essential profile management and assessment updates | Essential profile fields use FastAPI; email/password changes use Supabase Auth. The real-mode assessment wizard can edit saved ERD answers, but dependent plan regeneration remains deferred. | In Progress | Verify live profile and email-change trigger behavior in Phase 2; coordinate assessment edits with dependent plan regeneration when those plans are implemented. |

## Deferred supporting features

These are **not next-in-line implementation tasks**. Their current status records existing mock frontend work, not approval to begin integration before the core MVP works.

| Feature | Current implementation | Overall status | Later integration need |
| --- | --- | --- | --- |
| Workout session enhancements and shortening | Mock set-by-set controls and shortening flows; progress is stored on the device. | In Progress | Connect shortened sessions to the persisted plan and schedule without storing in-progress sets in Supabase. |
| Supplement guide and admin supplement CRUD | Mock guide and admin CRUD screens; admin edits do not update the separate user-facing mock guide. | In Progress | Serve reviewed, goal-based guidance from one catalog; enforce admin-only direct CRUD without publication status. |
| Community posts and moderation | Mock posts, likes, comments, own-comment deletion, post reports, and admin review screens. Live reads of deferred tables were denied. | In Progress | Persist posts and reports; integration-test later community/report policies with populated records, ownership, moderation, and image-storage rules. |
| Admin management beyond core access | Mock overview, user-management, and exercise-management screens. | In Progress | Add authorized server operations and align changes with saved plans and account history. |
| Automated email notifications | Mock reminder and schedule-change preference controls. | In Progress | Implement consent-aware delivery using preferred local workout time and IANA timezone. |
| PDF export | Mock preparation flow; no PDF file is produced. | In Progress | Generate and download a real workout/nutrition PDF. |
| Profile images and community image storage | Frontend image flows and mock upload behavior exist. | In Progress | Integrate Supabase Storage with server-side validation and access controls. |
| Account data export | Mock request flow exists; no export is delivered. | In Progress | Produce a secure export and expiring delivery link. |
| Deployment and production verification | Planned services are documented; no production deployment is verified here. | Planned | Deploy and test only after core integration, security, and owner approval. |

**Outside active scope:** Following users, saved posts, and comment reporting are deferred. Admin nutrition-content management is out of scope. Retained mock code for these items does not count as active feature implementation.

## Completed milestones

| Milestone | Status | Evidence and boundary |
| --- | --- | --- |
| Frontend synchronization with approved product decisions | Completed | Frontend choices, active navigation, and mock flows were synchronized; project documents and the screen map were updated. This is a frontend/documentation milestone, not backend integration. |
| Manual testing of synchronized frontend | Completed | The project owner confirmed frontend synchronization and manual testing are complete. This confirms the frontend milestone, not production behavior or end-to-end integration. |
| Phase 1 FastAPI and Supabase foundation | Completed | The owner confirmed migrations applied and FastAPI running. Live checks confirmed Auth/REST reachability, all 14 recognized table routes, signup profile creation, two-user profile isolation, denied role/status edits and deferred-table reads, and invalid-timezone rejection. Other policy paths and the email-change trigger remain feature-specific integration tests. |
| Phase 1 temporary test-account cleanup | Completed | The project owner confirmed both temporary Auth users and their associated profiles were deleted through the Supabase UI. No independent post-deletion database check was performed. |

## Known integration issues

- `frontend-guide/Frontend/js/services/session.service.js` still describes server-saved in-progress workout progress for its non-mock path; the approved design keeps this state device-local and persists only completed workouts.
- Mock dashboard and nutrition screens use fixed demo data; they do not reflect a newly submitted assessment or completed workout as one consistent account-specific system.
- The mock supplement admin catalog and user-facing guide have separate data sources.
- Frontend role checks and ownership checks are not substitutes for server-side authorization.
- Pending integration tests: email-change profile trigger (authentication/profile); ownership and write rules with populated assessment, nutrition, workout, schedule and log data (their respective core features); deferred community/admin policies when those features are activated.
- Phase 3 completion records the owner's successful migration and manual assessment testing; it does not close pending populated two-user assessment RLS/write-policy or other security verification.

## Change history

| Date | Feature / milestone | Change type | Description | Affected files | Status |
| --- | --- | --- | --- | --- | --- |
| 2026-12-04 | Frontend synchronization | Modified | Aligned mock assessment and profile choices, reminder preferences, community entry points, direct supplement CRUD, and active navigation with approved scope. | `frontend-guide/Frontend/js/{features,services,pages,components,mock}/`, `frontend-guide/Frontend/pages/` (synchronized files) | Completed milestone |
| 2026-12-04 | Product documentation synchronization | Modified | Aligned product scope, website flow, assessment data contract, and screen map. No database was changed. | `docs/PROJECT_PLAN.md`, `docs/WEBSITE_FLOW.md`, `docs/ERD.md`, `frontend-guide/Frontend/docs/SCREEN-MAP.md` | Completed milestone |
| 2026-12-04 | Frontend manual testing | Modified | Project owner confirmed manual testing of the synchronized frontend. No integrated or production behavior is implied. | Synchronized frontend under `frontend-guide/Frontend/` | Completed milestone |
| 2026-12-04 | Feature tracking | Added | Recorded core MVP priorities, deferred supporting features, mock-versus-integrated boundaries, and known integration issues. | `docs/FEATURE_TRACKER.md` | In Progress for core features; Planned for backend foundation |
| 2026-12-04 | Backend and Supabase foundation | Added | Prepared lightweight FastAPI setup, health route, token verification, user-scoped HTTP access, initial 14-entity migrations, restrictive RLS, and local tests. Did not apply SQL or contact Supabase. | `Backend/app/`, `Backend/migrations/`, `Backend/tests/`, `Backend/requirements.txt`, `Backend/.env.example`, `Backend/.gitignore`, `Backend/readme.md`, `docs/FEATURE_TRACKER.md` | In Progress — live migration and security verification pending |
| 2026-12-04 | Migration hardening | Modified | Made schema and RLS atomic, restricted weekday and equipment JSON values, checked IANA-style timezone names, and protected schedule parents when children exist; kept the follow-up SQL read-only. No migrations were applied. Owner confirmed no existing Auth users, so no backfill is currently required. | `Backend/migrations/001_schema.sql`, `Backend/migrations/002_access_policies.sql`, `Backend/tests/test_migrations.py`, `Backend/readme.md`, `docs/FEATURE_TRACKER.md` | In Progress — recheck Auth users before migration and verify against PostgreSQL |
| 2026-12-04 | Phase 1 foundation verification | Modified | Owner applied migrations and ran FastAPI; live read-only and authorized disposable-user checks confirmed connection, table route recognition, signup profiles, profile isolation, limited edits, timezone rejection and deferred-table denial. Remaining trigger/policy paths were assigned to their feature integration tests. Test-account cleanup remains pending. | `docs/FEATURE_TRACKER.md` (status and verification record); live Supabase (two temporary Auth users and profile rows created for testing) | Completed foundation milestone; cleanup pending |
| 2026-12-04 | Phase 1 test-account cleanup | Modified | Project owner confirmed deletion of both temporary Auth users and associated profile rows via Supabase UI; the earlier cleanup-pending note was closed. | `docs/FEATURE_TRACKER.md`; two temporary Auth users and their associated `app_user` rows (owner-deleted) | Completed per owner confirmation |
| 2026-12-05 | Phase 2 authentication and profile integration | Added / Modified | Implemented browser Supabase Auth calls, bearer-token profile endpoints, active-account enforcement, profile field restrictions, single notification setting, and local unit tests. No migrations, live accounts or live records were changed. | `Backend/app/{main,profile,supabase_client}.py`, `Backend/tests/test_profile.py`, `frontend-guide/Frontend/js/{core,services,pages,components}/`, `frontend-guide/Frontend/pages/auth/`, `frontend-guide/Frontend/tests/`, `docs/FEATURE_TRACKER.md` | Testing — live end-to-end and owner approval pending |
| 2026-12-05 | Phase 3 fitness assessment | Added / Modified | Prepared but did not apply narrow authenticated assessment write policies; implemented owner-scoped ERD-only read/save, conditional validation, device-session drafts, and truthful saved-answer flow. Did not create nutrition, workout, or schedule records. Phase 2 pending checks remain unchanged. | `Backend/migrations/003_assessment_write_policies.sql`, `Backend/app/{assessment,main,supabase_client}.py`, `Backend/tests/{test_assessment,test_migrations}.py`, `frontend-guide/Frontend/js/{core,features,services,pages,components}/`, `frontend-guide/Frontend/tests/assessment.test.mjs`, `frontend-guide/Frontend/tests/auth.test.mjs`, `docs/FEATURE_TRACKER.md` | Testing — manual migration and live verification pending |
| 2026-12-05 | Phase 3 owner acceptance | Modified | Owner confirmed the assessment migration and manual testing succeeded. Marked the approved Phase 3 implementation complete while retaining pending populated two-user security verification and Phase 2 tasks. No Phase 4 work started. | `docs/FEATURE_TRACKER.md`, `docs/PHASES.md` | Completed — security verification still pending |

After implementation, update the affected feature and record significant additions, modifications, or removals here. Set an integrated feature to **Testing** after AI verification, and to **Completed** only after the owner's manual testing and explicit approval. Preserve earlier history; do not automatically begin the next feature.
