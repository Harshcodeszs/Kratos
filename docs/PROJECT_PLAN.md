# Kratos – System Plan

## 1. System Overview

**System Name:** Kratos  
**System Type:** Web-Based Personal Fitness Guidance System

Kratos helps first-time gym clients and fitness beginners through personalized nutrition calculations, AI-generated workout routines, adaptive scheduling, and optional supplement recommendations. Its fitness community allows users to share workout pictures, experiences, and workout streaks.

## 2. Technology Stack

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Backend | Python FastAPI |
| Database | Supabase PostgreSQL |
| Authentication | Supabase Auth |
| Image Storage | Supabase Storage |
| AI Provider | GroqCloud |
| AI Model | GPT-OSS 20B (`openai/gpt-oss-20b`) |
| AI Validation | Pydantic |
| Email Service | Google SMTP |
| PDF Generation | ReportLab |
| Automated Reminders | Supabase Cron |
| Frontend Deployment | Vercel |
| Backend Deployment | Render |

## 3. System Objectives

- Help beginners start their fitness journey.
- Calculate personalized calorie and macronutrient requirements.
- Generate goal-driven workout routines.
- Adapt workout schedules according to user availability.
- Provide optional supplement guidance.
- Encourage motivation through community interaction.

## 4. Target Users

**Registered Users:**
- Manage personal accounts and complete fitness assessments.
- Generate nutrition and workout plans and manage schedules.
- View supplement guidance and export fitness plans.
- Interact with the community.

**Administrator:**
- Manage user accounts.
- Manage exercise and supplement information.
- Moderate reported posts and manage community content.

## 5. Core System Features

| Feature | Description |
|---|---|
| AI Beginner Guidance | Provides beginner-friendly fitness instructions and explanations. |
| Custom Nutrition | Calculates personalized daily calorie and macronutrient targets. |
| Goal-Driven Plans | Generates routines for lean bulking, cutting, conditioning, and maintenance. |
| Adaptive Scheduling | Adjusts schedules based on availability, duration, and missed sessions. |
| Optional Supplements | Provides goal-based supplement guidance, benefits, and safety precautions. |
| Email Notifications | Sends workout reminders, schedule updates, and system notifications. |
| Workout Summary Export | Downloads workout plans and nutrition targets as PDFs. |
| Fitness Community Feed | Supports pictures, captions, workout streaks, likes, comments, and reporting. |

Fitness goals use `lean-bulk`, `cutting`, `conditioning`, and `maintenance` throughout assessment and planning. Standard workout durations are 30, 45, 60, and 75 minutes. The assessment records preferred workout time; users can edit their IANA timezone in profile settings. Reminders use that local time and timezone.

## 6. AI Functionalities

Both functionalities use GPT-OSS 20B through GroqCloud, with separate prompts and structured JSON responses.

### AI 1 – Nutrition Calculator

**Purpose:** Calculate and explain personalized nutritional requirements.

**Inputs:** Age, sex, weight, height, activity level, and fitness goal.

**Outputs:** BMR, TDEE, daily calorie target, protein, carbohydrates, and fat.

**Implementation:**
- Python handles numerical calculations using established formulas.
- AI provides beginner-friendly explanations and recommendations.
- Generated results are saved in Supabase.
- Meal suggestions are transient guidance, not saved plan records.

### AI 2 – Adaptive Workout Planner

**Purpose:** Generate personalized workout routines.

**Inputs:** Saved fitness goal, experience level, number of available days, preferred duration, available equipment, and explicitly confirmed movement restrictions. Preferred workout time is reserved for scheduling.

**Outputs:** Undated workout routine days, catalog exercises, sets, repetitions, rest intervals, and muscle-group targets. Weekly dated schedules and rest days belong to Phase 6.

**Implementation:**
- GPT-OSS 20B generates workout routines.
- Pydantic validates structured AI responses.
- Python validates exercise suitability, volume, duration, equipment, restrictions and muscle-group coverage.
- The original undated routine is saved in Supabase. Phase 6 schedules its sessions, reschedules eligible occurrences and derives shorter alternatives using deterministic Python rules without changing the original.

## 7. Adaptive Scheduling

