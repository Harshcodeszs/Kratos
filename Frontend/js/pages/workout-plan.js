// Workout plan (06). UI only: data comes from services/workout.service.js (mock for now).
import {$, $$, esc} from '../core/utils.js';
import {loadingRing, setRequestBusy} from '../components/loading.js';
import {planGeneration, setGenerationState, savedPlanDraft} from '../components/plan-generation.js';
import {USE_MOCK} from '../core/config.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {toast} from '../components/toast.js';
import {openDialog} from '../components/dialog.js';
import {openPdfModal} from '../components/pdf-modal.js';
import {openShortenDialog} from '../features/shorten-workout.js';
import {getWorkoutPlanWithSchedule, generateWorkoutPlan, getWorkoutAssessment, saveWorkoutLimitations, applyShortenedWorkout, revertShortenedWorkout, getRegenerationStatus, regeneratePlan} from '../services/workout.service.js';
import {downloadPlanPdf} from '../services/plan.service.js';
import {getSavedPlanPair} from '../services/plan-draft.service.js';
import {renderRoutineExerciseRow, routineDurationLabel,
  selectedSnapshot, shortenedTabError, variantControlsHtml, skippedWorkoutHtml, nextWorkoutVersion} from '../features/workout-routine-view.js';
import {getScheduledOccurrence, shortenedVariants,
  previewRestore, confirmRestore} from '../services/schedule.service.js';

requireAuth(); // TODO: backend: also enforce this on the server

mountSidebar('workout', {user: {name: getSession()?.name || 'Alex Morgan'}});

let plan = null;
let activeId = null;
let datedSchedule = null;
let selectedShortId = null;
let preferredShortId = null;
let selectedWorkout = null;
let variantRequest = 0;
const originalPanel = $('#wp-panel').innerHTML;
$('#pdf-btn').hidden = true;
$('#pdf-btn').disabled = true;

