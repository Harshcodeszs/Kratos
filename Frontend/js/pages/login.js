// Login page (0.2-login, 0.2e-login-error). UI only: credentials are checked against mock data in services/auth.service.js.
import {$} from '../core/utils.js';
import {setSession} from '../core/auth.js';
import {login, loginWithGoogle, ROUTES} from '../services/auth.service.js';
import {initAuthVideo, initPasswordToggles, isEmail, setError, clearError, clearOnInput, setBusy} from '../components/auth_form.js';

const form = $('#login-form');
const email = $('#email');
const password = $('#password');
const remember = $('#remember');
const submit = $('#login-submit');
const alertBox = $('#login-alert');
const googleBtn = $('#google-btn');

initAuthVideo();
initPasswordToggles();
clearOnInput(email, password);
email.focus();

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

  googleBtn.disabled = true;
  setBusy(submit, true, 'Logging in…');
  try {
    const res = await login({email: email.value, password: password.value, remember: remember.checked});
    // TODO: backend: the server should set the session (httpOnly cookie). Until then the mock session lives in localStorage.
    setSession({...res.user, remember: remember.checked});
    location.href = res.redirect ?? ROUTES.dashboard; // returning user -> dashboard
  } catch (err) {
    setBusy(submit, false);
    googleBtn.disabled = false;
    if (err.code === 'INVALID_CREDENTIALS') {
      showAlert('Email or password doesn’t match.', {before: 'Try again or ', link: 'reset your password', after: '.'});
      password.value = '';
      password.focus();
    } else {
      showAlert('We couldn’t log you in.', {before: 'Check your connection and try again in a moment.', after: ''});
    }
  }
});

// Continue with Google (mock). TODO: backend: replace with the real Google sign-in, see loginWithGoogle() in services/auth.service.js.
googleBtn.addEventListener('click', async () => {
  alertBox.hidden = true;
  [email, password].forEach(clearError);
  submit.disabled = true;
  setBusy(googleBtn, true, 'Connecting to Google…');
  try {
    const res = await loginWithGoogle({remember: remember.checked, simulate: new URLSearchParams(location.search).get('google')}); // ?google=cancel|fail: mock test knobs
    setSession({...res.user, remember: remember.checked});
    location.href = res.redirect ?? ROUTES.dashboard; // same landing rules as the email login
  } catch (err) {
    setBusy(googleBtn, false);
    submit.disabled = false;
    if (err.code === 'GOOGLE_CANCELLED') showAlert('Google sign-in was cancelled.', {before: 'Try again, or log in with your email and password.', after: ''});
    else showAlert('We couldn’t connect to Google.', {before: 'Check your connection and try again in a moment.', after: ''});
  }
});