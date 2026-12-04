// Admin nutrition info (11f-admin-nutrition-info, 11l-edit-nutrition-entry dialog). All data and rules live in services/admin.service.js; this file only draws and wires the screen.
// These entries are the plain-language text users read on their Nutrition plan. Calorie and macro numbers are never edited here.
import {requireAdmin} from '../../core/auth.js';
import {$, $$, esc} from '../../core/utils.js';
import {mountSidebar} from '../../components/sidebar.js';
import {openDialog} from '../../components/dialog.js';
import {toast} from '../../components/toast.js';
import {listNutritionEntries, addNutritionEntry, updateNutritionEntry, CONTENT_STATUSES} from '../../services/admin.service.js';

requireAdmin();
mountSidebar('nutrition-info', {admin: true});

const panel = $('#entries-panel');
const addButton = $('#add-entry');

let current = null; // the last list the service returned
let seq = 0;        // ignores an answer that arrives after a newer request

const statusPill = (s) => `<span class="adm-pill ${s === 'published' ? 'adm-pill--ok' : 'adm-pill--draft'}">${s === 'published' ? 'Published' : 'Draft'}</span>`;
const footnote = `<div class="adm-note"><p>Calorie and macro numbers come from fixed formulas, not from this list.</p><p>These entries only feed the plain-language explanations users read.</p></div>`;

// ---------------------------------------------------------------- list

