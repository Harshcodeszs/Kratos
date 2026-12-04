# Kratos Athleta: Frontend

Fitness web app (Gym Bai). **Frontend only**: vanilla HTML, CSS and JavaScript (ES modules). There is no real backend, login or AI. Everything runs on mock data in the browser.

## Run it
1. Open the `Frontend` folder in VS Code and start **Live Server** (Go Live) on `index.html`.
2. Serve over `http://`. Double-clicking a file (`file://`) breaks ES modules.
3. Demo logins (same password, `Password1`):
   - `alex.morgan@example.com` is a normal user and goes to the dashboard. A new signup goes to the fitness assessment.
   - `admin@example.com` is the admin and goes to `pages/admin/overview.html`.
4. `localStorage.clear()` in the browser console resets all mock state (including admin reports).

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
pages/admin/                   the 6 admin pages (admin account only)
pages/contact.html             contact form (mock send)
pages/legal/                   terms, privacy
js/core/                       config.js, api.js, auth.js (fake session), utils.js ($, $$, esc)
js/services/                   the ONLY place that knows mock vs real API
js/mock/mock-data.js           all fake data (the MOCK object)
js/pages/                      one script per page: loads data, draws the screen
js/pages/admin/                the admin page scripts (overview, users, exercises, nutrition, supplements, reported-posts)
js/components/                 small shared pieces (sidebar, toast, dialog, ...)
js/features/                   bigger shared flows (shorten, post dialog, report dialog, ...)
css/base/                      tokens.css, reset.css, typography.css
css/layout/                    app-shell.css (layout + workspace sidebar), auth-layout.css
css/components/                shared pieces, all loaded by css/main.css
css/pages/                     one file per page (admin.css covers all admin pages)
assets/                        images, videos, fonts, icons
design/svg/                    the Figma exports (53)
docs/SCREEN-MAP.md             which design belongs to which page
```

## Screens (all built, all on mock data)
| Page | What it does |
|---|---|
| `index.html` | Landing page (footer links go to Privacy, Terms and Contact; the zoom-proof gradient fix is still open) |
| `pages/auth/login.html` | Log in, error state. Admins are sent to the admin overview |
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
| `pages/app/community.html` | Feed (For you, Following, My posts), New post dialog with streak badge, edit/delete own post, like, comment, follow, save, report, comments view (`#post-<id>`). Posts and comments an admin removed are hidden |
| `pages/app/profile-settings.html` | Account, password, notifications, export, delete account |
| `pages/app/update-assessment.html` | Change assessment answers and rebuild plans |
| `pages/contact.html` | Contact form (name, email, message), validation, mock "Message sent" state. Uses the legal page header and footer |
| `pages/legal/terms.html`, `privacy.html` | Terms of Service and Privacy Policy (draft text, mock-data notices) |

### Admin pages (admin account only)
Every admin page calls `requireAdmin()` (a non-admin session is sent to the login page) and `mountSidebar(<key>, {admin: true})`. All data comes from `js/services/admin.service.js`. Log in with `admin@example.com` / `Password1`.

| Route | Script | Sidebar key | Designs (`design/svg/`) | What it does |
|---|---|---|---|---|
| `pages/admin/overview.html` | `js/pages/admin/overview.js` | `overview` | 11 | 4 KPI cards, newest 3 open reports, 5 newest sign-ups, Quick add links |
| `pages/admin/users.html` | `js/pages/admin/users.js` | `users` | 11b, 11h | Search, All/Active/Suspended tabs, paginated table, Manage user dialog (role, suspend/reactivate, send password reset, delete with confirm) |
| `pages/admin/exercises.html` | `js/pages/admin/exercises.js` | `exercises` | 11e, 11g | Paginated exercise table, Add/Edit exercise dialog, sub-tabs Exercises / Nutrition info |
| `pages/admin/nutrition.html` | `js/pages/admin/nutrition.js` | `nutrition-info` | 11f, 11l | Entries table, Add/Edit entry dialog, "numbers come from fixed formulas" note |
| `pages/admin/supplements.html` | `js/pages/admin/supplements.js` | `supplements` | 11d, 11k | Table plus editor with goal tags and Save draft / Publish / Save changes / Unpublish. Editor is the side panel above 1100 px and a dialog below |
| `pages/admin/reported-posts.html` | `js/pages/admin/reported-posts.js` | `reports` | 11c, 11i, 11j | Open / Resolved tabs, report list, review panel, Remove (with confirm), Dismiss, Restore, live sidebar badge |

