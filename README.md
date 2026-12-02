# Kratos Athleta: Frontend

Fitness web app (Gym Bai). **Frontend only**: vanilla HTML, CSS and JavaScript (ES modules). There is no real backend, login or AI. Everything runs on mock data in the browser.

## Run it
1. Open the `Frontend` folder in VS Code and start **Live Server** (Go Live) on `index.html`.
2. Serve over `http://`. Double-clicking a file (`file://`) breaks ES modules.
3. Demo login: `alex.morgan@example.com` / `Password1` (goes to the dashboard). A new signup goes to the fitness assessment.
4. `localStorage.clear()` in the browser console resets all mock state.

## Rules
- **Frontend UI only.** Mock state lives in `localStorage` (`kratos_session` and a few others, see below). Every place a server or AI will be needed has a `// TODO: backend` or `// TODO: backend/AI` comment.
- **Pages never call `fetch`.** Page script → `js/services/*.service.js` → mock (`js/mock/mock-data.js`) or real API (`js/core/api.js`). The switch is `USE_MOCK` in `js/core/config.js`.
- **Colors only from `css/base/tokens.css`** (`--red`, `--coral`, `--pink`, `--red-tint`, `--red-deep`, `--card`, `--input`, `--border`, `--muted`, `--text-soft`, `--grad-red`). No raw hex in new code.
- **Escape all dynamic text** with `esc()` from `js/core/utils.js`. Toast text is plain text.
- **Auth helper import is `../components/auth_form.js` (underscore).** A wrong file name gives a silent blank page (404 on a module).
- Keep the finished auth and assessment pages as they are unless fixing a specific bug.

## Folder map
```
index.html                     landing page
pages/auth/                    login, signup, forgot-password, reset-password
pages/onboarding/              assessment (fitness assessment, its own setup sidebar)
pages/app/                     the workspace pages (signed in)
pages/admin/                   admin pages (placeholders, see "Not built yet")
pages/contact.html             contact form (mock send)
pages/legal/                   terms, privacy
js/core/                       config.js, api.js, auth.js (fake session), utils.js ($, $$, esc)
js/services/                   the ONLY place that knows mock vs real API
js/mock/mock-data.js           all fake data (the MOCK object)
js/pages/                      one script per page: loads data, draws the screen
js/components/                 small shared pieces (sidebar, toast, dialog, ...)
js/features/                   bigger shared flows (shorten, post dialog, report dialog, ...)
css/base/                      tokens.css, reset.css, typography.css
css/layout/                    app-shell.css (layout + workspace sidebar), auth-layout.css
css/components/                shared pieces, all loaded by css/main.css
css/pages/                     one file per page
assets/                        images, videos, fonts, icons
design/svg/                    the Figma exports (53)
docs/SCREEN-MAP.md             which design belongs to which page
```

## Screens (all built, all on mock data)
| Page | What it does |
|---|---|
| `index.html` | Landing page (footer links go to Privacy, Terms and Contact; the zoom-proof gradient fix is still open) |
| `pages/auth/login.html` | Log in, error state |
| `pages/auth/signup.html` | Create account, validation, links to Terms and Privacy |
| `pages/auth/forgot-password.html` | Ask for a reset link, then "Check your inbox" with resend cooldown |
| `pages/auth/reset-password.html` | New password and confirm, live rules, expired-link state, success state |
| `pages/onboarding/assessment.html` | Fitness assessment, draft saved per account, plan creation, unlocks the workspace |
| `pages/app/dashboard.html` | Dashboard; **empty state** (no plan yet) with locked sidebar and "Start/Continue assessment" |
| `pages/app/nutrition-plan.html` | Nutrition targets and meals, plan PDF dialog |
| `pages/app/workout-plan.html` | Plan by day, Shorten (shared dialog), Regenerate with Undo, PDF |
| `pages/app/workout-schedule.html` | Week, Edit availability, shorten one day, mark as done, reminders |
| `pages/app/workout-session.html` | Do a workout set by set, rest timer, exit dialog, workout complete |
| `pages/app/supplement-guide.html`, `supplement-detail.html` | Supplement list and detail (general information only) |
| `pages/app/community.html` | Feed (For you, Following, My posts), New post dialog with streak badge, edit/delete own post, like, comment, follow, save, report, comments view (`#post-<id>`) |
| `pages/app/profile-settings.html` | Account, password, notifications, export, delete account |
| `pages/app/update-assessment.html` | Change assessment answers and rebuild plans |
| `pages/contact.html` | Contact form (name, email, message), validation, mock "Message sent" state. Uses the legal page header and footer |
| `pages/legal/terms.html`, `privacy.html` | Terms of Service and Privacy Policy (draft text, mock-data notices) |

