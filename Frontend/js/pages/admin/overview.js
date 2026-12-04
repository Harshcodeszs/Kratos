// Admin overview (11-admin-overview). Loads the numbers from services/admin.service.js and draws: 4 KPI cards, the newest open reports, new sign-ups, quick add.
import {requireAdmin} from '../../core/auth.js';
import {$, esc} from '../../core/utils.js';
import {mountSidebar} from '../../components/sidebar.js';
import {getAdminOverview} from '../../services/admin.service.js';

requireAdmin();
mountSidebar('overview', {admin: true});

const root = $('#overview');
const initial = (name) => esc(String(name || '?').trim().charAt(0).toUpperCase() || '?');
const plural = (n, one, many) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

function stat({label, value, note, hot = false}) {
  return `<div class="adm-stat${hot ? ' adm-stat--hot' : ''}">
    <span class="adm-stat__label">${esc(label)}</span>
    <span class="adm-stat__value">${esc(value)}</span>
    <span class="adm-stat__note">${esc(note)}</span>
  </div>`;
}

function reportItem(r) {
  return `<li class="adm-item">
    <div class="adm-item__top">
      <div class="adm-person"><span class="adm-avatar" aria-hidden="true">${initial(r.author)}</span><div><b>${esc(r.author)}</b><small>${esc(r.when)}</small></div></div>
      <span class="adm-pill adm-pill--bad">${esc(r.reasonLabel)}</span>
    </div>
    <p class="adm-item__text">${esc(r.text)}</p>
    <a class="adm-link" href="reported-posts.html?report=${encodeURIComponent(r.id)}">Review post →<span class="sr-only"> by ${esc(r.author)}</span></a>
  </li>`;
}

function draw({stats, recentReports, newSignups}) {
  const open = stats.openReports;
  root.innerHTML = `
    <section class="adm-stats" aria-label="Key numbers">
      ${stat({label: 'Registered users', value: stats.users.total.toLocaleString('en'), note: `+${stats.users.thisWeek.toLocaleString('en')} this week`})}
      ${stat({label: 'Open reports', value: open.toLocaleString('en'), note: open ? 'Needs review' : 'All clear', hot: true})}
      ${stat({label: 'Exercises in library', value: stats.exercises.total.toLocaleString('en'), note: 'Used by the AI planner'})}
      ${stat({label: 'Supplements published', value: stats.supplements.published.toLocaleString('en'), note: plural(stats.supplements.drafts, 'draft', 'drafts')})}
    </section>
    <div class="adm-grid">
      <section class="adm-panel" aria-labelledby="ov-reports">
        <div class="adm-panel__head"><h2 class="adm-panel__title" id="ov-reports">Reported posts</h2><a class="adm-link" href="reported-posts.html">View all</a></div>
        ${recentReports.length
          ? `<ul class="adm-list">${recentReports.map(reportItem).join('')}</ul>`
          : '<p class="muted">No open reports. Nothing needs your attention here.</p>'}
      </section>
      <div class="adm-stack">
        <section class="adm-panel" aria-labelledby="ov-signups">
          <div class="adm-panel__head"><h2 class="adm-panel__title" id="ov-signups">New sign-ups</h2></div>
          ${newSignups.length
            ? `<ul class="adm-signups">${newSignups.map((u) => `<li><div class="adm-person"><span class="adm-avatar" aria-hidden="true">${initial(u.name)}</span><b>${esc(u.name)}</b></div><span class="adm-signups__when">${esc(u.whenLabel)}</span></li>`).join('')}</ul>`
            : '<p class="muted">No new accounts yet.</p>'}
        </section>
        <section class="adm-panel" aria-labelledby="ov-quick">
          <div class="adm-panel__head"><h2 class="adm-panel__title" id="ov-quick">Quick add</h2></div>
          <div class="adm-btnrow">
            <a class="btn" href="exercises.html?add=1">Add exercise</a>
            <a class="btn" href="supplements.html?add=1">Add supplement</a>
          </div>
          <p class="adm-note">Changes go live for users right away.</p>
        </section>
      </div>
    </div>`;
}

function drawError() {
  root.innerHTML = `<div class="adm-empty" role="alert">
    <h2 class="adm-empty__title">We couldn’t load the overview.</h2>
    <p>Check your connection and try again.</p>
    <button class="btn btn--primary" type="button" id="ov-retry">Try again</button>
  </div>`;
  $('#ov-retry').addEventListener('click', load);
}

async function load() {
  root.setAttribute('aria-busy', 'true');
  try {
    draw(await getAdminOverview());
  } catch {
    drawError();
  } finally {
    root.setAttribute('aria-busy', 'false');
  }
}

load();