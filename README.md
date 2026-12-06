# Kratos Athleta (Gym Bai): Frontend

A fitness web app: sign up, take a fitness assessment, get a workout and nutrition plan, train, share progress with a community, and manage everything from a profile. There is also an admin area.

**This repository is the frontend only.** It is plain HTML, CSS and JavaScript (ES modules). There is no build step, no framework, and no real backend, login or AI. Everything runs on mock data in the browser. Every place where a server or AI call will go is marked with a `// TODO: backend` (or `// TODO: backend/AI`) comment.

---

## Contents

1. [Run it](#1-run-it)
2. [Rules of the codebase](#2-rules-of-the-codebase)
3. [Demo accounts and test switches](#3-demo-accounts-and-test-switches)
4. [Folder map](#4-folder-map)
5. [How data flows](#5-how-data-flows)
6. [Screens](#6-screens)
7. [Shared building blocks](#7-shared-building-blocks)
8. [Feature guides](#8-feature-guides)
9. [Browser storage](#9-browser-storage)
10. [Service reference](#10-service-reference)
11. [CSS conventions](#11-css-conventions)
12. [Testing and checks](#12-testing-and-checks)
13. [Backend hand-off](#13-backend-hand-off)
14. [Decisions to remember](#14-decisions-to-remember)
15. [Known loose ends](#15-known-loose-ends)
16. [Troubleshooting](#16-troubleshooting)

---

## 1. Run it

1. Open the `Frontend` folder in VS Code.
2. Install the **Live Server** extension and click **Go Live**.
3. Open `pages/auth/login.html` (or `index.html` for the landing page).

You must serve the files over `http://` (Live Server does this). Opening a file with `file://` breaks ES modules and the page stays blank.

Node.js is **not** needed to run the app. It is only needed for the optional import checker in [section 12](#12-testing-and-checks).

---

## 2. Rules of the codebase

Keep these when you add or change code.

- **Frontend UI only.** Keep mock state in `localStorage` or memory. Leave a `// TODO: backend` or `// TODO: backend/AI` comment wherever a server or AI call will go.
- **Pages never call `fetch`.** Page script, then `js/services/*.service.js`, then either the mock (`js/mock/mock-data.js`) or the real API (`js/core/api.js`). The switch is `USE_MOCK` in `js/core/config.js`.
- **Colors come only from `css/base/tokens.css`**: `--red`, `--coral`, `--pink`, `--red-tint`, `--red-deep`, `--bg`, `--card`, `--input`, `--border`, `--muted`, `--text`, `--text-soft`, `--grad-red`. No raw hex in new code. (One deliberate exception: the multicolor Google "G" icon keeps Google's brand colors.)
- **Escape every piece of dynamic text** with `esc()` from `js/core/utils.js`. Toast text is plain text.
- **The auth form helper is imported as `../components/auth_form.js`** (with an underscore). A wrong path gives a silent blank page.
- **Do not touch finished pages** unless fixing a specific bug. Ignore `.git/` and `Backend/`.
- **Check each file's line endings before editing.** Some files (for example `js/components/dialog.js`, `css/components/dialog.css`, `js/pages/admin/*.js`, `pages/auth/reset-password.html`) use CRLF. Keep CRLF in those so diffs stay small.
- **A cut-off file breaks its page silently.** After editing, run `node --check` on every changed JS file (copy it to `.mjs` first), and run `tools/check-imports.mjs` (see section 12).
- **Typographic punctuation in visible text:** use `’` for apostrophes and `“ ”` for quotes, like the rest of the interface.

---

## 3. Demo accounts and test switches

### Logins (password for both: `Password1`)

| Account | Goes to |
|---|---|
| `alex.morgan@example.com` (user) | `pages/app/dashboard.html` |
| `admin@example.com` (admin) | `pages/admin/overview.html` |

The redirect logic is `redirectFor` and `ROUTES` in `js/services/auth.service.js`.

Accounts made on the Sign up screen, and the mock Google sign-in, are saved in `localStorage` and survive reloads. A new account goes to the fitness assessment first.

### "Continue with Google" (mock)

Always signs in `jordan.lee@gmail.com` (name "Jordan Lee"). If that account does not exist it is created, so the first Google sign-in goes to the assessment. The Google account has no password.

### Special addresses

| Address | Where | Effect |
|---|---|---|
| `taken@example.com` | Profile settings (Account details) | "That email is already in use" error. Any address already used by another account does the same. |
| `fail@example.com` | Forgot password | Shows the "could not send" error state. |

### URL switches (add to the page address)

| Switch | Page | Effect |
|---|---|---|
| `?empty=1` | `dashboard.html` | Shows the empty dashboard (no plan yet). |
| `?offline=1` | `community.html` | The first feed page loads; "load more" fails, to show the error card. |
| `?uploadfail=1` | `community.html` | Photo upload in the composer fails. |
| `?avatarfail=1` | `profile.html`, `profile-settings.html` | Profile photo upload fails. |
| `?google=cancel` or `?google=fail` | `login.html`, `signup.html` | Google sign-in is cancelled or fails. |
| `?token=expired` or `?token=fail` | `reset-password.html` | Shows the expired or failed link state. |
| `?id=<memberId>` | `profile.html` | Opens that member (`u1` is you; `u2` to `u8` are the community members). |
| `?add=1` | admin `exercises.html`, `nutrition.html`, `supplements.html` | Opens the "add" window. |
| `?report=<id>` | admin `reported-posts.html` | Opens that report. |

### Resetting

`localStorage.clear()` in the browser console resets everything. To act as the admin without logging in, set:

```js
localStorage.setItem('kratos_session', JSON.stringify({name: 'Gym Bai Admin', email: 'admin@example.com', role: 'admin'}));
```

The mock "today" is **Tuesday 17 Nov 2026** (`MOCK.admin.meta.today`). Seeded resolved reports keep the design's 16 to 20 Nov dates. Training tenure ("Working out for 9 months") uses the real clock.

---

## 4. Folder map

```
Frontend/
├─ index.html                      Landing page (includes the contact form mock)
├─ pages/
│  ├─ auth/        login, signup, forgot-password, reset-password
│  ├─ onboarding/  assessment
│  ├─ app/         dashboard, nutrition-plan, workout-plan, workout-schedule, workout-session,
│  │               supplement-guide, supplement-detail, community, profile (public profile),
│  │               profile-settings, update-assessment
│  ├─ admin/       overview, users, exercises, nutrition, supplements, reported-posts
│  └─ legal/       terms, privacy
├─ css/
│  ├─ main.css                     Imports everything below (every page loads this)
│  ├─ base/        tokens, reset, typography, motion (page transitions)
│  ├─ layout/      app-shell (workspace + sidebar), auth-layout
│  ├─ components/  buttons, cards, forms, pills, progress, table, tabs, toast, toggle,
│  │               dialog, modal, avatar, start-overlay
│  └─ pages/       one file per page or area (admin, community, dashboard, profile, ...)
├─ js/
│  ├─ core/        config, api, auth (session), utils, avatar
│  ├─ components/  sidebar, dialog, toast, toggle, auth_form, pdf-modal, (modal, tabs: unused)
│  ├─ features/    start-workout, report-dialog, post-dialog, shorten-workout,
│  │               assessment-steps, (post-composer, edit-availability, pdf-export,
│  │               regenerate-plan: empty placeholders)
│  ├─ services/    one file per area; the only place pages get data from
│  ├─ mock/        mock-data.js (all mock data)
│  └─ pages/       one script per page (admin scripts are in pages/admin/)
├─ assets/         images (incl. community/avatars/*.svg), icons, fonts, videos
├─ design/svg/     the 53 screen designs
├─ docs/           SCREEN-MAP.md (design screen to page map)
└─ tools/          check-imports.mjs (finds broken imports; needs Node)
```

---

## 5. How data flows

```
page script (js/pages/x.js)
   └─ service (js/services/x.service.js)
        ├─ USE_MOCK = true  → js/mock/mock-data.js  (+ localStorage / memory)
        └─ USE_MOCK = false → js/core/api.js  → your backend (API_BASE in config.js)
```

- A page imports **only** services (and shared components). It never reads `MOCK` or calls `fetch`.
- Every service function has two branches: the mock branch, and the real branch marked `// TODO: backend` with the endpoint it expects.
- `api.js` throws errors that carry `.code` and `.status`. Services throw errors with a `.code` too (for example `VALIDATION` with `.fields`, `NOT_FOUND`, `EMAIL_TAKEN`). Pages decide what to show from the code.
- Mock "server" state is held in memory per page load, unless a feature is listed in [section 9](#9-browser-storage).

---

## 6. Screens

| Screen | Page | Script | Main services |
|---|---|---|---|
| Landing, contact | `index.html` | `landing.js` | none (contact form is a mock inside the page script) |
| Login | `auth/login.html` | `login.js` | `auth` (`login`, `loginWithGoogle`) |
| Sign up | `auth/signup.html` | `signup.js` | `auth` (`signup`, `loginWithGoogle`) |
| Forgot / reset password | `auth/forgot-password.html`, `reset-password.html` | `forgot-password.js`, `reset-password.js` | `auth` |
| Fitness assessment | `onboarding/assessment.html` | `assessment.js` | `assessment` |
| Dashboard (and empty state) | `app/dashboard.html` | `dashboard.js` | `dashboard`, `workout`, `plan`, `profile` |
| Nutrition plan | `app/nutrition-plan.html` | `nutrition-plan.js` | `nutrition`, `plan` |
| Workout plan | `app/workout-plan.html` | `workout-plan.js` | `workout` |
| Workout schedule | `app/workout-schedule.html` | `workout-schedule.js` | `schedule`, `workout` |
| Workout session | `app/workout-session.html` | `workout-session.js` | `session` |
| Supplement guide and detail | `app/supplement-guide.html`, `supplement-detail.html` | `supplement-guide.js`, `supplement-detail.js` | `supplement` |
| Community | `app/community.html` | `community.js` | `community` |
| **Public profile** | `app/profile.html` | `profile.js` | `community`, `profile` |
| Profile settings | `app/profile-settings.html` | `profile-settings.js` | `profile` |
| Update assessment | `app/update-assessment.html` | `update-assessment.js` | `profile` |
| Terms, Privacy | `legal/terms.html`, `privacy.html` | none | none (draft text with `TODO` placeholders) |
| Admin (6 pages) | `admin/*.html` | `js/pages/admin/*.js` | `admin` |

`docs/SCREEN-MAP.md` maps each page to the SVG designs it covers.

---

## 7. Shared building blocks

Use these. Do not rebuild them.

### `mountSidebar(active, options)`: `js/components/sidebar.js`

Draws the workspace sidebar into `<aside id="sidebar">`.

- `active`: the key of the highlighted item: `dashboard`, `nutrition`, `workout`, `schedule`, `supplements`, `community`, `view-profile`, `profile` (Profile settings). Admin pages use `overview`, `users`, `exercises`, `nutrition-info`, `supplements`, `reports`.
- `options`: `{user, admin, locked, setup, base, lockPlan, assessmentHref}`.
- **Collapsed rail:** on desktop (wider than 900 px) the sidebar starts as a 72 px icon rail with a toggle button (`aria-expanded`). The choice is saved in `localStorage` (`kratos_sidebar`). The rail hides labels but keeps each name in `title` and `aria-label`.
- **Phone (700 px and below):** the sidebar is a top bar with a menu button. The menu starts closed, opens as a vertical list, and Escape closes it. It is not saved.
- 701 to 900 px: a scrollable top row (no toggle).
- The **logo links home**: the dashboard for users, the admin overview for admins. In locked setup mode it is not a link.
- The bottom group has **View profile** (`profile.html`), **Profile settings** and **Log out**.
- Admin: shows the ADMIN pill and a live open-report count badge. After you change report counts call `refreshReportBadge()` (exported from the same file).

### `openDialog({trigger})`: `js/components/dialog.js`

An accessible pop-up (focus trap, Esc, click-outside).

- `trigger`: an element, or any object with a `focus()` method. The window calls `trigger.focus()` when it closes.
- Returns `{set(html, {focus}), lock(bool), close(), el, closed}`.
- The heading must have the id `dlg-title`. Elements with `data-close` close the window.
- Add a class to `dlg.el` for page-specific sizing (for example `dlg--adm`, `ap-dlg`).
- When a list is redrawn behind a dialog, pass a `trigger` object whose `focus()` finds the new button, so focus never lands on a removed element.

### `toast(message, ms, {label, onClick})`: `js/components/toast.js`

Adds the "✓" itself. Plain text only.

### Avatars: `js/core/avatar.js` and `css/components/avatar.css`

- `avatarHtml({name, src, className, max})` returns a round picture, or the initials when there is no picture. `max: 1` gives a single initial.
- A picture that fails to load falls back to the initials by itself.
- Size and color come from the class you pass (`cm-ava`, `pf-ava`, `ap-ava`, `avatar`).

### Other helpers

- `initToggles(root, onChange)`: `js/components/toggle.js`.
- `openReportDialog`: `js/features/report-dialog.js`. `openPostDialog`: `post-dialog.js`. `openShortenDialog`: `shorten-workout.js`. `openPdfModal`: `js/components/pdf-modal.js`.
- Auth form helpers from `js/components/auth_form.js`: `isEmail`, `setError`, `clearError`, `clearOnInput`, `setBusy`.
- `esc`, `$` from `js/core/utils.js`. `getSession`, `setSession`, `clearSession`, `requireAuth`, `requireAdmin` from `js/core/auth.js`.

### `initStartWorkout()`: `js/features/start-workout.js`

Shows the "Starting workout..." screen for 600 ms before opening a workout session. Call it once on a page, then mark links:

```html
<a href="workout-session.html?day=pull" data-start-workout data-session-title="Pull Day">Start workout</a>
```

It is `role="status"`, respects reduced motion, ignores ctrl/cmd/middle clicks, and clears itself when the browser restores the page from its back/forward cache. It is currently used by the Workout plan page.

---

## 8. Feature guides

### Page transitions (`css/base/motion.css`)

Pure CSS, no JavaScript, no timers. Links stay normal links.

- `@view-transition { navigation: auto }` cross-fades the old and new page in 160 ms (`ease-out`) in Chrome, Edge and Safari 18.2+. Other browsers navigate normally. Chrome may skip a transition when it cannot capture in time; the page then opens as usual.
- The browser needs a short moment to take a snapshot of the old page. In testing this made the next page appear about 35 ms later (median 78 ms against 42 ms without it). There is no artificial delay.
- `<main>` plays `kaPageEnter` (opacity and a 6 px upward move, 180 ms). Sidebars are not `<main>`, so they never move.
- The sidebar is its own transition layer (`view-transition-name: ka-sidebar`): pages build their sidebar a moment after the first frame, so without this the icons would blink. The old sidebar stays still during the fade.
- Both are wrapped so that `prefers-reduced-motion: reduce` gets no fade and no entrance.
- The only timed navigation in the app is the "Starting workout..." screen (section 7).

### Authentication

- Auth pages share `css/layout/auth-layout.css` and `css/pages/auth.css`.
- Every auth page has a **"← Return to landing"** link at the top of the form column (in the flow, above the card, on screens up to 900 px).
- **Login and Sign up** have a **Continue with Google** button (divider, Google icon, busy state) wired through `loginWithGoogle()` in `auth.service.js`. On Sign up the Terms box must be ticked first. A new Google account goes to the fitness assessment; an existing one goes where its normal login goes.
- Spacing is compact on phones and short desktop windows (see the "Responsive rhythm" block at the end of `auth.css`).

### Profile and identity

- **Who is signed in:** the name and email come from the session (`getSession()`), overlaid by the saved account. `getProfile()` and `saveAccount()` never fall back to the demo user unless nobody is signed in.
- **`saveAccount({name, email})`** trims and lowercases, rejects blank names, bad emails and addresses another account already uses. For accounts made on Sign up or Google it updates the saved record, so the next login returns the new name and email. It also moves the profile details, follow lists and assessment draft from the old email to the new one. The demo accounts (Alex, admin) are fixed data: their edit lasts until they log in again. The page then updates the session, the Public profile card and the sidebar name.
- **Profile settings** (`profile-settings.html`) now only holds: a Public profile glance card with a **View public profile** link, Account details, Password, Fitness plan summary and retake, Email notifications, and Your data (export, delete).
- **Public profile data** (picture, banner, bio, training start) is edited in the **Edit profile** window on `profile.html`.

Public profile fields (stored per account in `localStorage`):

| Field | Meaning |
|---|---|
| `avatar` | Image URL or data URL; `null` shows initials. Uploads are cropped to a square and shrunk to 256 px. JPG, PNG, WebP, GIF, up to 5 MB. |
| `bio` | Up to 160 characters. |
| `since` (also called `trainingSince` in the new APIs) | `'YYYY-MM'`, the month they started working out. Shown as "Working out for 9 months · Started Mar 2026". |
| `coverBg` | Banner: a preset name (`crimson-glow`, `ember`, `night`, `steel-red`) or an image link. |

### Public profile page (`pages/app/profile.html`)

- Your own profile: `profile.html` or `?id=u1`. Another member: `?id=u2`.
- Shows banner, picture (initials fallback), name, bio, a "Working out for…" badge, and post, follower and following counts.
- **Followers / Following** open a window with a switcher and a Follow button per member.
- **Your profile** has **Edit profile** (banner presets or image link, picture, bio, start month) and **Account settings**.
- **Another member's profile** has a Follow / Following button; the follower count changes at once and reverts if saving fails.
- Below: all of that member's posts, with Like and Comments (the same ones as the Community feed). Save, Report, Edit and Delete stay on the Community page.
- Reuses the Community post styles (`community.css`) and a few `.pf-*` styles for the edit window. Its own styles start with `.ap-` in `css/pages/profile.css`.

### Community

- Post authors' **names and pictures are links** to `profile.html?id=<authorId>`; commenters' names too.
- Posts show the author's picture and "training for …" line.
- **No "Show more" button.** The next page loads by itself when the end of the list scrolls near the screen. When there are no more pages, a footer reads "You’re all caught up · No more posts to show". Empty states (a tab with zero posts) are unchanged. If loading more fails, an error card appears once and loading waits for "Try again".
- The person's own posts and comments always show their **current** name, picture and tenure, because the service reads the profile when it draws them (nothing is copied into posts).
- Follows are saved (`kratos_follow_graph:<email>`), so they survive a reload. The feed's Follow button and `toggleFollowUser` share the same list.
- Community and report timestamps are worded text ("2 hours ago"), not ISO dates.

### Dashboard

The top-right avatar badge is a link to Profile settings (`aria-label="Profile settings"`). It shows the saved profile picture, or the initials, with a soft ring on hover and focus. It refreshes after Back and when the photo changes in another tab.

### Admin

- Pages in `pages/admin/`, scripts in `js/pages/admin/`, styles in `css/pages/admin.css` (all classes start with `adm-`; tables need `data-label` on every `<td>` so they become cards under 700 px).
- All admin logic, validation and mock state live in `js/services/admin.service.js`. Pages only draw and wire.
- Admin mock data is under `MOCK.admin`. **Never use the trailing top-level `supplements`, `exercises`, `posts`, `users`, `reports` arrays in `mock-data.js`.**
- Reports are shared with the Community through `localStorage` (`kratos_admin_reports`): reporting a post adds a report; removing it on the admin page hides the post or comment in the Community (`getHiddenContent()`).
- An admin cannot change or delete their own account. New nutrition entries and supplements start as drafts; publishing needs complete text. Dismiss and Restore act at once; Remove asks first.

---

## 9. Browser storage

| Key | Holds | Used by |
|---|---|---|
| `kratos_session` | `{name, email, role}` of who is signed in | everything |
| `kratos_mock_accounts` | accounts made on Sign up / Google (name, email, password, role, assessment flag) | `auth.service`, `profile.service` |
| `kratos_profile_details:<email>` | public profile: avatar, bio, since, plus `coverBg` and an optional `name` override | `profile.service` |
| `kratos_follow_graph:<email>` | follower and following lists | `profile.service`, `community.service` |
| `kratos_sidebar` | `expanded` or `collapsed` (desktop sidebar) | `sidebar.js` |
| `kratos_assessment_draft:<email>` | unfinished assessment answers | `assessment.service` |
| `kratos_profile_assessment` | the saved assessment answers | `profile.service`, `assessment.service` |
| `kratos_workout_progress` | workout session progress | `session.service` |
| `kratos_admin_reports` | reports shared between Community and Admin | `admin.service` |

Everything else (posts, comments, likes, plans, admin edits) lives in memory and is lost on reload. **Community posts are not saved across reloads.**

---

## 10. Service reference

Short list of what each service exports. Read the doc comment above each function for the exact shape and error codes.

- **`auth.service`**: `login`, `loginWithGoogle`, `signup`, `requestPasswordReset`, `checkResetToken`, `resetPassword`, `ROUTES`.
- **`profile.service`**:
  - Settings: `getProfile`, `saveAccount`, `changePassword`, `saveNotification`, `requestExport`, `deleteAccount`, `getAssessmentAnswers`, `rebuildPlans`.
  - Public profile: `getPublicProfile`, `updateMyProfile({name, avatar, coverBg, bio, trainingSince})` (only passed fields change; `null` clears), `uploadAvatar`, `saveProfileDetails`.
  - Helpers: `tenureOf('2026-03')` gives `{label: 'Started Mar 2026', duration: '9 months'}`; `COVER_PRESETS`, `DEFAULT_COVER`, `coverCssOf`, `isCoverValid`, `BIO_MAX`, `AVATAR_TYPES`, `AVATAR_MAX_BYTES`; mock-only `currentPublicProfile`, `followListsOf`, `setFollowEdge`, `onProfileChange`.
- **`community.service`**: `getFeed({tab, cursor})`, `getMemberProfile(userId)`, `toggleFollowUser(targetUserId)`, `getMember`, `getPost`, `likePost`, `followAuthor`, `savePost`, `getSavedPosts`, `getStreak`, `addComment`, `uploadPhoto`, `createPost`, `updatePost`, `deletePost`, `reportPost`.
- **`session.service`**: `getWorkoutSession`, `saveProgress`, `completeWorkout`, `shareWorkout` (a stub: it does not create a community post yet).
- **`plan.service`**: `downloadPlanPdf`. **`admin.service`**: see section 8 (many list/get/add/update/delete/publish functions per area).
- Others: `assessment`, `dashboard`, `nutrition`, `schedule`, `supplement`, `workout`.

### Error codes you will meet

`VALIDATION` (with `.fields`), `NOT_FOUND`, `EMAIL_TAKEN`, `INVALID`, `WRONG_PASSWORD`, `WEAK_PASSWORD`, `CANNOT_FOLLOW_SELF`, `INVALID_TYPE`, `TOO_LARGE`, `UPLOAD_FAILED`, `STORAGE_FULL`, `GOOGLE_CANCELLED`, `REQUEST_FAILED`, and for admin: `CANNOT_CHANGE_SELF`, `ALREADY_RESOLVED`, `NOT_RESTORABLE`.

---

## 11. CSS conventions

- `main.css` imports all base, layout and component files; each page then adds its own file from `css/pages/`.
- Class prefixes: `adm-` admin, `cm-` community, `pf-` profile settings (and the edit window), `ap-` athlete (public) profile, `lp-` landing, `auth-`/`auth__` auth pages, `dlg` dialogs, `ava` avatars.
- The layout is `.app-shell` (sidebar column plus `<main class="main">`). The sidebar column is a CSS variable (`--side-w`): 240 px expanded, 72 px as a rail.
- Check every change at **1440 px and 390 px**: no sideways scroll, no console errors.
- Respect `prefers-reduced-motion`: every stylesheet that animates or transitions also has a `prefers-reduced-motion` rule. Keep doing that for new motion.

---

## 12. Testing and checks

There is no automated test suite. Before handing work over:

1. `node --check` every JS file you changed (copy to `.mjs` first).
2. Run the import checker from the `Frontend` folder:
   ```
   node tools/check-imports.mjs js
   ```
   It lists every named import that points at an export that does not exist (the cause of "does not provide an export named …" in the browser console).
3. Open the changed pages at 1440 px and 390 px. No horizontal scroll, no red console errors.
4. Walk the flow on both a demo account and a freshly signed-up account.

A script pattern that works for browser tests: run `python3 -m http.server` and Playwright in the same shell command.

---

## 13. Backend hand-off

Each service function documents the endpoint it expects in a `// TODO: backend` comment. Highlights of what the new public-profile and community work expects:

| Area | Expected endpoint |
|---|---|
| Google sign-in | `POST /auth/google {credential}` (verify the token on the server; the server decides the role) |
| Account | `PATCH /me {name, email}` (confirm a changed email by link) |
| Public profile | `PATCH /me/profile {name, avatar, coverBg, bio, trainingSince}`; `GET /me/public-profile` |
| Profile photo | `POST /me/avatar` (multipart): check the real file type, resize, strip EXIF |
| Member profile | `GET /community/authors/:authorId/profile?include=followers,following,posts` |
| Follow | `POST /community/authors/:authorId/follow/toggle`, or prefer idempotent `PUT` / `DELETE …/follow` |
| Feed | cursor paging; the page loads the next page automatically as the end of the list scrolls into view |
| Counts | follower and following counts should come from `COUNT` queries, never stored numbers |

Rules for the backend:

- Show the **current** picture, name, bio and tenure on posts and comments by reading the profile, not by copying it into each post.
- Moderate bios like posts. Allow only image links from your own storage for `coverBg`.
- Supplement, nutrition and exercise text is reviewed content, never free AI output. Wording written for the mock still needs a human review before launch.
- Admin supplement goal keys are `lean-bulk`, `cutting`, `conditioning`, `maintenance` (the backend must map them).

---

## 14. Decisions to remember

- Project color tokens are used (`--red` is `#B62A2D`), not `#dc2626` / `#b91c1c`.
- Session lengths everywhere: 20 / 35 / 45 / 60 min, default 60. "Short on time?" is one shared flow with 20 / 30 / 45 min.
- Wednesday's session is 6:00 PM. Maximum 6 training days per week.
- The goal "Lean bulking" (`lean-bulk`) exists in the profile but not in the setup assessment.
- Workout early finish is immediate (`CONFIRM_EARLY_FINISH = false` in `workout-session.js`).
- Legal pages are draft text with placeholders (operator name, governing law, retention) marked `TODO`.
- The Starting workout screen uses three dots ("Starting workout...") as specified.

---

## 15. Known loose ends

Nothing here blocks the app.

**Bugs and gaps**

- `index.html` (line about the `lp-hero__shade` image) points to `assets/images/landing%20page.png`, but the file is `assets/images/landingpage.png`. This 404s on every landing page load. Fix: change the path to `landingpage.png`, or remove that image if it is the same picture as the one above it.
- Landing page: the zoom-proof gradient fix.
- **Community posts are not persisted** across reloads (only reports, follows and profile details are).
- `shareWorkout` in `session.service.js` returns `{ok: true}` and does not create a community post. The streak "Share to feed" flow should use the same `createPost` endpoint.
- **Password change for accounts made on Sign up:** `changePassword` compares against the demo user's password, so a signed-up account cannot change its password in the mock.
- The mock Google sign-in always uses `jordan.lee@gmail.com`; changing that account's email makes the next Google sign-in create a fresh account.
- Rebuilding plans on the profile page does not change the Workout schedule page in mock mode.
- Admin edits (users, exercises, entries, supplements) are lost on reload; only reports persist. There is no Delete button on admin exercises, entries or supplements (the service functions exist). Switching supplement rows discards unsaved edits without asking.
- `MOCK.admin.supplements` and `MOCK.supplementGuide` are separate copies.
- Cross-document page transitions are skipped by Chrome now and then; navigation still works.

**Cleanup**

- Unused: `js/components/modal.js`, `js/components/tabs.js`, the `.short-options` CSS.
- Leftover files safe to delete: `js/pages/admin-overview.js`, `admin-users.js`, `admin-exercises.js`, `admin-nutrition-info.js`, `admin-supplements.js`, `admin-reported-posts.js`, and `pages/admin/nutrition-info.html` (the real page is `nutrition.html`).
- `docs/SCREEN-MAP.md` still lists `pages/admin/nutrition-info.html`; it should say `nutrition.html`, and it has no row yet for `pages/app/profile.html`.
- Empty placeholder files kept for later: `js/features/edit-availability.js`, `pdf-export.js`, `regenerate-plan.js`, `post-composer.js`, `js/components/tabs.js`.
- The comments in `community.service.js` still mention "Show more posts" (the button is gone).

---

## 16. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| A page is blank, only a dark sidebar column or only the header shows | A script failed to load. Open the browser console (F12). "does not provide an export named X" means a service file is missing that function or is cut off: run `node tools/check-imports.mjs js`. "Unexpected end of input" means a cut-off file: `node --check` it. |
| `Uncaught SyntaxError … does not provide an export named 'reportPost'` | `js/services/community.service.js` is incomplete. `reportPost` is its last function; restore the full file. |
| Page works from Live Server but not by double-clicking | You opened it with `file://`. Use Live Server (`http://`). |
| Changes do not show | Hard refresh (Ctrl+Shift+R). ES modules and CSS are cached by the browser. |
| "Sidebar looks wrong after changing a file" | Make sure `css/layout/app-shell.css`, `js/components/sidebar.js` and `css/pages/admin.css` were all updated together. |
| Logged out unexpectedly while testing | `kratos_session` was cleared. Log in again, or set the test session shown in section 3. |
| A 404 for `landing%20page.png` | The loose end in section 15. |

---

*Last updated: 7 Dec 2026.*