### Not built yet
- **Admin pages (6)** in `pages/admin/`: overview, users, exercises, nutrition-info, supplements, reported posts. Each is an HTML shell plus a near-empty script. Community "Report" already calls `reportPost`, so reports should appear on the reported posts page.
- Empty placeholder files kept for later: `js/features/edit-availability.js`, `pdf-export.js`, `regenerate-plan.js`, `post-composer.js` (the community composer now lives in `post-dialog.js`), `js/components/tabs.js`.

## Shared components (`js/components/`)
| File | Use |
|---|---|
| `sidebar.js` | `mountSidebar(active, {user, admin, locked, setup, base, total, lockPlan, assessmentHref})`. Keys: `dashboard`, `nutrition`, `workout`, `schedule`, `supplements`, `community`, `profile`. `lockPlan` locks the plan pages before the assessment is done. |
| `dialog.js` | `openDialog({trigger})`: accessible pop-up (Esc, focus trap, restores focus). `set(html, {focus})`, `lock(bool)`, `close()`, `el`, `closed`. Heading id `dlg-title`; `data-close` closes. |
| `toast.js` | `toast(message, ms, {label, onClick})`. Adds the "✓" itself. |
| `toggle.js` | `initToggles(root, onChange)` for `<button class="toggle" role="switch">`. |
| `pdf-modal.js` | `openPdfModal({trigger, workoutSummary, download})`. |
| `modal.js` | Older template-based modal. No page uses it any more (the dashboard moved to `dialog.js` via the shared shorten feature). Safe to delete later. |
| `auth_form.js` | Helpers for auth pages: `isEmail`, `setError`, `clearError`, `clearOnInput`, `setBusy`, `initPasswordToggles`, `initAuthVideo`. |

## Shared features (`js/features/`)
| File | Use |
|---|---|
| `shorten-workout.js` | `openShortenDialog({trigger, day, onShortened, note})`. The one "Short on time?" flow (20 / 30 / 45 min, only times shorter than the day; a day of 20 minutes or less shows "Already a short one"). Used by the **dashboard, workout plan, schedule and session** pages. Each page passes `day: {id, title, minutes, lead}` and saves the result in `onShortened`. |
| `post-dialog.js` | `openPostDialog({mode: 'new' \| 'edit', ...})`: New post (photo upload with progress, streak badge) and Edit post. Keeps a text draft. |
| `report-dialog.js` | `openReportDialog({trigger, id, commentId, onSent})`: report a post or a comment. |
| `assessment-steps.js` | Step flow, validation and summary rules for the assessment. |

## Services and their backend/AI hooks (`js/services/`)
Every function has an `if (USE_MOCK)` branch and an `api(...)` branch. The `// TODO` next to each `api(...)` call gives the expected JSON.