Notes:
- The sidebar key for Reported posts is `reports` and for Nutrition info is `nutrition-info`, but the Nutrition page file is `nutrition.html` (the sidebar link points there).
- Deep links: `exercises.html?add=1`, `nutrition.html?add=1` and `supplements.html?add=1` open the Add dialog or editor (used by Quick add on the overview). `reported-posts.html?report=<id>` preselects a report and opens the Resolved tab if it is already resolved. The pages remove the parameter from the address after using it.
- Admin tables use `data-label` on every `<td>`; below 700 px the tables turn into cards and show those labels. Keep this when adding columns.
- On phones the admin sidebar is the same scrollable row as the user pages (the name, ADMIN pill and "Manage" label are hidden there).

### Not built yet
- Empty placeholder files kept for later: `js/features/edit-availability.js`, `pdf-export.js`, `regenerate-plan.js`, `post-composer.js` (the community composer now lives in `post-dialog.js`), `js/components/tabs.js`.

## Shared components (`js/components/`)
| File | Use |
|---|---|
| `sidebar.js` | `mountSidebar(active, {user, admin, locked, setup, base, total, lockPlan, assessmentHref})`. Workspace keys: `dashboard`, `nutrition`, `workout`, `schedule`, `supplements`, `community`, `profile`. Admin keys (with `admin: true`): `overview`, `users`, `exercises`, `nutrition-info`, `supplements`, `reports`. `lockPlan` locks the plan pages before the assessment is done. Admin mode shows the ADMIN pill, the signed-in name with "Administrator", a "Manage" label and a live open-report badge on Reported posts. |
| `sidebar.js` → `refreshReportBadge()` | Re-reads the open-report count (`getOpenReportCount()`) and updates the badge (hidden at 0). Call it after a page changes the number of open reports. The admin service is loaded on demand, so user pages never download it. |
| `dialog.js` | `openDialog({trigger})`: accessible pop-up (Esc, focus trap that includes buttons, inputs, selects, textareas and links, restores focus). `set(html, {focus})`, `lock(bool)`, `close()`, `el`, `closed`. Heading id `dlg-title`; `data-close` closes. `trigger` can be an element or any object with a `focus()` method (admin pages use this when the list is redrawn behind the dialog). |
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
| `report-dialog.js` | `openReportDialog({trigger, id, commentId, onSent})`: report a post or a comment. Sends through `reportPost` (reasons: `spam`, `unsafe`, `harassment`, `other`), which feeds the admin Reported posts page. |
| `assessment-steps.js` | Step flow, validation and summary rules for the assessment. |

## Admin styles (`css/pages/admin.css`)
Loaded after `main.css` on every admin page. All class names start with `adm-`, so nothing can touch a user page. The header comment of the file lists the vocabulary (layout `adm-stats`, `adm-grid`, `adm-split`, `adm-reports`; panels `adm-panel`; tables `adm-table` with `adm-tablewrap`; pills `adm-pill--ok|draft|bad|info`; forms `adm-field`, `adm-input`, `adm-select`, `adm-textarea`, `adm-chips`; dialogs add `dlg--adm` to `dlg.el`; states `adm-empty`). It also styles the admin parts of the sidebar (`adm-side-pill`, `adm-side-badge`). Breakpoints: 1100 px (grids stack, supplement editor becomes a dialog), 700 px (tables become cards), 480 px (KPI cards stack). Page-level `.sr-only` is defined here.

## Services and their backend/AI hooks (`js/services/`)
Every function has an `if (USE_MOCK)` branch and an `api(...)` branch. The `// TODO` next to each `api(...)` call gives the expected JSON.

