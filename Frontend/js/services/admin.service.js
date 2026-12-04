// admin data layer. Pages call these functions; swap mock for real API here.
// Sections: overview · users · exercises · nutrition entries · supplements · reported posts and reports.
// Every function has an `if (USE_MOCK)` branch and an `api(...)` branch. The `// TODO: backend` next to each api(...) call gives the JSON shape.
//
// Mock state:
//  - users, exercises, nutrition entries and supplements live in memory for one page visit (like the other services).
//  - reports are the exception. They are shared with the Community page (a person reports a post there, an admin reviews it here),
//    so they live in localStorage under `kratos_admin_reports`. localStorage.clear() resets them to MOCK.admin.reportedPosts / MOCK.admin.reports.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';
import {getSession} from '../core/auth.js';

// TODO: backend: every /admin/* endpoint must check the admin role on the server (403 for everyone else). requireAdmin() in the page is only a convenience.

// ---------------------------------------------------------------- shared constants (the pages build their selects, tabs and pills from these)

/** Why a post or comment was reported. `label` = short ("Reported for: Spam"), `long` = detail view ("Reason: Spam or ads"), `rule` = the community rule shown under it. */
export const REPORT_REASONS = {
  spam: {label: 'Spam', long: 'Spam or ads', rule: 'No spam, ads or selling inside the community.'},
  unsafe: {label: 'Unsafe advice', long: 'Unsafe advice', rule: 'No unsafe advice, such as extreme doses or crash diets.'},
  harassment: {label: 'Harassment', long: 'Harassment or shaming', rule: 'Be kind. No insults, shaming or harassment.'},
  other: {label: 'Other', long: 'Something else', rule: 'Follow the community guidelines.'},
};
/** What happened to a resolved report. */
export const REPORT_DECISIONS = {removed: 'Removed', dismissed: 'Dismissed', restored: 'Restored'};

export const USER_ROLES = [['user', 'User'], ['admin', 'Admin']];
export const USER_STATUSES = [['active', 'Active'], ['suspended', 'Suspended']];

/** Options for the Add / Edit exercise dialog (11g). */
export const EXERCISE_OPTIONS = {
  muscle: ['Chest', 'Back', 'Shoulders', 'Rear shoulders', 'Biceps', 'Triceps', 'Quads, glutes', 'Hamstrings, back', 'Glutes', 'Chest, triceps', 'Core', 'Calves', 'Full body'],
  equipment: ['Bodyweight', 'Dumbbells', 'Mat', 'Resistance bands', 'Bench', 'Barbell', 'Machine'],
  level: ['Beginner', 'Intermediate', 'Advanced'],
  status: [['active', 'Active'], ['draft', 'Draft']],
};
/** Statuses for nutrition entries and supplements. */
export const CONTENT_STATUSES = [['published', 'Published'], ['draft', 'Draft']];
/** Goals a supplement applies to (11k). Choosing all four is shown as "All goals". */
export const SUPPLEMENT_GOALS = [['lean-bulk', 'Lean bulking'], ['cutting', 'Cutting'], ['conditioning', 'Conditioning'], ['maintenance', 'Maintenance']];

const PAGE_SIZE = {users: 9, exercises: 8};

// ---------------------------------------------------------------- small helpers

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => structuredClone(x);
/** An Error with a `code` (and `fields` for form errors: {fieldName: 'message'}). Same idea as auth.service.js. */
const fail = (code, message, fields) => Object.assign(new Error(message), {code, ...(fields ? {fields} : {})});
const qs = (params) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== 'all')).toString();
  return q ? `?${q}` : '';
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parts = (iso) => String(iso).split('-').map(Number); // 'YYYY-MM-DD' -> [y, m, d] (no time zones involved)
/** '2026-11-12' -> '12 Nov' */
export const fmtShort = (iso) => (iso ? `${String(parts(iso)[2]).padStart(2, '0')} ${MONTHS[parts(iso)[1] - 1]}` : '');
/** '2026-11-12' -> '12 Nov 2026' */
export const fmtLong = (iso) => (iso ? `${fmtShort(iso)} ${parts(iso)[0]}` : '');
const dayNumber = (iso) => { const [y, m, d] = parts(iso); return Date.UTC(y, m - 1, d) / 86400000; };
const today = () => MOCK.admin.meta.today;
/** 'Today' | 'Yesterday' | '2 days ago' (up to a week), otherwise '10 Nov'. Relative to the mock "today" (17 Nov 2026). */
const relative = (iso) => {
  const n = dayNumber(today()) - dayNumber(iso);
  return n === 0 ? 'Today' : n === 1 ? 'Yesterday' : n > 1 && n < 7 ? `${n} days ago` : fmtShort(iso);
};

/** One page of a list. page is 1-based and clamped. */
function paginate(list, page, size) {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const p = Math.min(Math.max(1, Number(page) || 1), pages);
  const start = (p - 1) * size;
  const items = list.slice(start, start + size);
  return {items, total: list.length, page: p, pages, pageSize: size, from: items.length ? start + 1 : 0, to: start + items.length};
}
const matches = (text, search) => !search.trim() || text.toLowerCase().includes(search.trim().toLowerCase());

