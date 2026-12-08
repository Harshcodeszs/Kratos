# Phase 6 — Adaptive Scheduling

## Objective

Implement a flexible workout scheduling system that adapts
to the user's availability, session duration, and daily
schedule without modifying the original AI-generated routine.

## Progress

Status: In Progress
Completed Deliverables: 4/5
Progress: 80%

## Deliverables

### Deliverable 1 — Scheduling Foundation

Status: Completed

- Generate schedules from the saved workout routine.
- Respect user availability and timezone.
- Initialize the remaining current week and following week.
- Automatically assign workout and rest days.
- Create exercise snapshots for scheduled workouts.
- Prevent duplicate schedule initialization.
- Preserve original workout routines.
- Enforce ownership and database security.

Verification:
- Local Supabase and Docker testing passed.
- Cloud migration 007 applied successfully.
- Postman API testing passed.
- 174 backend tests passed.
- Cloud schedule and exercise verification passed.
- Zero exercise snapshot mismatches.

### Deliverable 2 — Availability Adjustments

Status: Completed (owner-approved)

- View the generated workout schedule.
- Update available workout days.
- Update preferred session duration.
- Preview scheduling changes before confirmation.
- Adjust eligible future workout schedules.
- Preserve completed workouts and historical records.
- Prevent conflicting schedule updates.

Verification:
- Migration 008, expected service-only function permissions and unchanged migration baseline counts confirmed by owner in cloud.
- Owner reports manual frontend and API workflow passed locally and in cloud, including final cloud integrity, revision, cancelled-history, active-date uniqueness and snapshot checks.
- Local rollback-scoped ownership, conflict, fallback, replacement and snapshot tests passed; a committed concurrent winner/loser test passed with a disposable local fixture and cleanup.
- Automated preview regressions confirm next-week changes are included in the change count. Full cloud concurrency and negative-path checks were not independently repeated.

### Deliverable 3 — Workout Shortening

Status: Completed

- Allow users to shorten scheduled workouts.
- Adjust sets, rest periods, and exercise selection.
- Preserve workout goals and muscle group coverage.
- Preview shortened workouts before confirmation.
- Allow restoration of the original workout.
- Use deterministic rules instead of additional AI requests.

### Deliverable 4 — Workout Rescheduling

Status: Completed (owner-approved)

- Move workouts to another eligible date.
- Preview and confirm rescheduling.
- Prevent overlapping workout schedules.
- Support same-week recovery of missed workouts.
- Preserve original dates and rescheduling history.
- Prevent modification of completed workouts.

Verification: disposable local transactions covered move-versus-move and both move-versus-availability orders (stale losers returned PT409), with unchanged retained-data fingerprints. The local migration 010 permission review found service-role-only execution for its move and adjustment wrapper, with no direct execution grant on the legacy function for anon, authenticated or service_role. The owner confirmed Cloud migration 010, permission checks and successful browser smoke tests. Earlier owner-reported local browser checks covered future, today and next-week moves, the outside-availability warning, and moving then restoring a shortened workout. Missed-recovery browser testing and advanced Cloud edge cases are deferred; Cloud results were not independently audited by the AI.

### Deliverable 5 — Workout Completion and Streaks

Status: Planned

- Display scheduled workout sessions.
- Track sets and rest timers locally.
- Resume unfinished workout sessions.
- Mark workouts as completed.
- Save workout completion records.
- Prevent duplicate completion records.
- Calculate workout streaks.
- Preserve workout history.

## Technical Approach

- Backend: Python FastAPI
- Database: Supabase PostgreSQL
- Scheduling: Deterministic Python rules
- Security: RLS and trusted RPCs
- Local testing: Docker + Supabase CLI
- API testing: Postman

No additional AI requests are required for adaptive scheduling.

## Development Workflow

1. Review and plan each deliverable.
2. Approve implementation.
3. Run automated tests.
4. Verify database changes locally.
5. Test API endpoints.
6. Apply verified changes to cloud Supabase.
7. Perform final verification.
8. Update documentation.

## Known Limitations

- Privileged deletion of an entire remaining week may
  allow initialization to recreate its schedule.
- Full concurrency and rejection tests were verified
  locally but not independently repeated in the cloud; populated-user
  schedule policy paths also need further cloud verification.
- Deliverable 2 cloud migration, manual workflow and integrity results
  are owner-reported, not an independent AI cloud audit.
- Final frontend refinement is deferred to Phase 7.5.

## Completion Criteria

Phase 6 is complete when all five deliverables are
implemented, tested, verified, and documented.