| Service | Functions → endpoint to build |
|---|---|
| `auth.service.js` | `login` POST /auth/login (**returns `redirect`: admins → `pages/admin/overview.html`, users → dashboard or assessment**) · `signup` POST /auth/signup · `requestPasswordReset` POST /auth/forgot-password · `checkResetToken` GET /auth/reset-password/validate · `resetPassword` POST /auth/reset-password |
| `assessment.service.js` | `loadDraft`/`saveDraft`/`clearDraft` /assessment/draft · `interpretCustomText` POST /assessment/interpret **(AI)** · `createPlan` POST /assessment **(AI builds workout + nutrition)** |
| `dashboard.service.js` | `getDashboard` GET /dashboard (`state: 'ready' \| 'empty'`; `next` carries `dayId` and `lead` for the shorten dialog) · re-exports `downloadPlanPdf` from `plan.service.js` (no PDF logic here) |
| `nutrition.service.js` | `getNutritionPlan` GET /nutrition-plan **(AI writes guidance and meals)** |
| `plan.service.js` | `downloadPlanPdf` GET /plan/pdf **(the only PDF code; shared by the dashboard, nutrition plan and workout plan)** |
| `workout.service.js` | `getWorkoutPlan` GET /workout-plan · `getPlanDay` GET /workout-plan/days/:id · `requestShorterWorkout` POST …/days/:id/shorten **(AI)** · `applyShortenedWorkout` PUT / `revertShortenedWorkout` DELETE …/days/:id/shortened · `regeneratePlan` POST /workout-plan/regenerate **(AI)** · `undoRegenerate` POST …/regenerate/undo · `planDayId` (helper) |
| `schedule.service.js` | `getSchedule` GET /schedule · `previewWeek` POST /schedule/preview **(AI)** · `updateAvailability` PUT /schedule/availability **(AI)** · `saveReminder` PUT /schedule/reminders · `shortenDay` PUT / `restoreDay` DELETE /schedule/days/:key/shortened · `markDone` POST /schedule/days/:key/done |
| `session.service.js` | `getWorkoutSession` GET /workout-session · `saveProgress` PUT /workout-session/:id/progress · `completeWorkout` POST …/complete · `shareWorkout` POST /community/posts |
| `supplement.service.js` | `getSupplementGuide` GET /supplements **(AI picks from the assessment)** · `getSupplement` GET /supplements/:id (reviewed text, not free AI output) |
| `community.service.js` | `getFeed`, `getPost`, `likePost`, `followAuthor`, `savePost`, `getSavedPosts`, `getStreak`, `addComment` **(moderation)**, `uploadPhoto`, `createPost` **(moderation)**, `updatePost` **(moderation)**, `deletePost`, `reportPost` POST /community/posts/:id/report (in mock mode it files the report in the shared admin store; `getFeed`/`getPost` hide what an admin removed) |
| `profile.service.js` | `getProfile`, `saveAccount`, `changePassword`, `saveNotification`, `requestExport`, `deleteAccount`, `getAssessmentAnswers`, `rebuildPlans` **(AI)** |
| `admin.service.js` | See the table below. Every `/admin/*` endpoint must check the admin role on the server. |

### `admin.service.js`
| Area | Functions → endpoint to build |
|---|---|
| Overview | `getAdminOverview` GET /admin/overview → `{stats, recentReports, newSignups}` |
| Users | `listUsers` GET /admin/users?search&status&page · `getUser` GET /admin/users/:id · `updateUser` PATCH /admin/users/:id `{role?, status?}` · `sendUserPasswordReset` POST /admin/users/:id/password-reset · `deleteUser` DELETE /admin/users/:id |
| Exercises | `listExercises` GET /admin/exercises?search&status&page · `getExercise` · `addExercise` POST · `updateExercise` PATCH /admin/exercises/:id · `deleteExercise` DELETE (only **active** exercises may be used by the AI planner) |
| Nutrition entries | `listNutritionEntries` GET /admin/nutrition-entries?search&status · `getNutritionEntry` · `addNutritionEntry` POST · `updateNutritionEntry` PATCH · `deleteNutritionEntry` DELETE (reviewed text, never free AI output; calorie and macro numbers are not edited here) |
| Supplements | `listSupplements` GET /admin/supplements?search&status · `getAdminSupplement` · `addSupplement` POST · `updateSupplement` PATCH · `publishSupplement` / `unpublishSupplement` PUT /admin/supplements/:id/status · `deleteSupplement` DELETE (reviewed text, not free AI output) |
| Reports | `listReports` GET /admin/reports?status=open\|resolved · `getReport` GET /admin/reports/:id · `getOpenReportCount` GET /admin/reports/count · `resolveReport` POST /admin/reports/:id/resolve `{decision: 'removed' \| 'dismissed'}` · `restoreReport` POST /admin/reports/:id/restore |
| Mock only (delete when the backend exists) | `addMockReport`, `getHiddenContent`: the bridge to the Community page |
| Constants | `REPORT_REASONS`, `REPORT_DECISIONS`, `USER_ROLES`, `USER_STATUSES`, `EXERCISE_OPTIONS`, `CONTENT_STATUSES`, `SUPPLEMENT_GOALS`, and the date helpers `fmtShort` / `fmtLong` |

