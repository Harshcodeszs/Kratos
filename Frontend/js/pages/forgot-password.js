// Forgot password (0.2c-forgot-password -> 0.2d-check-inbox). UI only: the email is never actually sent.
// The data call lives in services/auth.service.js (requestPasswordReset), the only place to change when the backend exists.
import {$} from '../core/utils.js';
import {requestPasswordReset} from '../services/auth.service.js';
import {toast} from '../components/toast.js';
import {isEmail, setError, clearError, clearOnInput, setBusy} from '../components/auth-form.js';

const RESEND_COOLDOWN = 30; // seconds before "Resend" can be used again

const form = $('#forgot-form');
const email = $('#email');
const submit = $('#forgot-submit');
const alertBox = $('#forgot-alert');
const recoverView = $('#recover-view');
const inboxView = $('#inbox-view');
const resend = $('#resend');
const resendStatus = $('#resend-status');

clearOnInput(email);
email.focus();

function showInbox() {
  recoverView.hidden = true;
  inboxView.hidden = false;
  $('#inbox-title').focus(); // move focus so screen readers announce the new state
  startCooldown();
}

let timer = null;
function startCooldown() {
  let left = RESEND_COOLDOWN;
  resend.disabled = true;
  resend.textContent = `Resend in ${left}s`;
  clearInterval(timer);
  timer = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      clearInterval(timer);
      resend.disabled = false;
      resend.textContent = 'Resend';
    } else {
      resend.textContent = `Resend in ${left}s`;
    }
  }, 1000);
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  alertBox.hidden = true;
  clearError(email);

  const value = email.value.trim();
  if (!value) { setError(email, 'Enter your email address.'); email.focus(); return; }
  if (!isEmail(value)) { setError(email, 'Enter a valid email address, like name@example.com.'); email.focus(); return; }

  setBusy(submit, true, 'Sending…');
  try {
    await requestPasswordReset({email: value});
    showInbox();
  } catch {
    alertBox.hidden = false;
  } finally {
    setBusy(submit, false);
  }
});

resend.addEventListener('click', async () => {
  resendStatus.textContent = '';
  resend.disabled = true;
  try {
    await requestPasswordReset({email: email.value.trim()});
    toast('Reset link sent again.');
    startCooldown();
  } catch {
    resendStatus.textContent = 'We couldn’t resend the link. Try again in a moment.';
    resend.disabled = false;
  }
});
