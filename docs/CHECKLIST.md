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
- [x] Authentication and Google OAuth working for MVP (owner-reported)
- [ ] Email-change trigger, recovery/expiry edge cases and production redirect/access checks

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
- [ ] Real-mode workout regeneration and undo (deferred; mock flow exists)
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
- [x] Cloud shortening, restoration and persistence manually verified (owner-reported)

## Phase 7 – Dashboard and Core MVP
- [x] Real nutrition targets
- [x] Today's workout
- [x] Weekly schedule
- [x] Workout streak display
- [x] Real-mode frontend and owner-verified dashboard integration (Completed for MVP)
- [x] Cloud migrations 012–015 applied (owner-reported)
- [x] Equipment standardization and 150-exercise catalog implemented
- [ ] Cross-page data consistency
- [ ] Populated-table RLS testing
- [ ] End-to-end testing
- [x] Dashboard manual testing and MVP approval (owner-reported)
- [ ] Full Phase 7 manual testing and acceptance

## Phase 7.5 – Personal profile and UI
- [x] UI refinement implemented (owner-reported)
- [ ] Final responsive and profile/avatar verification
- [ ] Two-user Storage policy, signed URL and negative-path checks

## Phase 7.6 – Workout optimization
- [x] Exercise-specific rest recommendations and improved shortening rules implemented
- [x] Optimization and shortening manually verified (owner-reported)
- [x] Groq workout input reduced from 7,237 to 2,877 tokens (~60%; owner-reported)
- [ ] Broader live workout quality, safety and isolation review; explicit final feature acceptance

## Phase 8 – Supporting Features (Deferred)
- [ ] Supplement recommendations
- [ ] Community feed
- [ ] Likes and comments
- [ ] Post reporting
- [ ] Community image storage (personal avatars are integrated; verification remains in Phase 7.5)
- [ ] Admin management
- [ ] PDF export
- [ ] Email reminders
- [ ] Account data export and deletion

## Phase 9 – Deployment
- [ ] Production environment configuration
- [ ] Confirm the production build stays in real mode (local/frontend real mode is already enabled)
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
