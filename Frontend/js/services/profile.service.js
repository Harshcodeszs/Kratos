// profile data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';
import {getSession} from '../core/auth.js';
import {compatibleAnswers, saveAssessment} from './assessment.service.js';
import {getSchedule} from './schedule.service.js';
import {updateEmail, updatePassword} from './auth.service.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => structuredClone(x);
const fail = (code) => Object.assign(new Error(code), {code});
// NOTE: js/core/api.js puts the server's `code` on the error (WRONG_PASSWORD, WEAK_PASSWORD, EMAIL_TAKEN, ...). The real branches below rely on it.

const ANSWERS_KEY = 'kratos_profile_assessment'; // mock only: stands in for the server saving the rebuilt answers between pages
let db = null; // mock "server copy" for this page visit
const server = () => {
  if (!db) {
    db = clone(MOCK.profile);
    try { db.assessment = JSON.parse(localStorage.getItem(ANSWERS_KEY) || 'null') ?? db.assessment; } catch { /* use the default answers */ }
  }
  return db;
};

// Choices on the Update assessment screen. TODO: backend/AI: keep these values in step with the assessment (features/assessment-steps.js) and the plan builder.
// Note: 'lean-bulk' is not one of the assessment's own goal choices yet; the profile design shows it, so the backend needs to know it.
export const OPTIONS = {
  sex: [['male', 'Male'], ['female', 'Female']],
  activity: [['sedentary', 'Mostly sitting'], ['light', 'Lightly active'], ['moderate', 'Moderately active'], ['very', 'Very active']],
  goal: [['lean-bulk', 'Lean bulking'], ['cutting', 'Cutting'], ['conditioning', 'Conditioning'], ['maintenance', 'Maintenance']],
  experience: [['beginner', 'Beginner'], ['some', 'Some experience'], ['experienced', 'Experienced']],
  equipment: [['full-gym', 'Full gym'], ['limited', 'Limited gym equipment'], ['dumbbells-mat', 'Dumbbells and mat'], ['bodyweight', 'Bodyweight only'], ['custom', 'Custom equipment']],
  session: [30, 45, 60, 75],
  days: [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']],
};
const labelOf = (key, value) => OPTIONS[key].find(([v]) => v === value)?.[1] ?? String(value);

/** The read-only "Your fitness plan" summary, worked out from the answers. (A real backend sends this ready-made.) */
function summarize(a) {
  return {
    label: `${labelOf('goal', a.goal)} · ${labelOf('experience', a.experience)}`,
    body: `${a.weight} kg · ${a.height} cm · ${labelOf('activity', a.activity)}`,
    schedule: `${OPTIONS.days.filter(([v]) => a.days.includes(v)).map(([, l]) => l).join(', ')} · ${a.session} minutes`,
    equipment: labelOf('equipment', a.equipment),
  };
}

// ---- public profile: picture, bio, "working out since" ----
export const BIO_MAX = 160;
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DETAILS_KEY = 'kratos_profile_details'; // mock only: one entry per email, so each demo account keeps its own profile
const detailsKey = () => `${DETAILS_KEY}:${(getSession()?.email || MOCK.profile.email).toLowerCase()}`;
const emptyDetails = () => ({avatar: null, bio: '', since: null});

// ---- cover banner (the wide picture at the top of a member's profile) ----
// coverBg is a preset name below or an image URL. The presets only use the app's colour tokens, so they stay dark and crimson.
export const COVER_PRESETS = {
  'crimson-glow': {label: 'Crimson glow', css: 'radial-gradient(ellipse 80% 120% at 15% 0%, var(--red) 0%, transparent 65%), linear-gradient(135deg, var(--red-deep) 0%, var(--bg) 100%)'},
  ember: {label: 'Ember', css: 'linear-gradient(120deg, var(--red-deep) 0%, var(--red) 55%, var(--coral) 100%)'},
  night: {label: 'Night', css: 'linear-gradient(160deg, var(--card) 0%, var(--bg) 100%)'},
  'steel-red': {label: 'Steel and red', css: 'linear-gradient(135deg, var(--card) 0%, var(--red-tint) 100%)'},
};
export const DEFAULT_COVER = 'crimson-glow';
const COVER_URL = /^(https?:\/\/|\.{1,2}\/|data:image\/(png|jpeg|webp|gif);base64,)[^\s"'()\\]+$/i; // no quotes, brackets, spaces or backslashes: the value goes into CSS
export const isCoverValid = (v) => v == null || v === '' || Object.hasOwn(COVER_PRESETS, v) || COVER_URL.test(v);
/** A ready-to-use CSS `background` value for a coverBg (preset name, image URL or empty -> the default preset). */
export function coverCssOf(coverBg) {
  if (coverBg && Object.hasOwn(COVER_PRESETS, coverBg)) return COVER_PRESETS[coverBg].css;
  if (coverBg && COVER_URL.test(coverBg)) return `url("${coverBg}") center / cover no-repeat, var(--bg)`;
  return COVER_PRESETS[DEFAULT_COVER].css;
}
const defaultDetails = () => ((getSession()?.email || MOCK.profile.email).toLowerCase() === MOCK.profile.email ? {...clone(MOCK.profile.details), coverBg: MOCK.memberProfiles?.u1?.coverBg ?? DEFAULT_COVER} : emptyDetails());

// ---- who is signed in (mock) ----
// The signed-in person's name and email come from the session (kratos_session), not from MOCK.profile (that record is only the demo user's plan and settings).
// A saved account (created on the signup or Google screens, key `kratos_mock_accounts`, the same one services/auth.service.js uses) holds the latest saved edit, so it wins.
// TODO: backend: GET /me returns this; the server session already knows who is signed in.
const ACCOUNTS_KEY = 'kratos_mock_accounts';
const savedAccounts = () => { try { return JSON.parse(localStorage.getItem(ACCOUNTS_KEY) || '[]'); } catch { return []; } };
function identity() {
  const s = getSession();
  if (!s) return {name: MOCK.profile.name, email: MOCK.profile.email}; // nobody signed in (the pages never allow this): the demo user
  const saved = savedAccounts().find((a) => a.email === String(s.email || '').toLowerCase());
  return {name: saved?.name || s.name || '', email: saved?.email || s.email || ''};
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Everything stored under the old email follows the person to the new one (profile details, follow lists, assessment draft). Mock only. */
function moveAccountData(oldEmail, newEmail) {
  if (oldEmail === newEmail) return;
  try {
    const seeded = oldEmail === MOCK.profile.email ? JSON.stringify({...clone(MOCK.profile.details), coverBg: MOCK.memberProfiles?.u1?.coverBg ?? DEFAULT_COVER}) : null;
    const details = localStorage.getItem(`${DETAILS_KEY}:${oldEmail}`) ?? seeded; // the demo user has no saved copy yet: keep the demo picture, bio and start date
    if (details !== null) {
      const d = JSON.parse(details);
      delete d.name; // one name per account: a display-name override from updateMyProfile does not survive an account rename
      localStorage.setItem(`${DETAILS_KEY}:${newEmail}`, JSON.stringify(d));
    }
    localStorage.removeItem(`${DETAILS_KEY}:${oldEmail}`);
    for (const prefix of [GRAPH_KEY, 'kratos_assessment_draft']) {
      const v = localStorage.getItem(`${prefix}:${oldEmail}`);
      if (v !== null) { localStorage.setItem(`${prefix}:${newEmail}`, v); localStorage.removeItem(`${prefix}:${oldEmail}`); }
    }
  } catch { /* storage blocked: the data stays under the old email */ }
}

function readDetails() {
  const base = defaultDetails();
  try { return {...base, ...JSON.parse(localStorage.getItem(detailsKey()) || 'null')}; } catch { return base; }
}

/**
 * "Working out since" turned into words. `since` is 'YYYY-MM'. Resolves null for an empty, badly formed or future month.
 * Returns {since, label: 'Started Mar 2026', duration: '8 months'}. (A real backend sends this ready-made, worked out on the server clock.)
 */
export function tenureOf(since, now = new Date()) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(since ?? '');
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]);
  const total = (now.getFullYear() - year) * 12 + (now.getMonth() + 1 - month);
  if (total < 0) return null;
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const years = Math.floor(total / 12), rest = total % 12;
  const duration = total < 1 ? 'less than a month' : years < 1 ? plural(total, 'month') : rest ? `${plural(years, 'year')} ${plural(rest, 'month')}` : plural(years, 'year');
  return {since, label: `Started ${MONTHS[month - 1]} ${year}`, duration};
}
const withTenure = (d) => ({...d, tenure: tenureOf(d.since)});

