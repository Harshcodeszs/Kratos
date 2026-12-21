// Fitness assessment wizard: questions 03.01 - 03.11 (+ branches 03.05A, 03.10A-D), final review 03.12, calibrating, plan ready 03.13.
// UI only: answers and the mock plan are kept in services/assessment.service.js.
// Steps and branch rules live in js/features/assessment-steps.js; this file renders the current step and handles navigation.
import {$, $$} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {USE_MOCK} from '../core/config.js';
import {mountSidebar} from '../components/sidebar.js';
import {toast} from '../components/toast.js';
import {loadingRing} from '../components/loading.js';
import {clearDraft, loadDraft, saveDraft, interpretCustomText, createPlan, saveAssessment} from '../services/assessment.service.js';
import {DAYS, flowFor, frontierIndex, isAnswered, validateStep, validateCustom, pruneAnswers, summarize, isComplete, formatPlan, equipmentBranchReset} from '../features/assessment-steps.js';
import {confirmedEquipment, confirmationOptions, equipmentOptions} from '../features/equipment.js';

requireAuth(); // TODO: backend: also enforce this on the server

let answers = {};
let flow = flowFor(answers); // the steps this person will see; recomputed whenever an answer changes
let current = 'age';         // id of the step on screen
let focusCustom = false;     // set by "Edit my answer" so the text box is focused when we land back on the source step
let plan = null;             // exists once "Create my plan & unlock" has finished; this is what unlocks the workspace
let saved = false;
let revision = null;
let dirty = false;
let editing = false;         // true while changing an answer from the review screen: Save returns to the review
let building = false;        // true while the calibrating checklist is running
let sideState = null;        // 'locked' | 'complete', so the sidebar is only rebuilt when it changes
const PHASES = ['review', 'saving', 'calibrating', 'ready', 'saved']; // final screens are not questions
const FOOT = {
  questions: USE_MOCK ? 'Complete setup first. Your dashboard and plans will unlock after the final review.' : 'Save your answers to complete the assessment. Plans are not available yet.',
  health: 'If you have an injury, health condition, or are pregnant, check with a qualified healthcare professional before starting.',
  ready: 'General fitness guidance, not medical advice.',
};

const indexOf = (id) => flow.findIndex((s) => s.id === id);

// ---- tiny DOM helper ----
function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.flat().filter(Boolean));
  return node;
}
const errorEl = (id) => el('p', {class: 'field__error', id, hidden: true, role: 'alert'});

// ---- controls per step type ----
function numberControl(s, saved) {
  return el('div', {class: 'field'},
    el('label', {for: 'answer', text: s.label}),
    el('input', {class: 'input', id: 'answer', name: s.key, type: 'text', inputmode: s.decimal ? 'decimal' : 'numeric',
      autocomplete: 'off', placeholder: s.placeholder, value: saved ?? '', 'aria-describedby': 'answer-error'}),
    errorEl('answer-error'));
}

function timeControl(s, saved) {
  return el('div', {class: 'field'},
    el('label', {for: 'answer', text: s.label}),
    el('input', {class: 'input', id: 'answer', name: s.key, type: 'time', value: saved ?? '', 'aria-describedby': 'answer-error'}),
    errorEl('answer-error'));
}

/** "Others / customized answer" reveals a text box (used by single and multi steps). */
function attachCustom(group, s, saved) {
  if (!s.custom) return;
  const isPicked = (v) => (Array.isArray(v) ? v.includes(s.customOption) : v === s.customOption);
  const wrap = el('div', {class: 'field', id: 'custom-wrap', hidden: !isPicked(saved)},
    el('label', {for: 'custom', text: s.custom.label}),
    el('textarea', {class: 'input', id: 'custom', name: s.custom.key, maxlength: s.custom.max, rows: '3',
      placeholder: s.custom.placeholder, 'aria-describedby': 'custom-error'}),
    errorEl('custom-error'));
  wrap.querySelector('textarea').value = answers[s.custom.key] ?? '';
  group.append(wrap);
  group.addEventListener('change', (e) => {
    if (e.target.name !== 'answer') return;
    const now = isPicked(readValue(s));
    wrap.hidden = !now;
    if (now && e.target.value === s.customOption) wrap.querySelector('textarea').focus();
  });
}

