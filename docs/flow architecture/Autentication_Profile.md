# Phase 2 — Authentication and Profile Integration

## Authentication Flow

User
  ↓
Frontend Authentication
  ├── Sign Up → Email Verification
  ├── Sign In
  ├── Forgot Password
  └── Reset Password
       ↓
Supabase Authentication
       ↓
Authenticated Session (JWT)
       ↓
FastAPI Backend
  ├── Verify JWT
  ├── Verify account status
  └── Verify user role
       ↓
Authorized Access
       ↓
Protected Pages

## Profile Management Flow

Authenticated User
  ↓
Profile Page
  ├── View profile
  └── Update allowed profile fields
       ↓
FastAPI Backend
  ├── Authentication verification
  ├── Ownership verification
  └── Input validation
       ↓
Supabase Database
       ↓
Updated Profile

## Logout Flow

User → Sign Out → Clear Session → Login Page

## Responsibilities

- Frontend: Authentication forms and session handling.
- Supabase Auth: Account authentication and token issuance.
- FastAPI: Token verification and access control.
- PostgreSQL: User profile storage.
- RLS: Restrict unauthorized database access.

## Architecture Principle

Supabase handles identity.
Python enforces application authorization.
RLS protects database records.