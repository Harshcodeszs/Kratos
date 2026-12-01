// profile data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => structuredClone(x);
const fail = (code) => Object.assign(new Error(code), {code});
// NOTE: js/core/api.js throws a plain Error today. The real branches below expect it to copy the server's `code` onto the error (known loose end).

let db = null; // mock "server copy" for this page visit
const server = () => (db ??= clone(MOCK.profile));

/**
 * Everything the page shows. Expected shape:
 * {name, email,
 *  plan: {label, body, schedule, equipment},   // read-only summary of the saved assessment, already worded
 *  notifications: {workoutReminders: bool, scheduleChanges: bool}}
 */
export async function getProfile() {
  if (USE_MOCK) {
    await wait(250);
    const {password, ...safe} = server(); // never send the password to the page
    return clone(safe);
  }
  // TODO: backend: GET /me/profile -> the shape above
  return api('/me/profile');
}

/** Save name and email. Resolves {name, email}. Rejects with code 'EMAIL_TAKEN' (mock: use taken@example.com) or 'INVALID'. */
export async function saveAccount({name, email}) {
  if (USE_MOCK) {
    await wait(400);
    if (email.toLowerCase() === 'taken@example.com') throw fail('EMAIL_TAKEN');
    Object.assign(server(), {name, email});
    return {name, email};
  }
  // TODO: backend: PATCH /me {name, email} -> {name, email}. A changed email should be confirmed from a link sent to the new address.
  return api('/me', {method: 'PATCH', body: JSON.stringify({name, email})});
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
  return api('/me/password', {method: 'POST', body: JSON.stringify({current, next})});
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
  return api('/me/notifications', {method: 'PUT', body: JSON.stringify({key, on})});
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