function singleControl(s, saved) {
  const group = el('div', {class: 'choice', id: 'choice'},
    el('div', {class: 'opts', role: 'radiogroup', 'aria-labelledby': 'q-title', 'aria-describedby': 'answer-error'},
      s.options.map((o) => el('label', {class: 'opt'},
        el('input', {type: 'radio', name: 'answer', value: o.value, checked: String(saved) === o.value}),
        el('span', {class: 'opt__dot', 'aria-hidden': 'true'}),
        el('span', {text: o.label})))),
    errorEl('answer-error'));
  attachCustom(group, s, saved);
  return group;
}

/** Select-all list (03.10A). "None of these" is exclusive: picking it clears the rest, picking anything else clears it. */
function multiControl(s, saved) {
  let category = null;
  const group = el('div', {class: 'choice', id: 'choice'},
    el('div', {class: 'opts', role: 'group', 'aria-labelledby': 'q-title', 'aria-describedby': 'answer-error'},
      s.options.flatMap((o) => {
        const heading = o.category && o.category !== category
          ? el('p', {class: 'assess__hint', text: o.category}) : null;
        category = o.category ?? null;
        return [heading, el('label', {class: 'opt opt--check'},
        el('input', {type: 'checkbox', name: 'answer', value: o.value, checked: (saved ?? []).includes(o.value), 'data-exclusive': o.exclusive}),
        el('span', {class: 'opt__box', 'aria-hidden': 'true'}),
        el('span', {text: o.label}))].filter(Boolean);
      })),
    errorEl('answer-error'));
  group.addEventListener('change', (e) => { // must be registered before attachCustom so the text box sees the final state
    const t = e.target;
    if (t.name !== 'answer' || !t.checked) return;
    $$('input[name="answer"]', group).forEach((b) => {
      if (b !== t && (t.dataset.exclusive !== undefined || b.dataset.exclusive !== undefined)) b.checked = false;
    });
  });
  attachCustom(group, s, saved);
  return group;
}

function daysControl(s, saved) {
  return el('div', {class: 'choice', id: 'choice'},
    el('div', {class: 'days', role: 'group', 'aria-labelledby': 'q-title', 'aria-describedby': 'answer-error'},
      DAYS.map((d) => el('label', {class: 'day'},
        el('input', {type: 'checkbox', name: 'answer', value: d.value, 'aria-label': d.full, checked: (saved ?? []).includes(d.value)}),
        el('span', {'aria-hidden': 'true', text: d.label})))),
    el('div', {class: 'days-error'}, errorEl('answer-error')));
}

/** 03.10C: YOU WROTE vs WE UNDERSTOOD. The right-hand side is filled in by loadUnderstanding(). */
function confirmControl(s) {
  const wrote = String(answers[s.textKey] ?? '').trim();
  return el('div', {class: 'confirm choice'},
    el('div', {class: 'confirm__block'},
      el('p', {class: 'confirm__label', text: 'You wrote'}),
      el('p', {class: 'confirm__text', text: wrote})),
    el('div', {class: 'confirm__block'},
      el('p', {class: 'confirm__label', text: 'We understood'}),
      el('div', {id: 'understood', role: 'status', 'aria-live': 'polite'},
        el('p', {class: 'confirm__loading', text: 'Reading your answer…'}))));
}

const CONTROLS = {number: numberControl, time: timeControl, single: singleControl, multi: multiControl, days: daysControl, confirm: confirmControl};

function actions(s, i) {
  if (s.type === 'confirm') {
    return el('div', {class: 'assess__actions'},
      el('button', {class: 'btn btn--ghost', type: 'button', id: 'edit', onclick: () => onEdit(s), text: 'Edit my answer'}),
      el('button', {class: 'btn btn--primary', type: 'submit', id: 'next', disabled: true, text: 'Yes, that’s right'}));
  }
  if (editing) { // changing one answer from the review: Save goes straight back to it
    return el('div', {class: 'assess__actions'},
      el('button', {class: 'btn btn--ghost', type: 'button', id: 'back', onclick: onBackToReview, text: 'Back to review'}),
      el('button', {class: 'btn btn--primary', type: 'submit', id: 'next', text: 'Save'}));
  }
  return el('div', {class: 'assess__actions'},
    i === 0
      ? el('span', {class: 'assess__time', text: 'About 3 minutes'})
      : el('button', {class: 'btn btn--ghost', type: 'button', id: 'back', onclick: onBack, text: 'Back'}),
    el('button', {class: 'btn btn--primary', type: 'submit', id: 'next', text: s.cta ?? 'Continue'}));
}