// Mock "server copy" of the lists that only one page needs. Reports are separate (below) because Community shares them.
let db = null;
const server = () => (db ??= clone({users: MOCK.admin.users, exercises: MOCK.admin.exercises, nutritionEntries: MOCK.admin.nutritionEntries, supplements: MOCK.admin.supplements}));
let nextId = 100;
const newId = (prefix) => `${prefix}${++nextId}`;
const offsets = () => MOCK.admin.meta.offsets;
const selfEmail = () => (getSession()?.email || 'admin@example.com').toLowerCase();
const adminName = () => getSession()?.name || 'Gym Bai Admin';
const findIn = (list, id) => {
  const x = list.find((i) => i.id === id);
  if (!x) throw fail('NOT_FOUND', 'That item no longer exists.');
  return x;
};

// ================================================================ OVERVIEW (11)

/**
 * Everything the overview screen shows. Resolves
 * {stats: {users: {total, thisWeek}, openReports, exercises: {total}, supplements: {published, drafts}},
 *  recentReports: [{id, author, when, reason, reasonLabel, text}]   the newest 3 OPEN reports,
 *  newSignups: [{id, name, email, joined, whenLabel}]               the newest 5 accounts ("Today", "Yesterday", "2 days ago")}
 */
export async function getAdminOverview() {
  if (USE_MOCK) {
    await wait(250);
    const s = server();
    const {reports, reportedPosts} = loadStore();
    const open = reports.filter((r) => r.status === 'open');
    return clone({
      stats: {
        users: {total: s.users.length + offsets().users, thisWeek: MOCK.admin.meta.newUsersThisWeek},
        openReports: open.length,
        exercises: {total: s.exercises.length + offsets().exercises},
        supplements: {
          published: s.supplements.filter((x) => x.status === 'published').length + offsets().supplementsPublished,
          drafts: s.supplements.filter((x) => x.status === 'draft').length + offsets().supplementsDrafts,
        },
      },
      recentReports: open.slice(0, 3).map((r) => {
        const row = reportRow(r, reportedPosts);
        return {id: row.id, author: row.author, when: row.postWhen, reason: row.reason, reasonLabel: row.reasonLabel, text: row.text};
      }),
      newSignups: [...s.users].sort((a, b) => b.joined.localeCompare(a.joined)).slice(0, 5)
        .map((u) => ({id: u.id, name: u.name, email: u.email, joined: u.joined, whenLabel: relative(u.joined)})),
    });
  }
  // TODO: backend: GET /admin/overview -> {stats, recentReports, newSignups} (shape above). Counts come from the database, not from the lists.
  return api('/admin/overview');
}

// ================================================================ USERS (11b, 11h)

const userView = (u) => ({...u, joinedLabel: fmtLong(u.joined)});

/**
 * One page of accounts. status: 'all' | 'active' | 'suspended'. `search` matches name or email. `page` is 1-based.
 * Resolves {items: [{id, name, email, role: 'user'|'admin', joined: 'YYYY-MM-DD', joinedLabel: '17 Nov 2026', lastActive, posts, status}],
 *           total, page, pages, pageSize, from, to, libraryTotal}
 * `total` counts the rows that match; `libraryTotal` is the real number of accounts (only when no search or filter is set, else null), for "Showing 1–9 of 1,284 users".
 */
export async function listUsers({search = '', status = 'all', page = 1} = {}) {
  if (USE_MOCK) {
    await wait(250);
    const all = server().users;
    const list = all.filter((u) => (status === 'all' || u.status === status) && matches(`${u.name} ${u.email}`, search));
    const res = paginate(list.map(userView), page, PAGE_SIZE.users);
    return clone({...res, libraryTotal: !search.trim() && status === 'all' ? all.length + offsets().users : null});
  }
  // TODO: backend: GET /admin/users?search=&status=&page= -> {items, total, page, pages, pageSize, from, to, libraryTotal}. Search by name or email.
  return api(`/admin/users${qs({search, status, page})}`);
}

/** One account for the Manage user dialog. Resolves {user} (same shape as a listUsers row). */
export async function getUser({id}) {
  if (USE_MOCK) { await wait(150); return clone({user: userView(findIn(server().users, id))}); }
  // TODO: backend: GET /admin/users/:id -> {user}. 404 when the account is gone.
  return api(`/admin/users/${id}`);
}

/**
 * Change a role or suspend / reactivate an account. Send only what changes: {id, role?: 'user'|'admin', status?: 'active'|'suspended'}. Resolves {user}.
 * Rejects with .code 'CANNOT_CHANGE_SELF' when an admin tries to change their own role or status, 'VALIDATION' for a bad value, 'NOT_FOUND'.
 */
