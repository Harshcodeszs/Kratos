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
import {loadingRing} from '../components/loading.js';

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

const SETUP_ICONS = {
  active: '<path d="M20 6 9 17l-5-5"/>',
  missing: '<path d="M5 12h14"/>',
  draft: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  unverifiable: '<path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18A2 2 0 0 0 3.5 21h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>',
  locked: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  ready: FEATURE_ICONS.schedule,
};
const SETUP_LABELS = {active: 'Active', missing: 'Missing', draft: 'Saved draft',
  unverifiable: 'Can’t verify', locked: 'Locked', ready: 'Ready', pending: 'Pending'};

function setupIcon(state) {
  return `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">${SETUP_ICONS[state] ?? SETUP_ICONS.draft}</svg>`;
}

function setupBadge(state, label = SETUP_LABELS[state]) {
  return `<span class="dash-setup__badge" data-state="${state}">${esc(label)}</span>`;
}

function setupStep({title, text, state, label, href, action}) {
  return `<li class="dash-setup__step" data-state="${state}">
    <span class="dash-setup__dot">${setupIcon(state)}</span>
    <div class="dash-setup__step-copy"><h3>${esc(title)}</h3><p>${esc(text)}</p></div>
    ${setupBadge(state, label)}
    ${href ? `<a class="dash-setup__link" href="${href}">${esc(action)} <span aria-hidden="true">→</span></a>` : ''}
  </li>`;
}

