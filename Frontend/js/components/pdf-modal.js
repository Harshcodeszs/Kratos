// "Download your plan" dialog (06e) and its "Preparing your PDF" state (06f). Used by every page with a Download PDF button.
// openPdfModal({trigger, workoutSummary, download})
//   trigger        - the button that opened it (gets focus back on close)
//   workoutSummary - e.g. '3 training days · 18 exercises'
//   download       - async ({include: {workout, nutrition}}) => void; the page passes services/plan.service.js downloadPlanPdf
import {toast} from './toast.js';
import {loadingRing} from './loading.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const CHECK = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

export function openPdfModal({trigger, workoutSummary = '', download, verify, origin = 'nutrition'}) {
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
  let requireRecheck = Boolean(verify);
  let revision = null;
  let available = {workout: !verify, nutrition: !verify};
  let selection = {workout: origin === 'workout', nutrition: origin === 'nutrition'};
  const controller = new AbortController();

  const close = () => {
    cancelled = true;
    controller.abort();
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
  function showConfirm(error = '') {
    modal.setAttribute('aria-busy', 'false');
    $m('#pdf-title').textContent = 'Download your plan';
    $m('#pdf-sub').textContent = 'A PDF you can keep, print or take to the gym.';
    $m('#pdf-side').innerHTML = `
      ${error ? `<p class="pdf-modal__error" role="alert">${esc(error)}</p>` : ''}
      <p class="pdf-modal__include">Include verified active plans</p>
      <label class="pdf-option"><input type="checkbox" id="inc-workout" ${selection.workout && available.workout ? 'checked' : ''} ${available.workout ? '' : 'disabled'}><span class="pdf-option__box">${CHECK}</span>
        <span><strong>Workout plan</strong><small>${available.workout ? esc(workoutSummary || 'Original saved routine') : 'Not available as a verified active plan'}</small></span></label>
      <label class="pdf-option"><input type="checkbox" id="inc-nutrition" ${selection.nutrition && available.nutrition ? 'checked' : ''} ${available.nutrition ? '' : 'disabled'}><span class="pdf-option__box">${CHECK}</span>
        <span><strong>Nutrition targets</strong><small>${available.nutrition ? 'Calories, protein, carbs and fat' : 'Not available as verified active targets'}</small></span></label>
      <p class="pdf-modal__fine">Estimates only. General guidance, not medical advice.<br>Contains your current plan as of today.</p>`;
    const go = $m('#pdf-go');
    go.textContent = requireRecheck ? 'Check plans again' : 'Download PDF';
    const sync = () => { go.disabled = !requireRecheck && !(available.workout && $m('#inc-workout').checked
      || available.nutrition && $m('#inc-nutrition').checked); };
    modal.querySelectorAll('.pdf-option input').forEach((i) => i.addEventListener('change', sync));
    sync();
    go.onclick = requireRecheck ? checkPlans : startPreparing;
    (available[origin] ? $m(`#inc-${origin}`) : $m('#pdf-cancel')).focus();
  }

  async function checkPlans() {
    if (busy || cancelled) return;
    busy = true;
    modal.setAttribute('aria-busy', 'true');
    $m('#pdf-title').textContent = 'Checking your active plans';
    $m('#pdf-sub').textContent = 'Only saved, active plans can be exported.';
    $m('#pdf-side').innerHTML = `${loadingRing()}<p role="status" aria-live="polite">Checking your saved assessment and plan states…</p>`;
    $m('#pdf-go').disabled = true;
    $m('#pdf-go').textContent = 'Checking…';
    $m('#pdf-cancel').focus();
    try {
      const context = await verify({signal: controller.signal});
      if (cancelled) return;
      if (context.stale || context.assessment !== 'verified' || !Number.isInteger(context.revision)) {
        throw Object.assign(Error('Recheck assessment'), {code: 'STALE_ASSESSMENT'});
      }
      revision = context.revision;
      available = Object.fromEntries(['workout', 'nutrition'].map(kind =>
        [kind, context[kind]?.state === 'active' && Boolean(context[kind].plan)]));
      if (available.workout) {
        const days = context.workout.plan.days;
        workoutSummary = `${days.length} training days · ${days.reduce((count, day) => count + day.exercises.length, 0)} exercises`;
      }
      requireRecheck = false;
      showConfirm(available.workout || available.nutrition ? '' : 'No verified active plans are available. Open your plan pages to check their status.');
    } catch (error) {
      if (cancelled) return;
      requireRecheck = true;
      available = {workout: false, nutrition: false};
      showConfirm(error.code === 'STALE_ASSESSMENT'
        ? 'Your assessment changed or could not be verified. Check your saved plans again.'
        : 'We couldn’t verify your active plans. Check again to retry.');
    } finally {
      busy = false;
    }
  }

  // ---- 06f: preparing ----
  async function startPreparing() {
    if (busy) return;
    busy = true;
    selection = {workout: available.workout && $m('#inc-workout').checked, nutrition: available.nutrition && $m('#inc-nutrition').checked};
    if (!selection.workout && !selection.nutrition) { busy = false; return; }
    const include = {...selection};
    modal.setAttribute('aria-busy', 'true');
    const what = include.workout && include.nutrition ? 'Your workout plan and nutrition targets are' : include.workout ? 'Your workout plan is' : 'Your nutrition targets are';
    $m('#pdf-title').textContent = 'Preparing your PDF';
    $m('#pdf-sub').textContent = 'Exporting your saved plan. No new plan is generated.';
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
    try {
      const result = await download({include, assessmentRevision: revision, signal: controller.signal});
      if (cancelled) return;
      if (!result?.started && !result?.mock) throw Error('Download not started');
      close();
      toast(result.mock ? 'PDF demo only: no file was created.' : 'Your PDF download has started.');
    } catch (error) {
      if (cancelled) return;
      busy = false;
      requireRecheck = error.status === 409 || [401, 403].includes(error.status);
      showConfirm(error.status === 409 ? 'Your plans changed. Check them again before downloading.'
        : [401, 403].includes(error.status) ? 'Your session or access changed. Sign in and check your plans again.'
        : error.code === 'PDF_LIMIT' ? 'This saved plan exceeds the supported PDF limits. Review it before retrying.'
        : 'We couldn’t prepare your PDF. Your selection is kept; try again.');
    }
  }

  if (verify) void checkPlans();
  else showConfirm();
}
