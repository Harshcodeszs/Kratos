import {$, esc} from '../core/utils.js';
import {USE_MOCK} from '../core/config.js';
import {requireAuth, getSession, clearSession, setSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {toast} from '../components/toast.js';
import {initToggles} from '../components/toggle.js';
import {avatarHtml} from '../core/avatar.js';
import {getProfile, getFitnessSummary, saveAccount, changePassword, saveNotification} from '../services/profile.service.js';

requireAuth();

mountSidebar('profile', {user: {name: getSession()?.name || ''}});

const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ownerId = getSession()?.id;
let profile = null;
let leaving = false;

function ensureAccount() {
  if (leaving) return false;
  const currentId = getSession()?.id;
  if (USE_MOCK || (ownerId && currentId === ownerId)) return true;

  leaving = true;
  profile = null;
  $('#pf').innerHTML = '';
  $('#sidebar').innerHTML = '';
  if (currentId) location.reload();
  else location.href = '../auth/login.html';
  return false;
}

function paintIdentity() {
  const card = $('#pp-card');
  if (card) card.outerHTML = publicCardHtml(profile);
  mountSidebar('profile', {user: {name: profile.name}});
}

// ---------- drawing ----------
function field(id, label, input, hint = '') {
  return `<div class="field pf-field"><label for="${id}">${label}</label>${input}${hint}<p class="pf-err" id="${id}-err" role="alert" hidden></p></div>`;
}

/** A read-only glance at the public profile with a link to the page where it is edited. */
function publicCardHtml(p) {
  const t = p.details?.tenure;
  return `<section class="card pf-card pf-public" id="pp-card" aria-labelledby="pp-title">
        <h2 class="pf-title" id="pp-title">Personal profile</h2>
        <p class="pf-intro">Your picture, banner, bio and training start date are edited on your profile page.</p>
        <div class="pf-public__who">
          ${avatarHtml({name: p.name, src: p.details?.avatar ?? null, className: 'pf-ava pf-ava--sm'})}
          <div class="pf-public__text">
            <p class="pf-public__name">${esc(p.name)}</p>
            <p class="pf-public__since${t ? '' : ' is-empty'}">${t ? `Working out for ${esc(t.duration)} · ${esc(t.label)}` : 'Training start date not added yet.'}</p>
          </div>
        </div>
        <a class="btn pf-btn pf-btn--outline" href="profile.html">View profile</a>
      </section>`;
}

function comingSoon(label) {
  return `<li><span>${label}</span><span class="pf-coming-soon">Coming soon</span></li>`;
}

function render() {
  const p = profile;
  $('#pf').innerHTML = `
    <div class="pf-col">
      <section class="card pf-card" aria-labelledby="acc-title">
        <h2 class="pf-title" id="acc-title">Account details</h2>
        <form id="acc-form" novalidate>
          ${field('acc-name', 'Full name', `<input class="input" id="acc-name" type="text" autocomplete="name" value="${esc(p.name)}" aria-describedby="acc-name-err">`)}
          ${field('acc-email', 'Email address', `<input class="input" id="acc-email" type="email" autocomplete="email" value="${esc(p.email)}" aria-describedby="acc-email-status acc-email-err">`,
            '<p class="pf-status" id="acc-email-status" role="status"></p>')}
          ${field('acc-timezone', 'Timezone', `<input class="input" id="acc-timezone" type="text" maxlength="64" value="${esc(p.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)}" placeholder="e.g. Asia/Manila" aria-describedby="acc-timezone-err">`)}
          <button class="btn btn--primary pf-btn" type="submit" id="acc-save">Save changes</button>
        </form>
      </section>

      <section class="card pf-card" aria-labelledby="pw-title">
        <h2 class="pf-title" id="pw-title">Password</h2>
        <form id="pw-form" novalidate>
          ${field('pw-current', 'Current password', '<input class="input" id="pw-current" type="password" autocomplete="current-password" placeholder="••••••••••" aria-describedby="pw-current-err">')}
          ${field('pw-next', 'New password', '<input class="input" id="pw-next" type="password" autocomplete="new-password" placeholder="At least 8 characters and a number" aria-describedby="pw-next-err">')}
          <button class="btn pf-btn pf-btn--outline" type="submit" id="pw-save">Update password</button>
          ${USE_MOCK ? '' : `<p class="pf-note">Don’t have a Kratos password? You can keep signing in with Google or
            <a href="../auth/forgot-password.html">request a password reset link</a>.</p>`}
        </form>
      </section>
      ${publicCardHtml(p)}
    </div>

    <div class="pf-col">
      <section class="card pf-card" aria-labelledby="plan-title">
        <h2 class="pf-title" id="plan-title">Your fitness plan</h2>
        <div id="pf-summary" aria-busy="true"><p class="pf-note" role="status">Loading saved assessment…</p></div>
      </section>

      <section class="card pf-card" aria-labelledby="mail-title">
        <h2 class="pf-title" id="mail-title">Email notifications</h2>
        <ul class="pf-switches">
          <li><span id="sw-notificationsEnabled">Email preference</span>
            <button class="toggle ${p.notificationsEnabled ? 'is-on' : ''}" type="button" role="switch" aria-checked="${Boolean(p.notificationsEnabled)}"
              aria-labelledby="sw-notificationsEnabled" aria-describedby="pf-email-pref" data-key="notificationsEnabled"></button></li>
          ${comingSoon('Workout reminders')}
          ${comingSoon('Schedule changes')}
        </ul>
        <p class="pf-note" id="pf-email-pref">Your email preference is saved, but reminder and schedule emails aren’t sent yet.</p>
      </section>

      <section class="card pf-card" aria-labelledby="data-title">
        <h2 class="pf-title" id="data-title">Your data</h2>
        <ul class="pf-switches">
          ${comingSoon('Export my data')}
          ${comingSoon('Delete account')}
        </ul>
      </section>
    </div>`;
  $('#pf').setAttribute('aria-busy', 'false');
  initToggles($('#pf'), onToggle);
}

async function loadFitnessSummary() {
  if (!ensureAccount()) return;
  const container = $('#pf-summary');
  container.setAttribute('aria-busy', 'true');
  try {
    const plan = await getFitnessSummary();
    if (!ensureAccount()) return;
    container.innerHTML = plan ? `
      <span class="pf-pill">${esc(plan.label)}</span>
      <ul class="pf-plan">
        <li>${esc(plan.body)}</li>
        <li>${esc(plan.schedule)}</li>
        <li>${esc(plan.equipment)}</li>
      </ul>
      <a class="btn pf-btn pf-btn--outline" href="update-assessment.html">Update assessment</a>
      <p class="pf-note">Updating refreshes your workout and nutrition plans and your schedule.</p>` : `
      <p class="pf-summary-message">You haven’t saved a fitness assessment yet.</p>
      <a class="btn pf-btn pf-btn--outline" href="../onboarding/assessment.html">Start assessment</a>`;
  } catch {
    if (!ensureAccount()) return;
    container.innerHTML = `
      <p class="pf-summary-message" role="alert">We couldn’t load your saved assessment.</p>
      <button class="btn pf-btn pf-btn--outline" type="button" id="pf-summary-retry">Try again</button>`;
  } finally {
    container.setAttribute('aria-busy', 'false');
  }
}

function renderError() {
  $('#pf').setAttribute('aria-busy', 'false');
  $('#pf').innerHTML = `
    <section class="card pf-card pf-error" role="alert">
      <h2 class="pf-title">We couldn’t load your settings</h2>
      <p class="muted">Check your connection and try again.</p>
      <button class="btn btn--primary pf-btn" type="button" id="retry">Try again</button>
    </section>`;
  $('#retry').addEventListener('click', () => location.reload());
}

// ---------- small form helpers ----------
function setError(id, msg) {
  const input = $(`#${id}`), err = $(`#${id}-err`);
  err.textContent = msg || '';
  err.hidden = !msg;
  input.setAttribute('aria-invalid', String(!!msg));
}
const clearErrors = (...ids) => ids.forEach((id) => setError(id, ''));

// ---------- account ----------
async function onSaveAccount(e) {
  e.preventDefault();
  const btn = $('#acc-save');
  if (!ensureAccount() || btn.disabled) return;
  const nameInput = $('#acc-name'), emailInput = $('#acc-email'), timezoneInput = $('#acc-timezone');
  const name = nameInput.value.trim();
  const email = emailInput.value.trim().toLowerCase();
  const timezone = timezoneInput.value.trim();
  clearErrors('acc-name', 'acc-email', 'acc-timezone');
  const nameLength = [...name].length;
  if (nameLength < 2 || nameLength > 100) {
    setError('acc-name', 'Enter a name between 2 and 100 characters.');
    nameInput.focus();
    return;
  }
  if (!EMAIL_OK.test(email)) { setError('acc-email', 'Enter a valid email address.'); emailInput.focus(); return; }
  try {
    // Some browsers accept numeric offsets here, but the database expects a named zone.
    if (!/^[A-Za-z][A-Za-z0-9_+./-]{0,63}$/.test(timezone)) throw new Error('Invalid timezone');
    new Intl.DateTimeFormat('en', {timeZone: timezone});
  } catch {
    setError('acc-timezone', 'Enter a valid timezone, such as Asia/Manila.');
    timezoneInput.focus();
    return;
  }
  const emailChanged = email !== profile.email.toLowerCase();
  if (name === profile.name && !emailChanged && timezone === profile.timezone) {
    toast('No changes to save.');
    return;
  }
  btn.disabled = true; btn.textContent = 'Saving…';
  nameInput.readOnly = emailInput.readOnly = timezoneInput.readOnly = true;
  try {
    const saved = await saveAccount({name, timezone, email: emailChanged ? email : undefined}, profile);
    if (!ensureAccount()) return;
    const {name: savedName, email: confirmedEmail, timezone: savedTimezone} = saved;
    const nameChanged = savedName !== profile.name;
    const emailConfirmed = confirmedEmail !== profile.email;
    Object.assign(profile, {name: savedName, email: confirmedEmail, timezone: savedTimezone});
    nameInput.value = savedName;
    timezoneInput.value = savedTimezone;
    if (nameChanged) paintIdentity();
    if (USE_MOCK) setSession({...getSession(), name: savedName, email: confirmedEmail});
    if (saved.detailsSaved) toast('Account details saved.');

    if (saved.emailError) {
      const messages = {
        EMAIL_TAKEN: 'That email is already in use.',
        RATE_LIMITED: 'Too many email requests. Wait a moment and try again.',
        UNAUTHORIZED: 'Sign in again before changing your email.',
      };
      setError('acc-email', messages[saved.emailError] ?? 'We couldn’t confirm the email change request. Check your inbox or try again.');
      emailInput.focus();
    } else {
      emailInput.value = confirmedEmail;
      if (saved.pendingEmail || emailConfirmed) {
        $('#acc-email-status').textContent = saved.pendingEmail
          ? 'Email change pending confirmation. Check your inboxes for confirmation instructions. Your current email still applies.'
          : 'Email address updated.';
      }
    }
  } catch (err) {
    if (!ensureAccount()) return;
    if (err?.status === 422) toast('Account details weren’t saved. Check your name and timezone and try again.');
    else toast('We couldn’t confirm that your account details saved. Reload to check before trying again.');
  } finally {
    nameInput.readOnly = emailInput.readOnly = timezoneInput.readOnly = false;
    btn.disabled = false; btn.textContent = 'Save changes';
  }
}

// ---------- password ----------
async function onChangePassword(e) {
  e.preventDefault();
  const btn = $('#pw-save');
  if (!ensureAccount() || btn.disabled) return;
  const currentInput = $('#pw-current'), nextInput = $('#pw-next');
  const current = currentInput.value;
  const next = nextInput.value;
  clearErrors('pw-current', 'pw-next');
  if (!current) { setError('pw-current', 'Enter your current password.'); $('#pw-current').focus(); return; }
  if (next.length < 8 || !/\d/.test(next)) { setError('pw-next', 'Use at least 8 characters and a number.'); $('#pw-next').focus(); return; }
  if (current === next) { setError('pw-next', 'Choose a password different from your current password.'); nextInput.focus(); return; }
  btn.disabled = true; btn.textContent = 'Updating…';
  currentInput.readOnly = nextInput.readOnly = true;
  try {
    await changePassword({current, next});
    if (!ensureAccount()) return;
    currentInput.value = ''; nextInput.value = '';
    toast('Password updated.');
  } catch (err) {
    if (!ensureAccount()) return;
    if (err?.code === 'WRONG_PASSWORD') {
      setError('pw-current', 'We couldn’t verify that password. Check it or use password reset.');
      currentInput.focus();
    } else if (err?.code === 'WEAK_PASSWORD' || err?.code === 'SAME_PASSWORD') {
      setError('pw-next', err.code === 'SAME_PASSWORD'
        ? 'Choose a password different from your current password.'
        : 'Choose a stronger password with at least 8 characters and a number.');
      nextInput.focus();
    } else if (err?.status === 429) toast('Too many attempts. Wait a moment and try again.');
    else if (err?.code === 'UNAUTHORIZED' || err?.status === 401) toast('Sign in again before changing your password.');
    else toast('We couldn’t update your password. Try again in a moment.');
  } finally {
    currentInput.readOnly = nextInput.readOnly = false;
    btn.disabled = false; btn.textContent = 'Update password';
  }
}

// ---------- notifications ----------
async function onToggle(btn, on) {
  if (!ensureAccount()) return;
  const key = btn.dataset.key;
  btn.disabled = true;
  try {
    const saved = await saveNotification({key, on});
    if (!ensureAccount()) return;
    profile.notificationsEnabled = saved.notificationsEnabled;
  } catch {
    if (!ensureAccount()) return;
    btn.classList.toggle('is-on', !on); // put it back, the save did not happen
    btn.setAttribute('aria-checked', String(!on));
    toast('We couldn’t save that. Try again.');
  } finally {
    btn.disabled = false;
    if (!leaving) btn.focus();
  }
}

// ---------- events ----------
$('#pf').addEventListener('submit', (e) => {
  if (e.target.id === 'acc-form') return onSaveAccount(e);
  if (e.target.id === 'pw-form') return onChangePassword(e);
});
$('#pf').addEventListener('click', async (e) => {
  const retry = e.target.closest('#pf-summary-retry');
  if (!retry || retry.disabled) return;
  retry.disabled = true;
  retry.textContent = 'Loading…';
  await loadFitnessSummary();
  $('#pf-summary')?.querySelector('a, button')?.focus();
});

// ---------- start ----------
async function loadSettings() {
  if (!ensureAccount()) return;
  try {
    const settings = await getProfile();
    if (!ensureAccount()) return;
    profile = settings;
    render();
    paintIdentity();
    if (new URLSearchParams(location.search).has('rebuilt')) {
      history.replaceState(null, '', location.pathname);
      toast('Your plans were rebuilt. Your schedule now matches.');
    }
    await loadFitnessSummary();
  } catch (error) {
    if (!ensureAccount()) return;
    if (error?.code === 'UNAUTHORIZED' || error?.status === 401 || error?.status === 403) {
      clearSession();
      location.href = '../auth/login.html';
    } else renderError();
  }
}

async function refreshPhoto() {
  if (!ensureAccount() || !profile) return;
  try {
    const latest = await getProfile();
    if (!ensureAccount()) return;
    profile.details = latest.details;
    if ($('#pp-card')) $('#pp-card').outerHTML = publicCardHtml(profile);
  } catch { ensureAccount(); }
}

window.addEventListener('storage', event => {
  if (event.key === 'kratos_auth' || event.key === null) ensureAccount();
});
window.addEventListener('pagehide', event => {
  if (event.persisted) $('#pf').hidden = true;
  const current = $('#pw-current'), next = $('#pw-next');
  if (current) current.value = '';
  if (next) next.value = '';
});
window.addEventListener('pageshow', (e) => {
  if (!e.persisted || !ensureAccount()) return;
  $('#pf').hidden = false;
  if (profile && !USE_MOCK) {
    refreshPhoto();
    loadFitnessSummary();
  }
});
if (!USE_MOCK) document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshPhoto();
});

await loadSettings();