| Service | Functions → endpoint to build |
|---|---|
| `auth.service.js` | `login` POST /auth/login · `signup` POST /auth/signup · `requestPasswordReset` POST /auth/forgot-password · `checkResetToken` GET /auth/reset-password/validate · `resetPassword` POST /auth/reset-password |
| `assessment.service.js` | `loadDraft`/`saveDraft`/`clearDraft` /assessment/draft · `interpretCustomText` POST /assessment/interpret **(AI)** · `createPlan` POST /assessment **(AI builds workout + nutrition)** |
| `dashboard.service.js` | `getDashboard` GET /dashboard (`state: 'ready' \| 'empty'`; `next` carries `dayId` and `lead` for the shorten dialog) · re-exports `downloadPlanPdf` from `plan.service.js` (no PDF logic here) |
| `nutrition.service.js` | `getNutritionPlan` GET /nutrition-plan **(AI writes guidance and meals)** |
| `plan.service.js` | `downloadPlanPdf` GET /plan/pdf **(the only PDF code; shared by the dashboard, nutrition plan and workout plan)** |
| `workout.service.js` | `getWorkoutPlan` GET /workout-plan · `getPlanDay` GET /workout-plan/days/:id · `requestShorterWorkout` POST …/days/:id/shorten **(AI)** · `applyShortenedWorkout` PUT / `revertShortenedWorkout` DELETE …/days/:id/shortened · `regeneratePlan` POST /workout-plan/regenerate **(AI)** · `undoRegenerate` POST …/regenerate/undo · `planDayId` (helper) |
| `schedule.service.js` | `getSchedule` GET /schedule · `previewWeek` POST /schedule/preview **(AI)** · `updateAvailability` PUT /schedule/availability **(AI)** · `saveReminder` PUT /schedule/reminders · `shortenDay` PUT / `restoreDay` DELETE /schedule/days/:key/shortened · `markDone` POST /schedule/days/:key/done |
| `session.service.js` | `getWorkoutSession` GET /workout-session · `saveProgress` PUT /workout-session/:id/progress · `completeWorkout` POST …/complete · `shareWorkout` POST /community/posts |
| `supplement.service.js` | `getSupplementGuide` GET /supplements **(AI picks from the assessment)** · `getSupplement` GET /supplements/:id (reviewed text, not free AI output) |
| `community.service.js` | `getFeed`, `getPost`, `likePost`, `followAuthor`, `savePost`, `getSavedPosts`, `getStreak`, `addComment` **(moderation)**, `uploadPhoto`, `createPost` **(moderation)**, `updatePost` **(moderation)**, `deletePost`, `reportPost` (feeds the admin reported posts page) |
| `profile.service.js` | `getProfile`, `saveAccount`, `changePassword`, `saveNotification`, `requestExport`, `deleteAccount`, `getAssessmentAnswers`, `rebuildPlans` **(AI)** |
| `admin.service.js` | Empty placeholder until the admin pages are built |

Other hooks to remember:
- `js/core/auth.js` is a fake session in `localStorage`. The server should set an httpOnly cookie and enforce `requireAuth` / `requireAdmin` itself.
- `js/core/api.js` throws an `Error` with `.code` and `.status`. The code is the server's `code` field; if the server only sends an HTTP status, `api.js` works it out from the status and path (rules at the top of the file): `INVALID_CREDENTIALS`, `EMAIL_TAKEN`, `WRONG_PASSWORD`, `WEAK_PASSWORD`, `TOKEN_INVALID`, `REUSED_PASSWORD`; anything else is `REQUEST_FAILED`, and a dropped connection is `NETWORK`. It skips the JSON header for `FormData` (photo upload), lets the caller override headers, handles `204`, and passes `AbortError` through. **TODO: backend:** send `code` in every error body, then delete the fallback rules.
- The streak badge number must be worked out by the server, never trusted from the page.
- Legal pages: operator name, governing law, retention period and AI provider details are placeholders (marked with `TODO` comments in the HTML).

## Mock data (`js/mock/mock-data.js`)
Keys: `user`, `accounts`, `targets`, `week`, `dashboard`, `dashboardEmpty`, `nutrition`, `workoutPlan`, `extraSessions`, `workoutPlanAlt`, `schedule`, `supplementGuide`, `community`, `profile`. Insert new keys before the line `  supplements:[],exercises:[],posts:[],users:[],reports:[]`.

- **Training sessions:** the workout plan has Push, Pull and Legs. `extraSessions` holds Core, Cardio, Upper, Lower and Full body, so a schedule rebuilt with other split names still opens, shortens and starts cleanly (they are not tabs on the workout plan page). Look them up with `getPlanDay({dayId})`, or `planDayId('Full body')` → `'full-body'`.
- Mock "server" state is in memory per page load, so pages do not share it (finishing a workout does not change the schedule streak).
- `localStorage` keys: `kratos_session`, `kratos_mock_accounts` (signup accounts and their `assessmentDone` flag), `kratos_assessment_draft:<email>`, `kratos_workout_progress`, `kratos_profile_assessment`.
- Greeting, date and "today" on the dashboard, schedule and community are fixed mock text (Tuesday 17 Nov 2026).

