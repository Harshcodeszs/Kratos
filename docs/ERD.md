# Kratos — Supabase ERD

Supabase PostgreSQL • 14 application entities • 17 application relationships

## 1. USER

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| user_id | UUID | PK; FK → auth.users(id); no local UUID generation |
| email | VARCHAR(255) | UNIQUE; NOT NULL; synchronized with Auth |
| full_name | VARCHAR(100) | NULL |
| avatar_path | TEXT | NULL; Supabase Storage object path |
| role | VARCHAR(20) | NOT NULL; user/admin; default user |
| created_at | TIMESTAMPTZ | NOT NULL; default now() |
| notifications_enabled | BOOLEAN | NOT NULL; default true |
| timezone | VARCHAR(64) | NOT NULL; IANA timezone |
| account_status | VARCHAR(20) | NOT NULL; active/disabled |

Supabase Auth manages email/password credentials, verification, recovery and sessions. USER is the application profile linked to auth.users. Synchronize profile email with Auth; only trusted server operations may change role or account status.

## 2. FITNESS_ASSESSMENT

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| assessment_id | UUID | PK |
| user_id | UUID | FK → USER.user_id; UNIQUE; NOT NULL |
| age | INTEGER | NOT NULL |
| sex | VARCHAR(20) | NOT NULL |
| weight | DECIMAL(5,2) | NOT NULL |
| height | DECIMAL(5,2) | NOT NULL |
| activity_level | VARCHAR(30) | NOT NULL |
| fitness_goal | VARCHAR(30) | NOT NULL |
| experience_level | VARCHAR(30) | NOT NULL |
| preferred_duration | INTEGER | NOT NULL; minutes |
| preferred_workout_time | TIME | NOT NULL; local time for scheduled sessions and reminders |
| available_days | JSONB | NOT NULL |
| available_equipment | JSONB | NOT NULL |
| physical_limitations | TEXT[] | NULL; NULL = unanswered, empty array = explicitly none; approved movement-restriction codes only |
| updated_at | TIMESTAMPTZ | NOT NULL; default now() |

One current assessment per user. Validate positive measurements, availability, fitness goals (`lean-bulk`, `cutting`, `conditioning`, `maintenance`) and preferred duration (30, 45, 60 or 75 minutes). Movement restrictions are `avoid_impact`, `avoid_overhead`, `avoid_deep_knee_bend`, and `avoid_floor`; they are not a diagnosis or safety clearance. Limitations-only updates remain possible with an existing nutrition plan but not once a workout exists; other assessment edits stay protected. Resolve preferred workout time on each scheduled date using USER.timezone (IANA); handle daylight-saving transitions when sending reminders.

## 3. NUTRITION_PLAN

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| nutrition_id | UUID | PK |
| assessment_id | UUID | FK → FITNESS_ASSESSMENT.assessment_id; UNIQUE; NOT NULL |
| bmr | DECIMAL(10,2) | NOT NULL |
| tdee | DECIMAL(10,2) | NOT NULL |
| daily_calories | DECIMAL(10,2) | NOT NULL |
| protein | DECIMAL(10,2) | NOT NULL; grams |
| carbohydrates | DECIMAL(10,2) | NOT NULL; grams |
| fat | DECIMAL(10,2) | NOT NULL; grams |
| updated_at | TIMESTAMPTZ | NOT NULL; default now() |
| explanation | TEXT | NULL |

One current plan per assessment. Calculate numeric targets in Python; AI supplies explanations. Meal suggestions are transient and are not stored in NUTRITION_PLAN.

## 4. WORKOUT_PLAN

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| workout_plan_id | UUID | PK |
| assessment_id | UUID | FK → FITNESS_ASSESSMENT.assessment_id; UNIQUE; NOT NULL |
| plan_name | VARCHAR(100) | NOT NULL |
| fitness_goal | VARCHAR(30) | NOT NULL |
| experience_level | VARCHAR(30) | NOT NULL |
| created_at | TIMESTAMPTZ | NOT NULL; default now() |
| updated_at | TIMESTAMPTZ | NOT NULL; default now() |

One current plan per assessment. Phase 5 creates an undated original routine, not a dated schedule. Regeneration and historical versioning remain outside Phase 5; preserve past dated schedules and logs.

## 5. EXERCISE

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| exercise_id | UUID | PK |
| exercise_name | VARCHAR(100) | NOT NULL |
| description | TEXT | NULL |
| muscle_group | VARCHAR(50) | NULL |
| equipment | VARCHAR(100) | NULL |
| difficulty_level | VARCHAR(30) | NULL |
| instructions | TEXT | NULL |
| safety_tips | TEXT | NULL |
| required_equipment | TEXT[] | NOT NULL; approved equipment codes; empty = bodyweight |
| muscle_groups | TEXT[] | NOT NULL; approved muscle codes; eligible entries must be nonempty |
| movement_flags | TEXT[] | NOT NULL; approved movement-restriction codes |

Admin-managed exercise catalog; Phase 5 migration seeds a reviewed starter catalog. Validate generated exercise IDs, equipment, muscle coverage, experience and restrictions against it. Unsupported custom descriptions are never silently treated as known equipment.

