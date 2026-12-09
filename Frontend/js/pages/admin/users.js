// Admin users (11b-admin-users, 11h-manage-user dialog). All data and rules live in services/admin.service.js; this file only draws and wires the screen.
import {requireAdmin, getSession} from '../../core/auth.js';
import {$, $$, esc} from '../../core/utils.js';
import {mountSidebar} from '../../components/sidebar.js';
import {openDialog} from '../../components/dialog.js';
import {toast} from '../../components/toast.js';
import {listUsers, updateUser, sendUserPasswordReset, deleteUser, USER_ROLES} from '../../services/admin.service.js';

requireAdmin();
mountSidebar('users', {admin: true});

const panel = $('#users-panel');
const search = $('#user-search');
const live = $('#users-status');

// page state
let query = '';
let status = 'all';
let page = 1;
let current = null; // the last list the service returned
let seq = 0;        // ignores an answer that arrives after a newer request

const initial = (name) => esc(String(name || '?').trim().charAt(0).toUpperCase() || '?');
const roleLabel = (role) => USER_ROLES.find(([v]) => v === role)?.[1] ?? role;
const statusPill = (s) => `<span class="adm-pill ${s === 'active' ? 'adm-pill--ok' : 'adm-pill--bad'}">${s === 'active' ? 'Active' : 'Suspended'}</span>`;
const isMe = (u) => u.email.toLowerCase() === (getSession()?.email || '').toLowerCase();

// ---------------------------------------------------------------- list