function renderSetup(d) {
  const s = d.setup;
  const dash = $('#dash');
  $('.dash-header').classList.add('dash-header--setup');
  $('#greeting').textContent = d.greeting;
  $('#subtitle').textContent = `${d.dateLabel} · ${d.tagline}`;
  dash.className = 'dash dash--setup';
  const planSteps = ['nutrition', 'workout'].map(key => {
    const state = s[key];
    const other = key === 'nutrition' ? 'workout' : 'nutrition';
    const text = {
      missing: key === 'nutrition' ? 'Get your daily calorie and macro targets.' : 'Get a routine built for your goal and equipment.',
      draft: `Saved. It activates together with your ${other} plan.`,
      active: 'Active and verified.',
      unverifiable: 'We could not verify this plan. Open it to check.',
    }[state];
    return setupStep({title: key === 'nutrition' ? 'Generate nutrition targets' : 'Generate workout routine',
      text, state, href: state === 'active' ? null : `${key}-plan.html`,
      action: {missing: 'Generate', draft: 'Review', unverifiable: 'Check'}[state]});
  }).join('');
  const scheduleText = {
    locked: 'Unlocks when both plans are active and verified.',
    pending: 'Paired activation is not confirmed by the schedule yet. Open it to check.',
    ready: 'Both plans are active. Open your schedule to finish setup.',
    active: 'Your schedule is active and verified.',
    unverifiable: 'We could not verify your schedule. Open it to check or retry.',
  }[s.schedule];
  const nutrition = d.nutrition;
  dash.innerHTML = `
    <section class="dash-setup__hero" aria-labelledby="setup-next-title">
      <div class="dash-setup__hero-copy">
        <p class="dash-setup__assessment">${setupIcon(s.assessment)}${s.assessment === 'active' ? 'Fitness assessment complete' : 'Assessment verification needed'}</p>
        <h2 id="setup-next-title" tabindex="-1">${esc(s.next.title)}</h2>
        <p>${esc(s.next.text)}</p>
      </div>
      <a class="btn btn--white" href="${s.next.href}">${esc(s.next.label)}</a>
    </section>
    <div class="dash-setup__columns">
      <section class="card dash-setup__checklist" aria-labelledby="setup-title">
        <div class="dash-setup__progress">
          <div class="dash-setup__progress-heading">
            <h2 id="setup-title">Setup checklist</h2>
            <span>${s.count == null ? 'Verification incomplete' : `${s.partial ? 'At least ' : ''}${s.count} of 4 verified`}</span>
          </div>
          ${s.count == null ? '' : `<div class="dash-setup__rail" role="progressbar" aria-label="Verified active setup steps"
            aria-valuemin="0" aria-valuemax="4" aria-valuenow="${s.count}"
            aria-valuetext="${s.partial ? 'At least ' : ''}${s.count} of 4 verified${s.partial ? '; verification incomplete' : ''}">
            <span style="width:${s.count * 25}%"></span></div>`}
          <p>${s.stale ? 'Your assessment changed or could not be confirmed. Check again before continuing.'
            : s.partial ? 'Some steps could not be verified. Only confirmed active steps count.'
            : 'Only verified, active steps count toward progress.'}</p>
        </div>
        ${s.pending ? `<div class="dash-setup__pending">
          ${setupIcon('draft')}<div><h3>Paired activation pending</h3>
          <p>Your nutrition and workout plans activate together. A saved draft stays inactive until both plans are ready and verified.${s.partial ? ' Plans we cannot verify do not count.' : ''}</p></div>
        </div>` : ''}
        <ol class="dash-setup__steps" aria-label="Setup steps">
          ${setupStep({title: 'Complete fitness assessment', state: s.assessment,
            label: s.assessment === 'active' ? 'Complete' : SETUP_LABELS.unverifiable,
            text: s.assessment === 'active' ? 'Verified. Your answers shape both plans.' : 'Check your saved assessment before continuing.',
            href: s.assessment === 'active' ? null : ASSESSMENT_URL, action: 'Review'})}
          ${planSteps}
          ${setupStep({title: 'Workout schedule', text: scheduleText, state: s.schedule,
            href: s.schedule === 'locked' ? null : 'workout-schedule.html',
            action: s.schedule === 'ready' || s.schedule === 'active' ? 'Open' : 'Check'})}
        </ol>
        <div class="dash-setup__verification">
          <button class="btn" type="button" id="dash-check">Check again</button>
        </div>
      </section>
      <div class="dash-setup__aside">
        <section class="card dash-setup__nutrition" aria-labelledby="setup-nutrition-title">
          <div class="dash-setup__nutrition-heading"><h2 id="setup-nutrition-title">Your daily targets</h2>${setupBadge(s.nutrition)}</div>
          ${nutrition ? `
            <p class="dash-setup__calories"><strong>${Number(nutrition.calories).toLocaleString('en-US', {maximumFractionDigits: 0})}</strong><span>kcal/day</span></p>
            <dl class="dash-setup__macros">${nutrition.macros.map(row => `<div><dt>${esc(row.label)}</dt><dd>${Number(row.grams).toLocaleString('en-US', {maximumFractionDigits: 1})} g</dd></div>`).join('')}</dl>
            <p>${s.nutrition === 'active' ? 'These targets are active.' : 'Saved draft. These targets become active with your workout plan.'}</p>`
            : `<p>${s.nutrition === 'unverifiable' ? 'We could not verify your nutrition plan, so no targets are shown. Open it to check.' : 'Your calorie and macro targets will appear here once you generate them.'}</p>`}
          <a class="dash-setup__link" href="nutrition-plan.html">${s.nutrition === 'missing' ? 'Generate nutrition targets' : s.nutrition === 'unverifiable' ? 'Check nutrition plan' : 'View nutrition plan'} <span aria-hidden="true">→</span></a>
        </section>
        <section class="card dash-setup__habit" aria-labelledby="habit-label">${habitCard(d)}</section>
      </div>
    </div>
    <nav class="card dash-setup__shortcuts" aria-labelledby="shortcuts-label">${shortcutsCard(d)}</nav>`;
  dash.setAttribute('aria-busy', 'false');
  $('#dash-status').textContent = s.count == null ? 'Dashboard verification incomplete.'
    : `Dashboard checked. ${s.partial ? 'At least ' : ''}${s.count} of 4 setup steps verified.${s.partial ? ' Some steps could not be verified.' : ''}`;
}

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
  // Mount the original active layout only when it is needed; setup has no empty statistic cards.
  const dash = $('#dash');
  dash.className = 'dash';
  if (!$('#card-hero')) dash.replaceChildren($('#dash-active-template').content.cloneNode(true));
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
  $('#dash-status').textContent = d.scheduleUnavailable ? 'Dashboard loaded. Schedule temporarily unavailable.' : 'Dashboard loaded.';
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
  $('#dash-status').textContent = '';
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
  if (e.target.closest('#dash-check')) return loadDashboard({focus: true});
  const short = e.target.closest('#short-btn');
  if (short) return openShort(short);
  if (e.target.closest('[data-action="download-plan"]')) {
    await downloadPlanPdf({include: {workout: true, nutrition: true}}); // TODO: backend: this should download the real PDF (see plan.service.js)
    toast('Your plan PDF will be available once the backend is connected.');
  }
});

// ---- start / read-only verification retry ----
let dashboardLoading = false;
async function loadDashboard({focus = false} = {}) {
  if (dashboardLoading) return;
  dashboardLoading = true;
  $('.dash-header').classList.remove('dash-header--setup');
  const dash = $('#dash');
  dash.className = 'dash dash--loading';
  dash.setAttribute('aria-busy', 'true');
  dash.innerHTML = `<div class="dash-loading">${loadingRing()}<p>Checking your saved dashboard…</p></div>`;
  $('#dash-status').textContent = 'Checking your saved dashboard…';
  try {
    data = await getDashboard();
    if (data.profile?.name) {
      fullName = data.profile.name;
      firstName = fullName.trim().split(/\s+/)[0];
      mountSidebar('dashboard', {user: {name: fullName}});
      paintAvatar();
    }
    if (data.state === 'empty') {
      renderEmpty(data);
      $('#dash-status').textContent = 'Dashboard loaded. Save your assessment to get started.';
    } else if (data.state === 'setup') renderSetup(data);
    else render(data);
    if (focus) {
      const target = $('#setup-next-title') ?? $('#greeting');
      target.setAttribute('tabindex', '-1');
      target.focus({preventScroll: true});
    }
  } catch {
    renderError();
    if (focus) $('#retry').focus({preventScroll: true});
  } finally {
    dashboardLoading = false;
  }
}
await loadDashboard();
