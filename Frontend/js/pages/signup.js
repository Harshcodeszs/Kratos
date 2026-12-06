// Signup page (0.2-registration + validation/error states). UI only: accounts are mocked in services/auth.service.js.
import {$} from '../core/utils.js';
import {setSession} from '../core/auth.js';
import {signup, loginWithGoogle, ROUTES} from '../services/auth.service.js';
import {initAuthVideo, initPasswordToggles, isEmail, setError, clearError, clearOnInput, setBusy} from '../components/auth_form.js';

const form = $('#signup-form');
const name = $('#name');
const email = $('#email');
const password = $('#password');
const terms = $('#terms');
const submit = $('#signup-submit');
const googleBtn = $('#google-btn');
const alertBox = $('#signup-alert');
const fields = [name, email, password, terms];

initAuthVideo();
initPasswordToggles();
clearOnInput(...fields);
name.focus();

function validate() {
  let first = null;
  const fail = (input, msg) => { setError(input, msg); first ??= input; };

  if (name.value.trim().length < 2) fail(name, 'Enter your full name.');

  if (!email.value.trim()) fail(email, 'Enter your email address.');
  else if (!isEmail(email.value.trim())) fail(email, 'Enter a valid email address, like name@example.com.');

  if (!password.value) fail(password, 'Create a password.');
  else if (password.value.length < 8) fail(password, 'Your password needs at least 8 characters.');
  else if (!/\d/.test(password.value)) fail(password, 'Add at least one number to your password.');

  if (!terms.checked) fail(terms, 'Agree to the Terms and Privacy Policy to continue.');

  first?.focus();
  return !first;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  alertBox.hidden = true;
  fields.forEach(clearError);
  if (!validate()) return;

  googleBtn.disabled = true;
  setBusy(submit, true, 'Creating account…');
  try {
    const res = await signup({name: name.value, email: email.value, password: password.value});
    // TODO: backend: the server should set the session (httpOnly cookie). Until then the mock session lives in localStorage.
    setSession(res.user);
    location.href = res.redirect ?? ROUTES.assessment; // new user -> fitness assessment
  } catch (err) {
    setBusy(submit, false);
    googleBtn.disabled = false;
    if (err.code === 'EMAIL_TAKEN') {
      const msg = document.createDocumentFragment();
      const link = document.createElement('a');
      link.href = 'login.html';
      link.textContent = 'Log in instead';
      msg.append('An account with this email already exists. ', link, '.');
      setError(email, msg);
      email.focus();
    } else {
      setError(email, 'We couldn’t create your account. Try again in a moment.');
    }
  }
});

function showAlert(title, text) {
  $('#signup-alert-title').textContent = title;
  $('#signup-alert-text').textContent = text;
  alertBox.hidden = false;
}

// Continue with Google (mock). TODO: backend: replace with the real Google sign-in, see loginWithGoogle() in services/auth.service.js.
// The Terms box must be ticked first, same as the email form. An existing Google account is simply signed in.
googleBtn.addEventListener('click', async () => {
  alertBox.hidden = true;
  fields.forEach(clearError);
  if (!terms.checked) {
    setError(terms, 'Agree to the Terms and Privacy Policy to continue.');
    terms.focus();
    return;
  }
  submit.disabled = true;
  setBusy(googleBtn, true, 'Connecting to Google…');
  try {
    const res = await loginWithGoogle({simulate: new URLSearchParams(location.search).get('google')}); // ?google=cancel|fail: mock test knobs
    setSession(res.user);
    location.href = res.redirect ?? ROUTES.assessment; // new Google account -> fitness assessment, existing one -> its usual landing screen
  } catch (err) {
    setBusy(googleBtn, false);
    submit.disabled = false;
    if (err.code === 'GOOGLE_CANCELLED') showAlert('Google sign-up was cancelled.', 'Try again, or create your account with your email.');
    else showAlert('We couldn’t connect to Google.', 'Check your connection and try again in a moment.');
  }
});