/** Mock only: the checks the server must also make. Returns {field: message} (empty when fine). */
function checkDetails({bio, since}) {
  const fields = {};
  if (typeof bio !== 'string' || bio.trim().length > BIO_MAX) fields.bio = `Keep your bio to ${BIO_MAX} characters or fewer.`;
  if (since !== null && !tenureOf(since)) fields.since = 'Pick a month that has already started.';
  else if (since !== null && Number(since.slice(0, 4)) < new Date().getFullYear() - 60) fields.since = 'Pick a more recent year.';
  return fields;
}

/** Mock only, synchronous: the signed-in person's public details, for the other mock services (community). The real server sends these with each post. */
export function currentPublicProfile() {
  const d = readDetails();
  return {id: MOCK.community.me.id, name: d.name || identity().name, avatar: d.avatar, bio: d.bio, since: d.since, tenure: tenureOf(d.since), coverBg: d.coverBg ?? DEFAULT_COVER};
}


// ---- member graph (who follows whom) and whole-profile updates ----
// Mock only: the follow lists live in localStorage (`kratos_follow_graph:<email>`), on top of the seeds in MOCK.memberProfiles.
// followAuthor() and toggleFollowUser() in community.service.js both write here, so the feed and the profile view always agree.
// TODO: backend: a follow table (follower_id, followed_id). Counts come from COUNT queries, never from a stored number.
const GRAPH_KEY = 'kratos_follow_graph';
const graphKey = () => `${GRAPH_KEY}:${(getSession()?.email || MOCK.profile.email).toLowerCase()}`;
let graphMem = null; // only used when localStorage is blocked or full
const readGraph = () => {
  if (graphMem) return graphMem;
  try { return JSON.parse(localStorage.getItem(graphKey()) || 'null') || {}; } catch { return {}; }
};
const writeGraph = (g) => {
  try { localStorage.setItem(graphKey(), JSON.stringify(g)); graphMem = null; } catch { graphMem = g; }
};