// ---- page chrome: header label, progress line, sidebar and footer ----
function setChrome({label, fill, aria, side, foot}) {
  $('#count').textContent = label;
  $('#bar').setAttribute('aria-valuenow', aria.now);
  $('#bar').setAttribute('aria-valuemax', aria.max);
  $('#bar-fill').style.width = `${fill}%`;
  $('#foot').textContent = FOOT[foot];
  const state = (USE_MOCK ? Boolean(plan) : saved)
  ? 'complete'
  : 'locked';
  if (state !== sideState) {
    sideState = state;
    mountSidebar('assessment', {locked: state === 'locked', setup: state === 'complete' ? 'complete' : null, base: '../app/', total: flow.length, user: getSession()});
  }
  const meta = document.querySelector('[data-side-step]');
  if (meta) meta.textContent = side;
}

// ---- render the current screen ----
function render() {
  flow = flowFor(answers);
  if (!PHASES.includes(current) && indexOf(current) < 0) current = resolveStart();
  if (PHASES.includes(current)) return renderPhase(current);

  const i = indexOf(current);
  const s = flow[i];
  const total = flow.length;
  const form = $('#step-form');
  form.removeAttribute('data-phase');
  form.setAttribute('aria-busy', 'false');

  form.replaceChildren(...[
    el('p', {class: 'assess__section', text: s.section}),
    el('h1', {class: 'assess__title', id: 'q-title', tabindex: '-1', text: s.title}),
    el('p', {class: 'assess__hint', text: s.hint}),
    CONTROLS[s.type](s, answers[s.key]),
    s.note && el('p', {class: 'assess__note', text: s.note}),
    actions(s, i),
  ].filter(Boolean)); // drop the missing note, otherwise replaceChildren would print the text "undefined"

  // progress + labels. The total follows the branch: choosing "Hybrid" adds its extra screens.
  const label = `Question ${i + 1} of ${total}`;
  setChrome({label, fill: ((i + 1) / total) * 100, aria: {now: i + 1, max: total}, side: `${i + 1}/${total}`, foot: 'questions'});
  document.title = `${s.title} · Fitness assessment · Kratos`;
  $('#live').textContent = `${label}: ${s.title}`;

  const custom = $('#custom');
  if (focusCustom && custom && !$('#custom-wrap').hidden) { custom.focus(); custom.select(); }
  else if (s.type === 'confirm') $('#q-title').focus({preventScroll: true});
  else (form.querySelector('input:checked') ?? form.querySelector('input, textarea'))?.focus({preventScroll: true});
  focusCustom = false;
  window.scrollTo(0, 0);

  if (s.type === 'confirm') loadUnderstanding(s);
}

// ---- review (03.12A / 03.12B), calibrating, plan ready (03.13) ----
function heading(section, title, hint) {
  return [
    el('p', {class: 'assess__section', text: section}),
    el('h1', {class: 'assess__title', id: 'q-title', tabindex: '-1', text: title}),
    el('p', {class: 'assess__hint', text: hint}),
  ];
}

function reviewView() {
  const rows = summarize(answers); // full gym and limited gym differ only in which rows exist
  return [
    ...heading('Final review', USE_MOCK ? 'Your plan starts here.' : 'Review your answers.', USE_MOCK ? 'Review your details before unlocking your workspace.' : 'Check your answers before saving them. Plans will be available later.'),
    el('dl', {class: 'review'}, rows.map((r) => el('div', {class: 'review__row'},
      el('dt', {text: r.label}),
      el('dd', {text: r.value}),
      el('button', {class: 'review__edit', type: 'button', 'aria-label': `Edit ${r.label}`, text: 'Edit', onclick: () => onEditRow(r)})))),
    el('p', {class: 'assess__confirm-note', text: USE_MOCK ? 'By creating your plan, you confirm these details are accurate. Start gently and stop if anything hurts.' : 'Saving these answers does not generate a nutrition, workout or schedule plan.'}),
    el('div', {class: 'assess__actions'},
      el('button', {class: 'btn btn--ghost', type: 'button', id: 'back', onclick: () => go(flow[flow.length - 1].id), text: 'Back'}),
      el('button', {class: 'btn btn--primary', type: 'button', id: 'next', onclick: startBuild, text: USE_MOCK ? 'Create my plan & unlock' : 'Save assessment'})),
  ];
}

