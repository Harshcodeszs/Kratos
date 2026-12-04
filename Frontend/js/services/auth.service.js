// auth data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';

// Where each kind of user lands after authenticating (paths are relative to pages/auth/).
export const ROUTES = {
  dashboard: '../app/dashboard.html',
  assessment: '../onboarding/assessment.html',
  admin: '../admin/overview.html', // admins skip the assessment and the user dashboard
};

// ---- mock helpers (UI only) ----
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (code, message) => Object.assign(new Error(message), {code});
const STORE = 'kratos_mock_accounts'; // accounts created on the signup screen, so you can log in with them later
const savedAccounts = () => JSON.parse(localStorage.getItem(STORE) || '[]');
const allAccounts = () => [...MOCK.accounts, ...savedAccounts()];
const publicUser = (a) => ({name: a.name, email: a.email, role: a.role});
// Admins always land on the admin overview. Everyone else: dashboard once the assessment is done, otherwise the assessment.
const redirectFor = (a) => (a.role === 'admin' ? ROUTES.admin : a.assessmentDone ? ROUTES.dashboard : ROUTES.assessment);

/**
 * Log in.
 * Resolves {user, redirect}. Rejects with an Error whose .code is 'INVALID_CREDENTIALS' (or anything else = generic failure).
 * Mock: admin@example.com / Password1 is the admin account (role 'admin', redirect -> pages/admin/overview.html).
 */
export async function login({email, password, remember}) {
  if (USE_MOCK) {
    await wait(700);
    const account = allAccounts().find((a) => a.email === email.trim().toLowerCase() && a.password === password);
    if (!account) throw fail('INVALID_CREDENTIALS', 'Email or password does not match.');
    return {user: publicUser(account), remember, redirect: redirectFor(account)};
  }
  // TODO: backend: POST /auth/login {email, password, remember}. Expected: {user: {name, email, role: 'user' | 'admin'}, redirect?} or a 401 mapped to code 'INVALID_CREDENTIALS'.
  // The server decides the role. The page only picks the landing screen: admins -> admin overview, everyone else -> dashboard.
  const res = await api('/auth/login', {method: 'POST', body: JSON.stringify({email, password, remember})});
  return res.redirect ? res : {...res, redirect: res.user?.role === 'admin' ? ROUTES.admin : ROUTES.dashboard};
}

/**
 * Create an account. New users always go to the fitness assessment.
 * Resolves {user, redirect}. Rejects with .code 'EMAIL_TAKEN' when the email already has an account.
 */
export async function signup({name, email, password}) {
  if (USE_MOCK) {
    await wait(800);
    const clean = email.trim().toLowerCase();
    if (allAccounts().some((a) => a.email === clean)) throw fail('EMAIL_TAKEN', 'An account with this email already exists.');
    const account = {name: name.trim(), email: clean, password, role: 'user', assessmentDone: false};
    localStorage.setItem(STORE, JSON.stringify([...savedAccounts(), account]));
    return {user: publicUser(account), redirect: ROUTES.assessment};
  }
  // TODO: backend: POST /auth/signup {name, email, password}. Expected: {user, redirect?}; 409 mapped to code 'EMAIL_TAKEN'.
  return api('/auth/signup', {method: 'POST', body: JSON.stringify({name, email, password})});
}

/**
 * Email a password-reset link. Also used by "Resend" on the Check Inbox screen.
 * Resolves {ok:true} whether or not the account exists, so the screen never reveals which emails are registered.
 * Rejects only for real failures (network/server). Mock: use fail@example.com to see the error state.
 */
export async function requestPasswordReset({email}) {
  if (USE_MOCK) {
    await wait(700);
    if (email.trim().toLowerCase() === 'fail@example.com') throw fail('REQUEST_FAILED', 'Could not send the reset link.');
    return {ok: true};
  }
  // TODO: backend: POST /auth/forgot-password {email}. Respond 200 for any email. The emailed link should open a reset page
  // (pages/auth/reset-password.html?token=...) and expire after 30 minutes, as the Check Inbox screen promises.
  return api('/auth/forgot-password', {method: 'POST', body: JSON.stringify({email})});
}

/**
 * Is the reset link from the email still good? Called when reset-password.html opens (`token` = ?token= from the link).
 * Resolves {valid: true}. Rejects with .code 'TOKEN_INVALID' when the link is used up, expired (30 minutes) or wrong.
 * Mock: no token works (so the page can be opened directly); ?token=expired shows the expired state; ?token=fail makes the submit fail.
 */
export async function checkResetToken({token}) {
  if (USE_MOCK) {
    await wait(400);
    if (token === 'expired') throw fail('TOKEN_INVALID', 'This reset link has expired.');
    return {valid: true};
  }
  // TODO: backend: GET /auth/reset-password/validate?token=:token -> {valid: true}; 400/410 mapped to code 'TOKEN_INVALID'.
  if (!token) throw fail('TOKEN_INVALID', 'This reset link is not valid.');
  return api(`/auth/reset-password/validate?token=${encodeURIComponent(token)}`);
}

/**
 * Set a new password with the token from the emailed link. The token works once.
 * Resolves {ok: true}. Rejects with .code 'TOKEN_INVALID' (link expired or used), 'REUSED_PASSWORD' (same as a recent password)
 * or 'WEAK_PASSWORD'; anything else = generic failure. Mock: 'Password1' counts as reused; ?token=fail always fails.
 */
export async function resetPassword({token, password}) {
  if (USE_MOCK) {
    await wait(800);
    if (token === 'expired') throw fail('TOKEN_INVALID', 'This reset link has expired.');
    if (token === 'fail') throw fail('REQUEST_FAILED', 'Could not reset the password.');
    if (password === 'Password1') throw fail('REUSED_PASSWORD', 'Choose a password you have not used before.');
    return {ok: true};
  }
  // TODO: backend: POST /auth/reset-password {token, password} -> {ok: true}. Check the same password rules as signup on the server (8+ characters, at least one number),
  // then end every other session for that account and mark the token used.
  // NOTE: js/core/api.js puts the server's error `code` on the error (TOKEN_INVALID / REUSED_PASSWORD / WEAK_PASSWORD), or works it out from the HTTP status.
  return api('/auth/reset-password', {method: 'POST', body: JSON.stringify({token, password})});
}