/** {followerIds, followingIds} of a member: what was saved, else the seed, else empty. Always fresh copies. */
export function followListsOf(userId) {
  const saved = readGraph()[userId];
  const seed = MOCK.memberProfiles?.[userId];
  return {followerIds: [...(saved?.followerIds ?? seed?.followerIds ?? [])], followingIds: [...(saved?.followingIds ?? seed?.followingIds ?? [])]};
}

/**
 * Make `actorId` follow (on) or stop following (!on) `targetId`, in both people's lists, and save. Safe to repeat (no duplicates).
 * Resolves {actor: {followerIds, followingIds}, target: {followerIds, followingIds}}. Mock only.
 */
export function setFollowEdge(actorId, targetId, on) {
  const actor = followListsOf(actorId);
  const target = followListsOf(targetId);
  const put = (list, id) => (list.includes(id) ? list : [...list, id]);
  actor.followingIds = on ? put(actor.followingIds, targetId) : actor.followingIds.filter((x) => x !== targetId);
  target.followerIds = on ? put(target.followerIds, actorId) : target.followerIds.filter((x) => x !== actorId);
  writeGraph({...readGraph(), [actorId]: actor, [targetId]: target});
  return {actor, target};
}

// Other services can react when the signed-in person's profile changes (community.service.js keeps the stored name on their posts current).
const profileListeners = new Set();
export function onProfileChange(fn) { profileListeners.add(fn); return () => profileListeners.delete(fn); }

const AVATAR_OK = /^(data:image\/(png|jpeg|webp|gif);base64,|https?:\/\/|\.{0,2}\/)/i;
const NAME_MAX = 60;