export async function updateUser({id, role, status}) {
  if (USE_MOCK) {
    await wait(350);
    const u = findIn(server().users, id);
    if (u.email.toLowerCase() === selfEmail()) throw fail('CANNOT_CHANGE_SELF', 'You can’t change your own account here.');
    if (role !== undefined && !USER_ROLES.some(([v]) => v === role)) throw fail('VALIDATION', 'Choose a valid role.', {role: 'Choose a valid role.'});
    if (status !== undefined && !USER_STATUSES.some(([v]) => v === status)) throw fail('VALIDATION', 'Choose a valid status.', {status: 'Choose a valid status.'});
    if (role !== undefined) u.role = role;
    if (status !== undefined) u.status = status;
    return clone({user: userView(u)});
  }
  // TODO: backend: PATCH /admin/users/:id {role?, status?} -> {user}. Suspending ends every session for that account at once and blocks login (403 on login).
  // An admin cannot change their own role or status (403 code 'CANNOT_CHANGE_SELF'). Write each change to an audit log (who, what, when).
  return api(`/admin/users/${id}`, {method: 'PATCH', body: JSON.stringify({role, status})});
}

/** Email the person a password-reset link ("Send password reset"). Resolves {ok: true}. The admin never sees the link or a password. */
export async function sendUserPasswordReset({id}) {
  if (USE_MOCK) { await wait(500); findIn(server().users, id); return {ok: true}; }
  // TODO: backend: POST /admin/users/:id/password-reset -> {ok: true}. Reuse the /auth/forgot-password email (link expires after 30 minutes).
  return api(`/admin/users/${id}/password-reset`, {method: 'POST'});
}

/** Delete an account for good ("Delete account", after a confirm step in the page). Resolves {ok: true}. Rejects with 'CANNOT_CHANGE_SELF' for your own account. */
export async function deleteUser({id}) {
  if (USE_MOCK) {
    await wait(400);
    const s = server();
    const u = findIn(s.users, id);
    if (u.email.toLowerCase() === selfEmail()) throw fail('CANNOT_CHANGE_SELF', 'You can’t delete your own account here.');
    s.users = s.users.filter((x) => x.id !== id);
    return {ok: true};
  }
  // TODO: backend: DELETE /admin/users/:id -> {ok: true}. Decide what happens to their posts, comments and plans (delete or anonymise) and say so on the Privacy page.
  return api(`/admin/users/${id}`, {method: 'DELETE'});
}

// ================================================================ EXERCISES (11e, 11g)

const exerciseView = (e) => ({...e, updatedLabel: fmtShort(e.updated)});

function checkExercise(d, list, ignoreId = null) {
  const f = {};
  const name = (d.name ?? '').trim();
  if (!name) f.name = 'Enter an exercise name.';
  else if (name.length > 80) f.name = 'Keep the name under 80 characters.';
  else if (list.some((e) => e.id !== ignoreId && e.name.toLowerCase() === name.toLowerCase())) f.name = 'An exercise with this name already exists.';
  if (!d.muscle) f.muscle = 'Choose a muscle group.';
  if (!d.equipment) f.equipment = 'Choose the equipment.';
  if (!EXERCISE_OPTIONS.level.includes(d.level)) f.level = 'Choose a level.';
  if (!EXERCISE_OPTIONS.status.some(([v]) => v === d.status)) f.status = 'Choose a status.';
  const text = (d.instructions ?? '').trim();
  if (text.length > 400) f.instructions = 'Keep the instructions under 400 characters.';
  else if (!text && d.status === 'active') f.instructions = 'Add short instructions before making it active.';
  return f;
}
const cleanExercise = (d) => ({name: d.name.trim(), muscle: d.muscle, equipment: d.equipment, level: d.level, status: d.status, instructions: (d.instructions ?? '').trim()});

/**
 * One page of the exercise library. status: 'all' | 'active' | 'draft'. `search` matches name, muscle group or equipment.
 * Resolves {items: [{id, name, muscle, equipment, level, status: 'active'|'draft', instructions, updated, updatedLabel}], total, page, pages, pageSize, from, to, libraryTotal}
 * (libraryTotal as in listUsers: the real count when nothing is filtered).
 */
export async function listExercises({search = '', status = 'all', page = 1} = {}) {
  if (USE_MOCK) {
    await wait(250);
    const all = server().exercises;
    const list = all.filter((e) => (status === 'all' || e.status === status) && matches(`${e.name} ${e.muscle} ${e.equipment}`, search));
    const res = paginate(list.map(exerciseView), page, PAGE_SIZE.exercises);
    return clone({...res, libraryTotal: !search.trim() && status === 'all' ? all.length + offsets().exercises : null});
  }
  // TODO: backend: GET /admin/exercises?search=&status=&page= -> {items, total, page, pages, pageSize, from, to, libraryTotal}.
  return api(`/admin/exercises${qs({search, status, page})}`);
}

/** One exercise. Resolves {exercise}. */
export async function getExercise({id}) {
  if (USE_MOCK) { await wait(150); return clone({exercise: exerciseView(findIn(server().exercises, id))}); }
  // TODO: backend: GET /admin/exercises/:id -> {exercise}.
  return api(`/admin/exercises/${id}`);
}

/**
 * Add an exercise. {name, muscle, equipment, level, status: 'active'|'draft', instructions}. Resolves {exercise}.
 * Rejects with .code 'VALIDATION' and .fields {name?, muscle?, equipment?, level?, status?, instructions?} (one message per field).
 */