## 5A. ROUTINE_DAY (undated Phase 5 original)

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| routine_day_id | UUID | PK |
| workout_plan_id | UUID | FK → WORKOUT_PLAN; NOT NULL |
| day_order | SMALLINT | NOT NULL; 1–5; unique per plan |
| title | VARCHAR(100) | NOT NULL |
| target_muscle_groups | TEXT[] | NOT NULL; 1–5 approved groups |
| target_minutes | SMALLINT | NOT NULL; 30/45/60/75 |

Routine days have no date or weekday. The original routine is not modified by future scheduling or shortening.

## 5B. ROUTINE_EXERCISE (undated Phase 5 original)

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| routine_exercise_id | UUID | PK |
| routine_day_id | UUID | FK → ROUTINE_DAY; NOT NULL |
| exercise_id | UUID | FK → EXERCISE; NOT NULL |
| exercise_order | SMALLINT | NOT NULL; 1–10; unique per routine day |
| sets | SMALLINT | NOT NULL; 1–4 |
| repetitions | VARCHAR(30) | NOT NULL; bounded reps or timed work |
| rest_seconds | SMALLINT | NOT NULL; 30–120 |

Unique (routine_day_id, exercise_id). A Phase 6 occurrence may reference a stable routine day and keep separate exercise snapshots or shorter alternatives. The dated schedule and its logs remain separate.

## 6. WORKOUT_SCHEDULE

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| schedule_id | UUID | PK |
| workout_plan_id | UUID | FK → WORKOUT_PLAN.workout_plan_id; NOT NULL |
| schedule_type | VARCHAR(20) | NOT NULL; workout/rest |
| workout_duration | INTEGER | NULL; minutes |
| scheduled_date | DATE | NOT NULL |
| original_date | DATE | NOT NULL |
| status | VARCHAR(20) | NOT NULL; planned/completed/missed/cancelled |
| rescheduled_at | TIMESTAMPTZ | NULL |

One dated occurrence per plan per day (unique workout_plan_id, scheduled_date for non-cancelled rows). Generate a rolling weekly schedule. Reschedule only future or missed incomplete sessions after user approval; preserve completed and elapsed rest days. Keep original_date unchanged.

## 7. PLAN_EXERCISE

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| plan_exercise_id | UUID | PK |
| schedule_id | UUID | FK → WORKOUT_SCHEDULE.schedule_id; NOT NULL |
| exercise_id | UUID | FK → EXERCISE.exercise_id; NOT NULL |
| sets | INTEGER | NOT NULL |
| repetitions | VARCHAR(30) | NOT NULL |
| rest_seconds | INTEGER | NULL |
| exercise_order | INTEGER | NOT NULL |

Unique (schedule_id, exercise_order); positive sets and order; nonnegative rest. Rest days have no exercises.

## 8. WORKOUT_LOG

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| log_id | UUID | PK |
| schedule_id | UUID | FK → WORKOUT_SCHEDULE.schedule_id; UNIQUE; NOT NULL |
| completed_at | TIMESTAMPTZ | NOT NULL |
| duration | INTEGER | NULL; minutes |
| status | VARCHAR(20) | NOT NULL; completed |

One completion per dated workout; reject rest-day completion. Update schedule status and log atomically. Repeated completion returns the original log without adding credit. Streak counts completed scheduled workouts; rest days are neutral, missed workouts break continuity and cancelled occurrences are excluded. Completing a recovered workout starts a new run without erasing its missed source. A move confirmed before the source becomes missed preserves continuity. In-progress set-by-set state stays device-local, scoped to account and dated occurrence; only completion is persisted in Supabase.

## 9. SUPPLEMENT

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| supplement_id | UUID | PK |
| supplement_name | VARCHAR(100) | NOT NULL |
| description | TEXT | NULL |
| benefits | TEXT | NULL |
| safety_precautions | TEXT | NULL |
| goal_tags | JSONB | NOT NULL; default [] |
| common_use | TEXT | NULL |

Goal tags support filtering; recommendations are optional. Admins manage complete supplement guides directly with CRUD; there is no draft or publication status. Review safety wording before adding a guide.

## 10. SUPPLEMENT_RECOMMENDATION

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| recommendation_id | UUID | PK |
| assessment_id | UUID | FK → FITNESS_ASSESSMENT.assessment_id; NOT NULL |
| supplement_id | UUID | FK → SUPPLEMENT.supplement_id; NOT NULL |
| recommendation_reason | TEXT | NULL |
| created_at | TIMESTAMPTZ | NOT NULL; default now() |

Unique (assessment_id, supplement_id).

## 11. POST

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| post_id | UUID | PK |
| user_id | UUID | FK → USER.user_id; NOT NULL |
| image_path | TEXT | NULL; Supabase Storage object path |
| caption | TEXT | NULL |
| created_at | TIMESTAMPTZ | NOT NULL; default now() |
| updated_at | TIMESTAMPTZ | NOT NULL; default now() |
| streak_count | INTEGER | NULL; server-generated snapshot |
| moderation_status | VARCHAR(20) | NOT NULL; visible/removed |