/**
 * Change any part of the signed-in person's public profile in one call. Only the fields you pass are changed;
 * `undefined` leaves a field alone, `null` or '' clears avatar, coverBg and trainingSince (-> initials, default banner, no tenure).
 *  - name: the name shown on posts and the profile (1-60 characters)
 *  - avatar: a url from uploadAvatar() or null     - coverBg: a preset name from COVER_PRESETS or an image URL
 *  - bio: up to 160 characters                     - trainingSince: 'YYYY-MM' (the month they started)
 * Resolves {profile: {id, name, avatar, coverBg, coverCss, bio, trainingSince, tenure}}.
 * Rejects with code 'VALIDATION' and `.fields` ({name?, avatar?, coverBg?, bio?, trainingSince?}) or 'STORAGE_FULL'.
 * Mock: saved in localStorage (`kratos_profile_details:<email>`, the same place saveProfileDetails uses; trainingSince is kept under the existing `since` key).
 * The person's community posts and comments always show this CURRENT profile, because the community service reads it when it draws them
 * (nothing is copied into posts), and the stored author name on their posts is refreshed through onProfileChange().
 */
export async function updateMyProfile({name, avatar, avatarPath, coverBg, bio, trainingSince} = {}) {
  if (USE_MOCK) {
    await wait(400);
    const next = {...readDetails()};
    if (name !== undefined) next.name = String(name).trim();
    if (avatar !== undefined) next.avatar = avatar || null;
    if (coverBg !== undefined) next.coverBg = coverBg || null;
    if (bio !== undefined) next.bio = String(bio ?? '').trim();
    if (trainingSince !== undefined) next.since = trainingSince || null;
    const fields = {};
    const {bio: bioErr, since: sinceErr} = checkDetails({bio: next.bio ?? '', since: next.since ?? null});
    if (bioErr) fields.bio = bioErr;
    if (sinceErr) fields.trainingSince = sinceErr;
    if (name !== undefined && (!next.name || next.name.length > NAME_MAX)) fields.name = `Enter a name of 1 to ${NAME_MAX} characters.`;
    if (avatar !== undefined && next.avatar && !AVATAR_OK.test(next.avatar)) fields.avatar = 'That picture isn’t valid. Upload it again.';
    if (coverBg !== undefined && !isCoverValid(next.coverBg)) fields.coverBg = 'Pick one of the banners or use a valid image link.';
    if (Object.keys(fields).length) throw Object.assign(fail('VALIDATION'), {fields});
    try { localStorage.setItem(detailsKey(), JSON.stringify(next)); } catch { throw fail('STORAGE_FULL'); }
    const profile = currentPublicProfile();
    profileListeners.forEach((fn) => fn(profile));
    return {profile: {id: profile.id, name: profile.name, avatar: profile.avatar, coverBg: profile.coverBg, coverCss: coverCssOf(profile.coverBg), bio: profile.bio, trainingSince: profile.since, tenure: profile.tenure}};
  }
  const changes = {bio, coverBg, trainingSince};
  if (avatarPath !== undefined) changes.avatarPath = avatarPath;
  return api('/me/profile', {method: 'PATCH', body: JSON.stringify(changes)});
}

/**
 * The signed-in person's public profile, exactly what other people see on posts and in the profile view.
 * Resolves {id, name, avatar: url | null, bio, since: 'YYYY-MM' | null, tenure: {since, label, duration} | null}.
 */
export async function getPublicProfile() {
  if (USE_MOCK) { await wait(100); return currentPublicProfile(); }
  const p = await getProfile();
  return {
    id: getSession()?.id, name: p.name, avatar: p.details.avatar,
    avatarPath: p.details.avatarPath, bio: p.details.bio,
    coverBg: p.details.coverBg, coverCss: coverCssOf(p.details.coverBg),
    trainingSince: p.details.since, tenure: p.details.tenure, mine: true,
  };
}

/** Mock only: scale the photo to a square (centre crop) and keep it as a small data URL, like a server would store a resized copy. */
async function resizeToDataUrl(file, size = 256) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('DECODE')); i.src = url; });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = Object.assign(document.createElement('canvas'), {width: size, height: size});
    canvas.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return canvas.toDataURL('image/webp', 0.85);
  } finally { URL.revokeObjectURL(url); }
}