function drawTable(res) {
  if (!res.items.length) {
    panel.innerHTML = `<div class="adm-empty adm-empty--center">
      <h2 class="adm-empty__title">No entries yet</h2>
      <p>Add the first entry. Published text shows on users’ Nutrition plan.</p>
    </div>${footnote}`;
    return;
  }
  panel.innerHTML = `
    <div class="adm-tablewrap">
      <table class="table adm-table">
        <thead><tr><th scope="col">Entry</th><th scope="col">Summary</th><th scope="col">Status</th><th scope="col">Updated</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${res.items.map((x) => `
          <tr>
            <td data-label="Entry"><b>${esc(x.title)}</b></td>
            <td data-label="Summary">${esc(x.summary)}</td>
            <td data-label="Status">${statusPill(x.status)}</td>
            <td data-label="Updated">${esc(x.updatedLabel)}</td>
            <td><button class="adm-link" type="button" data-edit="${esc(x.id)}">Edit<span class="sr-only"> ${esc(x.title)}</span></button></td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    ${footnote}`;
}

function drawError() {
  panel.innerHTML = `<div class="adm-empty adm-empty--center" role="alert">
    <h2 class="adm-empty__title">We couldn’t load the entries.</h2>
    <p>Check your connection and try again.</p>
    <button class="btn btn--primary" type="button" id="entries-retry">Try again</button>
  </div>`;
}

async function load() {
  const mine = ++seq;
  panel.setAttribute('aria-busy', 'true');
  try {
    const res = await listNutritionEntries();
    if (mine !== seq) return;
    current = res;
    drawTable(res);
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
    const entry = current?.items.find((x) => x.id === edit.dataset.edit);
    if (entry) openForm({entry});
    return;
  }
  if (e.target.closest('#entries-retry')) load();
});
addButton.addEventListener('click', () => openForm({}));

// ---------------------------------------------------------------- Add / Edit entry dialog (11l)

const field = (name, label, control) => `<div class="adm-field" data-field="${name}"><label for="en-${name}">${label}</label>${control}<p class="adm-field__error" id="en-${name}-error" hidden></p></div>`;

function showFieldErrors(form, fields) {
  $$('[data-field]', form).forEach((f) => {
    const control = $('input, select, textarea', f);
    const msg = fields[f.dataset.field];
    f.classList.toggle('has-error', Boolean(msg));
    $('.adm-field__error', f).textContent = msg || '';
    $('.adm-field__error', f).hidden = !msg;
    if (msg) { control.setAttribute('aria-invalid', 'true'); control.setAttribute('aria-describedby', `en-${f.dataset.field}-error`); }
    else { control.removeAttribute('aria-invalid'); control.removeAttribute('aria-describedby'); }
  });
  const first = Object.keys(fields).map((k) => $(`[data-field="${k}"] input, [data-field="${k}"] select, [data-field="${k}"] textarea`, form)).find(Boolean);
  first?.focus();
}

function openForm({entry = null}) {
  const editing = Boolean(entry);
  const x = entry ?? {title: '', summary: '', text: '', status: 'draft'}; // a new entry starts as a draft, so nothing goes live by accident
  // Add: focus returns to the Add button. Edit: the list is redrawn behind the dialog, so this entry's Edit button is looked up when the dialog closes.
  const trigger = editing ? {focus: () => ($(`[data-edit="${CSS.escape(entry.id)}"]`) ?? panel).focus()} : addButton;
  const dlg = openDialog({trigger});
  dlg.el.classList.add('dlg--adm');
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">${editing ? 'Edit entry' : 'Add entry'}</h2>
    <p class="dlg__sub">Plain-language text users see on their Nutrition plan.</p>
    <form class="adm-form" id="en-form" novalidate>
      ${field('title', 'Title', `<input class="adm-input" id="en-title" name="title" type="text" maxlength="80" autocomplete="off" placeholder="e.g. Protein basics" value="${esc(x.title)}">`)}
      ${field('summary', 'Short summary', `<input class="adm-input" id="en-summary" name="summary" type="text" maxlength="140" autocomplete="off" placeholder="One line shown in this list" value="${esc(x.summary)}">`)}
      ${field('text', 'Text users see', `<textarea class="adm-textarea" id="en-text" name="text" rows="5" placeholder="Write it the way you would explain it to a friend.">${esc(x.text)}</textarea>`)}
      ${field('status', 'Status', `<select class="adm-select" id="en-status" name="status">${CONTENT_STATUSES.map(([v, l]) => `<option value="${esc(v)}"${v === x.status ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}
      <p class="dlg__fine">Numbers aren’t edited here.</p>
      <p class="adm-form-error" id="en-error" role="alert" hidden></p>
      <div class="dlg__actions">
        <button class="btn" type="button" data-close>Cancel</button>
        <button class="btn btn--primary" type="submit" id="en-submit">${editing ? 'Save entry' : 'Add entry'}</button>
      </div>
    </form>`);

  const form = $('#en-form', dlg.el);
  const submit = $('#en-submit', dlg.el);
  const formError = $('#en-error', dlg.el);

  // an error goes away as soon as the person fixes that field
  const clearFieldError = (control) => {
    const f = control.closest('[data-field]');
    if (!f || !f.classList.contains('has-error')) return;
    f.classList.remove('has-error');
    $('.adm-field__error', f).hidden = true;
    control.removeAttribute('aria-invalid');
    control.removeAttribute('aria-describedby');
  };
  form.addEventListener('input', (e) => clearFieldError(e.target));
  form.addEventListener('change', (e) => clearFieldError(e.target));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    formError.hidden = true;
    const controls = $$('button, input, select, textarea', dlg.el);
    controls.forEach((c) => { c.disabled = true; });
    dlg.lock(true);
    submit.textContent = editing ? 'Saving…' : 'Adding…';
    try {
      if (editing) await updateNutritionEntry({id: entry.id, ...data});
      else await addNutritionEntry(data);
      await load(); // redraw first, so focus goes back to a button that still exists
      dlg.close();
      toast(editing ? 'Entry saved' : 'Entry added');
    } catch (err) {
      controls.forEach((c) => { c.disabled = false; });
      submit.textContent = editing ? 'Save entry' : 'Add entry';
      if (err?.code === 'VALIDATION' && err.fields) {
        showFieldErrors(form, err.fields);
      } else {
        formError.textContent = err?.code === 'NOT_FOUND' ? 'This entry no longer exists.' : 'We couldn’t save that. Try again in a moment.';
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
  if (new URLSearchParams(location.search).has('add')) {
    history.replaceState(null, '', location.pathname);
    openForm({});
  }
})();