export async function addExercise(data) {
  if (USE_MOCK) {
    await wait(400);
    const s = server();
    const fields = checkExercise(data, s.exercises);
    if (Object.keys(fields).length) throw fail('VALIDATION', 'Check the highlighted fields.', fields);
    const exercise = {id: newId('ex'), ...cleanExercise(data), updated: today()};
    s.exercises.unshift(exercise);
    return clone({exercise: exerciseView(exercise)});
  }
  // TODO: backend: POST /admin/exercises {name, muscle, equipment, level, status, instructions} -> {exercise}. 422 with {code: 'VALIDATION', fields: {name: 'message'}} for bad input; name must be unique.
  // Only ACTIVE exercises may be used by the AI planner. The planner checks every routine against this library before it is saved.
  return api('/admin/exercises', {method: 'POST', body: JSON.stringify(data)});
}

/** Edit an exercise. Same fields and errors as addExercise, plus `id`. Resolves {exercise}. */
export async function updateExercise({id, ...data}) {
  if (USE_MOCK) {
    await wait(400);
    const s = server();
    const e = findIn(s.exercises, id);
    const next = {...e, ...data};
    const fields = checkExercise(next, s.exercises, id);
    if (Object.keys(fields).length) throw fail('VALIDATION', 'Check the highlighted fields.', fields);
    Object.assign(e, cleanExercise(next), {updated: today()});
    return clone({exercise: exerciseView(e)});
  }
  // TODO: backend: PATCH /admin/exercises/:id {name?, muscle?, equipment?, level?, status?, instructions?} -> {exercise}. Same validation as POST.
  // Making an exercise a draft must not break plans that already use it: keep it in saved plans, hide it from new ones.
  return api(`/admin/exercises/${id}`, {method: 'PATCH', body: JSON.stringify(data)});
}

/** Delete an exercise. Resolves {ok: true}. */
export async function deleteExercise({id}) {
  if (USE_MOCK) {
    await wait(300);
    const s = server();
    findIn(s.exercises, id);
    s.exercises = s.exercises.filter((x) => x.id !== id);
    return {ok: true};
  }
  // TODO: backend: DELETE /admin/exercises/:id -> {ok: true}. Prefer archiving when the exercise is used in saved workout plans.
  return api(`/admin/exercises/${id}`, {method: 'DELETE'});
}

// ================================================================ NUTRITION INFO ENTRIES (11f, 11l)
// Plain-language text for the explanations on the Nutrition plan page. Calorie and macro NUMBERS are never edited here (fixed formulas).
// Keep this reviewed text, not free AI output.

const entryView = (e) => ({...e, updatedLabel: fmtShort(e.updated)});

function checkEntry(d, list, ignoreId = null) {
  const f = {};
  const title = (d.title ?? '').trim();
  if (!title) f.title = 'Enter a title.';
  else if (title.length > 80) f.title = 'Keep the title under 80 characters.';
  else if (list.some((e) => e.id !== ignoreId && e.title.toLowerCase() === title.toLowerCase())) f.title = 'An entry with this title already exists.';
  const summary = (d.summary ?? '').trim();
  if (!summary) f.summary = 'Add a short summary.';
  else if (summary.length > 140) f.summary = 'Keep the summary under 140 characters.';
  const text = (d.text ?? '').trim();
  if (text.length > 1500) f.text = 'Keep the text under 1,500 characters.';
  else if (!text && d.status === 'published') f.text = 'Add the text users will see before publishing.';
  if (!CONTENT_STATUSES.some(([v]) => v === d.status)) f.status = 'Choose a status.';
  return f;
}
const cleanEntry = (d) => ({title: d.title.trim(), summary: d.summary.trim(), text: (d.text ?? '').trim(), status: d.status});

/**
 * The nutrition info table. status: 'all' | 'published' | 'draft'. Resolves
 * {items: [{id, title, summary, text, status: 'published'|'draft', updated, updatedLabel}], total}
 */
export async function listNutritionEntries({search = '', status = 'all'} = {}) {
  if (USE_MOCK) {
    await wait(250);
    const list = server().nutritionEntries.filter((e) => (status === 'all' || e.status === status) && matches(`${e.title} ${e.summary}`, search));
    return clone({items: list.map(entryView), total: list.length});
  }
  // TODO: backend: GET /admin/nutrition-entries?search=&status= -> {items, total}. Few entries, so no paging yet.
  return api(`/admin/nutrition-entries${qs({search, status})}`);
}

/** One entry for the Edit entry dialog. Resolves {entry}. */
export async function getNutritionEntry({id}) {
  if (USE_MOCK) { await wait(150); return clone({entry: entryView(findIn(server().nutritionEntries, id))}); }
  // TODO: backend: GET /admin/nutrition-entries/:id -> {entry}.
  return api(`/admin/nutrition-entries/${id}`);
}