const day = () => plan.days.find((d) => d.id === activeId);
const FULL_DAY = {Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday'};
const weekday = (d) => FULL_DAY[d.dateLabel.split(' ')[0]] ?? 'this day';

/** Which layout a day uses: the normal plan, a shortened version being previewed, or a shortened version already in use. */
const modeOf = (d) => (!d.shortened ? 'normal' : d.shortened.committed ? 'committed' : 'preview');

// ---- the bar: day tabs (or Original / Shortened while previewing) and the sync note ----
function renderBar(d, mode) {
  const tabs = $('#wp-tabs');
  const key = mode === 'preview' ? `preview:${d.id}:${d.minutes}:${d.shortened.minutes}`
    : JSON.stringify(plan.days.map(x => [x.id, x.tab]));
  if (mode === 'preview') {
    tabs.removeAttribute('role');
    if (tabs.dataset.renderKey !== key) tabs.innerHTML = `
      <button class="wp-tab" type="button" data-act="original">Original · ${Number(d.minutes)} min</button>
      <button class="wp-tab is-active" type="button" aria-pressed="true">Shortened · ${Number(d.shortened.minutes)} min</button>`;
  } else {
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Training days');
    if (tabs.dataset.renderKey !== key) tabs.innerHTML = plan.days.map((x) => `
      <button class="wp-tab ${x.id === activeId ? 'is-active' : ''}" type="button" role="tab" id="tab-${esc(x.id)}" data-day="${esc(x.id)}"
        aria-selected="${x.id === activeId}" aria-controls="wp-panel" tabindex="${x.id === activeId ? 0 : -1}">${esc(x.tab)}</button>`).join('');
    tabs.querySelectorAll('[role="tab"]').forEach(tab => {
      const selected = tab.dataset.day === activeId;
      tab.classList.toggle('is-active', selected);
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
  }
  tabs.dataset.renderKey = key;
  $('#wp-sync').textContent = '';
  const note = !USE_MOCK ? 'Original routine · Dated changes stay with your schedule'
    : mode === 'normal' ? (plan.syncedWithSchedule ? 'Synced with your schedule' : '') : `Only ${d.dateLabel} changes`;
  if (note) $('#wp-sync').innerHTML = `<span class="wp-sync__dot" aria-hidden="true">●</span> ${esc(note)}`;
}

// ---- the red banner ----
function renderBanner(d, mode) {
  const s = d.shortened;
  const realShort = !USE_MOCK && selectedShortId && selectedWorkout;
  const when = d.status === 'done' ? 'Done' : d.timeLabel;
  let title, line1, line2, actions;
  if (mode === 'normal' || !USE_MOCK) {
    title = realShort ? `${d.title} · Shortened` : d.title;
    line1 = [d.focus, realShort ? selectedWorkout.date : d.dateLabel, realShort ? '' : when].filter(Boolean).join(' · ');
    line2 = `${Number(d.minutes)} minutes · ${d.exercises.length} exercises · ${plan.equipment}`;
    actions = !USE_MOCK ? '' : `<button class="btn btn--outline-light" type="button" id="shorten-btn">Shorten workout</button>
               <a class="btn btn--white" href="workout-session.html?day=${encodeURIComponent(d.id)}">Start workout</a>`;
    if (!USE_MOCK) {
      line2 = realShort
        ? `${Number(selectedWorkout.minutes)} minutes · ${selectedWorkout.exercises.length} exercises`
        : routineDurationLabel(d);
      if (realShort) actions = '<button class="btn btn--outline-light" type="button" id="wp-restore">Restore original</button>';
      const training = datedSchedule?.occurrences.find((row) =>
        row.routine_day_id === d.id && row.scheduled_date === datedSchedule.today
        && row.status === 'planned');
      if (training && (!selectedShortId || selectedShortId === training.schedule_id)) {
        actions += `<a class="btn btn--white" href="workout-session.html?day=${encodeURIComponent(training.schedule_id)}">Start workout</a>`;
      }
    }
  } else {
    title = `${d.title} · Shortened`;
    line1 = [s.headline, d.dateLabel, d.timeLabel].filter(Boolean).join(' · ');
    line2 = `${Number(s.minutes)} minutes · ${s.exercises.length} exercises · ${s.equipment}`;
    actions = `<button class="btn btn--outline-light" type="button" data-act="original">Back to original</button>` + (mode === 'preview'
      ? `<button class="btn btn--white" type="button" id="use-btn">Use for ${esc(weekday(d))}</button>`
      : `<a class="btn btn--white" href="workout-session.html?day=${encodeURIComponent(d.id)}">Start workout</a>`);
  }
  $('#wp-banner').setAttribute('aria-label', title);
  $('#wp-banner').innerHTML = `
    <div class="wp-banner__text">
      <h2 class="wp-banner__title" tabindex="-1">${esc(title)}</h2>
      <p>${esc(line1)}</p>
      <p>${esc(line2)}</p>
    </div>
    <div class="wp-banner__actions">${actions}</div>`;
}

// ---- the exercise table ----
const row = renderRoutineExerciseRow;

function renderList(d, mode) {
  const s = d.shortened;
  const short = USE_MOCK ? mode !== 'normal' : Boolean(selectedShortId && selectedWorkout);
  const rows = short
    ? (USE_MOCK ? s.exercises : selectedWorkout.exercises).map((e) => row(e, e.was))
    : d.exercises.map((e) => row(e));
  $('#wp-list').innerHTML = `
    <div class="wp-list__head">
      <h2 class="card__title">${short ? 'Your shortened workout' : 'Your exercises'}</h2>
      <span class="muted wp-list__note">${short ? 'Fewer sets and shorter rests, same focus' : 'Chosen for your goal, experience and equipment'}</span>
    </div>
    <table class="wp-table">
      <thead><tr><th scope="col">Exercise</th><th scope="col">Sets × reps</th><th scope="col">Rest</th><th scope="col">Equipment</th></tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table>
    ${skippedWorkoutHtml(short, s, USE_MOCK)}
    ${!USE_MOCK ? '<p class="muted">Stop if an exercise causes pain. This routine is general fitness guidance, not medical advice.</p>' : ''}`;
}

/** After a re-render the button that was clicked is gone, so put keyboard focus on the banner heading. */
const focusBanner = () => $('#wp-banner .wp-banner__title')?.focus({preventScroll: true});

function render() {
  const d = day();
  const mode = modeOf(d);
  renderBar(d, mode);
  if (!USE_MOCK) {
    const variants = shortenedVariants(datedSchedule, d.id);
    if (!variants.some((item) => item.scheduleId === selectedShortId)) {
      selectedShortId = null;
      selectedWorkout = null;
    }
    if (!variants.some((item) => item.scheduleId === preferredShortId)) {
      preferredShortId = variants[0]?.scheduleId ?? null;
    }
    $('#wp-variant-controls').innerHTML = variantControlsHtml(variants, selectedShortId, preferredShortId);
    const panel = $('#wp-variant-panel');
    if (variants.length) {
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', selectedShortId ? 'wp-shortened-tab' : 'wp-original-tab');
    } else {
      panel.removeAttribute('role');
      panel.removeAttribute('aria-labelledby');
    }
  }
  renderBanner(d, mode);
  renderList(d, mode);
  $('#wp-panel').setAttribute('aria-labelledby', `tab-${d.id}`);
  $('#wp').setAttribute('aria-busy', 'false');
}

function renderError() {
  $('#wp').setAttribute('aria-busy', 'false');
  $('#wp').innerHTML = `
    <section class="card wp-error" role="alert">
      <h2 class="card__title">We couldn’t load your workout plan</h2>
      <p class="muted">Check your connection and try again.</p>
      <button class="btn btn--primary" type="button" id="retry">Try again</button>
    </section>`;
  $('#retry').addEventListener('click', () => location.reload());
}

// ---- checklist used by the "working" screens ----
function stepsHtml(steps) {
  return `<ul class="dlg-steps" role="status" aria-live="polite">${steps.map(([key, label]) => `<li data-step="${key}" data-state="waiting">${esc(label)}</li>`).join('')}</ul>`;
}
function workingHtml(title, sub, steps) {
  return `
    ${loadingRing()}
    <h2 class="dlg__title" id="dlg-title">${esc(title)}</h2>
    <p class="dlg__sub">${esc(sub)}</p>
    ${stepsHtml(steps)}`;
}
const stageUpdater = (dlg) => (stage, state) => {
  const li = dlg.el.querySelector(`[data-step="${stage}"]`);
  if (li) li.dataset.state = state;
};

// ---- Shorten workout: pick minutes (06b) -> adjusting (06m) -> shortened view (06c). The dialog itself is shared with the schedule and session pages. ----
function openShorten(trigger) {
  const d = day();
  openShortenDialog({
    trigger,
    day: {id: d.id, title: d.title, minutes: d.minutes, lead: d.shorten.lead},
    note: 'Only today’s workout changes. Your weekly plan stays the same.',
    onShortened: async (result) => {
      d.shortened = {...result, committed: false};
      render();
      focusBanner();
    },
  });
}

async function useShortened(btn) {
  const d = day();
  btn.disabled = true;
  try {
    await applyShortenedWorkout({dayId: d.id, shortened: d.shortened});
    d.shortened.committed = true;
    render();
    focusBanner();
    toast(`${d.title} shortened for ${d.dateLabel}.`);
  } catch {
    btn.disabled = false;
    toast('We couldn’t save that. Try again in a moment.');
  }
}

async function backToOriginal(btn) {
  const d = day();
  btn.disabled = true;
  try {
    if (d.shortened.committed) await revertShortenedWorkout({dayId: d.id}); // a preview was never saved, so nothing to undo on the server
    d.shortened = null;
    render();
    focusBanner();
  } catch {
    btn.disabled = false;
    toast('We couldn’t restore the original. Try again in a moment.');
  }
}

// ---- Regenerate (06g–06i) ----
const regenButton = $('#regen-btn');
const regenStatus = $('#regen-status');
let activeForRegeneration = false;
let regenerationAvailability = null;
let regenerationTimer;
let pendingRegeneration = null;
let regenerationBusy = false;
let checkingRegeneration = false;

function paintRegeneration() {
  const status = regenerationAvailability;
  const planChanged = Boolean(status && status.workoutPlanId !== plan?.id);
  const blocked = status && (status.remaining === 0 || status.inProgress || status.retryAt);
  $('#pdf-btn').hidden = !activeForRegeneration;
  $('#pdf-btn').disabled = !activeForRegeneration || regenerationBusy || Boolean(pendingRegeneration) || planChanged;
  regenButton.textContent = pendingRegeneration ? 'Check regeneration' : planChanged ? 'Reload workout plan' : 'Regenerate';
  regenButton.disabled = !activeForRegeneration || regenerationBusy || checkingRegeneration
    || Boolean(!pendingRegeneration && blocked && !planChanged);
  if (USE_MOCK) return;
  if (!activeForRegeneration) regenStatus.textContent = 'Available when your workout plan is active.';
  else if (pendingRegeneration) regenStatus.textContent = 'The result hasn’t been confirmed yet.';
  else if (planChanged) regenStatus.textContent = 'Your workout or assessment changed.';
  else if (checkingRegeneration) regenStatus.textContent = 'Checking today’s allowance…';
  else if (!status) regenStatus.textContent = 'Couldn’t check today’s allowance.';
  else if (status.remaining === 0) regenStatus.textContent = 'Daily limit reached. Resets at midnight (Asia/Manila).';
  else if (status.inProgress) regenStatus.textContent = '1 regeneration left today. A regeneration is in progress.';
  else if (status.retryAt) regenStatus.textContent = '1 regeneration left today. Wait up to 60 seconds to retry.';
  else regenStatus.textContent = '1 regeneration left today · Asia/Manila';
}

async function refreshRegenerationStatus() {
  if (!activeForRegeneration || USE_MOCK || checkingRegeneration || regenerationBusy) return;
  clearTimeout(regenerationTimer);
  checkingRegeneration = true;
  if (!regenerationAvailability) paintRegeneration();
  try {
    regenerationAvailability = await getRegenerationStatus();
    const {remaining, retryAt, inProgress, resetsAt, serverTime} = regenerationAvailability;
    const next = retryAt || (remaining === 0 ? resetsAt : null);
    if (next || inProgress) {
      const delay = next ? Math.max(500, Date.parse(next) - Date.parse(serverTime) + 250) : 5000;
      regenerationTimer = setTimeout(refreshRegenerationStatus, delay);
    }
  } catch {
    regenerationAvailability = null;
  } finally {
    checkingRegeneration = false;
    paintRegeneration();
  }
}

async function runRegeneration(dlg, trigger, request) {
  if (regenerationBusy) return;
  regenerationBusy = true;
  paintRegeneration();
  dlg.lock(true);
  const steps = USE_MOCK
    ? [['reading', 'Reading your assessment'], ['building', 'Building your routine'], ['placing', 'Placing sessions on your free days']]
    : [['replacement', 'Generating and saving replacement'], ['loading', 'Loading saved plan']];
  dlg.set(workingHtml('Building your new plan', 'This usually takes a moment.', steps), {focus: 'self'});
  const mark = stageUpdater(dlg);
  if (!USE_MOCK) mark('replacement', 'active');

  let result;
  try {
    result = await regeneratePlan(request, {onStage: stageUpdater(dlg)});
    if (!USE_MOCK) mark('replacement', 'done');
  } catch (error) {
    const uncertain = !USE_MOCK && (!error.status
      || (error.status >= 500 && error.code === 'REQUEST_FAILED')
      || ['REGEN_IN_PROGRESS', 'REGEN_OUTCOME_UNKNOWN'].includes(error.code));
    pendingRegeneration = uncertain ? request : null;
    const message = {
      REGEN_DAILY_LIMIT: 'You’ve used today’s regeneration. Try again after midnight (Asia/Manila).',
      REGEN_COOLDOWN: 'Wait until the 60-second retry cooldown has passed.',
      REGEN_OTHER_IN_PROGRESS: 'You already have a regeneration running.',
      STALE_ASSESSMENT: 'Your workout or assessment changed. Reload to continue.',
      REGEN_ATTEMPT_ENDED: 'This attempt ended without a replacement. Check your current workout before trying again.',
    }[error.code] ?? (uncertain
      ? 'We couldn’t confirm the result. Check this request before starting another.'
      : 'The replacement didn’t go through. Try again after the retry cooldown.');
    dlg.lock(false);
    dlg.set(`
      <h2 class="dlg__title" id="dlg-title">We couldn’t confirm your new plan</h2>
      <p class="dlg__sub" role="alert">${esc(message)}</p>
      <div class="dlg__actions"><button class="btn" type="button" data-close>Close</button>
        <button class="btn btn--primary" type="button" id="regen-retry">${uncertain ? 'Check request' : 'Try again'}</button></div>`);
    dlg.el.querySelector('#regen-retry').addEventListener('click', () => {
      if (uncertain) runRegeneration(dlg, trigger, request);
      else {
        dlg.close();
        trigger.click();
      }
    });
    regenerationBusy = false;
    paintRegeneration();
    void refreshRegenerationStatus();
    return;
  }

  pendingRegeneration = null;
  let updated = false;
  try {
    if (USE_MOCK) plan = result.plan;
    else {
      mark('loading', 'active');
      regenerationAvailability = result.availability;
      const loadCurrent = () => getWorkoutPlanWithSchedule({initializeSchedule: false});
      let latest = await loadCurrent();
      if (latest.scheduleMismatch) latest = await loadCurrent();
      if (latest.scheduleMismatch || latest.status !== 'active' || latest.plan?.id !== result.workoutPlanId) {
        throw new Error('Reload required');
      }
      plan = latest.plan;
      mark('loading', 'done');
      datedSchedule = latest.schedule;
      variantRequest++;
      selectedShortId = preferredShortId = selectedWorkout = null;
    }
    activeId = plan.activeDay ?? plan.days[0].id;
    render();
    updated = true;
  } catch {
    // The write was acknowledged; do not describe a failed read as a failed write.
    plan = null;
    datedSchedule = null;
    activeForRegeneration = false;
    $('#wp-tabs').innerHTML = '';
    $('#wp-panel').innerHTML = '<section class="card"><p>Regeneration was saved. Reload to see the current workout and schedule.</p><button class="btn" type="button" id="regen-reload">Reload workout</button></section>';
    $('#regen-reload').addEventListener('click', () => location.reload());
  } finally {
    regenerationBusy = false;
    dlg.lock(false);
    dlg.close();
    paintRegeneration();
    if (updated) {
      focusBanner();
      toast(datedSchedule || USE_MOCK ? 'New plan ready. Your schedule is updated.' : 'New plan saved. Reload if the schedule doesn’t appear.');
    } else $('#regen-reload').focus();
    void refreshRegenerationStatus();
  }
}

function openRegenerate(trigger) {
  const dlg = openDialog({trigger});
  if (pendingRegeneration) {
    void runRegeneration(dlg, trigger, pendingRegeneration);
    return;
  }
  const choices = [
    ['fresh', 'Fresh exercises', 'Same split, different exercises'],
    ['split', 'A different split', 'Change how your muscles are grouped'],
    ['refresh', 'Just refresh it', 'Rebuild from your current answers'],
  ];
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Regenerate your plan?</h2>
    <p class="dlg__sub">We’ll build a new routine from your assessment.<br>Your schedule updates to match.</p>
    <p class="dlg__label" id="regen-q">What would you like?</p>
    <div class="dlg-opts" role="radiogroup" aria-labelledby="regen-q">${choices.map(([v, t, s], i) => `
      <label class="dlg-opt"><input type="radio" name="mode" value="${v}" ${i === 0 ? 'checked' : ''}><span class="dlg-opt__dot" aria-hidden="true"></span><span><strong>${t}</strong><small>${s}</small></span></label>`).join('')}
    </div>
    <p class="dlg__fine">Future rescheduled and shortened sessions will be replaced. Your nutrition targets, workout history and streak stay as they are.</p>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" id="regen-go">Regenerate plan</button></div>`);

  dlg.el.querySelector('#regen-go').addEventListener('click', () => {
    const mode = dlg.el.querySelector('input[name="mode"]:checked').value;
    const request = USE_MOCK ? {mode} : {
      mode, requestId: crypto.randomUUID(),
      expectedAssessmentRevision: regenerationAvailability.assessmentRevision, expectedWorkoutPlanId: plan.id,
    };
    void runRegeneration(dlg, trigger, request);
  });
}

// ---- events ----
function selectDay(id, {focus = false} = {}) {
  if (id === activeId) return;
  variantRequest++;
  selectedShortId = null;
  preferredShortId = null;
  selectedWorkout = null;
  activeId = id;
  render();
  if (focus) $(`#tab-${id}`)?.focus();
}

document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-day]');
  if (tab) return selectDay(tab.dataset.day);
  if (!USE_MOCK) {
    const version = e.target.closest('[data-version]');
    if (version?.dataset.version === 'original') {
      variantRequest++;
      selectedShortId = null;
      selectedWorkout = null;
      render();
      $('#wp-original-tab')?.focus();
      return;
    }
    if (version?.dataset.version === 'shortened') {
      const chosen = $('#wp-variant-date')?.value ?? shortenedVariants(datedSchedule, day().id)[0]?.scheduleId;
      if (chosen) showShortened(chosen, true);
      return;
    }
    if (e.target.closest('#wp-restore')) return openRealRestore(e.target.closest('#wp-restore'));
  }
  if (e.target.closest('[data-act="original"]')) return backToOriginal(e.target.closest('[data-act="original"]'));
  if (e.target.closest('#shorten-btn')) return openShorten(e.target.closest('#shorten-btn'));
  if (e.target.closest('#use-btn')) return useShortened(e.target.closest('#use-btn'));
});

