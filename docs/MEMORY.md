# Kratos: Session Memory

## Current state (2026-12-09)

Kratos uses a JavaScript frontend, FastAPI, Supabase and Groq. The owner controls migrations, Cloud, manual acceptance and Git writes. `docs/FEATURE_TRACKER.md` retains dated history; memory is not authorization to start work. Preserve the untracked `Frontend/` working copy and the `frontend-guide/Frontend/` reference.

Foundation, assessment, nutrition, workout generation and Phase 6 Deliverables 1–5 are accepted for MVP. The owner reports authentication and Google OAuth working for MVP, the frontend running in real mode (`USE_MOCK=false`), dashboard integration completed and manually verified, and Cloud migrations 012–015 applied. Equipment standardization and the 150-exercise catalog are implemented. The owner manually verified Cloud workout shortening, restoration and persistence. Phase 7.5 UI refinement is finished, but final responsive and profile/avatar verification is still pending. Phase 7.6 optimization and improved shortening rules are implemented and manually verified; catalog-specific rest recommendations are consumed by generation and shortening. Owner-measured Groq workout input fell from 7,237 to 2,877 tokens (~60%). Phase 7.6 final acceptance has not been explicitly recorded.

Migration 017 (versioned, paired plan generation with assessment-revision staling) is implemented and locally validated: migrations 001–017 applied cleanly to scratch databases, 78 lifecycle/guard/RLS checks and 20 legacy-backfill checks passed, and the local cluster was restored. One `OLD`-record alias collision in the schedule guard was fixed. It is neither committed nor applied to Cloud.

## Pending work and boundaries

Owner reports are not an independent Cloud audit or production verification. Keep populated two-user RLS and ownership tests, avatar Storage grants/policies, email-change trigger, OAuth/recovery edge cases, workout safety/quality and negative paths open. The dashboard's separate reads are not a same-revision snapshot. Advanced schedule concurrency checks and backup restoration remain open; in-session shortening remains separate and hidden. Real-mode workout regeneration/undo and social/admin/supporting features remain deferred. Do not begin Phase 8 without approval.

The 017 backend cutover is in progress: backend services are being moved from the revoked `save_nutrition_plan`/`save_workout_routine` to the generation lifecycle, with active-plan reads, retry/resume and schedule availability carry-over. Cloud needs 016 before 017; 017 has no down migration, so rollback means restoring a snapshot.

This session updated memory and began the 017 backend integration; no schema, Cloud, deployment or Git changes were made.
