// Signup page (0.2-registration + validation/error states). UI only: accounts are mocked in services/auth.service.js.
import {$} from '../core/utils.js';
import {setSession} from '../core/auth.js';
import {USE_MOCK} from '../core/config.js';
import {signup, loginWithGoogle, ROUTES} from '../services/auth.service.js';
import {initAuthVideo, initPasswordToggles, isEmail, setError, clearError, clearOnInput, setBusy} from '../components/auth_form.js';

const form = $('#signup-form');
const name = $('#name');
const email = $('#email');
const password = $('#password');
const terms = $('#terms');
const submit = $('#signup-submit');
const fields = [name, email, password, terms];

initAuthVideo();
initPasswordToggles();
clearOnInput(...fields);
name.focus();

function validate() {
  let first = null;
  const fail = (input, msg) => { setError(input, msg); first ??= input; };

  if (name.value.trim().length < 2 || name.value.trim().length > 100) fail(name, 'Enter your full name (2–100 characters).');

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
  fields.forEach(clearError);
  if (!validate()) return;

  setBusy(submit, true, 'Creating account…');
  try {
    const res = await signup({name: name.value, email: email.value, password: password.value});
    if (res.pendingVerification) {
      password.value = '';
      setBusy(submit, false);
      setError(email, 'Check your email to verify your account, then log in.');
    } else {
      if (USE_MOCK) setSession(res.user);
      location.href = res.redirect ?? ROUTES.assessment;
    }
  } catch (err) {
    setBusy(submit, false);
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

const googleBtn = $('#google-btn');
const alertBox = $('#signup-alert');

if (!USE_MOCK) {
  googleBtn.disabled = false;
  googleBtn.removeAttribute('title');

  googleBtn.addEventListener('click', async () => {
    alertBox.hidden = true;
    clearError(terms);

    if (!terms.checked) {
      setError(terms, 'Agree to the Terms and Privacy Policy to continue.');
      terms.focus();
      return;
    }

    setBusy(googleBtn, true, 'Connecting to Google…');

    try {
      await loginWithGoogle({remember: false});
    } catch {
      setBusy(googleBtn, false);

      $('#signup-alert-title').textContent = 'Google sign-up failed.';
      $('#signup-alert-text').textContent = 'Please try again.';
      alertBox.hidden = false;
    }
  });
}