async function showShortened(scheduleId, focus = false) {
  const currentDay = day();
  const choices = shortenedVariants(datedSchedule, currentDay.id);
  if (!choices.some((item) => item.scheduleId === scheduleId)) return;
  const request = ++variantRequest;
  $('#wp').setAttribute('aria-busy', 'true');
  let stage = 'load';
  try {
    const response = await getScheduledOccurrence({scheduleId});
    if (request !== variantRequest) return;
    stage = 'snapshot';
    const snapshot = selectedSnapshot(currentDay, choices, scheduleId, response);
    stage = 'display';
    selectedShortId = scheduleId;
    preferredShortId = scheduleId;
    selectedWorkout = {...snapshot, date: choices.find((item) => item.scheduleId === scheduleId).date};
    render();
    if (focus) $('#wp-shortened-tab')?.focus();
  } catch (error) {
    if (request !== variantRequest) return;
    selectedShortId = null;
    selectedWorkout = null;
    try {
      render();
    } catch {
      // Keep the last visible plan if the fallback itself cannot render.
    }
    $('#wp').setAttribute('aria-busy', 'false');
    toast(shortenedTabError(error, stage));
  }
}

async function openRealRestore(trigger) {
  const scheduleId = selectedShortId;
  if (!scheduleId) return;
  const dlg = openDialog({trigger});
  dlg.set(`${loadingRing()}<h2 class="dlg__title" id="dlg-title">Checking original workout…</h2>`, {focus: 'self'});
  try {
    const preview = await previewRestore({scheduleId});
    if (dlg.closed) return;
    dlg.set(`<h2 class="dlg__title" id="dlg-title">Restore original workout?</h2>
      <p>The shortened version for this date will leave your active schedule. Other dates stay unchanged.</p>
      <p class="av-error" id="wp-restore-error" role="alert" hidden></p>
      <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button>
      <button class="btn btn--primary" type="button" id="wp-restore-confirm">Restore original</button></div>`);
    dlg.el.querySelector('#wp-restore-confirm').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      setRequestBusy(button, true);
      dlg.lock(true);
      try {
        const result = await confirmRestore({scheduleId, revision: preview.revision});
        variantRequest++;
        datedSchedule = result.schedule;
        selectedShortId = null;
        preferredShortId = null;
        selectedWorkout = null;
        dlg.lock(false);
        dlg.close();
        render();
        $('#wp-original-tab')?.focus();
        toast('Original workout restored for this date.');
      } catch (error) {
        dlg.lock(false);
        const message = dlg.el.querySelector('#wp-restore-error');
        message.textContent = error.status === 409
          ? 'Your schedule changed. Reload and preview again.'
          : 'Restore could not be confirmed. Reload to check the latest schedule.';
        message.hidden = false;
      } finally {
        setRequestBusy(button, false);
      }
    });
  } catch {
    if (!dlg.closed) dlg.set('<h2 class="dlg__title" id="dlg-title">Original unavailable</h2><p role="alert">Reload and try again.</p><button class="btn" type="button" data-close>Close</button>');
  }
}

