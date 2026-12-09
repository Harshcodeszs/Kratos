import {USE_MOCK, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY} from './config.js';

const OLD_KEY = 'kratos_session';
const KEY = 'kratos_auth';
const AFTER_LOGIN = 'kratos_after_login';
if (!USE_MOCK) localStorage.removeItem(OLD_KEY);
let refreshing = null;

function stored() {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) || localStorage.getItem(KEY) || 'null');
  } catch { return null; }
}
export function getSession() {
  if (USE_MOCK) {
    try { return JSON.parse(localStorage.getItem(OLD_KEY) || 'null'); } catch { return null; }
  }
  const session = stored();
  return session && {...session, ...session.user};
}
export function setSession(session, remember = false) {
  if (USE_MOCK) { localStorage.setItem(OLD_KEY, JSON.stringify(session)); return; }
  localStorage.removeItem(KEY);
  sessionStorage.removeItem(KEY);
  const destination = remember ? localStorage : sessionStorage;
  destination.setItem(KEY, JSON.stringify(session));
}
export function clearSession() {
  localStorage.removeItem(OLD_KEY);
  localStorage.removeItem(KEY);
  sessionStorage.removeItem(KEY);
}
export function authHeaders(token) {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) throw Object.assign(new Error('Configure Supabase URL and publishable key'), {code: 'CONFIG'});
  return {'apikey': SUPABASE_PUBLISHABLE_KEY, ...(token ? {'Authorization': `Bearer ${token}`} : {})};
}
export function authURL(path) {
  if (!SUPABASE_URL) throw Object.assign(new Error('Configure Supabase URL'), {code: 'CONFIG'});
  return `${SUPABASE_URL.replace(/\/$/, '')}/auth/v1${path}`;
}
export async function getAccessToken() {
  const session = stored();
  if (!session?.access_token || !session?.refresh_token) return null;
  if (session.expires_at > Date.now() / 1000 + 30) return session.access_token;
  if (!refreshing) refreshing = (async () => {
    try {
      const response = await fetch(authURL('/token?grant_type=refresh_token'), {
        method: 'POST', headers: {...authHeaders(), 'Content-Type': 'application/json'},
        body: JSON.stringify({refresh_token: session.refresh_token}),
      });
      if (!response.ok) throw Error('Refresh failed');
      const next = await response.json();
      const remember = localStorage.getItem(KEY) !== null;
      setSession({
        ...session, ...next,
        expires_at: Math.floor(Date.now() / 1000) + next.expires_in,
      }, remember);
      return next.access_token;
    } catch {
      clearSession();
      return null;
    } finally { refreshing = null; }
  })();
  return refreshing;
}
export function requireAuth() {
  if (USE_MOCK) { if (!getSession()) location.href = '../auth/login.html'; return; }
  if (!getSession()) {
    if (location.pathname === '/pages/app/workout-schedule.html') {
      try { sessionStorage.setItem(AFTER_LOGIN, 'schedule'); } catch { /* Navigation still works without storage. */ }
    }
    location.href = '../auth/login.html';
    return;
  }
  // Other mock-only pages stay unavailable until their backend phases.
  if (!location.pathname.endsWith('/dashboard.html')
    && !location.pathname.endsWith('/profile.html')
    && !location.pathname.endsWith('/profile-settings.html')
    && !location.pathname.endsWith('/update-assessment.html')
      && !location.pathname.endsWith('/assessment.html')
      && !location.pathname.endsWith('/nutrition-plan.html')
      && !location.pathname.endsWith('/supplement-guide.html')
    && !location.pathname.endsWith('/supplement-detail.html')
       && !location.pathname.endsWith('/workout-plan.html')
       && !location.pathname.endsWith('/workout-schedule.html')
      && !location.pathname.endsWith('/workout-session.html')
&& !location.pathname.endsWith('/community.html')) location.href = '../app/profile-settings.html';
}
export function postLoginDestination(defaultRoute) {
  if (USE_MOCK) return defaultRoute;
  let requested;
  try {
    requested = sessionStorage.getItem(AFTER_LOGIN);
    sessionStorage.removeItem(AFTER_LOGIN);
  } catch { return defaultRoute; }
 return requested === 'schedule' && defaultRoute === '../app/dashboard.html'
  ? '../app/workout-schedule.html' : defaultRoute;
}
export function requireAdmin() {
  if (USE_MOCK) { if (getSession()?.role !== 'admin') location.href = '../auth/login.html'; return; }
  location.href = '../app/profile-settings.html'; // Admin management is deferred.
}
