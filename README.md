
# Kratos Athleta (Gym Bai) — Frontend

Frontend-only web app built with plain **HTML, CSS, and JavaScript (ES modules)**  Right now it runs on fake (`mock`) data in the browser.

- **Where we are:** Nutrition plan is **done**. Next up: **Workout plan**.
- **Backend & AI:** Not built yet. Spots where the backend or AI will connect are marked with `// TODO: backend` or `// TODO: backend/AI`.

---

## Quick Start

1. Open `Frontend/` in VS Code and run it with **Live Server** on `index.html` (`http://` is needed for ES modules).
2. Demo login: `alex.morgan@example.com` / `Password1` (goes straight to the dashboard).
3. Or sign up at `pages/auth/signup.html` to test the fitness assessment flow (saved in `localStorage`).
4. Reset demo data anytime in browser DevTools (`F12` → Console): `localStorage.clear()`.
5. Toggle fake vs. real API in `js/core/config.js` (`USE_MOCK = true` or `false`).

---

## File Structure

- `[done]` = working with mock data · `[placeholder]` = shell/empty for now · `[not confirmed yet]` = check repo

```text
Frontend/
├─ index.html                         # Landing page [done — zoom-proof gradient fix open]
├─ README.md                          # This guide
├─ assets/
│  ├─ fonts/                          # Empty (using Google Fonts: Inter)
│  ├─ icons/                          # Empty
│  ├─ images/
│  │  ├─ kratos-k-logo.png            # Kratos logo
│  │  ├─ landingpage.png              # Landing visual
│  │  └─ exercises/                   # Empty (future exercise images)
│  └─ videos/web/
│     ├─ loginBG.mp4 / .webm          # [not confirmed yet] Login background video
│     └─ signupBG.mp4 / .webm         # [not confirmed yet] Signup background video
├─ css/
│  ├─ main.css                        # Main stylesheet loaded by pages
│  ├─ base/                           # tokens.css (colors/fonts/radii), reset.css, typography.css
│  ├─ layout/                         # app-shell.css (sidebar + main), auth-layout.css
│  ├─ components/                     # buttons, cards, forms, modal, pills, progress, toast, etc.
│  └─ pages/                          # Per-page styles (landing, auth, assessment, dashboard, nutrition [done]; others [placeholder])
├─ design/svg/                        # Figma exported screen SVGs
├─ docs/SCREEN-MAP.md                 # Maps design screens to pages
├─ js/
│  ├─ core/                           # config.js, api.js, auth.js (mock session), utils.js
│  ├─ components/                     # sidebar.js, toast.js, modal.js, pdf-modal.js, auth_form.js [not confirmed yet], tabs.js, toggle.js
│  ├─ features/                        # assessment-steps.js [done]; pdf-export, shorten-workout, etc. [placeholder]
│  ├─ mock/mock-data.js               # Fake data (MOCK object) used when USE_MOCK = true
│  ├─ services/                       # auth, assessment, dashboard, nutrition, plan [done]; workout, schedule, supplement, community, profile, admin [placeholder]
│  └─ pages/                          # Page scripts wiring UI + services (auth, assessment, dashboard, nutrition [done]; rest [placeholder])
└─ pages/                             # HTML screens: auth/, onboarding/, app/ (dashboard & nutrition [done]), admin/ [placeholder]

```

---

## Progress: Done vs. Not Done

### Done (Up to Nutrition Plan)

* **Landing, Auth & Reset:** Landing page, login/signup (with validation & video fallback), and forgot-password flow.
* **Fitness Assessment:** Steps 1–11, conditional follow-up questions, review screen, and 3-step "building plan" unlock flow.
* **Dashboard:** Sidebar + 7 dashboard cards and "Short on time?" modal.
* **Nutrition Plan:** Calories/macros, guidance, meals list, and **Download PDF** modal (`js/components/pdf-modal.js`).

### Not Done Yet

* **Workout & Training:** Workout plan, workout session, workout schedule, and update assessment (`[placeholder]`).
* **Guides, Social & Account:** Supplement guide & detail, community, profile settings (`[placeholder]`).
* **Admin Pages:** Overview, users, exercises, nutrition info, supplements, reported posts (`[placeholder]`).
* **Polish / Open Items:** Landing/auth background gradient zoom fix, empty dashboard state, reset-password page, real Terms/Privacy pages, and unifying the duplicate `downloadPlanPdf` in `dashboard.service.js` with `plan.service.js`.

---

## How It Works & Backend / AI Guide

### How Data Flows

`HTML (pages/)` → `Page JS (js/pages/)` → `Service (js/services/)` → `js/mock/mock-data.js` (when `USE_MOCK = true`) **or** `js/core/api.js` (when `USE_MOCK = false`).

* **HTML/CSS & `components/`:** Handle layout, forms, modals (`pdf-modal.js`, `modal.js`), toasts, and sidebar. No API calls here.
* **Shared auth helpers:** Always import from `../components/auth_form.js` (underscore).
* **Design tokens:** Keep colors, fonts, and radii in `css/base/tokens.css`.

### How Backend & AI Connect (Step by Step)

1. Search the codebase for `TODO: backend` and `TODO: backend/AI`.
2. Open the matching file in `js/services/` (`auth`, `assessment`, `dashboard`, `nutrition`, `plan`).
3. Keep the mock branch as a reference, and return JSON matching the keys already used in `js/mock/mock-data.js` and the services:
* **Auth / Assessment:** `login`, `signup`, `requestPasswordReset`, `loadDraft`, `saveDraft`, `clearDraft`.
* **AI hooks:** `interpretCustomText` (clean equipment/cardio text), `createPlan` (workout + nutrition targets), `requestShorterWorkout` (trim workout minutes/exercises), and `getNutritionPlan` (`guidance` + `meals` matching user goal, level, and food preferences).
* **PDF:** `downloadPlanPdf` (`{ include: { workout, nutrition } }`).


4. Set `USE_MOCK = false` and update `API_BASE` in `js/core/config.js`.
5. **Confirm with backend team:** Final endpoint URLs/methods, login redirect vs. `assessmentDone` flag, `httpOnly` cookie session handling, `api.js` error code forwarding (`INVALID_CREDENTIALS`, `EMAIL_TAKEN`), AI response schemas/speed, and slow-job/PDF handling.

```

```