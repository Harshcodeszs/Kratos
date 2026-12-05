// profile data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';
import {compatibleAnswers} from './assessment.service.js';
import {getSession} from '../core/auth.js';
import {updateEmail, updatePassword} from './auth.service.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => structuredClone(x);
const fail = (code) => Object.assign(new Error(code), {code});
// NOTE: js/core/api.js puts the server's `code` on the error (WRONG_PASSWORD, WEAK_PASSWORD, EMAIL_TAKEN, ...). The real branches below rely on it.

const ANSWERS_KEY = 'kratos_profile_assessment'; // mock only: stands in for the server saving the rebuilt answers between pages
const timezoneKey = () => `kratos_profile_timezone:${getSession()?.email ?? 'guest'}`;
let db = null; // mock "server copy" for this page visit
const server = () => {
  if (!db) {
    db = clone(MOCK.profile);
    try { db.timezone = localStorage.getItem(timezoneKey()) || db.timezone; } catch { /* use the demo timezone */ }
    try {
      const stored = JSON.parse(localStorage.getItem(ANSWERS_KEY) || 'null');
      if (stored && stored.preferredTime && compatibleAnswers({goal: stored.goal, sessionMinutes: stored.session})) db.assessment = stored;
      else if (stored) localStorage.removeItem(ANSWERS_KEY);
    } catch { localStorage.removeItem(ANSWERS_KEY); }
  }
  return db;
};

// Choices on the Update assessment screen match the setup assessment.
export const OPTIONS = {
  sex: [['male', 'Male'], ['female', 'Female']],
  activity: [['sedentary', 'Mostly sitting'], ['light', 'Lightly active'], ['moderate', 'Moderately active'], ['very', 'Very active']],
  goal: [['lean-bulk', 'Lean bulking'], ['cutting', 'Cutting'], ['conditioning', 'Conditioning'], ['maintenance', 'Maintenance']],
  experience: [['beginner', 'Beginner'], ['some', 'Some experience'], ['experienced', 'Experienced']],
  equipment: [['full-gym', 'Full gym'], ['limited', 'Limited gym equipment'], ['dumbbells-mat', 'Dumbbells and mat'], ['bodyweight', 'Bodyweight only']],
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

/**
 * Everything the page shows. Expected shape:
 * {name, email,
 *  plan: {label, body, schedule, equipment},   // read-only summary of the saved assessment, already worded
 *  notifications: {workoutReminders: bool, scheduleChanges: bool}}
 */
export async function getProfile() {
  if (USE_MOCK) {
    await wait(250);
    const {password, assessment, ...safe} = server(); // never send the password to the page
    return clone({...safe, plan: summarize(assessment)});
  }
  // TODO: backend: GET /me/profile -> the shape above
  return api('/me/profile');
}

/** Save name and email. Resolves {name, email}. Rejects with code 'EMAIL_TAKEN' (mock: use taken@example.com) or 'INVALID'. */
export async function saveAccount({name, email, timezone}) {
  if (USE_MOCK) {
    await wait(400);
    if (email.toLowerCase() === 'taken@example.com') throw fail('EMAIL_TAKEN');
    try { new Intl.DateTimeFormat('en', {timeZone: timezone}); } catch { throw fail('INVALID_TIMEZONE'); }
    Object.assign(server(), {name, email, timezone});
    try { localStorage.setItem(`kratos_profile_timezone:${email.toLowerCase()}`, timezone); } catch { /* demo-only setting */ }
    return {name, email, timezone};
  }
  // TODO: backend: PATCH /me {name, email, timezone} -> {name, email, timezone}. Validate IANA timezone server-side; confirm changed email.
  const saved = await api('/me', {method: 'PATCH', body: JSON.stringify({name, timezone})});
  const pendingEmail = email.trim().toLowerCase() !== saved.email.toLowerCase()
    ? (await updateEmail(email.trim())).pendingVerification : false;
  return {...saved, pendingEmail};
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

/** "Send me the file": start a data export. Resolves {email}, the address the download link goes to. */
export async function requestExport() {
  if (USE_MOCK) { await wait(600); return {email: server().email}; }
  // TODO: backend: POST /me/export -> {email}. Build the file in the background (account details, plans, posts) and email a download link that expires.
  return api('/me/export', {method: 'POST'});
}

/** Permanently delete the account. `confirm` must be the word DELETE. Resolves {ok: true}. */
export async function deleteAccount({confirm}) {
  if (USE_MOCK) {
    await wait(700);
    if (confirm !== 'DELETE') throw fail('INVALID');
    return {ok: true};
  }
  // TODO: backend: DELETE /me {confirm: 'DELETE'} -> {ok: true}. Remove plans, history and posts (or keep what the law requires), end every session.
  return api('/me', {method: 'DELETE', body: JSON.stringify({confirm})});
}

/**
 * The saved answers, for the Update assessment screen. Expected shape:
 * {answers: {age, sex, height, weight, activity, goal, experience, days: ['mon', ...], session, equipment, preferredTime}}
 * Units: age in years, height in cm, weight in kg, session in minutes. Values are the keys in OPTIONS above.
 */
export async function getAssessmentAnswers() {
  if (USE_MOCK) { await wait(250); return clone({answers: server().assessment}); }
  // TODO: backend: GET /me/assessment -> the shape above (the same answers the setup assessment saved)
  return api('/me/assessment');
}

/**
 * "Rebuild plans": save the new answers, then recalculate nutrition targets, build a new workout plan and move the schedule to match.
 * onStage(stage, 'active' | 'done'): stages are 'nutrition', 'workout', 'schedule'. Resolves {plan} (the new summary, same shape as getProfile().plan).
 * Past workouts, posts and the streak must not change. Rejects with code 'INVALID' (mock: fewer than 1 or more than 6 training days).
 */
export async function rebuildPlans({answers}, {onStage} = {}) {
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
  // TODO: backend/AI: POST /me/assessment/rebuild {answers} -> {plan}. Slow job: recalculate nutrition targets, build the workout plan, update the schedule.
  // Keep the old plans until the new ones are ready, so a failure leaves everything as it was.
  return api('/me/assessment/rebuild', {method: 'POST', body: JSON.stringify({answers})});
}