/**
 * Upload a profile photo. Resolves {url}: the saved picture's address. It is only attached to the profile when saveProfileDetails is called with it.
 * Rejects with code 'INVALID_TYPE' (not a JPG, PNG, WebP or GIF), 'TOO_LARGE' (over 5 MB) or 'UPLOAD_FAILED'. Mock: add ?avatarfail=1 to the page address to see the failure.
 */
export async function uploadAvatar({file}) {
  if (USE_MOCK) {
    if (!AVATAR_TYPES.includes(file.type)) throw fail('INVALID_TYPE');
    if (file.size > AVATAR_MAX_BYTES) throw fail('TOO_LARGE');
    await wait(500);
    if (new URLSearchParams(location.search).has('avatarfail')) throw fail('UPLOAD_FAILED');
    try { return {url: await resizeToDataUrl(file)}; } catch { throw fail('INVALID_TYPE'); }
  }
  if (!AVATAR_TYPES.includes(file.type)) throw fail('INVALID_TYPE');
  if (!file.size || file.size > AVATAR_MAX_BYTES) throw fail('TOO_LARGE');
  return api('/me/avatar', {method: 'POST', body: file,
    headers: {'Content-Type': file.type}});
}

/**
 * Save the public profile. avatar: the url uploadAvatar gave, the current one, or null to go back to initials. bio: up to 160 characters (may be empty).
 * since: 'YYYY-MM' or null. Resolves {details: {avatar, bio, since, tenure}}.
 * Rejects with code 'VALIDATION' and `.fields` ({bio?, since?}), or 'STORAGE_FULL' (mock: the browser could not keep the photo).
 * Mock: kept in localStorage (`kratos_profile_details:<email>`), so it survives reloads and shows on community posts.
 */
export async function saveProfileDetails({avatar, bio, since}) {
  if (USE_MOCK) {
    await wait(400);
    const clean = {avatar: avatar || null, bio: String(bio ?? '').trim(), since: since || null};
    const fields = checkDetails(clean);
    if (Object.keys(fields).length) throw Object.assign(fail('VALIDATION'), {fields});
    const merged = {...readDetails(), ...clean}; // keep keys saved by updateMyProfile (name, coverBg)
    try { localStorage.setItem(detailsKey(), JSON.stringify(merged)); } catch { throw fail('STORAGE_FULL'); }
    return {details: withTenure(merged)};
  }
  // TODO: backend: PATCH /me/profile {avatar, bio, since} -> {details}. Validate and trim on the server. Moderate the bio like posts (kindness, spam, links).
  // The new picture, bio and tenure must show on the person's existing posts and comments straight away (read them from the profile, do not copy them into each post).
  return api('/me/profile', {method: 'PATCH', body: JSON.stringify({avatar, bio, since})});
}

/**
 * Everything the page shows. Expected shape:
 * {name, email,                                  // the signed-in person's (session + saved account), not hardcoded
 *  details: {avatar: url | null, bio, since: 'YYYY-MM' | null, tenure: {since, label, duration} | null},   // the public profile (see saveProfileDetails)
 *  plan: {label, body, schedule, equipment},   // read-only summary of the saved assessment, already worded
 *  notifications: {workoutReminders: bool, scheduleChanges: bool}}
 */
export async function getProfile() {
  if (USE_MOCK) {
    await wait(250);
    const {password, assessment, ...safe} = server(); // never send the password to the page
    return clone({...safe, ...identity(), details: withTenure(readDetails()), plan: summarize(assessment)}); // name and email: the signed-in person, never the demo user's
  }
  const response = await api('/me/profile');
  return {...response, details: withTenure(response.details)};
}

