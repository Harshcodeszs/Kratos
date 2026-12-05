# Phase 5 — AI Workout Generation

## Architecture Flow

Saved Fitness Assessment
  ↓
Check Existing Workout Plan
  ├── Exists → Return Saved Plan
  └── None
       ↓
Exercise Catalog Prefiltering
  ├── Metadata completeness
  ├── Equipment compatibility
  ├── Movement restrictions
  └── Experience level
       ↓
Prepare AI Instructions
  ├── System prompt
  ├── User fitness context
  ├── Filtered exercise catalog
  └── Strict JSON Schema
       ↓
Groq AI (GPT-OSS 20B)
       ↓
Python Validation
  ├── Valid → Save to Supabase
  ├── Correctable → Second AI Request
  │                    ↓
  │                Revalidation
  │                  ├── Valid → Save
  │                  └── Invalid → Reject
  └── Non-retryable Failure → Reject
       ↓
Display Saved Workout Routine
  ├── Exercises
  ├── Sets and repetitions
  ├── Rest periods
  └── Estimated duration

## Responsibilities

- Python: Preprocessing, instructions, safety validation,
  and duration calculation.
- Groq AI: Personalized workout generation.
- Supabase: Store and retrieve validated routines.
- Frontend: Display workout routines.

## Architecture Principle

Python controls the rules.
AI handles personalization.
Supabase stores the results.

## Generation Rules

- Maximum of two AI requests.
- Second request serves only as a safety net.
- Only validated routines are saved.
- Existing routines require no AI request.