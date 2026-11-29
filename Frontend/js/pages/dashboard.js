// Dashboard (0.4). UI only: data comes from services/dashboard.service.js (mock for now).
import {$, esc} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {toast} from '../components/toast.js';
import {openModal, closeModal} from '../components/modal.js';
import {getDashboard, requestShorterWorkout, downloadPlanPdf} from '../services/dashboard.service.js';

requireAuth(); // TODO: backend: also enforce this on the server

const session = getSession();
const fullName = session?.name || 'Alex Morgan'; // the signed-in person; falls back to the mock user
const firstName = fullName.trim().split(/\s+/)[0];
const words = fullName.trim().split(/\s+/);
const initials = ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();

mountSidebar('dashboard', {user: {name: fullName}});

let data = null;

// ---- cards ----
function heroCard(d) {
  const n = d.next;
  return `
    <h2 class="card__title" id="hero-label">Up next</h2>
    <p class="hero__when">${esc(n.whenLabel)}</p>
    <p class="hero__title">${esc(n.title)}</p>
    <p class="hero__meta" id="hero-meta">${esc(n.focus)} · ${Number(n.minutes)} minutes · ${Number(n.exercises)} exercises</p>
    <p class="hero__note">${esc(n.note)}</p>
    <div class="hero__actions">
      <a class="btn btn--white" href="workout-plan.html">View workout</a>
      <button class="btn btn--outline-light" type="button" id="short-btn">Short on time?</button>
    </div>`;
}

/** Segmented ring: one arc per planned session, filled for the ones already done. */
function ring(done, total) {
  const r = 46, c = 2 * Math.PI * r, slot = c / total, gap = total > 1 ? 24 : 0, seg = slot - gap;
  const arcs = Array.from({length: total}, (_, i) =>
    `<circle class="ring__arc ${i < done ? 'is-done' : ''}" cx="60" cy="60" r="${r}" stroke-dasharray="${seg.toFixed(2)} ${(c - seg).toFixed(2)}" stroke-dashoffset="${(-(i * slot + gap / 2)).toFixed(2)}"/>`).join('');
  return `<svg viewBox="0 0 120 120" width="132" height="132" aria-hidden="true"><g transform="rotate(-90 60 60)">${arcs}</g></svg>`;
}

function weekCard(d) {
  const w = d.weekProgress;
  return `
    <h2 class="card__title" id="week-label">This week</h2>
    <div class="ring" role="img" aria-label="${Number(w.done)} of ${Number(w.total)} sessions done this week">
      ${ring(w.done, w.total)}
      <div class="ring__label"><strong>${Number(w.done)}/${Number(w.total)}</strong><span>sessions</span></div>
    </div>
    <p class="week-card__next">Next: ${esc(w.next)}</p>`;
}

function streakCard(d) {
  const s = d.streak;
  return `
    <h2 class="card__title" id="streak-label">Training streak</h2>
    <p class="streak__count">${Number(s.current)}</p>
    <p class="streak__unit">${s.current === 1 ? 'session' : 'sessions'} in a row</p>
    <p class="streak__best">Your best: ${Number(s.best)} sessions</p>`;
}

function targetsCard(d) {
  const t = d.targets;
  return `
    <h2 class="card__title" id="targets-label">Your daily targets</h2>
    <p class="targets__kcal">${Number(t.calories).toLocaleString('en-US')}</p>
    <p class="muted targets__goal">kcal · ${esc(t.goal)}</p>
    <div class="macros">${t.macros.map((m) => `
      <div class="macro macro--${esc(m.key)}">
        <div class="macro__top"><span>${esc(m.label)}</span><span>${Number(m.grams)} g · ${Number(m.percent)}%</span></div>
        <div class="progress" role="progressbar" aria-label="${esc(m.label)} logged today" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Number(m.progress)}"><div class="progress__bar" style="width:${Math.min(100, Math.max(0, Number(m.progress)))}%"></div></div>
      </div>`).join('')}
    </div>
    <a class="targets__link" href="nutrition-plan.html">View nutrition plan →</a>`;
}

