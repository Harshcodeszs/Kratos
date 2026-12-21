// Small helpers shared by the auth pages (login, signup, forgot password). UI only.

export const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

/** Background video: play unless the person prefers reduced motion; fall back to the CSS gradient if the files are missing. */
export function initAuthVideo() {
  const video = document.querySelector('.auth__video');
  if (!video) return;
  const lastSource = video.querySelector('source:last-of-type');
  const panel = video.closest('.auth__panel');
  lastSource?.addEventListener('error', () => {
    video.hidden = true;
    panel?.classList.add('is-fallback');
  });
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const sync = () => {
    if (motion.matches || document.hidden) {
      video.removeAttribute('autoplay');
      video.pause();
      return;
    }
    video.muted = true;
    video.play?.().catch(() => {});
  };
  motion.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  sync();
}

/** Wire every [data-toggle-password] button to the input named in its aria-controls. */
export function initPasswordToggles() {
  document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    const input = document.getElementById(btn.getAttribute('aria-controls'));
    if (!input) return;
    btn.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', String(show));
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  });
}

// Each input's error message lives in an element with id "<input id>-error".
export function setError(input, message) {
  const el = document.getElementById(`${input.id}-error`);
  input.setAttribute('aria-invalid', 'true');
  if (!el) return;
  el.replaceChildren(message instanceof Node ? message : document.createTextNode(message));
  el.hidden = false;
}

export function clearError(input) {
  const el = document.getElementById(`${input.id}-error`);
  input.removeAttribute('aria-invalid');
  if (!el) return;
  el.textContent = '';
  el.hidden = true;
}

/** Clear a field's error as soon as the person edits it. */
export function clearOnInput(...inputs) {
  inputs.forEach((i) => i.addEventListener(i.type === 'checkbox' ? 'change' : 'input', () => clearError(i)));
}

/** Disable the submit button and show a spinner while the (mock) request runs. */
export function setBusy(button, busy, busyLabel) {
  const label = button.querySelector('.btn__label');
  if (!button.dataset.label) button.dataset.label = label.textContent;
  button.disabled = busy;
  button.classList.toggle('is-busy', busy);
  button.setAttribute('aria-busy', String(busy));
  label.textContent = busy ? busyLabel : button.dataset.label;
}
