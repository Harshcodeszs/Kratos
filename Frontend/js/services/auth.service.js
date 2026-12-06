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

// The mock "Google account" used by the Continue with Google button (UI only).
const MOCK_GOOGLE = {name: 'Jordan Lee', email: 'jordan.lee@gmail.com'};

/**
 * Continue with Google (mock). Used by both the Log in and the Create account screens (Google signs in an existing account or creates one).
 * Same result shape as login(): resolves {user, remember, redirect}.
 * Mock: signs in MOCK_GOOGLE. If that email has no account yet one is created (no password, assessment not done), so a first Google sign-in
 * goes to the assessment, like a new signup. Pass {email} to sign in as another demo account (e.g. admin@example.com -> admin overview).
 * Rejects with .code 'GOOGLE_CANCELLED' (the person closed the Google window) or 'REQUEST_FAILED' (anything else).
 * Mock knobs: login.html?google=cancel and login.html?google=fail pass {simulate: 'cancel' | 'fail'}.
 * TODO: backend: Google sign-in. The page gets a Google ID token (Google Identity Services, `credential`) and sends it to POST /auth/google {credential}.
 * The server checks the token with Google, finds or creates the account by the verified email, and answers {user: {name, email, role}, redirect?}.
 * An admin is still decided by the server (never by the page). Same redirect rules as login().
 */
export async function loginWithGoogle({credential, email, remember = true, simulate} = {}) {
  if (USE_MOCK) {
    await wait(900); // the "Google window"
    if (simulate === 'cancel') throw fail('GOOGLE_CANCELLED', 'Google sign-in was cancelled.');
    if (simulate === 'fail') throw fail('REQUEST_FAILED', 'Could not reach Google.');
    const clean = (email || MOCK_GOOGLE.email).trim().toLowerCase();
    let account = allAccounts().find((a) => a.email === clean);
    if (!account) {
      account = {name: MOCK_GOOGLE.name, email: clean, password: null, provider: 'google', role: 'user', assessmentDone: false};
      localStorage.setItem(STORE, JSON.stringify([...savedAccounts(), account]));
    }
    return {user: publicUser(account), remember, redirect: redirectFor(account)};
  }
  // TODO: backend: POST /auth/google {credential}. See the note above.
  if (!credential) throw fail('REQUEST_FAILED', 'Google sign-in is not connected yet.');
  const res = await api('/auth/google', {method: 'POST', body: JSON.stringify({credential})});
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