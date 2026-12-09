// Profile settings (10): account, password, plan summary, notifications, export and delete. UI only: data comes from services/profile.service.js (mock for now).
import {$, esc} from '../core/utils.js';
import {requireAuth, getSession, setSession, clearSession} from '../core/auth.js';
import {USE_MOCK} from '../core/config.js';
import {mountSidebar} from '../components/sidebar.js';
import {toast} from '../components/toast.js';
import {openDialog} from '../components/dialog.js';
import {initToggles} from '../components/toggle.js';
import {getProfile, saveAccount, changePassword, saveNotification, requestExport, deleteAccount} from '../services/profile.service.js';

requireAuth(); // TODO: backend: also enforce this on the server
if (!USE_MOCK && location.hash) history.replaceState(null, '', location.pathname);

mountSidebar('profile', {user: {name: getSession()?.name || 'Alex Morgan'}});

const NOTIFS = [['workoutReminders', 'Workout reminders'], ['scheduleChanges', 'Schedule changes']];
const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
let profile = null;

// ---------- drawing ----------
function field(id, label, input, hint = '') {
  return `<div class="field pf-field"><label for="${id}">${label}</label>${input}${hint}<p class="pf-err" id="${id}-err" role="alert" hidden></p></div>`;
}

function render() {
  const p = profile;
  $('#pf').innerHTML = `
    <div class="pf-col">
      <section class="card pf-card" aria-labelledby="acc-title">
        <h2 class="pf-title" id="acc-title">Account details</h2>
        <form id="acc-form" novalidate>
          ${field('acc-name', 'Full name', `<input class="input" id="acc-name" type="text" autocomplete="name" maxlength="60" value="${esc(p.name)}" aria-describedby="acc-name-err">`)}
          ${field('acc-email', 'Email address', `<input class="input" id="acc-email" type="email" autocomplete="email" value="${esc(p.email)}" aria-describedby="acc-email-err">`)}
          ${field('acc-timezone', 'Timezone for reminders', `<input class="input" id="acc-timezone" type="text" value="${esc(p.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)}" placeholder="e.g. Asia/Manila" aria-describedby="acc-timezone-err">`)}
          <button class="btn btn--primary pf-btn" type="submit" id="acc-save">Save changes</button>
        </form>
      </section>

      <section class="card pf-card" aria-labelledby="pw-title">
        <h2 class="pf-title" id="pw-title">Password</h2>
        <form id="pw-form" novalidate>
          ${field('pw-current', 'Current password', '<input class="input" id="pw-current" type="password" autocomplete="current-password" placeholder="••••••••••" aria-describedby="pw-current-err">')}
          ${field('pw-next', 'New password', '<input class="input" id="pw-next" type="password" autocomplete="new-password" placeholder="At least 8 characters and a number" aria-describedby="pw-next-err">')}
          <button class="btn pf-btn pf-btn--outline" type="submit" id="pw-save">Update password</button>
        </form>
      </section>
    </div>

    <div class="pf-col">
      ${USE_MOCK ? `<section class="card pf-card" aria-labelledby="plan-title">
        <h2 class="pf-title" id="plan-title">Your fitness plan</h2>
        <span class="pf-pill">${esc(p.plan.label)}</span>
        <ul class="pf-plan">
          <li>${esc(p.plan.body)}</li>
          <li>${esc(p.plan.schedule)}</li>
          <li>${esc(p.plan.equipment)}</li>
        </ul>
        <a class="btn pf-btn pf-btn--outline" href="update-assessment.html">Update assessment</a>
        <p class="pf-note">Updating refreshes your workout and nutrition plans.</p>
      </section>` : `<section class="card pf-card" aria-labelledby="assessment-title">
        <h2 class="pf-title" id="assessment-title">Fitness assessment</h2>
        <p class="pf-note">Save or edit your answers. Nutrition, workout and schedule plans are not available yet.</p>
        <a class="btn pf-btn pf-btn--outline" href="../onboarding/assessment.html">Open assessment</a>
      </section>`}

      <section class="card pf-card" aria-labelledby="mail-title">
        <h2 class="pf-title" id="mail-title">Email notifications</h2>
        <ul class="pf-switches">${(USE_MOCK ? NOTIFS : [['notificationsEnabled', 'Email notifications']]).map(([key, label]) => `
          <li><span id="sw-${key}">${label}</span>
          <button class="toggle ${(USE_MOCK ? p.notifications[key] : p.notificationsEnabled) ? 'is-on' : ''}" type="button" role="switch" aria-checked="${USE_MOCK ? p.notifications[key] : p.notificationsEnabled}" aria-labelledby="sw-${key}" data-key="${key}"></button></li>`).join('')}
      </ul>
      </section>

      ${USE_MOCK ? `<section class="card pf-card" aria-labelledby="data-title">
        <h2 class="pf-title" id="data-title">Your data</h2>
        <div class="pf-data">
          <button class="btn pf-btn pf-btn--outline" type="button" id="export-btn">Export my data</button>
          <button class="pf-danger" type="button" id="delete-btn">Delete account</button>
        </div>
      </section>` : ''}
    </div>`;
  $('#pf').setAttribute('aria-busy', 'false');
  initToggles($('#pf'), onToggle);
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
  const name = $('#acc-name').value.trim();
  const email = $('#acc-email').value.trim();
  const timezone = $('#acc-timezone').value.trim();
  clearErrors('acc-name', 'acc-email', 'acc-timezone');
  if (!name) { setError('acc-name', 'Enter your name.'); $('#acc-name').focus(); return; }
  if (!EMAIL_OK.test(email)) { setError('acc-email', 'Enter a valid email address.'); $('#acc-email').focus(); return; }
  try { new Intl.DateTimeFormat('en', {timeZone: timezone}); }
  catch { setError('acc-timezone', 'Enter a valid timezone, such as Asia/Manila.'); $('#acc-timezone').focus(); return; }
  if (name === profile.name && email === profile.email && timezone === profile.timezone) { toast('No changes to save.'); return; }
  const btn = $('#acc-save');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const saved = await saveAccount({name, email, timezone});
    profile.name = saved.name; profile.email = saved.email; profile.timezone = saved.timezone;
    $('#acc-name').value = saved.name; $('#acc-email').value = saved.email;
    if (USE_MOCK) setSession({...getSession(), name: saved.name, email: saved.email});
    toast(saved.pendingEmail ? 'Details saved. Confirm your new email before it changes.' : 'Account details saved.');
  } catch (err) {
    if (err?.code === 'EMAIL_TAKEN') { setError('acc-email', 'That email is already in use.'); $('#acc-email').focus(); }
    else toast(USE_MOCK ? 'We couldn’t save your details. Try again in a moment.' : 'Some details may have saved. Reload to check before trying again.');
  } finally {
    btn.disabled = false; btn.textContent = 'Save changes';
  }
}