$('#wp-panel').addEventListener('change', (e) => {
  if (!USE_MOCK && e.target.id === 'wp-variant-date') showShortened(e.target.value, true);
});

$('#wp-panel').addEventListener('keydown', (e) => {
  if (USE_MOCK || !e.target.closest('.wp-variants')
    || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const target = nextWorkoutVersion(e.target.dataset.version, e.key);
  if (target === 'original') $('#wp-original-tab')?.click();
  else $('#wp-shortened-tab')?.click();
});

// arrow keys move between day tabs
$('#wp-tabs').addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) || !plan) return;
  const ids = plan.days.map((x) => x.id);
  let i = ids.indexOf(activeId);
  if (e.key === 'ArrowRight') i = (i + 1) % ids.length;
  else if (e.key === 'ArrowLeft') i = (i - 1 + ids.length) % ids.length;
  else i = e.key === 'Home' ? 0 : ids.length - 1;
  e.preventDefault();
  selectDay(ids[i], {focus: true});
});

regenButton.addEventListener('click', async () => {
  if (regenButton.disabled || checkingRegeneration || !plan) return;
  if (!USE_MOCK && !pendingRegeneration) {
    await refreshRegenerationStatus();
    if (!regenerationAvailability) {
      toast('Couldn’t check regeneration availability. Try again.');
      return;
    }
    if (regenerationAvailability.workoutPlanId !== plan.id) {
      location.reload();
      return;
    }
    if (regenButton.disabled) return;
  }
  openRegenerate(regenButton);
});

  $('#pdf-btn').addEventListener('click', (e) => {
    if (!plan || $('#pdf-btn').disabled) return;
    const total = plan.days.reduce((n, x) => n + x.exercises.length, 0);
    openPdfModal({trigger: e.currentTarget, workoutSummary: `${plan.days.length} training days · ${total} exercises`,
      origin: 'workout', verify: USE_MOCK ? undefined : getSavedPlanPair, download: downloadPlanPdf});
  });