const STAGES = [
  {id: 'saving', label: 'Saving your answers'},
  {id: 'workout', label: 'Building your workout plan'},
  {id: 'nutrition', label: 'Calculating your nutrition targets'},
];
const STATUS = {waiting: 'Waiting', active: 'In progress', done: 'Done'};

function calibratingView() {
  return [
    ...heading('Creating your plan', 'Building your plan…', 'Usually just a moment. You can stay on this page.'),
    el('div', {class: 'stages', id: 'stages', role: 'status', 'aria-live': 'polite'}, STAGES.map((st) =>
      el('div', {class: 'stage', 'data-stage': st.id, 'data-state': 'waiting'},
        el('div', {class: 'stage__top'}, el('span', {text: st.label}), el('span', {class: 'stage__status', text: STATUS.waiting})),
        el('div', {class: 'stage__bar'}, el('span'))))),
    el('p', {class: 'assess__note', id: 'stage-note', text: 'Your current answers stay saved while we build your plan.'}),
  ];
}

function setStage(id, state, ms = 0) {
  const row = document.querySelector(`[data-stage="${id}"]`);
  if (!row || current !== 'calibrating') return;
  row.dataset.state = state;
  row.querySelector('.stage__status').textContent = STATUS[state];
  const bar = row.querySelector('.stage__bar span');
  bar.style.transition = state === 'active' ? `width ${ms}ms linear` : 'width .3s ease';
  bar.style.width = state === 'active' ? '90%' : '100%';
}

function readyView() {
  const text = formatPlan(plan); // plan arrives as data; the text is built here
  return [
    ...heading('All set', 'Your plan is ready.', 'Your workspace is unlocked. Start with your first session.'),
    el('dl', {class: 'plan-card'},
      [['Workout plan', text.workout], ['Nutrition plan', text.nutrition], ['First session', text.firstSession]].map(([k, v]) =>
        el('div', {class: 'plan-card__row'}, el('dt', {text: k}), el('dd', {text: v})))),
    el('p', {class: 'assess__note', text: 'You can change your answers any time in Profile settings.'}),
    el('div', {class: 'assess__actions'},
      el('button', {class: 'btn btn--ghost', type: 'button', id: 'back', onclick: () => go('review'), text: 'Back to review'}),
      el('a', {class: 'btn btn--primary', id: 'next', href: '../app/dashboard.html', text: 'Go to dashboard'})),
  ];
}

function savedView() {
  const rows = summarize(answers).filter(row => ['goal', 'days', 'session'].includes(row.id));
  return [
    el('div', {class: 'assessment-result'},
      ...heading('Assessment saved', 'Your assessment is saved.', 'Your answers are saved. Continue to your dashboard when you’re ready.'),
      el('dl', {class: 'plan-card'},
        el('div', {class: 'plan-card__row'}, el('dt', {text: 'Assessment'}), el('dd', {text: 'Saved'})),
        rows.map(row => el('div', {class: 'plan-card__row'},
          el('dt', {text: row.label}), el('dd', {text: row.value})))),
      el('p', {class: 'assess__note', text: 'This save does not generate or activate plans. You can build your nutrition and workout plans from their own pages.'}),
      el('div', {class: 'assess__actions'},
        el('button', {class: 'btn btn--ghost', type: 'button', onclick: () => go('review'), text: 'Review or edit answers'}),
        el('a', {class: 'btn btn--primary', id: 'next', href: '../app/dashboard.html', text: 'Go to dashboard'})),
      el('a', {class: 'assess__profile-link', href: '../app/profile-settings.html', text: 'Back to profile'})),
  ];
}

function savingView() {
  const spinner = el('div', {class: 'assess__saving-spinner', 'aria-hidden': 'true'});
  spinner.innerHTML = loadingRing(); // trusted shared markup; no assessment content is rendered as HTML
  return [
    ...heading('Saving assessment', 'Saving your answers…', 'Please keep this page open while your assessment is saved.'),
    el('div', {class: 'stages', role: 'group', 'aria-labelledby': 'saving-label'},
      el('div', {class: 'stage stage--saving', 'data-state': 'active'},
        el('div', {class: 'stage__top'},
          el('div', {class: 'stage__saving-label', id: 'saving-label'}, spinner, 'Saving your answers'),
          el('span', {class: 'stage__status', text: 'In progress'})),
        el('div', {class: 'stage__bar', role: 'progressbar', 'aria-label': 'Saving assessment'}, el('span')))),
    el('p', {class: 'assess__note', text: 'Only your assessment is being saved. Nutrition and workout plans are generated separately.'}),
  ];
}