Require image, nonblank caption or streak snapshot. Server computes streak at posting; hide removed posts. Retain reported posts for moderation; use soft removal for reported content. Store image object paths in Supabase Storage; resolve URLs when displaying images.

## 12. POST_LIKE

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| like_id | UUID | PK |
| post_id | UUID | FK → POST.post_id; NOT NULL |
| user_id | UUID | FK → USER.user_id; NOT NULL |
| created_at | TIMESTAMPTZ | NOT NULL; default now() |

Unique (post_id, user_id).

## 13. COMMENT

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| comment_id | UUID | PK |
| post_id | UUID | FK → POST.post_id; NOT NULL |
| user_id | UUID | FK → USER.user_id; NOT NULL |
| comment_text | TEXT | NOT NULL |
| created_at | TIMESTAMPTZ | NOT NULL; default now() |

Require nonblank comment text. Users may delete only their own comments; comment reporting is deferred.

## 14. POST_REPORT

| Attribute | Data type | Key / constraint |
| --- | --- | --- |
| report_id | UUID | PK |
| post_id | UUID | FK → POST.post_id; NOT NULL |
| reporter_id | UUID | FK → USER.user_id; NOT NULL |
| reason | TEXT | NOT NULL |
| status | VARCHAR(20) | NOT NULL; pending/dismissed/actioned |
| reviewed_by | UUID | FK → USER.user_id; NULL; admin only |
| reviewed_at | TIMESTAMPTZ | NULL |
| created_at | TIMESTAMPTZ | NOT NULL; default now() |

Only admins review post reports; pending reports have no reviewer or review time. Unique pending report per reporter and post. Actioned reports hide the post; dismissed reports leave it visible. Reports about comments are deferred.

## Relationships and cardinalities

| Parent | Verb | Child | Cardinality |
| --- | --- | --- | --- |
| USER | completes | FITNESS_ASSESSMENT | 1 : 0..1 |
| FITNESS_ASSESSMENT | generates | NUTRITION_PLAN | 1 : 0..1 |
| FITNESS_ASSESSMENT | generates | WORKOUT_PLAN | 1 : 0..1 |
| WORKOUT_PLAN | contains | WORKOUT_SCHEDULE | 1 : 0..M |
| WORKOUT_SCHEDULE | includes | PLAN_EXERCISE | 1 : 0..M |
| EXERCISE | is assigned to | PLAN_EXERCISE | 1 : 0..M |
| WORKOUT_SCHEDULE | records | WORKOUT_LOG | 1 : 0..1 |
| FITNESS_ASSESSMENT | receives | SUPPLEMENT_RECOMMENDATION | 1 : 0..M |
| SUPPLEMENT | appears in | SUPPLEMENT_RECOMMENDATION | 1 : 0..M |
| USER | creates | POST | 1 : 0..M |
| USER | gives | POST_LIKE | 1 : 0..M |
| POST | receives | POST_LIKE | 1 : 0..M |
| USER | writes | COMMENT | 1 : 0..M |
| POST | receives | COMMENT | 1 : 0..M |
| USER | submits | POST_REPORT | 1 : 0..M |
| POST | receives | POST_REPORT | 1 : 0..M |
| USER (admin) | reviews | POST_REPORT | 0..1 : 0..M |

### Implementation decisions

Supabase PostgreSQL, Auth and Storage are the selected services. FastAPI validates Supabase access tokens, enforces account status, handles scheduling, AI validation and PDF export. GroqCloud GPT-OSS 20B (`openai/gpt-oss-20b`) is the selected AI provider. Google SMTP is the planned email service; automated reminder delivery and SMTP configuration remain to be implemented. Admin nutrition-content management is out of scope; formulas remain backend-controlled. Preserve dated schedules and completion logs, not full plan versions. Disable accounts or restrict deletion where history must be retained. Following users, saved posts, and comment reporting are deferred, so they have no application entities here.

## Supabase integration and access rules

Managed relationship: auth.users 1 → 0..1 USER. This external Auth relationship is additional to the 17 application relationships; auth.users is not an application entity. Create the profile through a trusted signup trigger or server operation.

Enable RLS on all application tables. Users may read and update permitted profile fields and access their own assessment, plans, schedules and logs through ownership joins. Generated plans, completion validation and streak snapshots must be written through trusted backend logic.

Authenticated users may read visible community posts and their interactions; users may manage their own posts, likes and comments. Reports are visible to their reporter and administrators; only administrators may resolve reports or moderate posts. Catalog reads are available to registered users; catalog writes are admin-only.

Use private Storage buckets for avatars and post images, with user-ID-prefixed object paths. Restrict uploads and deletes to authorized owners; issue signed read URLs only for authorized viewers. Store paths rather than expiring URLs.

Never expose the service-role key in frontend code. If FastAPI uses it, enforce authorization explicitly because it bypasses RLS. Do not allow clients to change role, account status, moderation status or server-generated streak values. These are design requirements, not deployed policies.
