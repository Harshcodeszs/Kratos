# Screen map

How the 53 SVG designs (in `design/svg/`) map to real pages. Items marked modal, state, tab, view or toast live **inside** the page, not as separate files.

| Page | SVG screens it covers |
|---|---|
| `pages/auth/login.html` | 0.2-login, 0.2e-login-error |
| `pages/auth/signup.html` | 0.2-registration |
| `pages/auth/forgot-password.html` | 0.2c-forgot-password, 0.2d-check-inbox (state) |
| `pages/onboarding/assessment.html` | (your Figma 03.xx screens) |
| `pages/app/dashboard.html` | 0.4-dashboard, 0.4b-dashboard-empty (state) |
| `pages/app/nutrition-plan.html` | 05-nutrition-plan, 06e-download-pdf (modal), 06f-pdf-preparing (state) |
| `pages/app/workout-plan.html` | 06-workout-plan, 06j push (tab), 06k legs (tab), 06b-shorten-time (modal), 06m-adjusting (state), 06c-shortened-workout (view), 06g-regenerate-confirm (modal), 06h-regenerating (state), 06i-plan-regenerated (toast), 06e/06f PDF (modal) |
| `pages/app/workout-session.html` | 06d-start-workout, 06o-exit-confirm (modal), 06n-workout-complete (state) |
| `pages/app/workout-schedule.html` | 07-workout-schedule, 07b-edit-availability (modal), 07d-schedule-updated (state), 07c-schedule-shortened (state), 07e-mark-done (modal) |
| `pages/app/supplement-guide.html` | 08-supplement-guide |
| `pages/app/supplement-detail.html` | 08b-supplement-detail |
| `pages/app/community.html` | 09-community, 09c-my-posts (tab), 09e-comments (view), 09b-new-post (modal), 09d-delete-post (modal), 09f-report-post (modal), 09g-report-sent (toast) |
| `pages/app/profile-settings.html` | 10-profile-settings, 10d-export-data (modal), 10e-delete-account (modal) |
| `pages/app/update-assessment.html` | 10b-update-assessment, 10c-rebuild-confirm (modal) |
| `pages/admin/overview.html` | 11-admin-overview |
| `pages/admin/users.html` | 11b-admin-users, 11h-manage-user (modal) |
| `pages/admin/exercises.html` | 11e-admin-exercises, 11g-add-exercise (modal) |
| `pages/admin/nutrition.html` (inactive: admin nutrition-content management is out of scope) | 11f-admin-nutrition-info, 11l-edit-nutrition-entry (modal) |
| `pages/admin/supplements.html` | 11d-admin-supplements, 11k-add-supplement (state) |
| `pages/admin/reported-posts.html` | 11c-admin-reported-posts, 11i-remove-post-confirm (modal), 11j-reports-resolved (tab) |
