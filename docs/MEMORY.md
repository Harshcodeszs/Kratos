# Kratos: Session Memory

## Current state (2027-01-18)

Kratos uses a JavaScript frontend, FastAPI, Supabase and Groq. Active frontend: `Frontend/`; reference: `frontend-guide/Frontend/`. The owner controls migrations, Cloud, manual acceptance and Git writes. `docs/FEATURE_TRACKER.md` retains dated history.

Foundation, assessment, nutrition, workout generation and Phase 6 Deliverables 1–5 are accepted for MVP. The owner reports authentication and Google OAuth working for MVP, the frontend running in real mode (`USE_MOCK=false`), dashboard integration completed and manually verified, and Cloud migrations 012–015 applied. Equipment standardization and the 150-exercise catalog are implemented. The owner manually verified Cloud workout shortening, restoration and persistence. Phase 7.5 UI refinement is finished, but final responsive and profile/avatar verification is still pending. Phase 7.6 optimization and improved shortening rules are implemented and manually verified; catalog-specific rest recommendations are consumed by generation and shortening. Owner-measured Groq workout input fell from 7,237 to 2,877 tokens (~60%). Phase 7.6 final acceptance has not been explicitly recorded.

Migration 017 implements versioned, paired generation and invalidates generations on assessment edits. The backend uses that lifecycle for nutrition, workouts and scheduling. Cloud migration status beyond 015 is not independently verified.

## Pending work and boundaries

Owner reports are not an independent Cloud audit. Keep populated two-user ownership/RLS tests, Storage grants/policies, email-change and OAuth/recovery, workout safety/quality and negative paths open. Dashboard reads are not a same-revision snapshot. In-session shortening, standalone workout undo, member profiles, admin and other supporting features remain separate. Do not begin Phase 8 without approval.

## Latest implementation

Migration 027 leaves no-op saves unchanged, pairs with revision-guarded assessment/limitation writes and uses edited assessment days on rebuild. The UI resumes only the current revision, validates equipment branches and ages 18–65, and keeps posts visible on signing failure. Disposable PostgreSQL verified 027 after 001–025 without 026, including concurrent saves, paired activation, history, and permissions. Owner browser acceptance is pending. Apply 027 only after verifying prerequisites; release the backend and frontend together after separate approval. No production or Git writes occurred.

The previously generated `docs/SOURCE_CODE.pdf` remains outside implementation; PDF owner review is pending.

The Nutrition Target Guide is implemented and awaiting owner review. It compares saved calories with TDEE in the existing nutrition UI, explains BMR, TDEE, goal context and macro roles, and keeps the existing disclaimer. Verified frontend tests and responsive Chrome checks with a local mocked API. No nutrition backend changes or deployment.

Supplement Guide expansion is implemented and awaiting owner review. Migration 028 depends on 016 and 027 and was verified without 026 on disposable PostgreSQL. Only derived guidance outcomes tied to the assessment revision are stored; legacy entries need a new check. Before release, review the education and safety copy and references, verify hosted logging excludes screening request bodies, and test the API through PostgREST in staging. No production migration, deployment, or Git writes.

The frontend-only Supplement Guide redesign is awaiting owner review. It restores identifiable saved guidance, opens blank edits, retains draft answers on retry, and removes guidance when an assessment change is detected until reconfirmation. The approved fallback for ambiguous all-incomplete fresh loads is a blank questionnaire with no saved confirmation. Local Chrome verified the flow at 1280, 768, 390, and 320 px with a mocked API.

Profile Settings now shows the real saved assessment summary, preserves the revision-aware editor, and separates saved account details from pending email confirmation. Password changes use the confirmed Auth identity. Reminder delivery, data export, and deletion are Coming soon. Chrome verified the flow at five widths with local fixtures. Owner review and hosted email confirmation, password/Google recovery, rebuild, and two-user isolation checks remain pending.

Community member profiles are awaiting owner review. Local read-only inspection found the 027/028 schema changes and no 026 function or migration ledger. Draft 026 moved to `Backend/migration-drafts/`; Migration 029 passed fresh and 027/028 upgrade tests on disposable databases. Member reads use a backend-only RPC, bounded post pages, and signed images. No migration applied to the existing database. A test startup inadvertently called the hosted cleanup lookup; any claim effect is unverified. Hosted Storage verification remains pending.