// ---------- password ----------
async function onChangePassword(e) {
  e.preventDefault();
  const current = $('#pw-current').value;
  const next = $('#pw-next').value;
  clearErrors('pw-current', 'pw-next');
  if (!current) { setError('pw-current', 'Enter your current password.'); $('#pw-current').focus(); return; }
  if (next.length < 8 || !/\d/.test(next)) { setError('pw-next', 'Use at least 8 characters and a number.'); $('#pw-next').focus(); return; }
  const btn = $('#pw-save');
  btn.disabled = true; btn.textContent = 'Updating…';
  try {
    await changePassword({current, next});
    $('#pw-current').value = ''; $('#pw-next').value = '';
    toast('Password updated.');
  } catch (err) {
    if (err?.code === 'WRONG_PASSWORD') { setError('pw-current', 'That isn’t your current password.'); $('#pw-current').focus(); }
    else if (err?.code === 'WEAK_PASSWORD') { setError('pw-next', 'Use at least 8 characters and a number.'); $('#pw-next').focus(); }
    else toast('We couldn’t update your password. Try again in a moment.');
  } finally {
    btn.disabled = false; btn.textContent = 'Update password';
  }
}

// ---------- notifications ----------
async function onToggle(btn, on) {
  const key = btn.dataset.key;
  btn.disabled = true;
  try {
    await saveNotification({key, on});
    if (!USE_MOCK) profile.notificationsEnabled = on;
  } catch {
    btn.classList.toggle('is-on', !on); // put it back, the save did not happen
    btn.setAttribute('aria-checked', String(!on));
    toast('We couldn’t save that. Try again.');
  } finally {
    btn.disabled = false;
    btn.focus();
  }
}