/** Add an entry: {title, summary, text, status}. Resolves {entry}. Rejects with 'VALIDATION' and .fields {title?, summary?, text?, status?}. */
export async function addNutritionEntry(data) {
  if (USE_MOCK) {
    await wait(400);
    const s = server();
    const fields = checkEntry(data, s.nutritionEntries);
    if (Object.keys(fields).length) throw fail('VALIDATION', 'Check the highlighted fields.', fields);
    const entry = {id: newId('n'), ...cleanEntry(data), updated: today()};
    s.nutritionEntries.unshift(entry);
    return clone({entry: entryView(entry)});
  }
  // TODO: backend: POST /admin/nutrition-entries {title, summary, text, status} -> {entry}. 422 {code: 'VALIDATION', fields} for bad input.
  // Published text is shown on the Nutrition plan page. Do not let the AI write or change it on its own.
  return api('/admin/nutrition-entries', {method: 'POST', body: JSON.stringify(data)});
}

/** Edit an entry ("Save entry"). Same fields and errors as addNutritionEntry, plus `id`. Resolves {entry}. */
export async function updateNutritionEntry({id, ...data}) {
  if (USE_MOCK) {
    await wait(400);
    const s = server();
    const e = findIn(s.nutritionEntries, id);
    const next = {...e, ...data};
    const fields = checkEntry(next, s.nutritionEntries, id);
    if (Object.keys(fields).length) throw fail('VALIDATION', 'Check the highlighted fields.', fields);
    Object.assign(e, cleanEntry(next), {updated: today()});
    return clone({entry: entryView(e)});
  }
  // TODO: backend: PATCH /admin/nutrition-entries/:id {title?, summary?, text?, status?} -> {entry}.
  return api(`/admin/nutrition-entries/${id}`, {method: 'PATCH', body: JSON.stringify(data)});
}

/** Delete an entry. Resolves {ok: true}. */
export async function deleteNutritionEntry({id}) {
  if (USE_MOCK) {
    await wait(300);
    const s = server();
    findIn(s.nutritionEntries, id);
    s.nutritionEntries = s.nutritionEntries.filter((x) => x.id !== id);
    return {ok: true};
  }
  // TODO: backend: DELETE /admin/nutrition-entries/:id -> {ok: true}.
  return api(`/admin/nutrition-entries/${id}`, {method: 'DELETE'});
}

// ================================================================ SUPPLEMENTS (11d, 11k)
// The content people see in the Supplement guide. Keep it reviewed and cautious (general information, not medical advice).

const goalsLabel = (goals) => (goals.length === SUPPLEMENT_GOALS.length ? 'All goals' : SUPPLEMENT_GOALS.filter(([k]) => goals.includes(k)).map(([, l]) => l).join(', '));
const supplementView = (x) => ({...x, goalsLabel: goalsLabel(x.goals), updatedLabel: fmtShort(x.updated)});

function checkSupplement(d, list, ignoreId = null) {
  const f = {};
  const name = (d.name ?? '').trim();
  if (!name) f.name = 'Enter a name.';
  else if (name.length > 80) f.name = 'Keep the name under 80 characters.';
  else if (list.some((x) => x.id !== ignoreId && x.name.toLowerCase() === name.toLowerCase())) f.name = 'A supplement with this name already exists.';
  const goals = d.goals ?? [];
  if (!Array.isArray(goals) || goals.some((g) => !SUPPLEMENT_GOALS.some(([k]) => k === g))) f.goals = 'Choose from the listed goals.';
  for (const [key, what, max] of [['benefits', 'what it may help with', 400], ['commonUse', 'how it is usually taken', 300], ['safety', 'who should be careful', 400]]) {
    if ((d[key] ?? '').trim().length > max) f[key] = `Keep this under ${max} characters.`;
    else if (d.status === 'published' && !(d[key] ?? '').trim()) f[key] = `Add ${what} before publishing.`;
  }
  // A published guide must be complete (including who should be careful) and apply to at least one goal. A draft only needs a name.
  if (d.status === 'published' && !f.goals && !goals.length) f.goals = 'Choose at least one goal before publishing.';
  if (!CONTENT_STATUSES.some(([v]) => v === d.status)) f.status = 'Choose a status.';
  return f;
}
const cleanSupplement = (d) => ({
  name: d.name.trim(),
  goals: SUPPLEMENT_GOALS.map(([k]) => k).filter((k) => (d.goals ?? []).includes(k)), // keeps the list order and drops duplicates
  status: d.status, benefits: (d.benefits ?? '').trim(), commonUse: (d.commonUse ?? '').trim(), safety: (d.safety ?? '').trim(),
});

/**
 * The supplements table. status: 'all' | 'published' | 'draft'. Resolves
 * {items: [{id, name, goals: ['lean-bulk', ...], goalsLabel: 'Lean bulking, Maintenance' | 'All goals', status, updated, updatedLabel, benefits, commonUse, safety}], total, counts: {published, draft}}
 * `counts` are the real numbers in the library (they match the overview).
 */