### Mock test knobs
| Try | What happens |
|---|---|
| `dashboard.html?empty=1` | Empty dashboard (0.4b) for any account |
| `community.html?offline=1` | "Show more posts" fails: "Couldn't load more posts" card |
| `community.html?uploadfail=1` | Photo upload fails in the New post dialog |
| `reset-password.html` | Valid link (no token needed in mock) |
| `reset-password.html?token=expired` | "This link has expired" state |
| `reset-password.html?token=fail` | Server error banner on submit |
| New password `Password1` on reset | "Reused password" error |
| `fail@example.com` on forgot password | "Couldn't send the reset link" error |
| `fail@example.com` on the contact form | "We couldn't send your message" banner |
| `taken@example.com` on signup | "Email already exists" error |
| Type `fail` as custom equipment (assessment) | "Couldn't read that" state |
| Current password `Password1` (profile) | The correct current password |

## Consistency decisions
- **Colors:** project tokens are used (`--red` is `#B62A2D`), not `#dc2626` / `#b91c1c`. To change them everywhere, change the tokens.
- **"Short on time?":** one flow, `features/shorten-workout.js`, used by the dashboard, workout plan, schedule and session. Durations are 20 / 30 / 45 minutes everywhere, and options not shorter than the day are hidden.
- **PDF:** `downloadPlanPdf` lives only in `services/plan.service.js`.
- **Training session ids:** a schedule day name becomes a plan session id with `planDayId()` (`Pull` → `pull`, `Full body` → `full-body`). `getPlanDay()` finds it in the plan or in `MOCK.extraSessions` (Core, Cardio, Upper, Lower, Full body), so shorten and start-workout work for every split the schedule can build.
- **Wednesday's session time:** 6:00 PM (schedule tile, Next up card and dashboard).
- **Copy vs values:** copy follows the Figma screenshot or the owner's message; values the app depends on follow the app. The message says which was used.
- **Goal "Lean bulking"** appears in the profile and supplement designs but is not one of the setup assessment's goal choices. The Update assessment dropdown includes it (`lean-bulk`). Backend/AI must know it.
- **Session lengths:** 20 / 35 / 45 / 60 min, default 60, in every place that offers a length.
- **Schedule rule:** at most 6 training days (keep one rest day), at least 1. Same rule in Update assessment.
- **Community:** the Figma screenshot (Following tab, saved posts, streak card) was followed over the older repo SVG. The streak badge switch starts off, and on when opened from "Share your streak".
- Supplement detail text for Whey and Vitamin D was written by the assistant (only creatine was in the design). Review the health wording before launch.
- The photo on the Jamie Rivera post is a drawn placeholder SVG.

## Decisions closed
- **Session lengths:** one set everywhere: **20 / 35 / 45 / 60 minutes, default 60** (Assessment, Update assessment, Schedule "Edit availability", and the mock defaults).
- **Finishing a workout early:** finishes at once (`CONFIRM_EARLY_FINISH = false` in `js/pages/workout-session.js`). Set it to `true` to ask first.
- **Edit availability:** rebuilds the week, resets "done" on today and later days, keeps earlier days and the streak.

## Known loose ends
- Admin pages and the landing gradient fix are not built.
- The contact form has no `contact.service.js`; the mock send lives inside `js/pages/contact.js` (with a `// TODO: backend`). Move it to a service when the backend starts.
- `README` rule "pages never call fetch" holds everywhere; the contact mock is the only page-level mock.
- Community timestamps in the mock are already-worded text ("2 hours ago"). A real backend should send ISO dates and the page should format them.
- Rebuilding plans or changing notifications on the profile page does not change the schedule page in mock mode (separate mock state).
- On the dashboard, shortening saves through `applyShortenedWorkout` only; in mock mode it does not change the schedule page (separate mock state).

## How to test
Run the server and the test in the same shell command (a background server dies between commands):

```
python3 -m http.server 8765 & sleep 2; python3 test.py; kill $!
```

Use Playwright (Chromium): open `index.html`, set `kratos_session` in `localStorage` (`{"name":"Alex Morgan"}`), open the page, check text and flows, and check 1440, 900 and 390 px wide (`document.documentElement.scrollWidth <= innerWidth`). Run `node --check` on each changed JS file (copy it to a `.mjs` first). **A cut-off file breaks the whole page silently**: if a page renders only its header, check the browser console for "Unexpected end of input".