function renderPhase(id) {
  editing = false;
  const views = {review: reviewView, saving: savingView, calibrating: calibratingView, ready: readyView, saved: savedView};
  const meta = {
    review: {title: 'Your plan starts here.', label: 'Step review', side: 'Review', foot: 'health'},
    saving: {title: 'Saving your answers…', label: 'Saving assessment', side: 'Saving', foot: 'health'},
    calibrating: {title: 'Building your plan…', label: 'Creating plan', side: 'Building', foot: 'health'},
    ready: {title: 'Your plan is ready.', label: 'Plan ready', side: 'Done', foot: 'ready'},
    saved: {title: 'Your assessment is saved.', label: 'Assessment saved', side: 'Saved', foot: 'health'},
  }[id];
  $('#step-form').replaceChildren(...views[id]());
  $('#step-form').dataset.phase = id;
  $('#step-form').setAttribute('aria-busy', String(id === 'saving'));
  setChrome({label: meta.label, fill: 100, aria: {now: 1, max: 1}, side: meta.side, foot: meta.foot});
  document.title = `${meta.title} · Fitness assessment · Kratos`;
  $('#live').textContent = `${meta.label}: ${meta.title}`;
  $('#q-title').focus({preventScroll: true});
  window.scrollTo(0, 0);
}

async function startBuild() {
  if (building) return;
  building = true;
  answers = pruneAnswers(answers); // only answers on the path taken go into the plan
  if (!USE_MOCK) {
    const button = $('#next');
    button.disabled = true;
    button.textContent = 'Saving…';
    go('saving');
    try {
      const result = await saveAssessment(answers, {expectedRevision: revision});
      if (!result?.answers || typeof result.answers !== 'object' || Array.isArray(result.answers)
        || !Number.isInteger(result.revision) || result.revision < 1) {
        throw new Error('The saved assessment could not be confirmed.');
      }
      answers = result.answers;
      revision = result.revision;
      saved = true;
      dirty = false;
      building = false;
      go('saved');
    } catch (error) {
      building = false;
      go('review');
      toast(error?.status === 409
        ? 'Your assessment could not be saved due to a conflict. Reload and try again.'
        : 'We couldn’t save your assessment. Your draft is still on this device; try again.');
      const retryButton = $('#next');
      if (error?.code === 'STALE_ASSESSMENT' && !$('#reload-assessment')) {
        retryButton.after(el('button', {
          id: 'reload-assessment', type: 'button', class: 'btn btn--ghost',
          text: 'Discard draft and load saved answers',
          onclick: async () => { await clearDraft(); location.reload(); },
        }));
      }
    } finally { building = false; }
    return;
  }
  go('calibrating');
  try {
    const result = await createPlan(answers, {onStage: setStage});
    plan = result.plan;
    await saveDraft({answers, plan});
    sideState = null; // rebuild the sidebar in its unlocked state
    if (current === 'calibrating') go('ready'); // if they navigated away, the plan is still saved and the workspace unlocked
  } catch {
    if (current === 'calibrating') {
      $('#stage-note').replaceWith(el('p', {class: 'stage__error', id: 'stage-note', role: 'alert', text: 'We couldn’t build your plan. Your answers are saved.'}));
      $('#stages').after(el('div', {class: 'assess__actions'},
        el('button', {class: 'btn btn--ghost', type: 'button', onclick: () => go('review'), text: 'Back to review'}),
        el('button', {class: 'btn btn--primary', type: 'button', onclick: () => { building = false; startBuild(); }, text: 'Try again'})));
    }
  } finally {
    building = false;
  }
}