export async function listSupplements({search = '', status = 'all'} = {}) {
  if (USE_MOCK) {
    await wait(250);
    const all = server().supplements;
    const list = all.filter((x) => (status === 'all' || x.status === status) && matches(x.name, search));
    return clone({
      items: list.map(supplementView), total: list.length,
      counts: {published: all.filter((x) => x.status === 'published').length + offsets().supplementsPublished, draft: all.filter((x) => x.status === 'draft').length + offsets().supplementsDrafts},
    });
  }
  // TODO: backend: GET /admin/supplements?search=&status= -> {items, total, counts}.
  return api(`/admin/supplements${qs({search, status})}`);
}

/** One supplement for the Edit supplement form. Resolves {supplement}. */
export async function getAdminSupplement({id}) {
  if (USE_MOCK) { await wait(150); return clone({supplement: supplementView(findIn(server().supplements, id))}); }
  // TODO: backend: GET /admin/supplements/:id -> {supplement}.
  return api(`/admin/supplements/${id}`);
}

/**
 * Add a supplement: {name, goals: [...keys], benefits, commonUse, safety, status: 'draft'|'published'} ("Save draft" = draft, "Publish" = published). Resolves {supplement}.
 * Rejects with 'VALIDATION' and .fields {name?, goals?, benefits?, commonUse?, safety?, status?}. A draft only needs a name; publishing needs every field.
 */
export async function addSupplement(data) {
  if (USE_MOCK) {
    await wait(450);
    const s = server();
    const fields = checkSupplement(data, s.supplements);
    if (Object.keys(fields).length) throw fail('VALIDATION', 'Check the highlighted fields.', fields);
    const supplement = {id: newId('sp'), ...cleanSupplement(data), updated: today()};
    s.supplements.unshift(supplement);
    return clone({supplement: supplementView(supplement)});
  }
  // TODO: backend: POST /admin/supplements {name, goals, benefits, commonUse, safety, status} -> {supplement}. 422 {code: 'VALIDATION', fields} for bad input.
  // Published supplements appear in users' Supplement guide, filtered by their goal, always with the "not medical advice" note. Keep this reviewed text, not free AI output.
  return api('/admin/supplements', {method: 'POST', body: JSON.stringify(data)});
}

/** Edit a supplement ("Save changes"). Same fields and errors as addSupplement, plus `id`. Resolves {supplement}. */
export async function updateSupplement({id, ...data}) {
  if (USE_MOCK) {
    await wait(450);
    const s = server();
    const x = findIn(s.supplements, id);
    const next = {...x, ...data};
    const fields = checkSupplement(next, s.supplements, id);
    if (Object.keys(fields).length) throw fail('VALIDATION', 'Check the highlighted fields.', fields);
    Object.assign(x, cleanSupplement(next), {updated: today()});
    return clone({supplement: supplementView(x)});
  }
  // TODO: backend: PATCH /admin/supplements/:id {name?, goals?, benefits?, commonUse?, safety?, status?} -> {supplement}. Same validation as POST.
  return api(`/admin/supplements/${id}`, {method: 'PATCH', body: JSON.stringify(data)});
}

/** Publish a draft. Resolves {supplement}. Rejects with 'VALIDATION' and .fields when something is still missing. */
export const publishSupplement = ({id}) => setSupplementStatus(id, 'published');
/** Unpublish ("Unpublish"): it goes back to a draft and disappears from users' guide. Resolves {supplement}. */
export const unpublishSupplement = ({id}) => setSupplementStatus(id, 'draft');

async function setSupplementStatus(id, status) {
  if (USE_MOCK) return updateSupplement({id, status});
  // TODO: backend: PUT /admin/supplements/:id/status {status: 'published'|'draft'} -> {supplement}. Publishing runs the same completeness check as POST.
  return api(`/admin/supplements/${id}/status`, {method: 'PUT', body: JSON.stringify({status})});
}

/** Delete a supplement. Resolves {ok: true}. */
export async function deleteSupplement({id}) {
  if (USE_MOCK) {
    await wait(300);
    const s = server();
    findIn(s.supplements, id);
    s.supplements = s.supplements.filter((x) => x.id !== id);
    return {ok: true};
  }
  // TODO: backend: DELETE /admin/supplements/:id -> {ok: true}.
  return api(`/admin/supplements/${id}`, {method: 'DELETE'});
}

// ================================================================ REPORTED POSTS AND REPORTS (11c, 11i, 11j)
// A "report" is one person's report about a post or one comment. The post is kept as a snapshot ("reported post"), so the admin still sees it if the author edits or deletes the original.
// Mock: shared with the Community page through localStorage (`kratos_admin_reports`). The Community page writes with addMockReport(), this page reads and decides.

const REPORTS_KEY = 'kratos_admin_reports';
const REPORTS_VERSION = 1; // bump when the seed shape changes, so old saved data is replaced

/** {v, reportedPosts, reports}: what is saved, or the seed from MOCK.admin when nothing (valid) is saved yet. */
function loadStore() {
  try {
    const raw = JSON.parse(localStorage.getItem(REPORTS_KEY) || 'null');
    if (raw && raw.v === REPORTS_VERSION && Array.isArray(raw.reports) && Array.isArray(raw.reportedPosts)) return raw;
  } catch { /* unreadable: start from the seed */ }
  return {v: REPORTS_VERSION, reportedPosts: clone(MOCK.admin.reportedPosts), reports: clone(MOCK.admin.reports)};
}
function saveStore(store) {
  try { localStorage.setItem(REPORTS_KEY, JSON.stringify(store)); } catch { /* storage blocked or full: changes last only until the page closes */ }
}

