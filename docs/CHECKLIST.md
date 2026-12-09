# Kratos – Development Phases

## Preparation
- [x] System plan
- [x] Website flow
- [x] Supabase ERD
- [x] Codebase audit
- [x] Frontend and documentation synchronization
- [x] Manual frontend testing
- [x] Feature tracker

## Phase 1 – Backend Foundation
- [x] FastAPI setup
- [x] Python dependencies
- [x] Supabase configuration
- [x] Database schema (14 entities)
- [x] RLS policies
- [x] JWT verification
- [x] Health-check endpoint
- [x] Backend testing
- [x] Live database verification
- [x] Confirm test account and profile cleanup

## Phase 2 – Authentication and Profile
- [x] Registration
- [x] Email verification
- [x] Login and logout
- [x] Password recovery
- [x] Session management
- [x] Role-based access
- [x] Profile management
- [x] Authentication testing

## Phase 3 – Fitness Assessment
- [x] Assessment validation
- [x] Save assessment
- [x] Retrieve assessment
- [x] Update assessment
- [x] Frontend integration
- [x] Assessment testing

## Phase 4 – Nutrition Calculator
- [x] BMR calculation
- [x] TDEE calculation
- [x] Daily calorie calculation
- [x] Macronutrient calculation
- [x] GroqCloud integration
- [x] AI nutrition guidance
- [x] Nutrition plan persistence
- [x] Frontend integration
- [x] Nutrition testing

## Phase 5 – AI Workout Generation
- [x] Exercise catalog
- [x] GPT-OSS 20B integration
- [x] Workout generation prompt
- [x] Structured JSON output
- [x] AI output and safety validation
- [x] Workout plan persistence
- [x] Workout regeneration
- [x] Frontend integration
- [x] Workout testing


## Phase 6 – Adaptive Scheduling
- [x] Weekly workout scheduling
- [x] Recovery and rest-day rules
- [x] Availability adjustments
- [x] Missed workout rescheduling
- [x] Schedule change confirmation
- [x] Workout completion
- [x] Workout streak calculation
- [x] Frontend integration
- [x] Scheduling testing (MVP; deferred Cloud checks and backup restoration remain in the feature tracker)

## Phase 7 – Dashboard and Core MVP
- [ ] Real nutrition targets
- [ ] Today's workout
- [ ] Weekly schedule
- [ ] Workout streak display
- [ ] Cross-page data consistency
- [ ] Populated-table RLS testing
- [ ] End-to-end testing
- [ ] Manual testing and approval

## Phase 8 – Supporting Features (Deferred)
- [ ] Supplement recommendations
- [ ] Community feed
- [ ] Likes and comments
- [ ] Post reporting
- [ ] Image storage
- [ ] Admin management
- [ ] PDF export
- [ ] Email reminders
- [ ] Account data export and deletion

## Phase 9 – Deployment
- [ ] Production environment configuration
- [ ] Disable mock mode
- [ ] Security review
- [ ] AI safety review
- [ ] Frontend deployment (Vercel)
- [ ] Backend deployment (Render)
- [ ] Production integration testing
- [ ] Final manual testing
- [ ] Release approval

## Development Workflow

Plan → Review → Understand → Approve → Build → Test

## Development Rules

- Prioritize core MVP features.
- Preserve the existing frontend design.
- Avoid unnecessary scope expansion.
- Apply security throughout development.
- Update FEATURE_TRACKER.md after each milestone.
- Require manual testing and approval before completion.
