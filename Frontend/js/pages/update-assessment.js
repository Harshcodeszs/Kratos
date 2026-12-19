// Update assessment (10b) and rebuild the saved assessment's plans (10c).
import {$, $$, esc} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {toast} from '../components/toast.js';
import {openDialog} from '../components/dialog.js';
import {OPTIONS, getAssessmentAnswers, canResumeRebuild, rebuildPlans} from '../services/profile.service.js';
import {STEPS, equipmentBranchReset, flowFor, validateStep, validateCustom} from '../features/assessment-steps.js';
import {canonicalEquipmentCode, equipmentOptions} from '../features/equipment.js';

requireAuth(); // TODO: backend: also enforce this on the server

mountSidebar('profile', {user: {name: getSession()?.name || 'Alex Morgan'}});

const BACK = 'profile-settings.html';
const MAX_DAYS = 6; // same rule as the schedule: keep at least one rest day
const AGE_STEP = STEPS.find(step => step.id === 'age');
// Same limits as the setup assessment (features/assessment-steps.js).
const NUMBERS = {
  age: {label: 'Age', unit: 'years', min: AGE_STEP.min, max: AGE_STEP.max, decimal: false, ...AGE_STEP.errors},
  height: {label: 'Height', unit: 'cm', min: 100, max: 250, decimal: false, empty: 'Enter your height.', range: 'Enter a height between 100 and 250 cm.'},
  weight: {label: 'Weight', unit: 'kg', min: 30, max: 300, decimal: true, empty: 'Enter your weight.', range: 'Enter a weight between 30 and 300 kg.'},
};
const STAGES = [['nutrition', 'Recalculating nutrition targets'], ['workout', 'Building your workout plan'], ['schedule', 'Updating your schedule']];

let original = null;
let revision = null;
let equipmentDraft = {};
const equipmentSteps = () => flowFor(equipmentDraft).filter(step => ['equipment', 'equipment-major', 'dumbbell-weight'].includes(step.id));
const EQUIPMENT_LABELS = new Map(equipmentOptions().map(({value, label}) => [value, label]));

// ---------- drawing ----------
const numberField = (key, value) => {
  const n = NUMBERS[key];
  return `<div class="field ua-field"><label for="ua-${key}">${n.label}</label>
    <div class="ua-num"><input class="input" id="ua-${key}" type="number" inputmode="${n.decimal ? 'decimal' : 'numeric'}" ${n.decimal ? 'step="0.01"' : 'step="1"'} min="${n.min}" max="${n.max}" value="${esc(value)}" aria-describedby="ua-${key}-err"><span aria-hidden="true">${n.unit}</span></div>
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
          <div id="ua-equipment-details"></div>
          <p class="ua-err" id="ua-equipment-err" role="alert" hidden></p>
        </div>
      </div>
      <div class="ua-foot">
        <p class="ua-foot__note">Your past workouts and streak are kept.</p>
        <div class="ua-foot__btns"><a class="btn ua-btn" href="${BACK}">Cancel</a><button class="btn ua-btn" type="button" id="ua-resume" hidden>Resume rebuild</button><button class="btn btn--primary ua-btn" type="submit" id="ua-save">Save and rebuild plans</button></div>
      </div>
    </form>`;
  $('#ua').setAttribute('aria-busy', 'false');
  syncDays();
  renderEquipment();
}

function renderEquipment() {
  $('#ua-equipment-details').innerHTML = equipmentSteps().map(step => {
    const value = equipmentDraft[step.key];
    const custom = step.custom && (Array.isArray(value) ? value.includes('custom') : value === 'custom');
    let field = '';
    if (step.type === 'multi') {
      field = `<fieldset class="field ua-field"><legend>${esc(step.title)}</legend>
        <div class="ua-equipment-options">${step.options.map(option => `<label><input type="checkbox" name="equipmentMajor" value="${option.value}"${value?.includes(option.value) ? ' checked' : ''}> ${esc(option.label)}</label>`).join('')}</div>
        </fieldset>`;
    } else if (step.id === 'dumbbell-weight') {
      field = `<div class="field ua-field"><label for="ua-dumbbell-max">${esc(step.title)}</label>
        <select class="input ua-select" id="ua-dumbbell-max" data-equipment-key="dumbbellMax">
          <option value="">Choose a weight</option>
          ${step.options.map(option => `<option value="${option.value}"${value === option.value ? ' selected' : ''}>${esc(option.label)}</option>`).join('')}
        </select></div>`;
    }
    return field + (custom ? `<div class="field ua-field"><label for="ua-${step.custom.key}">${esc(step.custom.label)}</label>
      <input class="input" id="ua-${step.custom.key}" data-equipment-key="${step.custom.key}" maxlength="${step.custom.max}"
        value="${esc(equipmentDraft[step.custom.key] ?? '')}" placeholder="${esc(step.custom.placeholder)}"></div>` : '');
  }).join('');
}

