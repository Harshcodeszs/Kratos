// Reset password (opened from the emailed link: reset-password.html?token=...). UI only: nothing is really changed.
// States: checking the link -> form -> success, or "link expired". Data calls live in services/auth.service.js.
import {$, $$} from '../core/utils.js';
import {checkResetToken, resetPassword, recoveryToken} from '../services/auth.service.js';
import {USE_MOCK} from '../core/config.js';
import {initPasswordToggles, setError, clearError, clearOnInput, setBusy} from '../components/auth_form.js';

const token = USE_MOCK ? new URLSearchParams(location.search).get('token') : recoveryToken(location.hash);
if (!USE_MOCK && location.hash) history.replaceState(null, '', location.pathname);

const form = $('#reset-form');
const password = $('#password');
const confirm = $('#confirm');
const submit = $('#reset-submit');
const alertBox = $('#reset-alert');
const views = {check: $('#check-view'), reset: $('#reset-view'), expired: $('#expired-view'), done: $('#done-view')};

initPasswordToggles();
clearOnInput(password, confirm);

function show(name, focusSel) {
  Object.entries(views).forEach(([k, el]) => { el.hidden = k !== name; });
  $(focusSel)?.focus();
}

// ---- live password rules ----
const RULES = {
  length: (v) => v.length >= 8,
  number: (v) => /\d/.test(v),
};
function updateRules() {
  $$('#password-rules li').forEach((li) => {
    const met = RULES[li.dataset.rule](password.value);
    li.dataset.met = String(met);
    li.querySelector('.sr-only').textContent = met ? ' (done)' : ' (not done yet)';
  });
}
password.addEventListener('input', updateRules);
updateRules();

// ---- submit ----
function validate() {
  let first = null;
  const fail = (input, msg) => { setError(input, msg); first ??= input; };

  if (!password.value) fail(password, 'Enter a new password.');
  else if (password.value.length < 8) fail(password, 'Your password needs at least 8 characters.');
  else if (!/\d/.test(password.value)) fail(password, 'Add at least one number to your password.');

  if (!confirm.value) fail(confirm, 'Confirm your new password.');
  else if (confirm.value !== password.value) fail(confirm, 'The passwords don’t match.');

  first?.focus();
  return !first;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  alertBox.hidden = true;
  clearError(password);
  clearError(confirm);
  if (!validate()) return;

  setBusy(submit, true, 'Updating…');
  try {
    await resetPassword({token, password: password.value});
    // TODO: backend: the server ends the person's other sessions. Nothing to clear here: this page never logged them in.
    password.value = confirm.value = '';
    show('done', '#done-title');
  } catch (err) {
    setBusy(submit, false);
    if (err.code === 'TOKEN_INVALID') show('expired', '#expired-title');
    else if (err.code === 'REUSED_PASSWORD') { setError(password, 'Choose a password you haven’t used before.'); password.focus(); }
    else if (err.code === 'WEAK_PASSWORD') { setError(password, 'That password is too easy to guess. Try a longer one.'); password.focus(); }
    else alertBox.hidden = false;
  }
});

// ---- start: check the link first, so nobody types a password for a dead link ----
try {
  await checkResetToken({token});
  show('reset', '#password');
} catch (error) {
  if (error?.code === 'NETWORK') { alertBox.hidden = false; show('check', '#check-title'); }
  else show('expired', '#expired-title');
}