// ---------- export (10d) ----------
function openExport(trigger) {
  const dlg = openDialog({trigger});
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Export my data</h2>
    <p class="dlg__sub">We’ll prepare a file with your account details,<br>plans and posts, then email you a download link.</p>
    <p class="pf-err pf-err--dlg" id="ex-error" role="alert" hidden></p>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" id="ex-go">Request my data</button></div>`);
  const go = dlg.el.querySelector('#ex-go');
  go.addEventListener('click', async () => {
    go.disabled = true; go.textContent = 'Requesting…';
    dlg.lock(true);
    try {
      const {email} = await requestExport();
      dlg.lock(false);
      dlg.close();
      toast(`We’ll email a download link to ${email}.`);
    } catch {
      dlg.lock(false);
      go.disabled = false; go.textContent = 'Request my data';
      const err = dlg.el.querySelector('#ex-error');
      err.textContent = 'We couldn’t start the export. Try again in a moment.';
      err.hidden = false;
    }
  });
}

// ---------- delete (10e) ----------
function openDelete(trigger) {
  const dlg = openDialog({trigger});
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Delete your account?</h2>
    <p class="dlg__sub">This permanently removes your account, plans,<br>workout history and posts. This can’t be undone.</p>
    <label class="dlg__label" for="del-confirm">Type DELETE to confirm</label>
    <input class="input pf-confirm" id="del-confirm" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="del-error">
    <p class="pf-err pf-err--dlg" id="del-error" role="alert" hidden></p>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" id="del-go" disabled>Delete account</button></div>`);
  const input = dlg.el.querySelector('#del-confirm');
  const go = dlg.el.querySelector('#del-go');
  input.addEventListener('input', () => { go.disabled = input.value.trim() !== 'DELETE'; });
  go.addEventListener('click', async () => {
    go.disabled = true; go.textContent = 'Deleting…'; input.disabled = true;
    dlg.lock(true);
    try {
      await deleteAccount({confirm: 'DELETE'});
      clearSession(); // TODO: backend: the server ends the session. Also clear any other saved local mock data here if you add more.
      location.href = '../../index.html';
    } catch {
      dlg.lock(false);
      input.disabled = false; go.disabled = false; go.textContent = 'Delete account';
      const err = dlg.el.querySelector('#del-error');
      err.textContent = 'We couldn’t delete your account. Nothing was changed. Try again.';
      err.hidden = false;
    }
  });
}

// ---------- events ----------
$('#pf').addEventListener('submit', (e) => {
  if (e.target.id === 'acc-form') onSaveAccount(e);
  else if (e.target.id === 'pw-form') onChangePassword(e);
});
$('#pf').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b?.id === 'export-btn') openExport(b);
  else if (b?.id === 'delete-btn') openDelete(b);
});

// ---------- start ----------
try {
  profile = await getProfile();
  render();
  if (new URLSearchParams(location.search).has('rebuilt')) { // coming back from Update assessment
    history.replaceState(null, '', location.pathname);
    toast('Your plans were rebuilt. Your schedule now matches.');
  }
} catch (error) {
  if (error?.code === 'UNAUTHORIZED' || error?.status === 401 || error?.status === 403) {
    clearSession();
    location.href = '../auth/login.html';
  } else renderError();
}