function readEquipment() {
  const fields = {equipment: equipmentDraft.equipment};
  for (const step of equipmentSteps()) {
    const raw = equipmentDraft[step.key];
    if (step.id === 'equipment-major' && fields.equipment === 'full-gym' && raw === undefined) continue;
    const result = validateStep(step, raw);
    if (result.error) return result;
    fields[step.key] = result.value;
    const custom = Array.isArray(raw) ? raw.includes('custom') : raw === 'custom';
    if (step.custom && custom) {
      const text = validateCustom(step, equipmentDraft[step.custom.key]);
      if (text.error) return text;
      fields[step.custom.key] = text.value;
    }
  }
  return {fields};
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

function renderEmpty() {
  $('#ua').setAttribute('aria-busy', 'false');
  $('#ua').innerHTML = `
    <section class="card ua-card ua-error" aria-labelledby="ua-empty-title">
      <h2 class="ua-error__title" id="ua-empty-title">You haven’t saved a fitness assessment yet</h2>
      <p class="muted">Start an assessment before updating your plan.</p>
      <div class="ua-foot__btns">
        <a class="btn btn--primary ua-btn" href="../onboarding/assessment.html">Start assessment</a>
        <a class="btn ua-btn" href="${BACK}">Back to profile settings</a>
      </div>
    </section>`;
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
  const answers = {preferredTime: original.preferredTime};
  let firstBad = null;
  for (const [key, n] of Object.entries(NUMBERS)) {
    const raw = $(`#ua-${key}`).value.trim();
    const v = Number(raw);
    let msg = '';
    if (!raw) msg = n.empty;
    else if (!Number.isFinite(v) || v < n.min || v > n.max || (!n.decimal && !Number.isInteger(v))) msg = n.range;
    else if (n.decimal && !/^\d{1,3}(\.\d{1,2})?$/.test(raw)) msg = 'Use up to two decimal places.';
    setError(`ua-${key}`, msg);
    if (msg && !firstBad) firstBad = $(`#ua-${key}`);
    answers[key] = v;
  }
  const days = OPTIONS.days.map(([v]) => v).filter((v) => pressedDays().includes(v)); // always in week order
  setError('ua-days', days.length ? '' : 'Pick at least one training day.');
  if (!days.length && !firstBad) firstBad = $('.ua-day');
  if (firstBad) { firstBad.focus(); return {}; }
  const selectedSession = $('input[name="session"]:checked');
  if (!selectedSession) {
    toast('Please select a session length.');
    $('input[name="session"]')?.focus();
    return {};
  }
  const equipment = readEquipment();
  setError('ua-equipment', equipment.error);
  if (equipment.error) {
    $('#ua-equipment').focus();
    return {};
  }
  Object.assign(answers, {
    sex: $('#ua-sex').value, activity: $('#ua-activity').value, goal: $('#ua-goal').value, experience: $('#ua-experience').value,
    ...equipment.fields, days, session: Number(selectedSession.value),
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
  ['goal', 'Goal', optLabel('goal')],
  ['equipmentCustom', 'Custom equipment', v => v || '—'],
  ['equipmentMajor', 'Available equipment', v => v?.map(code => EQUIPMENT_LABELS.get(code) ?? code).join(', ') || '—'],
  ['equipmentMajorCustom', 'Other equipment', v => v || '—'],
  ['dumbbellMax', 'Maximum dumbbell weight', v => STEPS.find(step => step.id === 'dumbbell-weight')
    .options.find(option => option.value === v)?.label ?? '—'],
];
const comparisonValue = value => Array.isArray(value) ? [...value].sort() : value ?? null;
const same = (a, b) => JSON.stringify(comparisonValue(a)) === JSON.stringify(comparisonValue(b));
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
  const rows = answers ? changes(answers) : [];
  const dlg = openDialog({trigger});
  dlg.el.classList.add('dlg--wide');
  let savedRevision = answers ? null : revision;
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">${answers ? 'Rebuild your plans?' : 'Resume your rebuild?'}</h2>
    <p class="dlg__sub">This will recalculate your nutrition targets and build a new workout plan. Your schedule updates to match.</p>
    ${rows.length ? `<p class="ua-changes__label">What’s changing</p><ul class="ua-changes">${rows.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" id="rb-go">${answers ? 'Rebuild plans' : 'Resume rebuild'}</button></div>`);
  async function run() {
    dlg.lock(true);
    dlg.set(workingHtml(), {focus: 'self'});
    const mark = (stage, state) => { const li = dlg.el.querySelector(`[data-step="${stage}"]`); if (li) li.dataset.state = state; };
    try {
      await rebuildPlans({answers: savedRevision === null ? answers : undefined, revision: savedRevision ?? revision},
        {onStage: mark, onSaved: value => {
          savedRevision = revision = value;
          if (answers) original = answers;
          $('#ua-resume').hidden = false;
        }});
      location.href = 'dashboard.html';
    } catch (error) {
      dlg.lock(false);
      const stale = error.code === 'STALE_ASSESSMENT';
      const needsRestrictions = error.code === 'MOVEMENT_RESTRICTIONS_REQUIRED';
      dlg.set(`
        <h2 class="dlg__title" id="dlg-title">We couldn’t rebuild your plans</h2>
        <p class="dlg__sub" role="alert">${stale ? 'Your saved assessment changed. Reload it to continue.' : esc(error.status ? error.message : 'Your assessment may already be saved. Try again to finish rebuilding your plans.')}</p>
        <div class="dlg__actions"><button class="btn" type="button" data-close>Close</button>${needsRestrictions
          ? '<a class="btn btn--primary" href="workout-plan.html">Review movement restrictions</a>'
          : `<button class="btn btn--primary" type="button" id="rb-retry">${stale ? 'Reload assessment' : 'Try again'}</button>`}</div>`);
      dlg.el.querySelector('#rb-retry')?.addEventListener('click', stale ? () => location.reload() : run);
    }
  }
  dlg.el.querySelector('#rb-go').addEventListener('click', run);
}

// ---------- events ----------
$('#ua').addEventListener('input', ({target}) => {
  if (target.dataset.equipmentKey) equipmentDraft[target.dataset.equipmentKey] = target.value;
});
$('#ua').addEventListener('change', ({target}) => {
  if (target.id === 'ua-equipment') {
    Object.assign(equipmentDraft, equipmentBranchReset(equipmentDraft.equipment, target.value), {equipment: target.value});
  } else if (target.name === 'equipmentMajor') {
    const selected = $$('input[name="equipmentMajor"]:checked').map(input => input.value);
    equipmentDraft.equipmentMajor = target.checked && target.value === 'none' ? ['none'] : selected.filter(value => value !== 'none');
    if (!equipmentDraft.equipmentMajor.length && equipmentDraft.equipment === 'full-gym') equipmentDraft.equipmentMajor = ['none'];
    if (!equipmentDraft.equipmentMajor.includes('custom')) delete equipmentDraft.equipmentMajorCustom;
    if (!equipmentDraft.equipmentMajor.includes('dumbbells')) delete equipmentDraft.dumbbellMax;
  } else {
    return;
  }
  setError('ua-equipment', '');
  renderEquipment();
  if (target.name === 'equipmentMajor') $(`input[name="equipmentMajor"][value="${target.value}"]`)?.focus();
});
$('#ua').addEventListener('click', (e) => {
  const resume = e.target.closest('#ua-resume');
  if (resume) { openConfirm(null, resume); return; }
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
  ({answers: original, revision} = await getAssessmentAnswers());
  if (!original) renderEmpty();
  else {
    equipmentDraft = {...original};
    if (original.equipmentMajor) {
      equipmentDraft.equipmentMajor = [...new Set(original.equipmentMajor.map(canonicalEquipmentCode))];
    }
    render(original);
    const loadedRevision = revision;
    if (original.physicalLimitations != null) {
      canResumeRebuild(loadedRevision).then(available => {
        if (revision === loadedRevision) $('#ua-resume').hidden = !available;
      }).catch(() => {});
    }
  }
} catch {
  renderError();
}
