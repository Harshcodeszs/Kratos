// Admin supplements (11d-admin-supplements, 11k-add-supplement). All data and rules live in services/admin.service.js; this file only draws and wires the screen.
// The editor is the side panel on wide screens (> 1100 px) and a dialog on narrower ones, built from the same form.
import {requireAdmin} from '../../core/auth.js';
import {$, $$, esc} from '../../core/utils.js';
import {mountSidebar} from '../../components/sidebar.js';
import {openDialog} from '../../components/dialog.js';
import {toast} from '../../components/toast.js';
import {listSupplements, addSupplement, updateSupplement, SUPPLEMENT_GOALS} from '../../services/admin.service.js';

requireAdmin();
mountSidebar('supplements', {admin: true});

const tablePanel = $('#sup-panel');
const editorPanel = $('#sup-editor');
const addButton = $('#add-supplement');

let current = null;     // the last list the service returned
let selectedId = null;  // a supplement id, 'new', or null (wide screens: what the side panel shows)
let seq = 0;            // ignores an answer that arrives after a newer request

const wide = () => matchMedia('(min-width:1101px)').matches;
const isPublished = (s) => s === 'published';
const statusPill = (s) => `<span class="adm-pill ${isPublished(s) ? 'adm-pill--ok' : 'adm-pill--draft'}">${isPublished(s) ? 'Published' : 'Draft'}</span>`;

// ---------------------------------------------------------------- list

function drawTable() {
  const items = current.items;
  if (!items.length) {
    tablePanel.innerHTML = `<div class="adm-empty adm-empty--center"><h2 class="adm-empty__title">No supplements yet</h2><p>Add the first one. Published guides appear for users with a safety note.</p></div>`;
    return;
  }
  tablePanel.innerHTML = `
    <div class="adm-tablewrap">
      <table class="table adm-table">
        <thead><tr><th scope="col">Supplement</th><th scope="col">Goals</th><th scope="col">Status</th><th scope="col">Updated</th></tr></thead>
        <tbody>${items.map((x) => {
          const sel = wide() && x.id === selectedId;
          return `
          <tr data-id="${esc(x.id)}"${sel ? ' class="is-selected"' : ''}>
            <td data-label="Supplement"><button class="adm-rowbtn" type="button" data-edit="${esc(x.id)}"${sel ? ' aria-current="true"' : ''}>${esc(x.name)}</button></td>
            <td data-label="Goals">${esc(x.goalsLabel || 'No goals yet')}</td>
            <td data-label="Status">${statusPill(x.status)}</td>
            <td data-label="Updated">${esc(x.updatedLabel)}</td>
          </tr>`;
        }).join('')}
        </tbody>
      </table>
    </div>
    <p class="adm-note">Users see these as optional guides, filtered by their goal.</p>`;
}

function drawError() {
  tablePanel.innerHTML = `<div class="adm-empty adm-empty--center" role="alert">
    <h2 class="adm-empty__title">We couldn’t load the supplements.</h2>
    <p>Check your connection and try again.</p>
    <button class="btn btn--primary" type="button" id="sup-retry">Try again</button>
  </div>`;
}

async function load() {
  const mine = ++seq;
  tablePanel.setAttribute('aria-busy', 'true');
  try {
    const res = await listSupplements();
    if (mine !== seq) return;
    current = res;
    drawTable();
  } catch {
    if (mine !== seq) return;
    drawError();
  } finally {
    if (mine === seq) tablePanel.setAttribute('aria-busy', 'false');
  }
}

tablePanel.addEventListener('click', (e) => {
  if (e.target.closest('#sup-retry')) return load();
  const row = e.target.closest('tr[data-id]');
  if (row) openEditor(row.dataset.id);
});
addButton.addEventListener('click', () => openEditor(null));

// ---------------------------------------------------------------- editor (side panel or dialog)

function openEditor(id) {
  if (wide()) {
    selectedId = id ?? 'new';
    drawTable();
    drawEditor();
    $('input[name="name"]', editorPanel)?.focus();
  } else {
    openEditorDialog(id);
  }
}

