# Kratos – Website Flow

## 1. Public and Account Access

```text
Landing Page
├── Sign Up
│   └── Email Verification → Login
├── Login
│   ├── New User → Fitness Assessment
│   ├── Existing User → Dashboard
│   └── Administrator → Admin Dashboard
└── Forgot Password
    └── Reset Password → Login
```

## 2. Fitness Assessment

```text
Fitness Assessment
├── Personal Information
│   ├── Age and Sex
│   ├── Weight and Height
│   └── Activity Level
├── Fitness Preferences
│   ├── Fitness Goal (lean bulking / cutting / conditioning / maintenance)
│   ├── Experience Level
│   ├── Available Days
│   ├── Workout Duration (30 / 45 / 60 / 75 minutes)
│   ├── Preferred Workout Time
│   └── Available Equipment
└── Generate Personalized Plans
    ├── AI Nutrition Calculator
    ├── AI Workout Planner
    └── Adaptive Scheduling
        └── Dashboard
```

## 3. Registered User

### Dashboard

```text
Dashboard
├── Daily Nutrition Targets
├── Today's Workout
├── Weekly Schedule
├── Current Workout Streak
└── Quick Actions
```

### Nutrition Plan

```text
Nutrition Plan
├── View BMR and TDEE
├── View Daily Calorie Target
├── View Macronutrients
│   ├── Protein
│   ├── Carbohydrates
│   └── Fat
├── AI Nutrition Guidance
└── Export PDF
```

### Workout Plan

```text
Workout Plan
├── View Personalized Routine
├── View Exercises
│   ├── Instructions
│   ├── Sets and Repetitions
│   └── Rest Intervals
├── AI Beginner Guidance
├── Regenerate Workout Plan
└── Export PDF
```

### Workout Schedule

```text
Workout Schedule
├── Weekly Calendar
├── View Scheduled Workout
├── Mark Workout as Completed
│   └── Update Workout Streak
├── View Scheduled Rest Days
├── Missed Workout
│   └── Suggest Rescheduling
├── Change Availability
│   └── Suggest Updated Schedule
└── Confirm Schedule Changes
```

### Supplement Guide

```text
Supplement Guide
├── View Personalized Recommendations
├── View Supplement Benefits
└── View Safety Precautions
```

### Community Feed

```text
Community Feed
├── Browse Posts
├── Create Post
│   ├── Upload Image
│   ├── Add Caption
│   └── Share Workout Streak
├── Edit Own Post
├── Delete Own Post
├── Like / Unlike Post
├── Add / Delete Own Comment
└── Report Post
```

Following users, saved posts, and comment reporting are deferred.

### Profile Settings

```text
Profile Settings
├── View / Edit Personal Information and Timezone
├── Change Profile Picture
├── Update Fitness Assessment
│   └── Regenerate Affected Plans
├── Notification Preferences
├── Change Password
└── Logout
```

## 4. Administrator

```text
Admin Dashboard
├── System Overview
├── User Management
│   └── View / Manage Users
├── Exercise Management
│   ├── Add Exercise
│   ├── Edit Exercise
│   └── Remove Exercise
├── Supplement Management
│   ├── Add Supplement
│   ├── Edit Supplement
│   └── Remove Supplement
├── Community Moderation
│   ├── View Reported Posts
│   ├── Review Reports
│   ├── Remove Post
│   └── Dismiss Report
├── Profile Settings
└── Logout
```

## 5. Background System Processes

```text
Automated Processes
├── Supabase Auth
│   ├── Email Verification
│   ├── Session Management
│   └── Password Recovery
├── GroqCloud (GPT-OSS 20B)
│   ├── Nutrition Guidance
│   └── Workout Generation
├── Python Backend
│   ├── Nutrition Calculations
│   ├── Adaptive Scheduling
│   ├── AI Output Validation
│   ├── Workout Streak Calculation
│   └── PDF Generation
├── Supabase Storage
│   ├── Profile Images
│   └── Community Images
└── Automated Email Notifications
    ├── Workout Reminders (preferred local time + user timezone)
    └── Schedule Updates
```

## Design Decisions

- Nutrition calculations remain backend-controlled.
- Exercises use the existing exercise catalog.
- Schedule changes require user confirmation.
- Automated email delivery still needs testing.
- In-progress workouts stay on the device; only completed workouts are persisted in Supabase. Meal suggestions are transient.
- Supplements use direct CRUD without draft or publication status. Admin nutrition-content management is not part of this flow.
- Mock mode is for development only; GroqCloud GPT-OSS 20B is the selected AI provider.
- No chatbot, body progress tracker, wearable integration or additional modules.
