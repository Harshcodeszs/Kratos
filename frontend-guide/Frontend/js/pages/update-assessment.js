// Update assessment (10b) and "Rebuild your plans?" (10c). UI only: data comes from services/profile.service.js (mock for now).
import {$, $$, esc} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {toast} from '../components/toast.js';
import {openDialog} from '../components/dialog.js';
import {OPTIONS, getAssessmentAnswers, rebuildPlans} from '../services/profile.service.js';

requireAuth(); // TODO: backend: also enforce this on the server

mountSidebar('profile', {user: {name: getSession()?.name || 'Alex Morgan'}});

const BACK = 'profile-settings.html';
const MAX_DAYS = 6; // same rule as the schedule: keep at least one rest day
// Same limits as the setup assessment (features/assessment-steps.js).
const NUMBERS = {
  age: {label: 'Age', unit: 'years', min: 16, max: 90, decimal: false, empty: 'Enter your age.', range: 'Enter an age between 16 and 90.'},
  height: {label: 'Height', unit: 'cm', min: 100, max: 250, decimal: false, empty: 'Enter your height.', range: 'Enter a height between 100 and 250 cm.'},
  weight: {label: 'Weight', unit: 'kg', min: 30, max: 300, decimal: true, empty: 'Enter your weight.', range: 'Enter a weight between 30 and 300 kg.'},
};
const STAGES = [['nutrition', 'Recalculating nutrition targets'], ['workout', 'Building your workout plan'], ['schedule', 'Updating your schedule']];

let original = null;

// ---------- drawing ----------
const numberField = (key, value) => {
  const n = NUMBERS[key];
  return `<div class="field ua-field"><label for="ua-${key}">${n.label}</label>
    <div class="ua-num"><input class="input" id="ua-${key}" type="number" inputmode="${n.decimal ? 'decimal' : 'numeric'}" ${n.decimal ? 'step="0.1"' : 'step="1"'} min="${n.min}" max="${n.max}" value="${esc(value)}" aria-describedby="ua-${key}-err"><span aria-hidden="true">${n.unit}</span></div>
    <p class="ua-err" id="ua-${key}-err" role="alert" hidden></p></div>`;
};
const selectField = (key, label, value) => `
  <div class="field ua-field"><label for="ua-${key}">${label}</label>
  <select class="input ua-select" id="ua-${key}">${OPTIONS[key].map(([v, l]) => `<option value="${v}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;

function render(a) {
  $('#ua').innerHTML = `
    <form class="card ua-card" id="ua-form" novalidate>
      <div class="ua-grid">
        <div class="ua-col">
          ${numberField('age', a.age)}
          ${selectField('sex', 'Sex', a.sex)}
          ${numberField('height', a.height)}
          ${numberField('weight', a.weight)}
          ${selectField('activity', 'Activity level', a.activity)}
        </div>
        <div class="ua-col">
          ${selectField('goal', 'Goal', a.goal)}
          ${selectField('experience', 'Experience', a.experience)}
          <div class="field ua-field" role="group" aria-labelledby="ua-days-label">
            <span class="ua-label" id="ua-days-label">Training days</span>
            <div class="ua-days">${OPTIONS.days.map(([v, l]) => `<button class="ua-day${a.days.includes(v) ? ' is-on' : ''}" type="button" data-day="${v}" aria-pressed="${a.days.includes(v)}">${l}</button>`).join('')}</div>
            <p class="ua-hint" id="ua-days-hint" aria-live="polite"></p>
            <p class="ua-err" id="ua-days-err" role="alert" hidden></p>
          </div>
          <div class="field ua-field" role="radiogroup" aria-labelledby="ua-session-label">
            <span class="ua-label" id="ua-session-label">Session length</span>
            <div class="ua-seg">${OPTIONS.session.map((m) => `<label class="ua-seg__item"><input type="radio" name="session" value="${m}"${m === a.session ? ' checked' : ''}><span>${m} min</span></label>`).join('')}</div>
          </div>
          ${selectField('equipment', 'Equipment', a.equipment)}
          <div class="field ua-field"><label for="ua-preferredTime">Preferred workout time</label>
            <input class="input" id="ua-preferredTime" type="time" value="${esc(a.preferredTime ?? '18:00')}" aria-describedby="ua-preferredTime-err">
            <p class="ua-err" id="ua-preferredTime-err" role="alert" hidden></p></div>
        </div>
      </div>
      <div class="ua-foot">
        <p class="ua-foot__note">Your past workouts and streak are kept.</p>
        <div class="ua-foot__btns"><a class="btn ua-btn" href="${BACK}">Cancel</a><button class="btn btn--primary ua-btn" type="submit" id="ua-save">Save and rebuild plans</button></div>
      </div>
    </form>`;
  $('#ua').setAttribute('aria-busy', 'false');
  syncDays();
}