How the admin service behaves:
- **List shapes.** `listUsers` and `listExercises` return `{items, total, page, pages, pageSize, from, to, libraryTotal}`. `total` counts the matching rows; `libraryTotal` is the real number in the library (only when no search or filter is set, else `null`) for "Showing 1–9 of 1,284 users". Nutrition entries and supplements are not paged.
- **Form errors.** Add and update functions reject with `.code === 'VALIDATION'` and `.fields` (`{fieldName: 'message'}`); pages show each message under its field. Other codes: `NOT_FOUND`, `CANNOT_CHANGE_SELF`, `ALREADY_RESOLVED`, `NOT_RESTORABLE`. **TODO: backend:** send `code` (and `fields` for 422) in every error body; `api.js` does not map these codes from HTTP status.
- **Rules the server must repeat.** An admin cannot change the role or status of, or delete, their own account. A supplement cannot be published without benefits, common use, safety text and at least one goal (a draft only needs a name). Published nutrition text cannot be empty. Names and titles are unique. Removing a post also resolves the other open reports about the same post or comment.
- **Reports.** A report points at a post or at one comment. `resolveReport` with `'removed'` hides the content in the community, `'dismissed'` keeps it. `restoreReport` shows removed content again and marks the report `restored`. Duplicate open reports from the same person about the same target are ignored.
- **Audit log.** Every moderation and account change should be written to an audit log on the server (who, what, when). Marked with `// TODO: backend` in the service.

Other hooks to remember:
- `js/core/auth.js` is a fake session in `localStorage`. The server should set an httpOnly cookie and enforce `requireAuth` / `requireAdmin` itself.
- `js/core/api.js` throws an `Error` with `.code` and `.status`. The code is the server's `code` field; if the server only sends an HTTP status, `api.js` works it out from the status and path (rules at the top of the file): `INVALID_CREDENTIALS`, `EMAIL_TAKEN`, `WRONG_PASSWORD`, `WEAK_PASSWORD`, `TOKEN_INVALID`, `REUSED_PASSWORD`; anything else is `REQUEST_FAILED`, and a dropped connection is `NETWORK`. It skips the JSON header for `FormData` (photo upload), lets the caller override headers, handles `204`, and passes `AbortError` through. **TODO: backend:** send `code` in every error body, then delete the fallback rules.
- The streak badge number must be worked out by the server, never trusted from the page.
- Legal pages: operator name, governing law, retention period and AI provider details are placeholders (marked with `TODO` comments in the HTML).
- Deleting a user account (admin or self-service) needs a decision on what happens to their posts, comments and plans (delete or anonymise); say so on the Privacy page.

## Mock data (`js/mock/mock-data.js`)
Keys: `user`, `accounts`, `targets`, `week`, `dashboard`, `dashboardEmpty`, `nutrition`, `workoutPlan`, `extraSessions`, `workoutPlanAlt`, `schedule`, `supplementGuide`, `community`, `profile`, `admin`. Insert new keys before the line `  supplements:[],exercises:[],posts:[],users:[],reports:[]` at the end. Those trailing empty arrays are old leftovers; they are top-level keys, so **never put real data in top-level `supplements`, `exercises`, `posts`, `users` or `reports`**. Admin data lives only under `MOCK.admin` and is read only through `admin.service.js`.

- **Accounts:** `MOCK.accounts` has the demo user (`role: 'user'`) and the admin (`admin@example.com` / `Password1`, `role: 'admin'`, `assessmentDone: true`). `login` sends admins to `pages/admin/overview.html` (`ROUTES.admin` in `auth.service.js`). `admin@example.com` counts as taken on signup.
- **Training sessions:** the workout plan has Push, Pull and Legs. `extraSessions` holds Core, Cardio, Upper, Lower and Full body, so a schedule rebuilt with other split names still opens, shortens and starts cleanly (they are not tabs on the workout plan page). Look them up with `getPlanDay({dayId})`, or `planDayId('Full body')` → `'full-body'`.
- Mock "server" state is in memory per page load, so pages do not share it (finishing a workout does not change the schedule streak). The one admin exception is reports (see below).
- Greeting, date and "today" on the dashboard, schedule and community are fixed mock text (Tuesday 17 Nov 2026). Admin "today" is `MOCK.admin.meta.today` (`2026-11-17`).