/**
 * Save changed account details, then request email verification separately.
 * Rejects with code 'INVALID' (empty name or bad email), 'EMAIL_TAKEN' (another account uses it; mock: taken@example.com always does) or 'STORAGE_FULL'.
 * Mock: an account made on the signup or Google screen is updated in `kratos_mock_accounts`, so the new name and email are what the next login returns, and the
 * profile details, follow lists and assessment draft that belong to the old email move to the new one. The demo accounts (alex, admin) are fixed data:
 * their edit lasts until they log in again. The PAGE updates the session (core/auth.js setSession) with the returned values.
 */
export async function saveAccount({name, email, timezone}, current) {
  if (USE_MOCK) {
    await wait(400);
    const cleanName = String(name ?? '').trim();
    const was = identity();
    const cleanEmail = String(email ?? was.email).trim().toLowerCase();
    if (!cleanName || !EMAIL_RE.test(cleanEmail)) throw fail('INVALID');
    const oldEmail = was.email.toLowerCase();
    const saved = savedAccounts();
    if (cleanEmail === 'taken@example.com' || (cleanEmail !== oldEmail && [...MOCK.accounts, ...saved].some((a) => a.email === cleanEmail))) throw fail('EMAIL_TAKEN');
    const i = saved.findIndex((a) => a.email === oldEmail);
    if (i !== -1) {
      saved[i] = {...saved[i], name: cleanName, email: cleanEmail};
      try { localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(saved)); } catch { throw fail('STORAGE_FULL'); }
    }
    moveAccountData(oldEmail, cleanEmail);
    Object.assign(server(), {name: cleanName, email: cleanEmail, timezone});
    return {name: cleanName, email: cleanEmail, timezone, detailsSaved: true};
  }
  const ownerId = getSession()?.id;
  const previous = current ?? await api('/me');
  const changes = Object.fromEntries(Object.entries({name, timezone})
    .filter(([key, value]) => value !== previous[key]));
  const detailsSaved = Object.keys(changes).length > 0;
  const saved = detailsSaved
    ? await api('/me', {method: 'PATCH', body: JSON.stringify(changes)})
    : {name: previous.name, timezone: previous.timezone, email: previous.email};
  const result = {...saved, detailsSaved};
  if (email === undefined || getSession()?.id !== ownerId) return result;
  const requestedEmail = email.trim().toLowerCase();
  if (requestedEmail === saved.email.toLowerCase()) return result;
  try {
    const {pendingVerification} = await updateEmail(requestedEmail);
    return {...result, pendingEmail: pendingVerification, email: pendingVerification ? saved.email : requestedEmail};
  } catch (error) {
    // Name and timezone may already be saved even if Auth couldn't accept the request.
    return {...result, emailError: error.status === 429 ? 'RATE_LIMITED' : error.code ?? 'EMAIL_UPDATE_FAILED'};
  }
}

/** Change the password. Resolves {ok: true}. Rejects with code 'WRONG_PASSWORD' (mock: the current one is Password1) or 'WEAK_PASSWORD'. */
export async function changePassword({current, next}) {
  if (USE_MOCK) {
    await wait(500);
    if (current !== server().password) throw fail('WRONG_PASSWORD');
    if (next.length < 8 || !/\d/.test(next)) throw fail('WEAK_PASSWORD');
    server().password = next;
    return {ok: true};
  }
  // TODO: backend: POST /me/password {current, next} -> {ok: true}. Hash on the server, rate-limit wrong attempts, and sign out other devices.
  return updatePassword(current, next);
}

/** Turn one email notification on or off. key: 'workoutReminders' | 'scheduleChanges'. Resolves {key, on}. */
export async function saveNotification({key, on}) {
  if (USE_MOCK) {
    await wait(200);
    if (!(key in server().notifications)) throw fail('INVALID');
    server().notifications[key] = on;
    return {key, on};
  }
  // TODO: backend: PUT /me/notifications {key, on} -> {key, on}. The schedule screen's reminder switches use the same setting.
  const saved = await api('/me', {method: 'PATCH', body: JSON.stringify({notificationsEnabled: on})});
return {notificationsEnabled: saved.notificationsEnabled};
}

/**
 * The saved answers, for the Update assessment screen. Expected shape:
 * {answers: {age, sex, height, weight, activity, goal, experience, days: ['mon', ...], session, equipment}}
 * Units: age in years, height in cm, weight in kg, session in minutes. Values are the keys in OPTIONS above.
 */
