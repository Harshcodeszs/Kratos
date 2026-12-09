# Phase 4 — Nutrition Calculator

## Architecture Flow

Saved Fitness Assessment
  ↓
Python Nutrition Calculator
  ├── Calculate BMR
  ├── Calculate TDEE
  ├── Adjust calories based on fitness goal
  └── Calculate macronutrients
  ↓
Groq AI (GPT-OSS 20B)
  ↓
Personalized Nutrition Guidance
  ↓
Validation / Fallback Guidance
  ↓
Supabase Database
  ↓
Display Nutrition Plan

## Responsibilities

- Python: Calculate accurate calorie and macro targets.
- Groq AI: Provide personalized nutrition explanations.
- Supabase: Store the generated nutrition plan.
- Frontend: Display nutrition targets and guidance.

## Architecture Principle

Python handles calculations.
AI handles explanations.