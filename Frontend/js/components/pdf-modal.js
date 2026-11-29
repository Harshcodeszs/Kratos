// "Download your plan" dialog (06e) and its "Preparing your PDF" state (06f). Used by every page with a Download PDF button.
// openPdfModal({trigger, workoutSummary, download})
//   trigger        - the button that opened it (gets focus back on close)
//   workoutSummary - e.g. '3 training days · 18 exercises'
//   download       - async ({include: {workout, nutrition}}) => void; the page passes services/plan.service.js downloadPlanPdf
import {toast} from './toast.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const CHECK = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

export function openPdfModal({trigger, workoutSummary = '', download}) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal pdf-modal" role="dialog" aria-modal="true" aria-labelledby="pdf-title" aria-describedby="pdf-sub">
        <h2 class="pdf-modal__title" id="pdf-title"></h2>
        <p class="muted" id="pdf-sub"></p>
        <div class="pdf-modal__body">
          <div class="pdf-doc" aria-hidden="true">
            <div class="pdf-doc__bar">KRATOS</div>
            <div class="pdf-doc__page"><b>Your plan</b>${'<i></i>'.repeat(8)}<span></span></div>
          </div>
          <div class="pdf-modal__side" id="pdf-side"></div>
        </div>
        <div class="pdf-modal__actions">
          <button class="btn" type="button" id="pdf-cancel">Cancel</button>
          <button class="btn btn--primary" type="button" id="pdf-go"></button>
        </div>
      </div>
    </div>`;
  const backdrop = root.querySelector('.modal-backdrop');
  const modal = root.querySelector('.modal');
  const $m = (s) => modal.querySelector(s);
  let cancelled = false;
  let busy = false;

  const close = () => {
    cancelled = true;
    document.removeEventListener('keydown', onKey);
    root.innerHTML = '';
    trigger?.focus();
  };
  const focusables = () => [...modal.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
  function onKey(e) {
    if (e.key === 'Escape') return close();
    if (e.key !== 'Tab') return; // keep keyboard focus inside the dialog
    const f = focusables();
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  document.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
  $m('#pdf-cancel').addEventListener('click', close);

  // ---- 06e: choose what to include ----
  function showConfirm() {
    $m('#pdf-title').textContent = 'Download your plan';
    $m('#pdf-sub').textContent = 'A PDF you can keep, print or take to the gym.';
    $m('#pdf-side').innerHTML = `
      <p class="pdf-modal__include">Include</p>
      <label class="pdf-option"><input type="checkbox" id="inc-workout" checked><span class="pdf-option__box">${CHECK}</span>
        <span><strong>Workout plan</strong><small>${esc(workoutSummary)}</small></span></label>
      <label class="pdf-option"><input type="checkbox" id="inc-nutrition" checked><span class="pdf-option__box">${CHECK}</span>
        <span><strong>Nutrition targets</strong><small>Calories, protein, carbs and fat</small></span></label>
      <p class="pdf-modal__fine">Estimates only. General guidance, not medical advice.<br>Contains your current plan as of today.</p>`;
    const go = $m('#pdf-go');
    go.textContent = 'Download PDF';
    go.disabled = false;
    const sync = () => { go.disabled = !($m('#inc-workout').checked || $m('#inc-nutrition').checked); }; // at least one part
    modal.querySelectorAll('.pdf-option input').forEach((i) => i.addEventListener('change', sync));
    go.onclick = startPreparing;
    $m('#inc-workout').focus();
  }

  // ---- 06f: preparing ----
  async function startPreparing() {
    if (busy) return;
    busy = true;
    const include = {workout: $m('#inc-workout').checked, nutrition: $m('#inc-nutrition').checked};
    const what = include.workout && include.nutrition ? 'Your workout plan and nutrition targets are' : include.workout ? 'Your workout plan is' : 'Your nutrition targets are';
    $m('#pdf-title').textContent = 'Preparing your PDF';
    $m('#pdf-sub').textContent = 'This only takes a moment.';
    $m('#pdf-side').innerHTML = `
      <div role="status" aria-live="polite">
        <p class="pdf-modal__prep-title">Putting it together</p>
        <p class="pdf-modal__prep-text">${what} being added to one file.</p>
      </div>
      <div class="progress pdf-modal__progress" aria-hidden="true"><div class="progress__bar" id="pdf-bar"></div></div>
      <p class="pdf-modal__fine">Your download starts automatically.</p>`;
    const go = $m('#pdf-go');
    go.textContent = 'Preparing…';
    go.disabled = true;
    $m('#pdf-cancel').focus();
    requestAnimationFrame(() => { $m('#pdf-bar').style.width = '90%'; }); // eases toward the end while the file is built

    try {
      await download({include});
      if (cancelled) return;
      $m('#pdf-bar').style.width = '100%';
      await new Promise((r) => setTimeout(r, 250));
      if (cancelled) return;
      close();
      toast('Your plan PDF is ready (demo: no file is created yet).');
    } catch {
      if (cancelled) return;
      busy = false;
      showConfirm();
      $m('#pdf-side').insertAdjacentHTML('afterbegin', '<p class="pdf-modal__error" role="alert">We couldn’t prepare your PDF. Try again in a moment.</p>');
    }
  }

  showConfirm();
}