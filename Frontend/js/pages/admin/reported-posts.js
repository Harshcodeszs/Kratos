// Admin reported posts (11c-admin-reported-posts, 11i-remove-post-confirm dialog, 11j-reports-resolved tab).
// All data and rules live in services/admin.service.js; this file only draws and wires the screen.
import {requireAdmin} from '../../core/auth.js';
import {$, $$, esc} from '../../core/utils.js';
import {mountSidebar, refreshReportBadge} from '../../components/sidebar.js';
import {openDialog} from '../../components/dialog.js';
import {toast} from '../../components/toast.js';
import {listReports, getReport, resolveReport, restoreReport} from '../../services/admin.service.js';

requireAdmin();
mountSidebar('reports', {admin: true});

const view = $('#reports-view');
const list = $('#rlist');
const review = $('#review');
const errorBox = $('#reports-error');
const live = $('#reports-status');

// page state
let tab = 'open';       // 'open' | 'resolved'
let reports = [];       // rows of the current tab
let selectedId = null;
let listSeq = 0;        // ignore answers that arrive after a newer request
let detailSeq = 0;

const initial = (name) => esc(String(name || '?').trim().charAt(0).toUpperCase() || '?');
const decisionPill = (r) => `<span class="adm-pill ${r.decision === 'removed' ? 'adm-pill--bad' : 'adm-pill--info'}">${esc(r.decisionLabel)}</span>`;
const narrow = () => !matchMedia('(min-width:1101px)').matches;
const scrollBehavior = () => (matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth');

// ---------------------------------------------------------------- list

function drawList() {
  view.classList.toggle('adm-reports--empty', reports.length === 0);
  if (!reports.length) {
    list.innerHTML = `<li><div class="adm-empty adm-empty--center" tabindex="-1">
      <h2 class="adm-empty__title">${tab === 'open' ? 'No open reports' : 'Nothing resolved yet'}</h2>
      <p>${tab === 'open' ? 'Nothing needs your attention here.' : 'Reports you handle will show up here.'}</p>
    </div></li>`;
    return;
  }
  list.innerHTML = reports.map((r) => {
    const sel = r.id === selectedId;
    return `<li><button class="adm-rcard${sel ? ' is-selected' : ''}" type="button" data-report="${esc(r.id)}"${sel ? ' aria-current="true"' : ''}>
      <span class="adm-rcard__top">
        <span class="adm-person"><span class="adm-avatar" aria-hidden="true">${initial(r.author)}</span><span><b>${esc(r.author)}</b><small>${esc(r.when)}</small></span></span>
        ${tab === 'resolved' ? decisionPill(r) : ''}
      </span>
      <span class="adm-rcard__why">${r.target === 'comment' ? 'Comment reported for' : 'Reported for'}: ${esc(r.reasonLabel)}</span>
    </button></li>`;
  }).join('');
}

function drawTabs(counts) {
  $('#tab-open').textContent = `Open · ${counts.open}`;
  $('#tab-resolved').textContent = 'Resolved';
  $$('[data-tab]').forEach((t) => { const on = t.dataset.tab === tab; t.classList.toggle('is-active', on); t.setAttribute('aria-pressed', String(on)); });
}

/**
 * Loads the current tab. `pick` chooses what is selected afterwards:
 *   {index}  the report that now sits at that place in the list (or the one before it), used after a report leaves the Open list
 *   {id}     that report if it is in the list
 *   none     keep the current selection if it is still there, else the first report
 */
async function loadList(pick = {}) {
  const mine = ++listSeq;
  view.setAttribute('aria-busy', 'true');
  try {
    const res = await listReports({status: tab});
    if (mine !== listSeq) return;
    errorBox.hidden = true; view.hidden = false;
    reports = res.reports;
    drawTabs(res.counts);
    const ids = reports.map((r) => r.id);
    if (pick.index !== undefined) selectedId = ids[pick.index] ?? ids[pick.index - 1] ?? null;
    else if (pick.id && ids.includes(pick.id)) selectedId = pick.id;
    else if (!ids.includes(selectedId)) selectedId = ids[0] ?? null;
    drawList();
    live.textContent = `${reports.length} ${tab} ${reports.length === 1 ? 'report' : 'reports'}`;
    await loadDetail();
  } catch {
    if (mine !== listSeq) return;
    view.hidden = true;
    errorBox.hidden = false;
    errorBox.innerHTML = `<div class="adm-empty adm-empty--center" role="alert">
      <h2 class="adm-empty__title">We couldn’t load the reports.</h2>
      <p>Check your connection and try again.</p>
      <button class="btn btn--primary" type="button" id="reports-retry">Try again</button>
    </div>`;
  } finally {
    if (mine === listSeq) view.setAttribute('aria-busy', 'false');
  }
}

// ---------------------------------------------------------------- detail panel

const paragraphs = (text) => String(text || '').split('\n').filter(Boolean).map((t) => `<p>${esc(t)}</p>`).join('');

function postBox(r) {
  const p = r.post;
  const photo = p.image ? (p.image.src ? `<div class="adm-photo"><img src="${esc(p.image.src)}" alt="${esc(p.image.alt || 'Attached photo')}"></div>` : '<div class="adm-photo">Attached photo</div>') : '';
  return `<div class="adm-post">
    <div class="adm-person"><span class="adm-avatar" aria-hidden="true">${initial(p.author)}</span><div><b>${esc(p.author)}</b><small>${esc(p.when)}${p.topic ? ` · ${esc(p.topic)}` : ''}</small></div></div>
    <div class="adm-post__text">${paragraphs(p.text)}</div>
    ${photo}
  </div>`;
}
const quote = (r) => (r.comment ? `<div class="adm-post adm-post--quote"><b>Reported comment by ${esc(r.comment.author)}</b><div class="adm-post__text">${paragraphs(r.comment.text)}</div></div>` : '');

function drawDetail(r) {
  const noun = r.target === 'comment' ? 'comment' : 'post';
  const meta = (label, value) => `<div class="adm-meta"><p class="adm-meta__label">${label}</p><p class="adm-meta__value">${value}</p></div>`;
  if (r.status === 'open') {
    review.innerHTML = `
      <div class="adm-review__head"><h2 class="adm-panel__title adm-panel__title--lg" id="rv-heading" tabindex="-1">Review report</h2><span class="adm-pill adm-pill--bad">Reason: ${esc(r.reasonLong)}</span></div>
      ${postBox(r)}${quote(r)}
      ${meta('Reported by', `${esc(r.reportedBy.name)}${r.reportedBy.note ? ` · “${esc(r.reportedBy.note)}”` : ''}`)}
      ${meta('Rule', esc(r.rule))}
      <p class="adm-form-error" id="rv-error" role="alert" hidden></p>
      <div class="adm-btnrow">
        <button class="btn btn--primary" type="button" id="rv-remove" data-id="${esc(r.id)}">Remove ${noun}</button>
        <button class="btn" type="button" id="rv-dismiss" data-id="${esc(r.id)}">Dismiss report</button>
      </div>
      <div class="adm-note"><p>Removing hides the ${noun} from the ${noun === 'post' ? 'feed' : 'conversation'}. Dismissing keeps it visible.</p><p>The author can still edit or delete their own posts.</p></div>`;
    return;
  }
  const outcome = {removed: `The ${noun} is hidden from the ${noun === 'post' ? 'feed' : 'conversation'}.`, dismissed: `The ${noun} stays visible.`, restored: `The ${noun} is visible again.`}[r.decision];
  review.innerHTML = `
    <div class="adm-review__head"><h2 class="adm-panel__title adm-panel__title--lg" id="rv-heading" tabindex="-1">Report details</h2>${decisionPill(r)}</div>
    ${postBox(r)}${quote(r)}
    ${meta('Decision', `${esc(r.decisionLabel)} by ${esc(r.decidedBy)} · ${esc(r.decidedOnLabel)}`)}
    ${meta('Reason', esc(r.reasonLong))}
    <p class="adm-form-error" id="rv-error" role="alert" hidden></p>
    ${r.canRestore ? `<div class="adm-btnrow"><button class="btn" type="button" id="rv-restore" data-id="${esc(r.id)}">Restore ${noun}</button></div>` : ''}
    <div class="adm-note"><p>${outcome}</p></div>`;
}

async function loadDetail() {
  const mine = ++detailSeq;
  if (!selectedId) { review.hidden = true; review.innerHTML = ''; return; }
  review.hidden = false;
  review.setAttribute('aria-busy', 'true');
  try {
    const {report} = await getReport({id: selectedId});
    if (mine !== detailSeq) return;
    drawDetail(report);
  } catch {
    if (mine !== detailSeq) return;
    review.innerHTML = `<div class="adm-empty" role="alert"><h2 class="adm-empty__title">We couldn’t load this report.</h2><p>Try again, or pick another report.</p><button class="btn" type="button" id="detail-retry">Try again</button></div>`;
  } finally {
    if (mine === detailSeq) review.setAttribute('aria-busy', 'false');
  }
}

// ---------------------------------------------------------------- events

$$('[data-tab]').forEach((t) => t.addEventListener('click', () => {
  if (t.dataset.tab === tab) return;
  tab = t.dataset.tab; selectedId = null;
  loadList();
}));

list.addEventListener('click', (e) => {
  const card = e.target.closest('[data-report]');
  if (!card || card.dataset.report === selectedId) return;
  selectedId = card.dataset.report;
  drawList();
  $(`[data-report="${CSS.escape(selectedId)}"]`)?.focus();
  loadDetail().then(() => { if (narrow()) review.scrollIntoView({behavior: scrollBehavior(), block: 'start'}); });
});

errorBox.addEventListener('click', (e) => { if (e.target.closest('#reports-retry')) loadList(); });

review.addEventListener('click', (e) => {
  if (e.target.closest('#detail-retry')) return loadDetail();
  const id = selectedId;
  const r = reports.find((x) => x.id === id);
  if (!r) return;
  if (e.target.closest('#rv-remove')) return openRemove(r);
  if (e.target.closest('#rv-dismiss')) return dismiss(r, e.target.closest('button'));
  if (e.target.closest('#rv-restore')) return restore(r, e.target.closest('button'));
});

const showError = (err) => {
  const box = $('#rv-error');
  if (!box) return;
  box.textContent = err?.code === 'ALREADY_RESOLVED' ? 'This report was already handled.' : err?.code === 'NOT_FOUND' ? 'This report no longer exists.' : 'We couldn’t do that. Try again in a moment.';
  box.hidden = false;
};
const focusHeading = () => ($('#rv-heading') ?? $('.adm-empty') ?? $('.tab.is-active')).focus();

// A report leaves the Open list: select the next one, refresh the numbers and the sidebar badge.
async function afterDecision(r, message) {
  const index = reports.findIndex((x) => x.id === r.id);
  await loadList({index});
  refreshReportBadge();
  toast(message);
}

async function dismiss(r, button) {
  const controls = $$('#review button');
  const label = button.textContent;
  controls.forEach((c) => { c.disabled = true; });
  button.textContent = 'Dismissing…';
  try {
    await resolveReport({id: r.id, decision: 'dismissed'});
    await afterDecision(r, 'Report dismissed');
    focusHeading();
  } catch (err) {
    controls.forEach((c) => { c.disabled = false; });
    button.textContent = label;
    showError(err);
    if (err?.code === 'ALREADY_RESOLVED') loadList();
  }
}

async function restore(r, button) {
  const noun = r.target === 'comment' ? 'comment' : 'post';
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Restoring…';
  try {
    await restoreReport({id: r.id});
    await loadList({id: r.id}); // stays in Resolved, now marked Restored
    refreshReportBadge();
    toast(`${noun === 'post' ? 'Post' : 'Comment'} restored`);
    focusHeading();
  } catch (err) {
    button.disabled = false;
    button.textContent = label;
    showError(err);
  }
}

// Remove post / comment: confirm first (11i)
function openRemove(r) {
  const noun = r.target === 'comment' ? 'comment' : 'post';
  let finished = false;
  // Cancel or Esc: back to the Remove button. After removing, the list has changed, so focus goes to the next report's heading.
  const trigger = {focus: () => (finished ? focusHeading() : $('#rv-remove')?.focus())};
  const dlg = openDialog({trigger});
  dlg.el.classList.add('dlg--adm');
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Remove this ${noun}?</h2>
    <p class="dlg__sub">It will be hidden from the ${noun === 'post' ? 'feed' : 'conversation'}. The author is told it broke the community rules.</p>
    <p class="adm-form-error" id="rm-error" role="alert" hidden></p>
    <div class="dlg__actions">
      <button class="btn" type="button" data-close>Cancel</button>
      <button class="btn btn--primary" type="button" id="rm-confirm">Remove ${noun}</button>
    </div>`);
  $('#rm-confirm', dlg.el).addEventListener('click', async (e) => {
    const button = e.currentTarget;
    const controls = $$('button', dlg.el);
    controls.forEach((c) => { c.disabled = true; });
    dlg.lock(true);
    button.textContent = 'Removing…';
    try {
      await resolveReport({id: r.id, decision: 'removed'});
      finished = true;
      await afterDecision(r, `${noun === 'post' ? 'Post' : 'Comment'} removed`);
      dlg.close();
    } catch (err) {
      controls.forEach((c) => { c.disabled = false; });
      button.textContent = `Remove ${noun}`;
      const box = $('#rm-error', dlg.el);
      box.textContent = err?.code === 'ALREADY_RESOLVED' ? 'This report was already handled.' : 'We couldn’t remove it. Try again in a moment.';
      box.hidden = false;
      if (err?.code === 'ALREADY_RESOLVED') loadList();
    } finally {
      dlg.lock(false);
    }
  });
}

// ---------------------------------------------------------------- start
// The overview links here with ?report=<id>. If that report is already resolved, open the Resolved tab.
(async () => {
  const wanted = new URLSearchParams(location.search).get('report');
  if (wanted) {
    try { tab = (await getReport({id: wanted})).report.status === 'resolved' ? 'resolved' : 'open'; } catch { /* unknown id: just show the Open list */ }
    history.replaceState(null, '', location.pathname);
  }
  await loadList({id: wanted});
})();