| Scenario | System Behavior |
|---|---|
| Initial assessment | Generates a personalized weekly schedule. |
| Availability changes | Suggests an updated schedule. |
| Missed workout | Suggests an alternative workout day. |
| Limited workout time | Adjusts workout duration and volume. |
| Fitness goal changes | Regenerates the workout plan. |
| Completed workout | Records completion and updates streak. |
| Scheduled rest day | Preserves the active streak. |

Schedule changes require user confirmation before being applied.

## 8. Fitness Community Feed

Users can create, edit, and delete personal posts, upload pictures, share system-recorded workout streaks, like and comment on posts, delete their own comments, and report posts. Following users, saved posts, and comment reporting are deferred.

**Workout streak rules:**
- Completed scheduled workouts increase the streak.
- Scheduled rest days do not break the streak.
- Missed workouts break the streak, even if later recovered; completing the recovered occurrence starts a new run rather than restoring the previous one. A workout moved before it becomes missed preserves continuity. Cancelled occurrences do not count; scheduled rest days are neutral.
- Streaks are calculated by the backend from self-reported workout completions, not independently verified physical activity.

In-progress set-by-set workout state remains on the device; completed scheduled workouts are persisted in `WORKOUT_LOG` in Supabase. Supplements use direct admin create/read/update/delete without draft or publication status. Admin nutrition-content management is outside the approved scope.

## 9. Main Website Pages

1. Landing Page
2. Registration and Login
3. Fitness Assessment
4. Dashboard
5. Nutrition Plan
6. Workout Plan
7. Workout Schedule
8. Supplement Guide
9. Fitness Community Feed
10. Profile Settings
11. Admin Dashboard

## 10. General System Workflow

1. User registers or logs in.
2. User completes the fitness assessment.
3. Nutrition calculator generates calorie and macronutrient targets.
4. AI workout planner generates a personalized routine.
5. Adaptive scheduling organizes workout and rest days.
6. Dashboard displays the current plans and schedule.
7. User accesses nutrition, workouts, optional supplements, and PDF exports.
8. User records workout completions and interacts with the community.

## 11. Database Design

Based on the revised Supabase ERD: **14 application entities and 17 relationships.**

| Module | Entities |
|---|---|
| Account | USER |
| Assessment | FITNESS_ASSESSMENT |
| Nutrition | NUTRITION_PLAN |
| Workout | WORKOUT_PLAN, EXERCISE, PLAN_EXERCISE |
| Scheduling | WORKOUT_SCHEDULE, WORKOUT_LOG |
| Supplements | SUPPLEMENT, SUPPLEMENT_RECOMMENDATION |
| Community | POST, POST_LIKE, COMMENT, POST_REPORT |

## 12. Security Requirements

- Supabase Authentication and Row Level Security (RLS).
- Role-based access control.
- FastAPI input validation.
- AI output validation and safety rules.
- Image upload validation and compression.
- API rate limiting.
- Server-side API keys and environment variables.
- Avoid sending identifiable user information to the AI provider.
- Schedule reminders using preferred workout time and the account's IANA timezone; skip completed or rescheduled sessions.

## 13. Scope and Limitations

**Scope:** Personalized fitness guidance, nutrition calculations, AI workout generation, adaptive scheduling, supplement recommendations, email notifications, PDF exports, and community interaction.

**Limitations:**
- General fitness guidance, not medical advice or a replacement for qualified trainers or dietitians.
- Nutrition calculations are estimates.
- AI recommendations depend on accurate user information.
- No wearable device integration or body progress tracking.
- No gym membership management, trainer booking, or medical diagnosis.
- Subject to free-tier hosting and AI API limitations.
- Mock mode is for development only; it is not a production authentication or persistence mechanism.

## 14. Development Phases

| Phase | Tasks |
|---|---|
| 1 | Project setup, database, authentication |
| 2 | Fitness assessment and nutrition calculator |
| 3 | AI workout planner and adaptive scheduling |
| 4 | Dashboard, supplements, and PDF export |
| 5 | Community feed and admin management |
| 6 | Email notifications, security, and testing |
| 7 | Deployment |

## 15. Main System Concept

1. **What should I eat?** – AI Nutrition Calculator.
2. **What should I do?** – AI Workout Planner.
3. **When should I do it?** – Adaptive Workout Scheduling.

## Planning Status

Ready for review. ReportLab, Supabase Cron, development phases, and detailed scheduling rules are proposed defaults. Free-tier quotas, SMTP delivery, and AI reliability still need testing before deployment.