// ---- 03.10C: mock AI reading of the free text ----
async function loadUnderstanding(s) {
  const text = String(answers[s.textKey] ?? '').trim();
  let entry = answers.understood?.[s.textKey];
  if (!entry || entry.text !== text) {
    try {
      const {items} = await interpretCustomText({kind: s.kind, text});
      entry = {text, items};
      remember({understood: {...answers.understood, [s.textKey]: entry}});
      saveDraft({answers, revision});
    } catch {
      entry = {text, items: null}; // not cached: we'll try again next time
    }
  }
  const box = $('#understood');
  if (current !== s.id || !box) return; // the person already moved on
  const items = entry.items ?? [];
  if (!USE_MOCK && s.kind === 'equipment') {
    const options = confirmationOptions(items); // also handles drafts cached before deduplication
    const labels = new Map(equipmentOptions().map(o => [o.value, o.label]));
    box.replaceChildren(
      el('p', {text: 'Select only the equipment you have. A suggested spelling needs your confirmation.'}),
      ...options.map(item => item.code
        ? el('label', {class: 'opt opt--check'},
          el('input', {type: 'checkbox', name: 'confirmed-equipment', value: item.code}),
          el('span', {class: 'opt__box', 'aria-hidden': 'true'}),
          el('span', {text: `${item.text}: ${labels.get(item.code)}${item.kind === 'suggestion' ? ' (suggested)' : ''}`} ))
        : el('p', {text: `${item.text}: unsupported; this will not unlock exercises.`})),
    );
  } else box.replaceChildren(items.length
    ? el('ul', {class: 'confirm__list'}, entry.items.map((t) => el('li', {text: t})))
    : el('p', {class: 'confirm__loading', text: 'We couldn’t read this automatically, so we’ll use it exactly as you wrote it.'}));
  $('#next').disabled = false;
}

// ---- reading and showing errors ----
function readValue(s) {
  if (s.type === 'number' || s.type === 'time') return $('#answer').value;
  if (s.type === 'single') return $('input[name="answer"]:checked')?.value ?? null;
  return $$('input[name="answer"]:checked').map((i) => i.value); // days, multi
}

function showError(id, message, invalidTarget) {
  const p = $(`#${id}`);
  p.textContent = message;
  p.hidden = false;
  if (invalidTarget?.matches('input, textarea')) invalidTarget.setAttribute('aria-invalid', 'true');
  else invalidTarget?.setAttribute('data-invalid', 'true'); // choice lists: styled via CSS, described by the error text
}
function clearErrors() {
  $$('.field__error').forEach((p) => { p.textContent = ''; p.hidden = true; });
  $$('[aria-invalid]').forEach((n) => n.removeAttribute('aria-invalid'));
  $$('[data-invalid]').forEach((n) => n.removeAttribute('data-invalid'));
}

// ---- navigation ----
// Forward moves use history.pushState (so the browser back button works) and render directly; back/forward and edits to the
// address bar come through `sync`, which only re-renders when the target screen actually differs.
/** Where to land: the screen named in the URL if the person may open it, otherwise the next sensible one. */
function resolveStart() {
  if (!USE_MOCK && building) return 'saving';
  flow = flowFor(answers);
  const id = location.hash.slice(1);
  if (!USE_MOCK && id === 'saved' && saved && !dirty) return 'saved';
  if (id === 'ready' && plan) return 'ready';
  if (id === 'review' && isComplete(answers)) return 'review';
  const max = frontierIndex(flow, answers);
  const want = indexOf(id);
  if (want >= 0 && want <= max) return flow[want].id;
  if (!USE_MOCK && saved && !dirty) return 'saved';
  if (plan) return 'ready';                         // finished before: show the plan
  return isComplete(answers) ? 'review' : flow[max].id; // otherwise the first unanswered question
}
function go(id) {
  if (!USE_MOCK && building && id !== 'saving') return;
  current = id;
  if (location.hash !== `#${id}`) history.pushState(null, '', `#${id}`);
  render();
}
function sync() {
  const target = resolveStart();
  if (location.hash !== `#${target}`) history.replaceState(null, '', `#${target}`);
  if (target !== current) { current = target; render(); }
}
window.addEventListener('popstate', sync);
window.addEventListener('hashchange', sync);

/** Where "Continue" goes: the next question, the review after the last one, or (when editing) the first thing still unanswered. */
function nextAfter(id) {
  flow = flowFor(answers); // the answer may have added or removed branch screens
  if (editing) {
    const open = flow.findIndex((x) => !isAnswered(x, answers));
    return open === -1 ? 'review' : flow[open].id;
  }
  const i = indexOf(id);
  return i === flow.length - 1 ? 'review' : flow[i + 1].id;
}

