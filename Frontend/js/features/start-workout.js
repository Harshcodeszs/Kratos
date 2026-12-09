// Shared feature: the "Starting workout..." screen shown for a moment before the workout session opens.
// Use: call initStartWorkout() once on a page, then mark any link to the session like this:
//   <a href="workout-session.html?day=pull" data-start-workout data-session-title="Pull Day">Start workout</a>
// Without JavaScript (or with ctrl/cmd/middle click) the link simply works as a normal link.
import {esc} from '../core/utils.js';

const DELAY_MS = 600; // how long the screen stays before the session opens (500-700 ms feels deliberate but not slow)
const LOGO = '../../assets/images/kratos-k-logo.png'; // all app pages live in pages/app/

let overlay = null;
let starting = false;
let timer = 0;

/** The status region is created once and kept in the page, so screen readers announce the text when it changes. */
function ensureOverlay() {
  if (overlay) return overlay;
  overlay = document.createElement('div');
  overlay.className = 'start-overlay';
  overlay.setAttribute('role', 'status');
  overlay.setAttribute('aria-live', 'polite');
  overlay.setAttribute('aria-atomic', 'true');
  overlay.hidden = true;
  overlay.innerHTML = `<div class="start-overlay__box">
    <img class="start-overlay__logo" src="${esc(LOGO)}" alt="" width="64">
    <p class="start-overlay__msg"></p>
    <p class="start-overlay__title"></p>
    <div class="start-overlay__bar" aria-hidden="true"><span></span></div>
  </div>`;
  document.body.append(overlay);
  return overlay;
}

/** Put everything back (used when the browser restores this page from its back/forward cache). */
function reset() {
  clearTimeout(timer);
  starting = false;
  if (overlay) {
    overlay.classList.remove('is-on');
    overlay.hidden = true;
    overlay.querySelector('.start-overlay__msg').textContent = '';
    overlay.querySelector('.start-overlay__title').textContent = '';
  }
  document.querySelector('.app-shell')?.removeAttribute('inert');
}

/** Show the screen, wait, then open the session. A second call while it is running does nothing. */
export function startWorkout(href, title = '', delay = DELAY_MS) {
  if (starting) return;
  starting = true;
  const el = ensureOverlay();
  el.style.setProperty('--start-ms', `${delay}ms`);
  document.querySelector('.app-shell')?.setAttribute('inert', ''); // nothing behind the screen can be clicked or tabbed to
  el.hidden = false;
  void el.offsetWidth; // let the browser draw the hidden -> visible change so the fade-in plays
  el.classList.add('is-on');
  requestAnimationFrame(() => { // text is added after the region is visible, so it is announced
    el.querySelector('.start-overlay__msg').textContent = 'Starting workout...';
    el.querySelector('.start-overlay__title').textContent = title;
  });
  // TODO: backend: POST /workout-session/:dayId/start could run here while the screen shows (create or resume the session).
  // Open the session when it answers, but never sooner than `delay`; on failure call reset() and show an error toast.
  timer = setTimeout(() => { window.location.href = href; }, delay);
}

export function initStartWorkout({delay = DELAY_MS} = {}) {
  ensureOverlay();
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[data-start-workout]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.target && a.target !== '_self') return;
    e.preventDefault();
    startWorkout(a.href, a.dataset.sessionTitle || '', delay);
  });
  // Back button after the session opened: the old page comes back from the cache, so remove the screen
  window.addEventListener('pageshow', (e) => { if (e.persisted) reset(); });
}