function drawEditor() {
  const sup = selectedId && selectedId !== 'new' ? current.items.find((x) => x.id === selectedId) : null;
  if (!selectedId || (selectedId !== 'new' && !sup)) {
    editorPanel.innerHTML = `<h2 class="adm-panel__title adm-panel__title--lg">Supplement editor</h2>
      <p class="adm-note">Choose a supplement from the list to edit it, or add a new one.</p>`;
    return;
  }
  editorPanel.innerHTML = editorHtml(sup, 'spp', false);
  wireEditor(editorPanel, sup, {pfx: 'spp'});
}

function openEditorDialog(id) {
  const sup = id ? current.items.find((x) => x.id === id) : null;
  // New: focus returns to the Add button. Edit: the list is redrawn behind the dialog, so this row's button is looked up when the dialog closes.
  const trigger = sup ? {focus: () => ($(`[data-edit="${CSS.escape(sup.id)}"]`) ?? tablePanel).focus()} : addButton;
  const dlg = openDialog({trigger});
  dlg.el.classList.add('dlg--adm', 'dlg--adm-wide');
  dlg.set(editorHtml(sup, 'spd', true));
  wireEditor(dlg.el, sup, {pfx: 'spd', dlg});
}

const field = (pfx, name, label, control) => `<div class="adm-field" data-field="${name}"><label for="${pfx}-${name}">${label}</label>${control}<p class="adm-field__error" id="${pfx}-${name}-error" hidden></p></div>`;

function editorHtml(sup, pfx, inDialog) {
  const x = sup ?? {name: '', goals: [], benefits: '', commonUse: '', safety: '', status: 'draft'};
  const published = isPublished(x.status) && sup;
  const title = sup ? 'Edit supplement' : 'New supplement';
  return `
    <div class="adm-panel__head">
      ${inDialog ? `<h2 class="dlg__title" id="dlg-title">${title}</h2>` : `<h2 class="adm-panel__title adm-panel__title--lg" id="${pfx}-title">${title}</h2>`}
      ${sup ? statusPill(x.status) : ''}
    </div>
    <form class="adm-form" id="${pfx}-form" novalidate>
      ${field(pfx, 'name', 'Name', `<input class="adm-input" id="${pfx}-name" name="name" type="text" maxlength="80" autocomplete="off" placeholder="e.g. Magnesium" value="${esc(x.name)}">`)}
      <div class="adm-field" data-field="goals" role="group" aria-labelledby="${pfx}-goals-label">
        <span class="adm-label" id="${pfx}-goals-label">Goals it applies to</span>
        <div class="adm-chips">${SUPPLEMENT_GOALS.map(([k, l]) => `<label class="adm-chip"><input type="checkbox" name="goals" value="${esc(k)}"${x.goals.includes(k) ? ' checked' : ''}>${esc(l)}</label>`).join('')}</div>
        <p class="adm-field__error" id="${pfx}-goals-error" hidden></p>
      </div>
      ${field(pfx, 'benefits', 'Benefits', `<textarea class="adm-textarea" id="${pfx}-benefits" name="benefits" rows="3" maxlength="400" placeholder="What it may help with">${esc(x.benefits)}</textarea>`)}
      ${field(pfx, 'commonUse', 'Common use', `<input class="adm-input" id="${pfx}-commonUse" name="commonUse" type="text" maxlength="300" autocomplete="off" placeholder="How it is usually taken" value="${esc(x.commonUse)}">`)}
      ${field(pfx, 'safety', 'Safety precautions', `<textarea class="adm-textarea" id="${pfx}-safety" name="safety" rows="3" maxlength="400" placeholder="Who should be careful">${esc(x.safety)}</textarea>`)}
      <p class="adm-form-error" id="${pfx}-error" role="alert" hidden></p>
      <div class="adm-btnrow">
        ${inDialog ? '<button class="btn" type="button" data-close>Cancel</button>' : ''}
        ${published
          ? '<button class="btn btn--primary" type="submit" data-action="save">Save changes</button><button class="btn" type="button" data-action="unpublish">Unpublish</button>'
          : '<button class="btn" type="button" data-action="draft">Save draft</button><button class="btn btn--primary" type="submit" data-action="publish">Publish</button>'}
      </div>
      <p class="adm-note adm-note--tight">${published ? 'Shown with a “not medical advice” note.' : 'Published guides appear for users with a safety note.'}</p>
    </form>`;
}