function renderError() {
  $('#ua').setAttribute('aria-busy', 'false');
  $('#ua').innerHTML = `
    <section class="card ua-card ua-error" role="alert">
      <h2 class="ua-error__title">We couldn’t load your answers</h2>
      <p class="muted">Check your connection and try again.</p>
      <div class="ua-foot__btns"><button class="btn btn--primary ua-btn" type="button" id="retry">Try again</button><a class="btn ua-btn" href="${BACK}">Back to profile settings</a></div>
    </section>`;
  $('#retry').addEventListener('click', () => location.reload());
}

// ---------- form helpers ----------
const pressedDays = () => $$('.ua-day[aria-pressed="true"]').map((b) => b.dataset.day);

function syncDays() {
  const n = pressedDays().length;
  $('#ua-days-hint').textContent = `${n} ${n === 1 ? 'day' : 'days'} selected`;
}

function setError(id, msg) {
  const err = $(`#${id}-err`);
  err.textContent = msg || '';
  err.hidden = !msg;
  $(`#${id}`)?.setAttribute('aria-invalid', String(!!msg));
}

/** Reads the form. Returns {answers} when everything is valid, otherwise shows the errors and returns {}. */
function readForm() {
  const answers = {};
  let firstBad = null;
  for (const [key, n] of Object.entries(NUMBERS)) {
    const raw = $(`#ua-${key}`).value.trim();
    const v = Number(raw);
    let msg = '';
    if (!raw) msg = n.empty;
    else if (!Number.isFinite(v) || v < n.min || v > n.max || (!n.decimal && !Number.isInteger(v))) msg = n.range;
    setError(`ua-${key}`, msg);
    if (msg && !firstBad) firstBad = $(`#ua-${key}`);
    answers[key] = n.decimal ? Math.round(v * 10) / 10 : v;
  }
  const days = OPTIONS.days.map(([v]) => v).filter((v) => pressedDays().includes(v)); // always in week order
  setError('ua-days', days.length ? '' : 'Pick at least one training day.');
  if (!days.length && !firstBad) firstBad = $('.ua-day');
  const preferredTime = $('#ua-preferredTime').value;
  setError('ua-preferredTime', /^([01]\d|2[0-3]):[0-5]\d$/.test(preferredTime) ? '' : 'Choose a preferred workout time.');
  if (!preferredTime && !firstBad) firstBad = $('#ua-preferredTime');
  if (firstBad) { firstBad.focus(); return {}; }
  Object.assign(answers, {
    sex: $('#ua-sex').value, activity: $('#ua-activity').value, goal: $('#ua-goal').value, experience: $('#ua-experience').value,
    equipment: $('#ua-equipment').value, days, session: Number($('input[name="session"]:checked').value), preferredTime,
  });
  return {answers};
}

// ---------- what changed (shown in the confirm dialog) ----------
const optLabel = (key) => (v) => OPTIONS[key].find(([x]) => x === v)?.[1] ?? v;
const dayNames = (v) => OPTIONS.days.filter(([d]) => v.includes(d)).map(([, l]) => l).join(', ');
const FIELDS = [
  ['weight', 'Weight', (v) => `${v} kg`], ['age', 'Age', (v) => `${v} years`], ['height', 'Height', (v) => `${v} cm`],
  ['sex', 'Sex', optLabel('sex')], ['activity', 'Activity level', optLabel('activity')], ['experience', 'Experience', optLabel('experience')],
  ['days', 'Training days', dayNames], ['session', 'Session length', (v) => `${v} min`], ['equipment', 'Equipment', optLabel('equipment')],
  ['preferredTime', 'Preferred workout time', (v) => v],
  ['goal', 'Goal', optLabel('goal')],
];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sameAnswers = (a, b) => FIELDS.every(([k]) => same(a[k], b[k])); // field by field, so the order of keys does not matter