### `MOCK.admin`
| Key | What it holds |
|---|---|
| `meta` | `today` (`'2026-11-17'`), `newUsersThisWeek` (36), `offsets`: rows the real library would have beyond the sample rows, so totals match the designs (`users` 1274, `exercises` 76, `supplementsPublished` 8, `supplementsDrafts` 0) |
| `users` | 10 sample accounts: `{id, name, email, role: 'user'\|'admin', joined (ISO), lastActive, posts, status: 'active'\|'suspended'}`. Overview totals = rows + `meta.offsets` (1,284 users); the users table pages through the 10 rows (9 per page) |
| `exercises` | 10 sample rows: `{id, name, muscle, equipment, level, status: 'active'\|'draft', instructions, updated}` (86 in the library with the offset) |
| `nutritionEntries` | 6 rows: `{id, title, summary, text, status: 'published'\|'draft', updated}` |
| `supplements` | 6 rows: `{id, name, goals: ['lean-bulk'\|'cutting'\|'conditioning'\|'maintenance'], status, updated, benefits, commonUse, safety}`. All four goals show as "All goals". The first three ids (`protein`, `creatine`, `vitamin-d`) match the user-facing `MOCK.supplementGuide` |
| `reportedPosts` | 8 post snapshots: `{id, authorId, author, when, topic, text, image: {src, alt}\|null, status: 'visible'\|'removed'}`. A snapshot is kept so the admin still sees the post if the author edits or deletes it |
| `reports` | 8 reports (4 open, 4 resolved), newest first: `{id, postId, target: 'post'\|'comment', commentId, comment, reason, reporter, details, status: 'open'\|'resolved', decision: null\|'removed'\|'dismissed'\|'restored', decidedBy, decidedOn}` |

### Shared reports: `kratos_admin_reports`
Pages do not share memory, so reports use `localStorage` key `kratos_admin_reports` (`{v, reportedPosts, reports}`). The first read seeds it from `MOCK.admin.reportedPosts` and `MOCK.admin.reports`; after the first write, `localStorage` is the truth. If the stored shape is unreadable or its version differs (`REPORTS_VERSION` in `admin.service.js`), the seed is used again.
- **Community → admin:** `reportPost` calls `addMockReport`, so a report made on Community shows up under Open on the admin Reported posts page and raises the sidebar badge.
- **Admin → Community:** `getFeed`, `getPost` and `getSavedPosts` use `getHiddenContent()` to leave out removed posts and comments (`getPost` of a removed post throws `NOT_FOUND`). Restoring shows them again.
- Everything else in `MOCK.admin` (users, exercises, nutrition entries, supplements) is copied into memory per page load, so edits there do not survive a reload or carry to other pages.

`localStorage` keys: `kratos_session`, `kratos_mock_accounts` (signup accounts and their `assessmentDone` flag), `kratos_assessment_draft:<email>`, `kratos_workout_progress`, `kratos_profile_assessment`, `kratos_admin_reports`.

### Mock test knobs
| Try | What happens |
|---|---|
| `admin@example.com` / `Password1` on login | Opens the admin overview |
| Report a post or comment on Community (any reason) | Appears first in Open on `reported-posts.html`; badge +1 |
| Remove that report on the admin page | The post disappears from the Community feed (after reload); Restore brings it back |
| `exercises.html?add=1`, `nutrition.html?add=1`, `supplements.html?add=1` | Opens the Add dialog or editor |
| `reported-posts.html?report=r5` | Opens the Resolved tab with that report selected |
| Try to suspend, change or delete `admin@example.com` while signed in as it | "You can't change your own account here" (those controls are disabled in the dialog) |
| Publish a draft supplement with empty fields (for example Caffeine) | Field errors for benefits, common use and safety |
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
- **Copy vs values:** copy follows the Figma screenshot or the owner's message; values the app depends on follow the app. The message says which was used. Example: the admin row in the users table uses `admin@example.com` (the login), not the design's `admin@gymbai.example`; the admin buttons read "+ Add exercise", "+ Add entry" and "+ Add supplement" as requested.
- **Goal "Lean bulking"** appears in the profile and supplement designs but is not one of the setup assessment's goal choices. The Update assessment dropdown includes it (`lean-bulk`). Backend/AI must know it. The admin supplement goal keys (`lean-bulk`, `cutting`, `conditioning`, `maintenance`) follow the supplement design, not the assessment goals; **TODO: backend:** map them to the assessment goals.
- **Session lengths:** 20 / 35 / 45 / 60 min, default 60, in every place that offers a length.
- **Schedule rule:** at most 6 training days (keep one rest day), at least 1. Same rule in Update assessment.
- **Community:** the Figma screenshot (Following tab, saved posts, streak card) was followed over the older repo SVG. The streak badge switch starts off, and on when opened from "Share your streak".
- **Admin editors:** a new nutrition entry or supplement starts as a **draft**, so nothing goes live by accident. "Unpublish" also saves what was typed. Admin removal and dismissal act at once for dismiss, and ask first for remove (design 11i). Restore acts at once.
- **Admin sample data:** lists hold sample rows and `meta.offsets` adds the rest, so the overview shows the designed totals while the tables show what is really in the mock. The seeded resolved reports keep the design's dates (16–20 Nov), which are later than the mock "today" (17 Nov); new decisions use 17 Nov.
- **Admin sidebar badge:** shows the number of open reports, hidden at 0, and is refreshed by `refreshReportBadge()`.
- Supplement detail text for Whey and Vitamin D was written by the assistant (only creatine was in the design). The admin nutrition entries, exercise instructions and supplement texts, and several seeded report texts, were also written for the mock. Review all health wording before launch.
- The photo on the Jamie Rivera post is a drawn placeholder SVG.