function showGenerate(assessment, assessmentRevision) {
  if (!assessment) {
    $('#wp-panel').innerHTML = `
      <section class="card wp-empty">
        <div class="wp-empty__header">
          <h2>Save your assessment first</h2>
          <p class="muted">
            Complete your fitness assessment to build
            your personalized workout routine.
          </p>
          <a class="btn btn--primary"
             href="../onboarding/assessment.html">
            Go to assessment
          </a>
        </div>
      </section>`;

    $('#wp').setAttribute('aria-busy', 'false');
    return;
  }

  const needsLimitations = assessment.physicalLimitations == null;

  $('#wp-panel').innerHTML = planGeneration({
    kind: 'workout', statusId: 'wp-create-message',
    body: needsLimitations ? `
        <form id="wp-limitations">
          <fieldset class="wp-limitations">
            <legend>Are there movements you need to avoid?</legend>

            <p class="muted">
              Select all that apply. We cannot assess
              injuries or medical conditions. Consult a
              qualified professional if you are unsure.
            </p>

            <div class="wp-limit-grid">
              <label class="wp-limit-option">
                <input type="checkbox" name="none">
                No known movement restrictions
              </label>

              ${[
                ['avoid_impact', 'Avoid impact'],
                ['avoid_overhead', 'Avoid overhead movement'],
                ['avoid_deep_knee_bend', 'Avoid deep knee bending'],
                ['avoid_floor', 'Avoid floor exercises']
              ].map(([value, label]) => `
                <label class="wp-limit-option">
                  <input type="checkbox" name="limit"
                         value="${value}">
                  ${label}
                </label>
              `).join('')}
            </div>
          </fieldset>
        </form>
      ` : `
        <p class="muted">
          Your saved movement restrictions will be respected.
        </p>
      `,
    actions: `<button class="btn btn--primary"
                 type="button" id="wp-create">
          Generate routine
        </button>`,
  });

  $('#wp').setAttribute('aria-busy', 'false');

  const form = $('#wp-limitations');

  if (form) {
    const none = form.querySelector('[name="none"]');
    const limits = form.querySelectorAll('[name="limit"]');

    none.addEventListener('change', () => {
      if (none.checked) {
        limits.forEach(input => input.checked = false);
      }
    });

    limits.forEach(input => {
      input.addEventListener('change', () => {
        if (input.checked) none.checked = false;
      });
    });
  }

  const button = $('#wp-create');
  const build = $('#wp-panel .plan-build');

  button.addEventListener('click', async () => {
    if (button.disabled) return;

    const message = $('#wp-create-message');
    const form = $('#wp-limitations');
    let limitations = null;

    if (form) {
      const none = form.querySelector('[name="none"]').checked;

      limitations = [
        ...form.querySelectorAll('[name="limit"]:checked')
      ].map(x => x.value);

      if (none === Boolean(limitations.length)) {
        message.textContent =
          'Choose no known restrictions or select the movements you need to avoid.';
        return;
      }
    }

    button.disabled = true;
    button.textContent = 'Generating routine...';
    setRequestBusy(button, true);
    setGenerationState(build, {busy: true, message: limitations !== null
      ? 'Saving your movement restrictions…' : 'Building your personalized routine…'});

    $('#wp').setAttribute('aria-busy', 'true');

    if (form) form.querySelector('fieldset').disabled = true;

    try {
      if (limitations !== null) {
        const saved = await saveWorkoutLimitations(limitations, assessmentRevision);
        assessmentRevision = saved.revision;

        const confirmed = document.createElement('p');
        confirmed.className = 'muted';
        confirmed.textContent =
          'Movement restrictions saved. Your routine will use these answers.';

        form.replaceWith(confirmed);
      }

      setGenerationState(build, {busy: true, message: 'Building your personalized routine…'});
      await generateWorkoutPlan(assessmentRevision);
      location.reload();

    } catch (error) {
      setRequestBusy(button, false);
      message.textContent = error.status === 422
        ? 'We could not safely build a routine for these answers. Review your equipment and restrictions with a qualified professional.'
        : error.status === 409
          ? 'Your assessment changed. Reload and try again.'
          : 'Workout generation is unavailable right now. Try again later.';
      setGenerationState(build, {busy: false, message: message.textContent});

      button.disabled = false;
      button.textContent = 'Generate routine';

      if (form?.isConnected) {
        form.querySelector('fieldset').disabled = false;
      }

      $('#wp').setAttribute('aria-busy', 'false');
    }
  });
}

