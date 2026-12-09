// Dashboard (0.4). Data comes from services/dashboard.service.js.
import {$, esc} from '../core/utils.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {toast} from '../components/toast.js';
import {openShortenDialog} from '../features/shorten-workout.js';
import {getDashboard} from '../services/dashboard.service.js';
import {applyShortenedWorkout} from '../services/workout.service.js';
import {downloadPlanPdf} from '../services/plan.service.js';
import {getProfile} from '../services/profile.service.js';
import {avatarHtml} from '../core/avatar.js';

requireAuth(); // TODO: backend: also enforce this on the server

const session = getSession();
let fullName = session?.name || 'Athlete';
let firstName = fullName.trim().split(/\s+/)[0];

mountSidebar('dashboard', {user: {name: fullName}});

// ---- top-right avatar: the saved profile picture, or the initials ----
let avatarSrc = null; // profile.details.avatar from getProfile(); null shows the initials
function paintAvatar() {
  $('#avatar').innerHTML = avatarHtml({name: fullName, src: avatarSrc, className: 'avatar'}); // the link itself keeps its "Profile settings" label
}
async function loadAvatar() {
  try { avatarSrc = (await getProfile()).details?.avatar ?? null; } catch { /* keep what is shown (initials) */ }
  paintAvatar();
}
paintAvatar(); // initials at once, so the badge is never empty while the profile loads
loadAvatar();
// a new photo shows without a manual reload: after Back (the page comes from the browser cache) and when it was changed in another tab
window.addEventListener('pageshow', (e) => { if (e.persisted) loadAvatar(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') loadAvatar();
});
window.addEventListener('storage', (e) => { if (e.key?.startsWith('kratos_profile_details')) loadAvatar(); });

let data = null;

// ---- cards ----
function heroCard(d) {
  const n = d.next;

  if (!n) {
    const noPlan = !d.workoutPlan;
    return `
      <h2 class="card__title" id="hero-label">Up next</h2>
      <p class="hero__title">${
        d.scheduleUnavailable
          ? 'Schedule unavailable'
          : d.scheduleNeedsSetup
            ? 'Schedule not ready'
          : noPlan
            ? 'Build your workout routine'
            : 'No upcoming workout this week'
      }</p>
      ${d.scheduleUnavailable ? '<p class="hero__note">Your routine is still available. Open your schedule to try again.</p>' : ''}
      <div class="hero__actions">
        <a class="btn btn--white" href="${
          d.scheduleUnavailable || noPlan ? 'workout-plan.html' : 'workout-schedule.html'
        }">${d.scheduleUnavailable ? 'View routine' : noPlan ? 'Generate routine' : d.scheduleNeedsSetup ? 'Set up schedule' : 'View schedule'}</a>
        ${d.scheduleUnavailable ? '<a class="btn btn--outline-light" href="workout-schedule.html">Open schedule</a>' : ''}
      </div>`;
  }

  const meta = [
    n.focus,
    n.minutes != null ? `${n.minutes} minutes` : null,
    n.exercises != null ? `${n.exercises} exercises` : null,
  ].filter(Boolean).join(' · ');

  return `
    <h2 class="card__title" id="hero-label">Up next</h2>
    <p class="hero__when">${esc(n.whenLabel)}</p>
    <p class="hero__title">${esc(n.title)}</p>
    <p class="hero__meta" id="hero-meta">${esc(meta)}</p>
    <p class="hero__note">${esc(n.note ?? '')}</p>
    <div class="hero__actions">
      <a class="btn btn--white" href="${esc(n.href ?? 'workout-plan.html')}">View workout</a>
      ${n.scheduleId
        ? '<a class="btn btn--outline-light" href="workout-schedule.html">Short on time?</a>'
        : '<button class="btn btn--outline-light" type="button" id="short-btn">Short on time?</button>'}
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

  if (!w) {
    return `
      <h2 class="card__title" id="week-label">This week</h2>
      <p class="muted">${
        d.scheduleUnavailable
          ? 'Schedule unavailable'
          : d.scheduleNeedsSetup ? 'Open your schedule to finish setup'
          : !d.workoutPlan ? 'Not started · build your routine first' : 'No schedule yet'
      }</p>`;
  }

  return `
    <h2 class="card__title" id="week-label">This week</h2>
    <div class="ring" role="img" aria-label="${Number(w.done)} of ${Number(w.total)} sessions done this week">
      ${w.total > 0 ? ring(w.done, w.total) : ''}
      <div class="ring__label">
        <strong>${Number(w.done)}/${Number(w.total)}</strong>
        <span>sessions</span>
      </div>
    </div>
    <p class="week-card__next">Next: ${esc(w.next ?? 'No upcoming workout')}</p>`;
}

function streakCard(d) {
  const s = d.streak;

  if (!s) {
    return `
      <h2 class="card__title" id="streak-label">Training streak</h2>
      <p class="muted">${
        d.scheduleUnavailable
          ? 'Streak unavailable'
          : d.scheduleNeedsSetup ? 'Set up your schedule to track your streak'
          : !d.workoutPlan ? 'Not started · build your routine first' : 'No training schedule yet'
      }</p>`;
  }

  return `
    <h2 class="card__title" id="streak-label">Training streak</h2>
    <p class="streak__count">${Number(s.current)}🔥</p>
    <p class="streak__unit">${s.current === 1 ? 'session' : 'sessions'} in a row</p>
    <p class="streak__best">Your best: ${Number(s.best)} sessions</p>`;
}

function targetsCard(d) {
  const t = d.targets;

  if (!t) {
    return `
      <h2 class="card__title" id="targets-label">Your daily targets</h2>
      <p class="muted">No nutrition plan yet</p>
      <a class="targets__link" href="nutrition-plan.html">Generate nutrition targets →</a>`;
  }

  return `
    <h2 class="card__title" id="targets-label">Your daily targets</h2>
    <p class="targets__kcal">${Number(t.calories).toLocaleString('en-US', {maximumFractionDigits: 0})}</p>
    <p class="muted targets__goal">kcal · ${esc(t.goal)}</p>
    <div class="macros">${t.macros.map(m => `
      <div class="macro macro--${esc(m.key)}">
        <div class="macro__top">
          <span>${esc(m.label)}</span>
          <span>${Math.round(Number(m.grams))} g · ${Number(m.percent)}%</span>
        </div>
        <div class="progress" aria-hidden="true">
          <div class="progress__bar" style="width:${Math.min(100, Math.max(0, Number(m.percent)))}%"></div>
        </div>
      </div>`).join('')}
    </div>
    <a class="targets__link" href="nutrition-plan.html">View nutrition plan →</a>`;
}

function glanceCard(d) {
  return `
    <div class="glance__head">
      <h2 class="card__title" id="glance-label">Your week at a glance</h2>
      <span class="muted glance__range">${esc(d.weekRange ?? '')}</span>
    </div>

    ${!d.weekDays?.length
      ? `<p class="muted">${
          d.scheduleUnavailable
            ? 'Schedule unavailable'
            : d.scheduleNeedsSetup ? 'Open your schedule to finish setup'
            : 'No weekly schedule yet'
        }</p>`
      : `<ul class="glance__days">${d.weekDays.map(x => `
          <li class="wk-day wk-day--${esc(x.state)}"${x.state === 'today' ? ' aria-current="date"' : ''}>
            <span class="wk-day__name">${esc(x.day)}</span>
            <span class="wk-day__type">${esc(x.type)}</span>
            <span class="wk-day__detail">${
              x.state === 'missed' ? 'Missed' : esc(x.detail)
            }</span>
          </li>`).join('')}
        </ul>`}`;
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

// ---- empty state: no saved assessment (0.4b) ----
const ASSESSMENT_URL = '../onboarding/assessment.html';
const FEATURE_ICONS = {
  workout: '<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>',
  schedule: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  nutrition: '<path d="M12 7.5c-2-2.2-6-1.2-6 3.5 0 4 2.5 9 6 9s6-5 6-9c0-4.7-4-5.7-6-3.5Z"/><path d="M12 7.5c0-2 1-3.5 3-4.5"/>',
};

function renderEmpty(d) {
  const h = d.hero;
  $('#greeting').textContent = `${d.greeting}, ${firstName}`;
  $('#subtitle').textContent = d.tagline;
  // the plan pages stay locked until the assessment is done
  mountSidebar('dashboard', {user: {name: fullName}, lockPlan: true, assessmentHref: ASSESSMENT_URL});
  const dash = $('#dash');
  dash.className = 'dash dash--empty';
  dash.innerHTML = `
    <section class="card card--red empty-hero" aria-labelledby="empty-title">
      <h2 class="empty-hero__title" id="empty-title">${esc(h.title)}</h2>
      <p class="empty-hero__text">${esc(h.text)}</p>
      <div class="empty-hero__actions">
        <a class="btn btn--white" id="start-assessment" href="${ASSESSMENT_URL}">${d.started ? 'Continue assessment' : 'Start assessment'}</a>
        <span class="empty-hero__time">${d.started ? 'Pick up where you left off' : `Takes about ${Number(h.minutes)} minutes`}</span>
      </div>
    </section>
    ${d.features.map((f) => `
    <section class="card empty-card" aria-labelledby="ef-${esc(f.key)}">
      <span class="empty-card__icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${FEATURE_ICONS[f.key] ?? ''}</svg></span>
      <h3 class="empty-card__title" id="ef-${esc(f.key)}">${esc(f.title)}</h3>
      <p class="empty-card__text">${esc(f.text)}</p>
    </section>`).join('')}
    <nav class="empty-links" aria-label="While you wait">${d.links.map((l) => `<a href="${esc(l.href)}">${esc(l.label)} <span aria-hidden="true">→</span></a>`).join('')}</nav>
    <p class="empty-note">${esc(d.disclaimer)}</p>`;
  dash.setAttribute('aria-busy', 'false');
}

function render(d) {
  $('#greeting').textContent = d.profile
    ? d.greeting
    : `${d.greeting}, ${firstName}`;
  $('#subtitle').textContent = `${d.dateLabel} · ${d.tagline}`;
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

// ---- "Short on time?": the same shared dialog as the workout plan, schedule and session pages (20 / 30 / 45 min) ----
function openShort(trigger) {
  const n = data.next;
  openShortenDialog({
    trigger,
    day: {id: n.dayId, title: n.title, minutes: n.minutes, lead: n.lead},
    note: 'Only this workout changes. The rest of your week stays the same.',
    onShortened: async (r) => {
      await applyShortenedWorkout({dayId: n.dayId, shortened: r}); // TODO: backend: this also updates that day on the schedule (see schedule.service.js shortenDay)
      data.next = {...n, minutes: r.minutes, exercises: r.exercises.length};
      $('#hero-meta').textContent = `${data.next.focus} · ${data.next.minutes} minutes · ${data.next.exercises} exercises`;
      toast(`${n.title} trimmed to ${r.minutes} minutes.`);
    },
  });
}

// ---- events ----
document.addEventListener('click', async (e) => {
  const short = e.target.closest('#short-btn');
  if (short) return openShort(short);
  if (e.target.closest('[data-action="download-plan"]')) {
    await downloadPlanPdf({include: {workout: true, nutrition: true}}); // TODO: backend: this should download the real PDF (see plan.service.js)
    toast('Your plan PDF will be available once the backend is connected.');
  }
});

// ---- start ----
try {
  data = await getDashboard();
  if (data.profile?.name) {
  fullName = data.profile.name;
  firstName = fullName.trim().split(/\s+/)[0];

  mountSidebar('dashboard', {
    user: {name: fullName},
  });

  paintAvatar();
}
  if (data.state === 'empty') renderEmpty(data); else render(data);
} catch {
  renderError();
}