function glanceCard(d) {
  return `
    <div class="glance__head"><h2 class="card__title" id="glance-label">Your week at a glance</h2><span class="muted glance__range">${esc(d.weekRange)}</span></div>
    <ul class="glance__days">${d.weekDays.map((x) => `
      <li class="wk-day wk-day--${esc(x.state)}"${x.state === 'today' ? ' aria-current="date"' : ''}>
        <span class="wk-day__name">${esc(x.day)}</span>
        <span class="wk-day__type">${esc(x.type)}</span>
        <span class="wk-day__detail">${esc(x.detail)}</span>
      </li>`).join('')}
    </ul>`;
}

function habitCard(d) {
  return `
    <h2 class="card__title" id="habit-label">One habit for today</h2>
    <p class="habit__text">${esc(d.habit.text)}</p>
    <p class="habit__footer">${esc(d.habit.footer)}</p>`;
}

function shortcutsCard(d) {
  return `
    <h2 class="card__title" id="shortcuts-label">Shortcuts</h2>
    <ul class="shortcuts">${d.shortcuts.map((s) => {
      const inner = `<span>${esc(s.label)}</span><span class="shortcut__arrow" aria-hidden="true">→</span>`;
      return `<li>${s.href
        ? `<a class="shortcut" href="${esc(s.href)}">${inner}</a>`
        : `<button class="shortcut" type="button" data-action="${esc(s.action)}">${inner}</button>`}</li>`;
    }).join('')}</ul>`;
}

function render(d) {
  $('#greeting').textContent = `${d.greeting}, ${firstName}`;
  $('#subtitle').textContent = `${d.dateLabel} · ${d.tagline}`;
  $('#avatar').textContent = initials;
  $('#avatar').setAttribute('aria-label', fullName);
  $('#card-hero').innerHTML = heroCard(d);
  $('#card-week').innerHTML = weekCard(d);
  $('#card-streak').innerHTML = streakCard(d);
  $('#card-targets').innerHTML = targetsCard(d);
  $('#card-glance').innerHTML = glanceCard(d);
  $('#card-habit').innerHTML = habitCard(d);
  $('#card-shortcuts').innerHTML = shortcutsCard(d);
  $('#dash').setAttribute('aria-busy', 'false');
}

function renderError() {
  $('#dash').setAttribute('aria-busy', 'false');
  $('#dash').innerHTML = `
    <section class="card dash-error" role="alert">
      <h2 class="card__title">We couldn’t load your dashboard</h2>
      <p class="muted">Check your connection and try again.</p>
      <button class="btn btn--primary" type="button" id="retry">Try again</button>
    </section>`;
  $('#retry').addEventListener('click', () => location.reload());
}

// ---- "Short on time?" (hook for the AI to trim today's workout) ----
function openShortDialog(trigger) {
  const modal = openModal('tpl-short');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'short-title');
  modal.querySelector('[data-workout]').textContent = data.next.title;

  const close = () => { closeModal(); document.removeEventListener('keydown', onKey); trigger.focus(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  modal.querySelector('[data-close]').addEventListener('click', close);
  document.querySelector('.modal-backdrop').addEventListener('click', (e) => { if (e.target.classList.contains('modal-backdrop')) close(); });

  modal.querySelectorAll('[data-minutes]').forEach((btn) => btn.addEventListener('click', async () => {
    const minutes = Number(btn.dataset.minutes);
    modal.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    btn.textContent = 'Trimming…';
    try {
      const res = await requestShorterWorkout({title: data.next.title, minutes, originalMinutes: data.next.minutes, originalExercises: data.next.exercises});
      data.next = {...data.next, minutes: res.minutes, exercises: res.exercises};
      $('#hero-meta').textContent = `${data.next.focus} · ${data.next.minutes} minutes · ${data.next.exercises} exercises`;
      close();
      toast(`${data.next.title} trimmed to ${res.minutes} minutes.`);
    } catch {
      close();
      toast('We couldn’t shorten your workout. Try again in a moment.');
    }
  }));
  modal.querySelector('[data-minutes]').focus();
}

// ---- events ----
document.addEventListener('click', async (e) => {
  const short = e.target.closest('#short-btn');
  if (short) return openShortDialog(short);
  if (e.target.closest('[data-action="download-plan"]')) {
    await downloadPlanPdf(); // TODO: backend: this should download the real PDF
    toast('Your plan PDF will be available once the backend is connected.');
  }
});

// ---- start ----
try {
  data = await getDashboard();
  render(data);
} catch {
  renderError();
}