const reasonOf = (key) => REPORT_REASONS[key] ?? REPORT_REASONS.other;
const sameTarget = (a, b) => a.postId === b.postId && (a.commentId ?? null) === (b.commentId ?? null);
const missingPost = {id: '', authorId: '', author: 'Unknown author', when: '', topic: '', text: '', image: null, status: 'removed'};

/** One row of the list (open or resolved). */
function reportRow(r, posts) {
  const post = posts.find((p) => p.id === r.postId) ?? missingPost;
  const reason = reasonOf(r.reason);
  return {
    id: r.id, status: r.status, decision: r.decision, decisionLabel: r.decision ? REPORT_DECISIONS[r.decision] : null,
    target: r.target, reason: r.reason, reasonLabel: reason.label,
    author: r.target === 'comment' ? (r.comment?.author ?? post.author) : post.author,
    postWhen: post.when,
    when: r.status === 'resolved' ? fmtShort(r.decidedOn) : post.when, // open: how old the post is. resolved: the day it was decided
    text: r.target === 'comment' ? (r.comment?.text ?? '') : post.text,
  };
}
/** The review panel. */
function reportDetail(r, posts) {
  const post = posts.find((p) => p.id === r.postId) ?? missingPost;
  const reason = reasonOf(r.reason);
  return {
    ...reportRow(r, posts),
    reasonLong: reason.long, rule: reason.rule,
    post: {id: post.id, authorId: post.authorId, author: post.author, when: post.when, topic: post.topic, text: post.text, image: post.image, hidden: post.status === 'removed'},
    comment: r.target === 'comment' ? r.comment : null,   // {id, author, text} when the report is about one comment
    reportedBy: {name: r.reporter, note: r.details || ''},
    decidedBy: r.decidedBy, decidedOn: r.decidedOn, decidedOnLabel: fmtLong(r.decidedOn),
    canRestore: r.status === 'resolved' && r.decision === 'removed',
  };
}
const countsOf = (reports) => ({open: reports.filter((r) => r.status === 'open').length, resolved: reports.filter((r) => r.status === 'resolved').length});
const decide = (r, decision) => Object.assign(r, {status: 'resolved', decision, decidedBy: adminName(), decidedOn: today()});

/**
 * Reports for one tab: 'open' | 'resolved' (newest first). Resolves
 * {reports: [{id, status, decision: null|'removed'|'dismissed'|'restored', decisionLabel, target: 'post'|'comment', reason, reasonLabel, author, postWhen, when, text}], counts: {open, resolved}}
 * `when` is the post's age for open reports ("2 hours ago") and the decision day for resolved ones ("20 Nov"). `counts` feeds the tab labels ("Open · 4").
 */
export async function listReports({status = 'open'} = {}) {
  if (USE_MOCK) {
    await wait(250);
    const {reports, reportedPosts} = loadStore();
    return clone({reports: reports.filter((r) => r.status === status).map((r) => reportRow(r, reportedPosts)), counts: countsOf(reports)});
  }
  // TODO: backend: GET /admin/reports?status=open|resolved&cursor= -> {reports, counts, nextCursor?}. Newest first.
  return api(`/admin/reports${qs({status})}`);
}

/**
 * One report for the review panel (11c) or the details panel (11j). Resolves {report} =
 * a list row plus {reasonLong, rule, post: {id, authorId, author, when, topic, text, image: {src, alt} | null, hidden},
 * comment: {id, author, text} | null, reportedBy: {name, note}, decidedBy, decidedOn, decidedOnLabel, canRestore}.
 * An empty image.src means "show the Attached photo placeholder".
 */
export async function getReport({id}) {
  if (USE_MOCK) {
    await wait(200);
    const {reports, reportedPosts} = loadStore();
    return clone({report: reportDetail(findIn(reports, id), reportedPosts)});
  }
  // TODO: backend: GET /admin/reports/:id -> {report}. 404 when the report is gone.
  return api(`/admin/reports/${id}`);
}

/** How many reports are waiting. For the "4" badge next to "Reported posts" in the admin sidebar. Resolves {open}. */
export async function getOpenReportCount() {
  if (USE_MOCK) { await wait(100); return {open: countsOf(loadStore().reports).open}; }
  // TODO: backend: GET /admin/reports/count -> {open}. Cheap query: the sidebar asks on every admin page.
  return api('/admin/reports/count');
}

/**
 * Decide an open report. decision: 'removed' (hide the post or comment from the community) | 'dismissed' (keep it visible). Resolves {report} (the resolved detail).
 * Removing also resolves every other open report about the same post or comment. Rejects with 'ALREADY_RESOLVED' when someone else decided first.
 */