function changes(next) {
  const rows = FIELDS.filter(([k]) => !same(original[k], next[k])).map(([k, label, fmt]) => `${label}: ${fmt(original[k])} → ${fmt(next[k])}`);
  if (same(original.goal, next.goal)) rows.push(`Goal: ${optLabel('goal')(next.goal)} (unchanged)`);
  return rows;
}

// ---------- the two dialogs ----------
function workingHtml() {
  return `
    <div class="dlg-ring" aria-hidden="true"><svg viewBox="0 0 84 84" width="84" height="84"><circle class="dlg-ring__track" cx="42" cy="42" r="34"/><circle class="dlg-ring__arc" cx="42" cy="42" r="34"/></svg></div>
    <h2 class="dlg__title" id="dlg-title">Rebuilding your plans</h2>
    <p class="dlg__sub">This takes a moment. Please keep this page open.</p>
    <ul class="dlg-steps" role="status" aria-live="polite">${STAGES.map(([k, label]) => `<li data-step="${k}" data-state="waiting">${esc(label)}</li>`).join('')}</ul>`;
}

function openConfirm(answers, trigger) {
  const rows = changes(answers);
  const dlg = openDialog({trigger});
  dlg.el.classList.add('dlg--wide');
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Rebuild your plans?</h2>
    <p class="dlg__sub">This will recalculate your nutrition targets and build a new workout plan. Your schedule updates to match.</p>
    <p class="ua-changes__label">What’s changing</p>
    <ul class="ua-changes">${rows.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" id="rb-go">Rebuild plans</button></div>`);
  dlg.el.querySelector('#rb-go').addEventListener('click', async () => {
    dlg.lock(true);
    dlg.set(workingHtml(), {focus: 'self'});
    const mark = (stage, state) => { const li = dlg.el.querySelector(`[data-step="${stage}"]`); if (li) li.dataset.state = state; };
    try {
      await rebuildPlans({answers}, {onStage: mark});
      location.href = `${BACK}?rebuilt=1`; // the profile page shows the new plan summary and a toast
    } catch {
      dlg.lock(false);
      dlg.set(`
        <h2 class="dlg__title" id="dlg-title">We couldn’t rebuild your plans</h2>
        <p class="dlg__sub" role="alert">Your current plans haven’t changed. Try again in a moment.</p>
        <div class="dlg__actions"><button class="btn" type="button" data-close>Close</button><button class="btn btn--primary" type="button" id="rb-retry">Try again</button></div>`);
      dlg.el.querySelector('#rb-retry').addEventListener('click', () => { dlg.close(); openConfirm(answers, trigger); });
    }
  });
}

// ---------- events ----------
$('#ua').addEventListener('click', (e) => {
  const b = e.target.closest('.ua-day');
  if (!b) return;
  const on = b.getAttribute('aria-pressed') !== 'true';
  if (on && pressedDays().length >= MAX_DAYS) { setError('ua-days', 'Pick up to 6 days. Keep one rest day.'); return; }
  b.setAttribute('aria-pressed', String(on));
  b.classList.toggle('is-on', on);
  setError('ua-days', '');
  syncDays();
});
$('#ua').addEventListener('submit', (e) => {
  if (e.target.id !== 'ua-form') return;
  e.preventDefault();
  const {answers} = readForm();
  if (!answers) return;
  if (sameAnswers(answers, original)) { toast('No changes to save.'); return; }
  openConfirm(answers, $('#ua-save'));
});

// ---------- start ----------
try {
  original = (await getAssessmentAnswers()).answers;
  render(original);
} catch {
  renderError();
}