function showActiveWorkout(response) {
    plan = response.plan;
    activeForRegeneration = true;
    paintRegeneration();
    void refreshRegenerationStatus();
    activeId = plan.activeDay ?? plan.days[0].id;
    if (!USE_MOCK) {
      datedSchedule = response.schedule;
      if (datedSchedule) {
        const linkedId = new URLSearchParams(location.search).get('occurrence');
        const linked = datedSchedule.occurrences.find((item) =>
          item.schedule_id === linkedId && item.status === 'planned' && item.routine_day_id);
        if (linked && plan.days.some((item) => item.id === linked.routine_day_id)) {
          activeId = linked.routine_day_id;
          if (linked.shortened_from_id) preferredShortId = linked.schedule_id;
        } else if (linkedId) {
          toast('That scheduled workout moved or is unavailable. Showing your original routine.');
        }
      } else if (response.scheduleUnavailable) {
        toast('Schedule unavailable. Your original routine is still available.');
      }
    }
    render();
}

let checkingSavedWorkout = false;
async function checkSavedWorkout({focus = false} = {}) {
  if (checkingSavedWorkout) return;
  checkingSavedWorkout = true;
  plan = null;
  activeForRegeneration = false;
  paintRegeneration();
  const root = $('#wp'), panel = $('#wp-panel');
  root.setAttribute('aria-busy', 'true');
  panel.setAttribute('role', 'region');
  panel.removeAttribute('aria-labelledby');
  panel.setAttribute('aria-label', 'Saved plan status');
  panel.innerHTML = savedPlanDraft({kind: 'workout'});
  try {
    let context = await getSavedPlanPair();
    if (context.assessment === 'missing' || context.workout.state === 'missing') {
      panel.innerHTML = originalPanel;
      panel.setAttribute('role', 'tabpanel');
      panel.removeAttribute('aria-label');
      showGenerate(context.answers, context.revision);
    } else if (context.workout.state === 'active') {
      // Manual verification must not initialize/activate anything, even if the plan became active.
      const response = await getWorkoutPlanWithSchedule({initializeSchedule: false, assessmentRevision: context.revision});
      if (response.plan && response.status === 'active') {
        panel.innerHTML = originalPanel;
        panel.setAttribute('role', 'tabpanel');
        panel.removeAttribute('aria-label');
        showActiveWorkout(response);
      } else {
        context = {...context, workout: {state: 'unverifiable', plan: null}};
        panel.innerHTML = savedPlanDraft({kind: 'workout', context});
      }
    } else {
      plan = context.workout.plan;
      panel.innerHTML = savedPlanDraft({kind: 'workout', context});
    }
    if (focus) {
      const target = $('#plan-draft-title') ?? $('.wp-header h1');
      target.setAttribute('tabindex', '-1');
      target.focus({preventScroll: true});
    }
  } catch {
    renderError();
    if (focus) $('#retry').focus({preventScroll: true});
  } finally {
    root.setAttribute('aria-busy', 'false');
    checkingSavedWorkout = false;
  }
}

document.addEventListener('click', event => {
  if (event.target.closest('#plan-draft-check')) void checkSavedWorkout({focus: true});
});

// ---- start ----
try {
  const response = await getWorkoutPlanWithSchedule();
  plan = response.plan;
  activeForRegeneration = Boolean(plan && response.status === 'active');
  paintRegeneration();
  if (!USE_MOCK && plan && response.status === 'draft') {
    await checkSavedWorkout();
  } else if (plan && response.status === 'active') {
    showActiveWorkout(response);
  } else {
    const assessment = await getWorkoutAssessment();
    showGenerate(assessment.answers, assessment.revision);
  }
  if (USE_MOCK && new URLSearchParams(location.search).get('shorten') === '1') {
    history.replaceState(null, '', location.pathname);
    $('#shorten-btn')?.click();
  }
} catch {
  renderError();
}