export async function getAssessmentAnswers() {
  if (USE_MOCK) {
    await wait(250);
    return clone({answers: server().assessment});
  }

  const result = await api('/assessment');
  if (!result.answers) return result;

  const a = result.answers;

  return {
    ...result,
    answers: assessmentFormValues(a),
  };
}

export async function getFitnessSummary() {
  const {answers} = await getAssessmentAnswers();
  return answers ? summarize(answers) : null;
}

const assessmentFormValues = a => ({
  ...a, height: a.heightCm, weight: a.weightKg, session: a.sessionMinutes,
});
const planPath = (kind, revision) => `/${kind}-plan?assessmentRevision=${encodeURIComponent(revision)}`;
const readPlanPair = revision => Promise.all(['nutrition', 'workout']
  .map(kind => api(planPath(kind, revision))));

export async function canResumeRebuild(revision) {
  if (USE_MOCK || !Number.isInteger(revision)) return false;
  const [nutrition, workout] = await readPlanPair(revision);
  if ([nutrition.status, workout.status].some(status => [null, 'draft', 'regeneration_required'].includes(status))) {
    return true;
  }
  if (nutrition.status !== 'active' || workout.status !== 'active') return false;
  try {
    await getSchedule({initialize: false, assessmentRevision: revision});
    return false;
  } catch (error) {
    if (['SCHEDULE_NOT_INITIALIZED', 'SCHEDULE_HORIZON_INCOMPLETE'].includes(error.code)) return true;
    throw error;
  }
}
/**
 * "Rebuild plans": save the new answers, then recalculate nutrition targets, build a new workout plan and move the schedule to match.
 * onStage(stage, 'active' | 'done'): stages are 'nutrition', 'workout', 'schedule'. Resolves {plan} (the new summary, same shape as getProfile().plan).
 * Past workouts, posts and the streak must not change. Rejects with code 'INVALID' (mock: fewer than 1 or more than 6 training days).
 */
export async function rebuildPlans({answers, revision}, {onStage, onSaved} = {}) {
  if (USE_MOCK) {
    if (!answers.days.length || answers.days.length > 6) throw fail('INVALID');
    for (const [name, ms] of [['nutrition', 700], ['workout', 1100], ['schedule', 800]]) {
      onStage?.(name, 'active');
      await wait(ms);
      onStage?.(name, 'done');
    }
    server().assessment = clone(answers);
    try { localStorage.setItem(ANSWERS_KEY, JSON.stringify(answers)); } catch { /* storage blocked: only this page visit remembers it */ }
    return {plan: summarize(answers)};
  }
  if (!Number.isInteger(revision)) throw fail('STALE_ASSESSMENT');
  const saved = answers ? await saveAssessment({
    ...answers, heightCm: answers.height, weightKg: answers.weight, sessionMinutes: answers.session,
  }, {expectedRevision: revision, keepDraft: true}) : await api('/assessment');
  if (!saved.answers || !Number.isInteger(saved.revision) || (!answers && saved.revision !== revision)) {
    throw fail('STALE_ASSESSMENT');
  }
  revision = saved.revision;
  onSaved?.(revision);

  const [nutrition, workout] = await readPlanPair(revision);
  onStage?.('nutrition', 'active');
  if (!nutrition.plan) await api(planPath('nutrition', revision), {method: 'POST'});
  onStage?.('nutrition', 'done');
  onStage?.('workout', 'active');
  if (nutrition.status !== 'active' || !nutrition.plan || workout.status !== 'active' || !workout.plan) {
    await api(planPath('workout', revision), {method: 'POST'});
    const pair = await readPlanPair(revision);
    if (!pair.every(item => item.status === 'active' && item.plan)) {
      throw fail('PLAN_REGENERATION_REQUIRED');
    }
  }
  onStage?.('workout', 'done');
  onStage?.('schedule', 'active');
  await getSchedule({assessmentRevision: revision});
  onStage?.('schedule', 'done');
  return {plan: summarize(assessmentFormValues(saved.answers))};
}