function showFieldErrors(form, fields, pfx) {
  $$('[data-field]', form).forEach((f) => {
    const msg = fields[f.dataset.field];
    const control = $('input, select, textarea', f);
    f.classList.toggle('has-error', Boolean(msg));
    $('.adm-field__error', f).textContent = msg || '';
    $('.adm-field__error', f).hidden = !msg;
    if (msg) { control.setAttribute('aria-invalid', 'true'); control.setAttribute('aria-describedby', `${pfx}-${f.dataset.field}-error`); }
    else { control.removeAttribute('aria-invalid'); control.removeAttribute('aria-describedby'); }
  });
  Object.keys(fields).map((k) => $(`[data-field="${k}"] input, [data-field="${k}"] textarea`, form)).find(Boolean)?.focus();
}

const DONE = {save: 'Changes saved', draft: 'Draft saved', publish: 'Supplement published', unpublish: 'Supplement unpublished'};

function wireEditor(root, sup, {pfx, dlg = null}) {
  const form = $('form', root);
  const formError = $(`#${pfx}-error`, root);

  const clearFieldError = (control) => {
    const f = control.closest('[data-field]');
    if (!f || !f.classList.contains('has-error')) return;
    f.classList.remove('has-error');
    $('.adm-field__error', f).hidden = true;
    $$('input, select, textarea', f).forEach((c) => { c.removeAttribute('aria-invalid'); c.removeAttribute('aria-describedby'); });
  };
  form.addEventListener('input', (e) => clearFieldError(e.target));
  form.addEventListener('change', (e) => clearFieldError(e.target));

  async function act(action, button) {
    const fd = new FormData(form);
    const data = {
      name: fd.get('name'), goals: fd.getAll('goals'), benefits: fd.get('benefits'), commonUse: fd.get('commonUse'), safety: fd.get('safety'),
      status: action === 'publish' || action === 'save' ? 'published' : 'draft', // "Unpublish" also saves what is typed
    };
    formError.hidden = true;
    const label = button.textContent;
    const controls = $$('button, input, textarea', root);
    controls.forEach((c) => { c.disabled = true; });
    dlg?.lock(true);
    button.textContent = {save: 'Saving…', draft: 'Saving…', publish: 'Publishing…', unpublish: 'Unpublishing…'}[action];
    try {
      const {supplement} = sup ? await updateSupplement({id: sup.id, ...data}) : await addSupplement(data);
      if (dlg) {
        await load();   // redraw first, so focus goes back to a button that still exists
        dlg.close();
      } else {
        selectedId = supplement.id;
        await load();
        drawEditor();
        $('[data-action][type="submit"]', editorPanel)?.focus();
      }
      toast(DONE[action]);
    } catch (err) {
      controls.forEach((c) => { c.disabled = false; });
      button.textContent = label;
      if (err?.code === 'VALIDATION' && err.fields) {
        showFieldErrors(form, err.fields, pfx);
      } else {
        formError.textContent = err?.code === 'NOT_FOUND' ? 'This supplement no longer exists.' : 'We couldn’t save that. Try again in a moment.';
        formError.hidden = false;
        if (err?.code === 'NOT_FOUND') load();
      }
    } finally {
      dlg?.lock(false);
    }
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); if (e.submitter) act(e.submitter.dataset.action, e.submitter); });
  $$('button[type="button"][data-action]', form).forEach((b) => b.addEventListener('click', () => act(b.dataset.action, b)));
}

(async () => {
  await load();
  if (new URLSearchParams(location.search).has('add')) { // "Add supplement" on the overview links here with ?add=1
    history.replaceState(null, '', location.pathname);
    openEditor(null);
    return;
  }
  // Wide screens: open the first supplement in the side panel, like the design (11d). Narrower screens use a dialog, so nothing opens by itself.
  if (wide() && current?.items.length) selectedId = current.items[0].id;
  drawTable();
  drawEditor();
})();