// Admin exercises (11e-admin-exercises, 11g-add-exercise dialog). All data and rules live in services/admin.service.js; this file only draws and wires the screen.
import {requireAdmin} from '../../core/auth.js';
import {$, $$, esc} from '../../core/utils.js';
import {mountSidebar} from '../../components/sidebar.js';
import {openDialog} from '../../components/dialog.js';
import {toast} from '../../components/toast.js';
import {listExercises, addExercise, updateExercise, EXERCISE_OPTIONS} from '../../services/admin.service.js';

requireAdmin();
mountSidebar('exercises', {admin: true});

const panel = $('#exercises-panel');
const addButton = $('#add-exercise');

let page = 1;
let current = null; // the last list the service returned
let seq = 0;        // ignores an answer that arrives after a newer request

const statusPill = (s) => `<span class="adm-pill ${s === 'active' ? 'adm-pill--ok' : 'adm-pill--draft'}">${s === 'active' ? 'Active' : 'Draft'}</span>`;

// ---------------------------------------------------------------- list

function drawTable(res) {
  if (!res.items.length) {
    panel.innerHTML = `<div class="adm-empty adm-empty--center">
      <h2 class="adm-empty__title">No exercises yet</h2>
      <p>Add the first exercise. The AI planner can use it once it is active.</p>
    </div>`;
    return;
  }
  const total = res.libraryTotal ?? res.total;
  panel.innerHTML = `
    <div class="adm-tablewrap">
      <table class="table adm-table">
        <thead><tr><th scope="col">Exercise</th><th scope="col">Muscle group</th><th scope="col">Equipment</th><th scope="col">Level</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${res.items.map((x) => `
          <tr>
            <td data-label="Exercise"><b>${esc(x.name)}</b></td>
            <td data-label="Muscle group">${esc(x.muscle)}</td>
            <td data-label="Equipment">${esc(x.equipment)}</td>
            <td data-label="Level">${esc(x.level)}</td>
            <td data-label="Status">${statusPill(x.status)}</td>
            <td><button class="adm-link" type="button" data-edit="${esc(x.id)}">Edit<span class="sr-only"> ${esc(x.name)}</span></button></td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <p class="adm-note">The AI checks every routine against this library before saving it.</p>
    <div class="adm-pager">
      <p>Showing ${res.from}–${res.to} of ${total.toLocaleString('en')} exercises</p>
      <div class="adm-btnrow">
        <button class="btn" type="button" data-page="prev"${res.page <= 1 ? ' disabled' : ''}>Back</button>
        <button class="btn" type="button" data-page="next"${res.page >= res.pages ? ' disabled' : ''}>Next</button>
      </div>
    </div>`;
}

function drawError() {
  panel.innerHTML = `<div class="adm-empty adm-empty--center" role="alert">
    <h2 class="adm-empty__title">We couldn’t load the exercises.</h2>
    <p>Check your connection and try again.</p>
    <button class="btn btn--primary" type="button" id="exercises-retry">Try again</button>
  </div>`;
}

async function load({focus = null} = {}) {
  const mine = ++seq;
  panel.setAttribute('aria-busy', 'true');
  try {
    const res = await listExercises({page});
    if (mine !== seq) return;
    current = res;
    page = res.page; // the service keeps the page inside the range
    drawTable(res);
    if (focus) ($(`[data-page="${focus}"]:not(:disabled)`) ?? $('[data-page]:not(:disabled)') ?? panel).focus();
  } catch {
    if (mine !== seq) return;
    drawError();
  } finally {
    if (mine === seq) panel.setAttribute('aria-busy', 'false');
  }
}

panel.addEventListener('click', (e) => {
  const edit = e.target.closest('[data-edit]');
  if (edit) {
    const exercise = current?.items.find((x) => x.id === edit.dataset.edit);
    if (exercise) openForm({exercise});
    return;
  }
  const pager = e.target.closest('[data-page]');
  if (pager) { page += pager.dataset.page === 'next' ? 1 : -1; return load({focus: pager.dataset.page}); }
  if (e.target.closest('#exercises-retry')) load();
});
addButton.addEventListener('click', () => openForm({}));

// ---------------------------------------------------------------- Add / Edit exercise dialog (11g)

const selectOptions = (list, value, placeholder) => {
  const items = list.map((o) => (Array.isArray(o) ? o : [o, o]));
  if (value && !items.some(([v]) => v === value)) items.push([value, value]); // keep a saved value that is not in the list any more
  return `${placeholder ? `<option value="">${esc(placeholder)}</option>` : ''}${items.map(([v, l]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('')}`;
};
const field = (name, label, control) => `<div class="adm-field" data-field="${name}"><label for="ex-${name}">${label}</label>${control}<p class="adm-field__error" id="ex-${name}-error" hidden></p></div>`;

function showFieldErrors(form, fields) {
  $$('[data-field]', form).forEach((f) => {
    const control = $('input, select, textarea', f);
    const msg = fields[f.dataset.field];
    f.classList.toggle('has-error', Boolean(msg));
    $('.adm-field__error', f).textContent = msg || '';
    $('.adm-field__error', f).hidden = !msg;
    if (msg) { control.setAttribute('aria-invalid', 'true'); control.setAttribute('aria-describedby', `ex-${f.dataset.field}-error`); }
    else { control.removeAttribute('aria-invalid'); control.removeAttribute('aria-describedby'); }
  });
  const first = Object.keys(fields).map((k) => $(`[data-field="${k}"] input, [data-field="${k}"] select, [data-field="${k}"] textarea`, form)).find(Boolean);
  first?.focus();
}

function openForm({exercise = null}) {
  const editing = Boolean(exercise);
  const x = exercise ?? {name: '', muscle: '', equipment: '', level: 'Beginner', status: 'active', instructions: ''};
  // Add: focus returns to the Add button. Edit: the list is redrawn behind the dialog, so this exercise's Edit button is looked up when the dialog closes.
  const trigger = editing ? {focus: () => ($(`[data-edit="${CSS.escape(exercise.id)}"]`) ?? panel).focus()} : addButton;
  const dlg = openDialog({trigger});
  dlg.el.classList.add('dlg--adm');
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">${editing ? 'Edit exercise' : 'Add exercise'}</h2>
    <p class="dlg__sub">The AI planner can use it once it is active.</p>
    <form class="adm-form" id="ex-form" novalidate>
      ${field('name', 'Exercise name', `<input class="adm-input" id="ex-name" name="name" type="text" maxlength="80" autocomplete="off" placeholder="e.g. Goblet squat" value="${esc(x.name)}">`)}
      <div class="adm-form-grid">
        ${field('muscle', 'Muscle group', `<select class="adm-select" id="ex-muscle" name="muscle">${selectOptions(EXERCISE_OPTIONS.muscle, x.muscle, 'Select')}</select>`)}
        ${field('equipment', 'Equipment', `<select class="adm-select" id="ex-equipment" name="equipment">${selectOptions(EXERCISE_OPTIONS.equipment, x.equipment, 'Select')}</select>`)}
        ${field('level', 'Level', `<select class="adm-select" id="ex-level" name="level">${selectOptions(EXERCISE_OPTIONS.level, x.level)}</select>`)}
        ${field('status', 'Status', `<select class="adm-select" id="ex-status" name="status">${selectOptions(EXERCISE_OPTIONS.status, x.status)}</select>`)}
      </div>
      ${field('instructions', 'Short instructions', `<textarea class="adm-textarea" id="ex-instructions" name="instructions" rows="3" maxlength="400" placeholder="Write one or two clear sentences…">${esc(x.instructions)}</textarea>`)}
      <p class="adm-form-error" id="ex-error" role="alert" hidden></p>
      <div class="dlg__actions">
        <button class="btn" type="button" data-close>Cancel</button>
        <button class="btn btn--primary" type="submit" id="ex-submit">${editing ? 'Save changes' : 'Add exercise'}</button>
      </div>
    </form>`);

  const form = $('#ex-form', dlg.el);
  const submit = $('#ex-submit', dlg.el);
  const formError = $('#ex-error', dlg.el);

  // an error goes away as soon as the person fixes that field
  form.addEventListener('input', (e) => clearFieldError(e.target));
  form.addEventListener('change', (e) => clearFieldError(e.target));
  function clearFieldError(control) {
    const f = control.closest('[data-field]');
    if (!f || !f.classList.contains('has-error')) return;
    f.classList.remove('has-error');
    $('.adm-field__error', f).hidden = true;
    control.removeAttribute('aria-invalid');
    control.removeAttribute('aria-describedby');
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    formError.hidden = true;
    const controls = $$('button, input, select, textarea', dlg.el);
    controls.forEach((c) => { c.disabled = true; });
    dlg.lock(true);
    submit.textContent = editing ? 'Saving…' : 'Adding…';
    try {
      if (editing) await updateExercise({id: exercise.id, ...data});
      else await addExercise(data);
      if (!editing) page = 1; // a new exercise is listed first
      await load();           // redraw first, so focus goes back to a button that still exists
      dlg.close();
      toast(editing ? 'Exercise saved' : 'Exercise added');
    } catch (err) {
      controls.forEach((c) => { c.disabled = false; });
      submit.textContent = editing ? 'Save changes' : 'Add exercise';
      if (err?.code === 'VALIDATION' && err.fields) {
        showFieldErrors(form, err.fields);
      } else {
        formError.textContent = err?.code === 'NOT_FOUND' ? 'This exercise no longer exists.' : 'We couldn’t save that. Try again in a moment.';
        formError.hidden = false;
        if (err?.code === 'NOT_FOUND') load();
      }
    } finally {
      dlg.lock(false);
    }
  });
}

(async () => {
  await load();
  // "Add exercise" on the overview links here with ?add=1
  if (new URLSearchParams(location.search).has('add')) {
    history.replaceState(null, '', location.pathname);
    openForm({});
  }
})();