## Decisions closed
- **Session lengths:** one set everywhere: **20 / 35 / 45 / 60 minutes, default 60** (Assessment, Update assessment, Schedule "Edit availability", and the mock defaults).
- **Finishing a workout early:** finishes at once (`CONFIRM_EARLY_FINISH = false` in `js/pages/workout-session.js`). Set it to `true` to ask first.
- **Edit availability:** rebuilds the week, resets "done" on today and later days, keeps earlier days and the streak.
- **Admin pages:** all six are built on mock data. The admin mock account, the real `MOCK.admin` data, reports shared with Community and the admin actions (remove/dismiss/restore, manage user, add/edit exercise, nutrition entry and supplement) are done.

## Known loose ends
- The contact form has no `contact.service.js`; the mock send lives inside `js/pages/contact.js` (with a `// TODO: backend`). Move it to a service when the backend starts.
- `README` rule "pages never call fetch" holds everywhere; the contact mock is the only page-level mock.
- Community timestamps in the mock are already-worded text ("2 hours ago"), and so are report ages on the admin pages. A real backend should send ISO dates and the page should format them.
- Rebuilding plans or changing notifications on the profile page does not change the schedule page in mock mode (separate mock state).
- On the dashboard, shortening saves through `applyShortenedWorkout` only; in mock mode it does not change the schedule page (separate mock state).
- Admin edits to users, exercises, nutrition entries and supplements are in memory only (lost on reload). Only reports persist (`kratos_admin_reports`).
- The admin supplements in `MOCK.admin.supplements` and the user-facing `MOCK.supplementGuide` are separate copies; the backend should have one source of truth.
- The admin pages have no Delete button for exercises, nutrition entries or supplements (the service functions exist). Switching rows in the supplement editor discards unsaved edits without asking.
- Leftover files that nothing uses and are safe to delete: `js/pages/admin-overview.js`, `admin-users.js`, `admin-exercises.js`, `admin-nutrition-info.js`, `admin-supplements.js`, `admin-reported-posts.js` (replaced by `js/pages/admin/*.js`), and `pages/admin/nutrition-info.html` (replaced by `nutrition.html`).
- `docs/SCREEN-MAP.md` still lists `pages/admin/nutrition-info.html`; it should say `nutrition.html`.
- `components/modal.js` and the `.short-options` CSS are unused.

## How to test
Run the server and the test in the same shell command (a background server dies between commands):

```
python3 -m http.server 8765 & sleep 2; python3 test.py; kill $!
```

Use Playwright (Chromium): open `index.html`, set `kratos_session` in `localStorage` (`{"name":"Alex Morgan"}` for the workspace, or `{"name":"Gym Bai Admin","email":"admin@example.com","role":"admin"}` for the admin pages), open the page, check text and flows, and check 1440, 900 and 390 px wide (`document.documentElement.scrollWidth <= innerWidth`). Run `node --check` on each changed JS file (copy it to a `.mjs` first). **A cut-off file breaks the whole page silently**: if a page renders only its header, check the browser console for "Unexpected end of input".