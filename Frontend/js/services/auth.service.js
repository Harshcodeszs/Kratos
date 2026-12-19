// auth data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';
import {authHeaders, authURL, getAccessToken, getSession, setSession, clearSession, postLoginDestination} from '../core/auth.js';

// Where each kind of user lands after authenticating (paths are relative to pages/auth/).
export const ROUTES = {
  dashboard: '../app/dashboard.html',
  profile: '../app/profile-settings.html',
  assessment: '../onboarding/assessment.html',
  admin: '../admin/overview.html', // admins skip the assessment and the user dashboard
};

async function supabase(path, {method = 'GET', body, token, code = 'REQUEST_FAILED', errors = {}} = {}) {
  let response;
  try {
    response = await fetch(authURL(path), {
      method, headers: {...authHeaders(token), ...(body ? {'Content-Type': 'application/json'} : {})},
      ...(body ? {body: JSON.stringify(body)} : {}),
    });
  } catch {
    throw fail('NETWORK', 'Could not reach authentication service');
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const providerCode = result?.error_code ?? result?.code;
    const mapped = Object.hasOwn(errors, providerCode) ? errors[providerCode] : code;
    throw Object.assign(fail(mapped, 'Authentication request failed'), {status: response.status});
  }
  return result;
}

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
 * Resolves {user, redirect}. Real mode verifies the role with FastAPI after Supabase login.
 * Mock: admin@example.com / Password1 is the admin account (role 'admin', redirect -> pages/admin/overview.html).
 */
export async function login({email, password, remember}) {
  if (USE_MOCK) {
    await wait(700);
    const account = allAccounts().find((a) => a.email === email.trim().toLowerCase() && a.password === password);
    if (!account) throw fail('INVALID_CREDENTIALS', 'Email or password does not match.');
    return {user: publicUser(account), remember, redirect: redirectFor(account)};
  }
  const session = await supabase('/token?grant_type=password', {
    method: 'POST', body: {email: email.trim(), password}, code: 'INVALID_CREDENTIALS',
  });
  setSession({
    access_token: session.access_token, refresh_token: session.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + session.expires_in,
    user: {},
  }, remember);
  try {
    let user = await api('/me');
    // Signup metadata is only a proposed display name; never trust it for role/status.
    if (!user.name) {
      const identity = await supabase('/user', {token: session.access_token});
      const proposed = identity.user_metadata?.full_name;
      if (typeof proposed === 'string' && proposed.trim().length >= 2) {
        user = {...user, ...await api('/me', {method: 'PATCH', body: JSON.stringify({name: proposed.trim()})})};
      }
    }
    setSession({...getSession(), user}, remember);
    const redirect = user.role === 'admin'
  ? ROUTES.profile
  : (await api('/assessment')).answers
    ? ROUTES.dashboard
    : ROUTES.assessment;
    return {user, redirect: postLoginDestination(redirect)};
  } catch (error) {
    clearSession();
    throw error;
  }
}

/**
 * Create an account. Real mode waits for email confirmation and does not create a session.
 */
export async function signup({name, email, password}) {
  if (name.trim().length < 2 || name.trim().length > 100) throw fail('INVALID', 'Name must be 2–100 characters.');
  if (USE_MOCK) {
    await wait(800);
    const clean = email.trim().toLowerCase();
    if (allAccounts().some((a) => a.email === clean)) throw fail('EMAIL_TAKEN', 'An account with this email already exists.');
    const account = {name: name.trim(), email: clean, password, role: 'user', assessmentDone: false};
    localStorage.setItem(STORE, JSON.stringify([...savedAccounts(), account]));
    return {user: publicUser(account), redirect: ROUTES.assessment};
  }
  await supabase(`/signup?redirect_to=${encodeURIComponent(new URL('login.html', location.href).href)}`, {
    method: 'POST', body: {email: email.trim(), password, data: {full_name: name.trim()}},
    code: 'SIGNUP_FAILED',
  });
  return {pendingVerification: true};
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
  await supabase(`/recover?redirect_to=${encodeURIComponent(new URL('reset-password.html', location.href).href)}`, {
    method: 'POST', body: {email: email.trim()}, code: 'REQUEST_FAILED',
  });
  return {ok: true};
}

/**
 * Is the recovery session in the Supabase redirect still valid?
 * Mock: no token works (so the page can be opened directly); ?token=expired shows the expired state; ?token=fail makes the submit fail.
 */
export async function checkResetToken({token}) {
  if (USE_MOCK) {
    await wait(400);
    if (token === 'expired') throw fail('TOKEN_INVALID', 'This reset link has expired.');
    return {valid: true};
  }
  if (!token) throw fail('TOKEN_INVALID', 'This reset link is not valid.');
  await supabase('/user', {token, code: 'TOKEN_INVALID'});
  return {valid: true};
}

/**
 * Use the recovery session to set a password; expiry and reuse rules are controlled by Supabase.
 */
export async function resetPassword({token, password}) {
  if (USE_MOCK) {
    await wait(800);
    if (token === 'expired') throw fail('TOKEN_INVALID', 'This reset link has expired.');
    if (token === 'fail') throw fail('REQUEST_FAILED', 'Could not reset the password.');
    if (password === 'Password1') throw fail('REUSED_PASSWORD', 'Choose a password you have not used before.');
    return {ok: true};
  }
  await supabase('/user', {method: 'PUT', body: {password}, token, code: 'TOKEN_INVALID'});
  await supabase('/logout', {method: 'POST', token}).catch(() => {});
  return {ok: true};
}