function drawTable(res) {
  if (!res.items.length) {
    const filtered = query.trim() || status !== 'all';
    panel.innerHTML = `<div class="adm-empty adm-empty--center">
      <h2 class="adm-empty__title">${filtered ? 'No users found' : 'No users yet'}</h2>
      <p>${filtered ? 'Try a different name, email or filter.' : 'New accounts will show up here.'}</p>
      ${filtered ? '<button class="btn" type="button" id="users-clear">Clear search and filter</button>' : ''}
    </div>`;
    return;
  }
  const total = res.libraryTotal ?? res.total;
  panel.innerHTML = `
    <div class="adm-tablewrap">
      <table class="table adm-table">
        <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Joined</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${res.items.map((u) => `
          <tr>
            <td data-label="Name"><span class="adm-cell-name"><span class="adm-avatar adm-avatar--sm" aria-hidden="true">${initial(u.name)}</span><b>${esc(u.name)}</b></span></td>
            <td data-label="Email">${esc(u.email)}</td>
            <td data-label="Role">${esc(roleLabel(u.role))}</td>
            <td data-label="Joined">${esc(u.joinedLabel)}</td>
            <td data-label="Status">${statusPill(u.status)}</td>
            <td><button class="adm-link" type="button" data-manage="${esc(u.id)}">Manage<span class="sr-only"> ${esc(u.name)}</span></button></td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="adm-pager">
      <p>Showing ${res.from}–${res.to} of ${total.toLocaleString('en')} users</p>
      <div class="adm-btnrow">
        <button class="btn" type="button" data-page="prev"${res.page <= 1 ? ' disabled' : ''}>Back</button>
        <button class="btn" type="button" data-page="next"${res.page >= res.pages ? ' disabled' : ''}>Next</button>
      </div>
    </div>`;
}

function drawError() {
  panel.innerHTML = `<div class="adm-empty adm-empty--center" role="alert">
    <h2 class="adm-empty__title">We couldn’t load the users.</h2>
    <p>Check your connection and try again.</p>
    <button class="btn btn--primary" type="button" id="users-retry">Try again</button>
  </div>`;
}

async function load({focus = null} = {}) {
  const mine = ++seq;
  panel.setAttribute('aria-busy', 'true');
  try {
    const res = await listUsers({search: query, status, page});
    if (mine !== seq) return;
    current = res;
    page = res.page; // the service clamps the page (for example after the last row of the last page is deleted)
    drawTable(res);
    live.textContent = `${res.total} ${res.total === 1 ? 'user' : 'users'} found`;
    // keep keyboard focus on the control that was used, or on the list if that control is now disabled or gone
    if (focus) ($(`[data-page="${focus}"]:not(:disabled)`) ?? $('[data-page]:not(:disabled)') ?? panel).focus();
  } catch {
    if (mine !== seq) return;
    drawError();
  } finally {
    if (mine === seq) panel.setAttribute('aria-busy', 'false');
  }
}

// ---------------------------------------------------------------- search, tabs, pager

let timer = null;
search.addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(() => { query = search.value; page = 1; load(); }, 250);
});

$$('[data-status]').forEach((tab) => tab.addEventListener('click', () => {
  status = tab.dataset.status;
  page = 1;
  $$('[data-status]').forEach((t) => {
    const on = t === tab;
    t.classList.toggle('is-active', on);
    t.setAttribute('aria-pressed', String(on));
  });
  load();
}));

panel.addEventListener('click', (e) => {
  const manage = e.target.closest('[data-manage]');
  if (manage) return openManage(manage.dataset.manage);
  const pager = e.target.closest('[data-page]');
  if (pager) { page += pager.dataset.page === 'next' ? 1 : -1; return load({focus: pager.dataset.page}); }
  if (e.target.closest('#users-retry')) return load();
  if (e.target.closest('#users-clear')) {
    query = ''; status = 'all'; page = 1; search.value = '';
    $$('[data-status]').forEach((t) => { const on = t.dataset.status === 'all'; t.classList.toggle('is-active', on); t.setAttribute('aria-pressed', String(on)); });
    load();
  }
});

// ---------------------------------------------------------------- Manage user dialog (11h)

const friendly = (err) => (['CANNOT_CHANGE_SELF', 'VALIDATION', 'NOT_FOUND'].includes(err?.code) && err.message ? err.message : 'We couldn’t do that. Try again in a moment.');

function openManage(id) {
  const row = current?.items.find((u) => u.id === id);
  if (!row) return;
  let user = {...row};
  // When the dialog closes, focus goes to this user's Manage button. The list is redrawn behind the dialog, so the button is looked up at that moment.
  const trigger = {focus: () => ($(`[data-manage="${CSS.escape(id)}"]`) ?? panel).focus()};
  const dlg = openDialog({trigger});
  dlg.el.classList.add('dlg--adm');

  const showError = (msg) => { const box = $('#mu-error', dlg.el); if (box) { box.textContent = msg; box.hidden = false; } };

  // Runs one action: controls are disabled and Esc / click-outside are ignored until it finishes.
  async function run(button, workingLabel, action) {
    const isSelect = button.tagName === 'SELECT'; // a select has no label to swap
    const label = isSelect ? '' : button.textContent;
    const controls = $$('button, select', dlg.el);
    controls.forEach((c) => { c.disabled = true; });
    dlg.lock(true);
    if (!isSelect) button.textContent = workingLabel;
    $('#mu-error', dlg.el)?.setAttribute('hidden', '');
    try {
      await action();
    } catch (err) {
      if (dlg.closed) return;
      controls.forEach((c) => { c.disabled = false; });
      if (isSelect) button.value = user.role; else button.textContent = label;
      applySelfLock();
      showError(friendly(err));
      if (err?.code === 'NOT_FOUND') load();
    } finally {
      dlg.lock(false);
    }
  }
  const applySelfLock = () => {
    if (!isMe(user)) return;
    ['#mu-role', '#mu-suspend', '#mu-delete'].forEach((sel) => { const c = $(sel, dlg.el); if (c) c.disabled = true; });
  };

  function showManage(focusSel = null) {
    const me = isMe(user);
    dlg.set(`
      <h2 class="dlg__title" id="dlg-title">Manage user</h2>
      <div class="adm-userhead">
        <span class="adm-avatar adm-avatar--lg" aria-hidden="true">${initial(user.name)}</span>
        <div><b>${esc(user.name)}</b><small>${esc(user.email)}</small></div>
        ${statusPill(user.status)}
      </div>
      <dl class="adm-rows">
        <div><dt><label for="mu-role">Role</label></dt><dd><select class="adm-select" id="mu-role">${USER_ROLES.map(([v, l]) => `<option value="${esc(v)}"${v === user.role ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></dd></div>
        <div><dt>Joined</dt><dd>${esc(user.joinedLabel)}</dd></div>
        <div><dt>Last active</dt><dd>${esc(user.lastActive)}</dd></div>
        <div><dt>Posts</dt><dd>${esc(user.posts)}</dd></div>
      </dl>
      ${me ? '<p class="dlg__fine">This is your own account. You can’t change its role or status, or delete it, here.</p>' : ''}
      <p class="adm-form-error" id="mu-error" role="alert" hidden></p>
      <div class="adm-btnrow--split">
        <button class="btn" type="button" id="mu-suspend">${user.status === 'active' ? 'Suspend account' : 'Reactivate account'}</button>
        <button class="btn" type="button" id="mu-reset">Send password reset</button>
      </div>
      <div class="adm-dlg-actions">
        <button class="adm-danger" type="button" id="mu-delete">Delete account</button>
        <button class="btn" type="button" data-close>Close</button>
      </div>`);
    applySelfLock();
    if (focusSel) $(focusSel, dlg.el)?.focus();

    $('#mu-role', dlg.el).addEventListener('change', (e) => {
      const role = e.target.value;
      run(e.target, '', async () => {
        user = (await updateUser({id, role})).user;
        toast(`${user.name} is now ${roleLabel(user.role).toLowerCase()}`);
        showManage('#mu-role');
        load();
      });
    });

    $('#mu-suspend', dlg.el).addEventListener('click', (e) => {
      const next = user.status === 'active' ? 'suspended' : 'active';
      run(e.currentTarget, next === 'suspended' ? 'Suspending…' : 'Reactivating…', async () => {
        user = (await updateUser({id, status: next})).user;
        toast(`${user.name} ${next === 'suspended' ? 'suspended' : 'reactivated'}`);
        showManage('#mu-suspend');
        load();
      });
    });

    $('#mu-reset', dlg.el).addEventListener('click', (e) => {
      run(e.currentTarget, 'Sending…', async () => {
        await sendUserPasswordReset({id});
        toast(`Password reset link sent to ${user.email}`);
        showManage('#mu-reset');
      });
    });

    $('#mu-delete', dlg.el).addEventListener('click', () => showDelete());
  }

  function showDelete() {
    dlg.set(`
      <h2 class="dlg__title" id="dlg-title">Delete this account?</h2>
      <p class="dlg__sub">${esc(user.name)}’s account (${esc(user.email)}) will be deleted for good. This can’t be undone.</p>
      <p class="adm-form-error" id="mu-error" role="alert" hidden></p>
      <div class="dlg__actions">
        <button class="btn" type="button" data-back>Cancel</button>
        <button class="btn btn--primary" type="button" id="du-confirm">Delete account</button>
      </div>`);
    $('[data-back]', dlg.el).addEventListener('click', () => { if (!dlg.el.querySelector('button:disabled')) showManage('#mu-delete'); });
    $('#du-confirm', dlg.el).addEventListener('click', (e) => {
      run(e.currentTarget, 'Deleting…', async () => {
        await deleteUser({id});
        await load();   // redraw first, so focus goes to the list (this row is gone) and not to a button that is about to disappear
        dlg.close();
        toast('Account deleted');
      });
    });
  }

  showManage();
}

load();