function collect(s, {strict}) {
  const res = validateStep(s, readValue(s));
  if (res.error) return strict ? res : null;
  const patch = {[s.key]: res.value};
  if (s.custom) {
    const usesCustom = Array.isArray(res.value) ? res.value.includes(s.customOption) : res.value === s.customOption;
    if (usesCustom) {
      const c = validateCustom(s, $('#custom').value);
      if (c.error) return strict ? {error: c.error, custom: true} : {patch};
      patch[s.custom.key] = c.value;
    } else {
      patch[s.custom.key] = undefined; // "Others" no longer selected: drop the old text
    }
  }
  return {patch};
}

function remember(patch) {
  answers = {...answers, ...patch};
  for (const k of Object.keys(answers)) if (answers[k] === undefined) delete answers[k];
}

async function onSubmit(e) {
  e.preventDefault();
  if (PHASES.includes(current)) return;
  const s = flow[indexOf(current)];
  if (s.type === 'confirm') return onConfirm(s);

  clearErrors();
  const res = collect(s, {strict: true});
  if (res.error) {
    if (res.custom) { showError('custom-error', res.error, $('#custom')); $('#custom').focus(); }
    else {
      showError('answer-error', res.error, s.type === 'number' || s.type === 'time' ? $('#answer') : $('#choice'));
      ($('#answer') ?? $('input[name="answer"]'))?.focus();
    }
    return;
  }
  if (s.id === 'equipment') res.patch = {
    ...equipmentBranchReset(answers.equipment, res.patch.equipment), ...res.patch,
  };
  remember(res.patch);
  $('#next').disabled = true;
  try { await saveDraft({answers, revision}); }
  catch {
    $('#next').disabled = false;
    toast('Your browser cannot save this draft. Check storage settings before continuing.');
    return;
  }
  dirty = true;
  go(nextAfter(s.id));
}

async function onConfirm(s) {
  $('#next').disabled = true;
  const patch = {confirmed: {...answers.confirmed, [s.textKey]: String(answers[s.textKey]).trim()}};
  if (!USE_MOCK && s.kind === 'equipment') {
    patch.equipmentMajor = confirmedEquipment(answers, String(answers[s.textKey]),
      $$('input[name="confirmed-equipment"]:checked').map(input => input.value));
  }
  remember(patch);
  await saveDraft({answers, revision});
  go(nextAfter(s.id));
}

function onEdit(s) { // back to the step where the text was typed, with the text box focused
  focusCustom = true;
  go(s.source);
}

async function onBack() {
  const res = collect(flow[indexOf(current)], {strict: false}); // keep whatever is valid, never block going back
  if (res?.patch) {
    remember(res.patch);
    try { await saveDraft({answers, revision}); }
    catch { toast('Your draft could not be saved on this device.'); }
  }
  if (res?.patch) dirty = true;
  flow = flowFor(answers);
  go(flow[indexOf(current) - 1].id);
}

function onEditRow(row) { // from the review: change one answer, then come straight back
  editing = true;
  focusCustom = row.focusCustom;
  go(row.id);
}

function onBackToReview() { // Save is the explicit way to keep a change, so this leaves the answer as it was
  go('review');
}

// ---- start ----
$('#step-form').addEventListener('submit', onSubmit);
$('#step-form').addEventListener('input', (e) => {
  if (e.target.matches('#answer, #custom')) { e.target.removeAttribute('aria-invalid'); $(`#${e.target.id}-error`).hidden = true; }
});
$('#step-form').addEventListener('change', (e) => {
  if (e.target.name === 'answer' && e.target.type !== 'text') { $('#choice')?.removeAttribute('data-invalid'); $('#answer-error').hidden = true; }
});
try {
  ({answers = {}, plan = null, saved = false, dirty = false, revision = null} = await loadDraft());
  flow = flowFor(answers);
  current = resolveStart();
  if (location.hash !== `#${current}`) history.replaceState(null, '', `#${current}`);
  render();
} catch {
  $('#step-form').replaceChildren(
    el('p', {class: 'stage__error', role: 'alert', text: 'We couldn’t load your saved assessment. Check your connection and try again.'}),
    el('button', {class: 'btn btn--primary', type: 'button', onclick: () => location.reload(), text: 'Try again'}),
  );
}