export function recoveryToken(fragment) {
  const values = new URLSearchParams(fragment.replace(/^#/, ''));
  return values.get('type') === 'recovery' ? values.get('access_token') : null;
}

export async function logout() {
  const token = await getAccessToken();
  try { if (token) await supabase('/logout', {method: 'POST', token}); }
  catch { /* Local session must still be removed when offline. */ }
  finally { clearSession(); }
}

export async function updateEmail(email) {
  const token = await getAccessToken();
  if (!token) throw fail('UNAUTHORIZED', 'Please log in');
  const user = await supabase('/user', {
    method: 'PUT', token, body: {email}, code: 'EMAIL_UPDATE_FAILED',
    errors: {email_exists: 'EMAIL_TAKEN', user_already_exists: 'EMAIL_TAKEN'},
  });
  return {pendingVerification: user.email?.toLowerCase() !== email.toLowerCase()};
}

export async function updatePassword(current, next) {
  const token = await getAccessToken();
  if (!token) throw fail('UNAUTHORIZED', 'Please log in');
  const identity = await supabase('/user', {token, code: 'PASSWORD_VERIFY_FAILED'});
  if (!identity.id || !identity.email) throw fail('PASSWORD_VERIFY_FAILED', 'Could not verify your account');
  const verified = await supabase('/token?grant_type=password', {
    method: 'POST', body: {email: identity.email, password: current}, code: 'PASSWORD_VERIFY_FAILED',
    errors: {invalid_credentials: 'WRONG_PASSWORD'},
  });
  // Password reauthentication issues a separate refresh session. Revoke
  // only that new session before proceeding, never the active app session.
  if (!verified.access_token || verified.access_token === token) {
    throw fail('PASSWORD_VERIFY_FAILED', 'Could not verify password');
  }
  await supabase('/logout?scope=local', {method: 'POST', token: verified.access_token});
  if (verified.user?.id !== identity.id) throw fail('PASSWORD_VERIFY_FAILED', 'Could not verify your account');
  await supabase('/user', {
    method: 'PUT', token, body: {password: next}, code: 'PASSWORD_UPDATE_FAILED',
    errors: {weak_password: 'WEAK_PASSWORD', same_password: 'SAME_PASSWORD'},
  });
  // Other refresh sessions are revoked, though already-issued access JWTs can live until expiry.
  await supabase('/logout?scope=others', {method: 'POST', token}).catch(() => {});
  return {ok: true};
}



const GOOGLE_PKCE_KEY = 'kratos_google_pkce';

export async function loginWithGoogle({remember = false} = {}) {
  if (USE_MOCK) {
    throw fail('UNAVAILABLE', 'Google login requires real mode.');
  }

  const bytes = crypto.getRandomValues(new Uint8Array(32));

  const base64url = (data) =>
    btoa(String.fromCharCode(...data))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

  const verifier = base64url(bytes);

  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier)
  );

  const challenge = base64url(new Uint8Array(digest));

  sessionStorage.setItem(GOOGLE_PKCE_KEY, JSON.stringify({
    verifier,
    remember,
    createdAt: Date.now(),
  }));

  const redirectTo = new URL(
    'oauth-callback.html',
    location.href
  ).href;

  const params = new URLSearchParams({
    provider: 'google',
    redirect_to: redirectTo,
    code_challenge: challenge,
    code_challenge_method: 's256',
  });

  location.assign(authURL(`/authorize?${params}`));
}

export async function completeGoogleLogin(code) {
  if (USE_MOCK) {
    throw fail('UNAVAILABLE', 'Google login requires real mode.');
  }

  const pending = JSON.parse(
    sessionStorage.getItem(GOOGLE_PKCE_KEY) || 'null'
  );

  sessionStorage.removeItem(GOOGLE_PKCE_KEY);

  if (!code || !pending?.verifier ||
      Date.now() - pending.createdAt > 10 * 60 * 1000) {
    throw fail('OAUTH_EXPIRED', 'Please start Google login again.');
  }

  const session = await supabase('/token?grant_type=pkce', {
    method: 'POST',
    body: {
      auth_code: code,
      code_verifier: pending.verifier,
    },
    code: 'OAUTH_FAILED',
  });

  setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: Math.floor(Date.now() / 1000) + session.expires_in,
    user: {},
  }, pending.remember);

  try {
    let user = await api('/me');

    if (!user.name) {
      const identity = await supabase('/user', {
        token: session.access_token,
      });

      const name = identity.user_metadata?.full_name;

      if (typeof name === 'string' &&
          name.trim().length >= 2 &&
          name.trim().length <= 100) {
        user = {
          ...user,
          ...await api('/me', {
            method: 'PATCH',
            body: JSON.stringify({name: name.trim()}),
          }),
        };
      }
    }

    setSession({...getSession(), user}, pending.remember);

    const redirect = user.role === 'admin'
      ? ROUTES.profile
      : (await api('/assessment')).answers
        ? ROUTES.dashboard
        : ROUTES.assessment;

    return {
      user,
      redirect: postLoginDestination(redirect),
    };
  } catch (error) {
    clearSession();
    throw error;
  }
}