export async function resolveReport({id, decision}) {
  if (USE_MOCK) {
    await wait(400);
    if (!['removed', 'dismissed'].includes(decision)) throw fail('VALIDATION', 'Choose remove or dismiss.');
    const store = loadStore();
    const r = findIn(store.reports, id);
    if (r.status !== 'open') throw fail('ALREADY_RESOLVED', 'This report was already handled.');
    const decided = [r];
    if (decision === 'removed') {
      decided.push(...store.reports.filter((x) => x !== r && x.status === 'open' && sameTarget(x, r)));
      const post = store.reportedPosts.find((p) => p.id === r.postId);
      if (post && r.target === 'post') post.status = 'removed';
    }
    decided.forEach((x) => decide(x, decision));
    store.reports = [...decided, ...store.reports.filter((x) => !decided.includes(x))]; // newest decision first
    saveStore(store);
    return clone({report: reportDetail(r, store.reportedPosts)});
  }
  // TODO: backend: POST /admin/reports/:id/resolve {decision: 'removed'|'dismissed'} -> {report}. 409 code 'ALREADY_RESOLVED' if it was handled already.
  // 'removed' hides the post (or comment) from every community feed, tells the author it broke the community rules, and resolves other open reports about it. 'dismissed' leaves it visible.
  // Store who decided and when (audit log). The author can still edit or delete their own post.
  return api(`/admin/reports/${id}/resolve`, {method: 'POST', body: JSON.stringify({decision})});
}

/** "Restore post": undo a removal. The post or comment shows in the community again and the report is marked 'restored'. Resolves {report}. Rejects with 'NOT_RESTORABLE' unless the decision was 'removed'. */
export async function restoreReport({id}) {
  if (USE_MOCK) {
    await wait(400);
    const store = loadStore();
    const r = findIn(store.reports, id);
    if (r.status !== 'resolved' || r.decision !== 'removed') throw fail('NOT_RESTORABLE', 'Only removed posts can be restored.');
    const restored = store.reports.filter((x) => x.status === 'resolved' && x.decision === 'removed' && sameTarget(x, r));
    restored.forEach((x) => decide(x, 'restored'));
    const post = store.reportedPosts.find((p) => p.id === r.postId);
    if (post && r.target === 'post') post.status = 'visible';
    store.reports = [...restored, ...store.reports.filter((x) => !restored.includes(x))];
    saveStore(store);
    return clone({report: reportDetail(r, store.reportedPosts)});
  }
  // TODO: backend: POST /admin/reports/:id/restore -> {report}. Only for decision 'removed'. Put the post or comment back in the feed and write it to the audit log.
  return api(`/admin/reports/${id}/restore`, {method: 'POST'});
}

// ---------------------------------------------------------------- MOCK ONLY: the bridge to the Community page
// TODO: backend: delete these two helpers. The server saves reports itself (POST /community/posts/:id/report) and hides removed posts in GET /community/posts.

/**
 * Called by reportPost() in community.service.js (mock mode only). Files one report in the shared store so it shows on the admin Reported posts page.
 * post: {id, authorId, author, when, topic, text, image}. comment: {id, author, text} or null. Reporting the same thing twice as the same person is ignored.
 * Throws a 'VALIDATION' error for an unknown reason.
 */
export function addMockReport({post, comment = null, reason, details = '', reporter}) {
  if (!REPORT_REASONS[reason]) throw fail('VALIDATION', 'Choose a reason.');
  const store = loadStore();
  const commentId = comment?.id ?? null;
  const duplicate = store.reports.some((r) => r.status === 'open' && r.postId === post.id && (r.commentId ?? null) === commentId && r.reporter === reporter);
  if (duplicate) return;
  if (!store.reportedPosts.some((p) => p.id === post.id)) {
    // A photo made with URL.createObjectURL only works inside the tab that made it, so keep the alt text but not the address.
    const image = post.image ? {src: String(post.image.src || '').startsWith('blob:') ? '' : post.image.src, alt: post.image.alt || 'Attached photo'} : null;
    store.reportedPosts.unshift({id: post.id, authorId: post.authorId, author: post.author, when: post.when, topic: post.topic, text: post.text, image, status: 'visible'});
  }
  store.reports.unshift({
    id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, postId: post.id, target: comment ? 'comment' : 'post', commentId,
    comment: comment ? {id: comment.id, author: comment.author, text: comment.text} : null,
    reason, reporter, details: String(details || '').trim().slice(0, 300), status: 'open', decision: null, decidedBy: null, decidedOn: null,
  });
  saveStore(store);
}

/**
 * Called by getFeed / getPost in community.service.js (mock mode only): what the admins removed, so the Community page can hide it.
 * Returns {posts: Set<postId>, comments: Set<`${postId}:${commentId}`>}.
 */
export function getHiddenContent() {
  const {reports, reportedPosts} = loadStore();
  const posts = new Set(reportedPosts.filter((p) => p.status === 'removed').map((p) => p.id));
  const comments = new Set(reports.filter((r) => r.target === 'comment' && r.status === 'resolved' && r.decision === 'removed').map((r) => `${r.postId}:${r.commentId}`));
  return {posts, comments};
}