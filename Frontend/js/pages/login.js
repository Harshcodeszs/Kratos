// Login page (0.2-login, 0.2e-login-error). UI only: credentials are checked against mock data in services/auth.service.js.
import {$} from '../core/utils.js';
import {setSession} from '../core/auth.js';
import {USE_MOCK} from '../core/config.js';
import {login, loginWithGoogle, ROUTES} from '../services/auth.service.js';
import {initAuthVideo, initPasswordToggles, isEmail, setError, clearError, clearOnInput, setBusy} from '../components/auth_form.js';

const form = $('#login-form');
const email = $('#email');
const password = $('#password');
const remember = $('#remember');
const submit = $('#login-submit');
const alertBox = $('#login-alert');

initAuthVideo();
initPasswordToggles();
clearOnInput(email, password);
email.focus();
if (!USE_MOCK && location.hash) {
  // Supabase has already verified the link before redirecting here; do not
  // keep temporary credentials in the URL or treat them as a local session.
  history.replaceState(null, '', location.pathname);
}

function showAlert(title, text) {
  $('#login-alert-title').textContent = title;
  const el = $('#login-alert-text');
  el.replaceChildren(document.createTextNode(text.before));
  if (text.link) {
    const a = document.createElement('a');
    a.href = 'forgot-password.html';
    a.textContent = text.link;
    el.append(a);
  }
  el.append(document.createTextNode(text.after));
  alertBox.hidden = false;
}

function validate() {
  let first = null;
  const fail = (input, msg) => { setError(input, msg); first ??= input; };
  if (!email.value.trim()) fail(email, 'Enter your email address.');
  else if (!isEmail(email.value.trim())) fail(email, 'Enter a valid email address, like name@example.com.');
  if (!password.value) fail(password, 'Enter your password.');
  first?.focus();
  return !first;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  alertBox.hidden = true;
  [email, password].forEach(clearError);
  if (!validate()) return;

  setBusy(submit, true, 'Logging in…');
  try {
    const res = await login({email: email.value, password: password.value, remember: remember.checked});
    if (USE_MOCK) setSession({...res.user, remember: remember.checked});
    location.href = res.redirect ?? ROUTES.dashboard; // returning user -> dashboard
  } catch (err) {
    setBusy(submit, false);
    if (err.code === 'INVALID_CREDENTIALS') {
      showAlert('Email or password doesn’t match.', {before: 'Try again or ', link: 'reset your password', after: '.'});
      password.value = '';
      password.focus();
    } else {
      showAlert('We couldn’t log you in.', {before: 'Check your connection and try again in a moment.', after: ''});
    }
  }
});


const googleBtn = $('#google-btn');

if (!USE_MOCK) {
  googleBtn.disabled = false;
  googleBtn.removeAttribute('title');

  googleBtn.addEventListener('click', async () => {
    alertBox.hidden = true;
    setBusy(googleBtn, true, 'Connecting to Google…');

    try {
      await loginWithGoogle({
        remember: remember.checked,
      });
    } catch {
      setBusy(googleBtn, false);

      showAlert('Google sign-in failed.', {
        before: 'Please try again.',
        after: '',
      });
    }
  });
}