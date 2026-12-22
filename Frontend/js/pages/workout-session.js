// Workout session (06d), Leave dialog (06o) and Workout complete (06n). UI only: data comes from services/session.service.js (mock for now).
import {$, esc} from '../core/utils.js';
import {USE_MOCK} from '../core/config.js';
import {requireAuth} from '../core/auth.js';
import {toast} from '../components/toast.js';
import {openDialog} from '../components/dialog.js';
import {openShortenDialog} from '../features/shorten-workout.js';
import {openPostDialog} from '../features/post-dialog.js';
import {achievementDuration} from '../components/workout-achievement.js';
import {getWorkoutSession, getWorkoutAchievement, saveProgress, completeWorkout, shareWorkout} from '../services/session.service.js';

requireAuth(); // TODO: backend: also enforce this on the server

const PLAN_URL = 'workout-plan.html';
const DASH_URL = 'dashboard.html';
const LOGO = '../../assets/images/kratos-k-logo.png';
const RING = 2 * Math.PI * 40; // length of the rest ring

let day = null;
let ex = [];          // the exercises in order, each with its own progress
let cur = 0;          // index of the exercise being done, or -1 when none are left
let phase = 'set';    // 'set' = doing a set, 'rest' = resting before the next set
let startedAt = Date.now();
let restEndsAt = 0;
let restTotal = 0;
let tick = null;
let finishing = false;

// Finishing with exercises still to do finishes at once (the design has no confirm). Set to true to ask first.
const CONFIRM_EARLY_FINISH = false;

// ---- small helpers ----
const pad = (n) => String(n).padStart(2, '0');
const clock = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`);
const elapsed = () => Math.floor((Date.now() - startedAt) / 1000);
const restLeft = () => Math.max(0, Math.ceil((restEndsAt - Date.now()) / 1000));
const live = (text) => { $('#ws-live').textContent = text; };

/** "10 / side" -> "10 reps each side", "12" -> "12 reps", "40 sec" stays as it is. */
function repsText(reps) {
  const m = /^(\d+)\s*\/\s*side$/.exec(reps);
  if (m) return `${m[1]} reps each side`;
  return /^\d+$/.test(reps) ? `${reps} reps` : reps;
}
const nextTodo = (from) => {
  const i = ex.findIndex((e, k) => k >= from && e.status === 'todo');
  return i !== -1 ? i : ex.findIndex((e) => e.status === 'todo');
};
const doneCount = () => ex.filter((e) => e.status === 'done').length;
function percent() {
  const live = ex.filter((e) => e.status !== 'skipped');
  const total = live.reduce((n, e) => n + e.sets, 0);
  return total ? Math.round((live.reduce((n, e) => n + Math.min(e.setsDone, e.sets), 0) / total) * 100) : 0;
}

// ---- saving ----
function persist() {
  return saveProgress({dayId: day.id, state: {
    elapsed: elapsed(), restEndsAt: phase === 'rest' ? restEndsAt : null, exercises: ex,
  }}).catch(() => {}); // a failed save must never stop the workout
}

// ---- the session screen (06d) ----
function setCards(e) {
  return `<ul class="ws-sets" style="--n:${e.sets}">${Array.from({length: e.sets}, (_, i) => {
    const state = i < e.setsDone ? 'done' : i === e.setsDone ? 'now' : 'later';
    const label = state === 'done' ? '✓ Done' : state === 'now' ? (phase === 'set' ? 'In progress' : 'Up next') : '';
    return `<li class="ws-set ws-set--${state}"><span class="ws-set__n">Set ${i + 1}</span><strong>${esc(e.reps)}</strong><span class="ws-set__s">${label}</span></li>`;
  }).join('')}</ul>`;
}

function panel(e) {
  const n = e.setsDone + 1;
  if (phase === 'rest') {
    return `
      <div class="ws-panel" id="ws-panel">
        <div class="ws-ring" aria-hidden="true">
          <svg viewBox="0 0 100 100" width="130" height="130"><circle class="ws-ring__track" cx="50" cy="50" r="40"/><circle class="ws-ring__arc" id="ws-arc" cx="50" cy="50" r="40" transform="rotate(-90 50 50)" stroke-dasharray="${RING}" stroke-dashoffset="0"/></svg>
          <div class="ws-ring__text"><strong id="ws-rest-time">0:00</strong><span id="ws-rest-label">Rest</span></div>
        </div>
        <div class="ws-panel__body">
          <h3>Rest, then set ${n}</h3>
          <p>Breathe and shake it out.</p>
          <p>${esc(e.cue)}</p>
          <button class="btn ws-skiprest" type="button" id="ws-skiprest">Skip rest</button>
        </div>
      </div>`;
  }
  return `
    <div class="ws-panel" id="ws-panel">
      <div class="ws-panel__body">
        <h3>Set ${n} of ${e.sets}: ${esc(e.reps)}</h3>
        <p>${esc(e.cue)}</p>
        <p>Take your time. Tap the button when you finish the set.</p>
      </div>
    </div>`;
}

function mainCard() {
  if (cur === -1) {
    return `
      <section class="ws-card ws-main" aria-labelledby="ws-name">
        <p class="ws-eyebrow">All done</p>
        <h2 class="ws-name" id="ws-name">Every exercise is finished</h2>
        <p class="ws-cue">Finish your workout to mark today done and update your streak.</p>
        <div class="ws-actions ws-actions--one"><button class="btn btn--primary ws-big" type="button" id="ws-finish-main">Finish workout</button></div>
      </section>`;
  }
  const e = ex[cur];
  return `
    <section class="ws-card ws-main" aria-labelledby="ws-name">
      <p class="ws-eyebrow">Exercise ${cur + 1} of ${ex.length}</p>
      <h2 class="ws-name" id="ws-name">${esc(e.name)}</h2>
      <p class="ws-cue">${esc(e.cue)}</p>
      <p class="ws-meta"><span class="ws-pill">${esc(e.equipment)}</span><span>${e.sets} sets · ${esc(repsText(e.reps))} · ${Number(e.restSec)} sec rest</span></p>
      ${setCards(e)}
      ${panel(e)}
      <div class="ws-actions">
        <button class="btn btn--primary ws-big" type="button" id="ws-go">${phase === 'rest' ? `I’m ready · Start set ${e.setsDone + 1}` : `Finished set ${e.setsDone + 1}`}</button>
        <button class="btn ws-big ws-skip" type="button" id="ws-skip">Skip exercise</button>
      </div>
    </section>`;
}

function listCard() {
  const canShorten = ex.some((e, i) => e.status === 'todo' && i !== cur);
  return `
    <section class="ws-card ws-side" aria-labelledby="ws-list-title">
      <div class="ws-side__head"><h2 id="ws-list-title">Your workout</h2><span>${doneCount()} of ${ex.length} done</span></div>
      <ol class="ws-list">${ex.map((e, i) => {
        const here = i === cur;
        const note = e.status === 'done' ? 'Done' : e.status === 'skipped' ? 'Skipped' : '';
        return `
        <li class="ws-row ws-row--${here ? 'now' : e.status}"${here ? ' aria-current="step"' : ''}>
          <span class="ws-check" aria-hidden="true">${e.status === 'done' ? '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>' : ''}</span>
          <span class="ws-row__text"><strong>${esc(e.name)}${note ? `<span class="sr-only">, ${note}</span>` : ''}</strong><small>${e.sets} × ${esc(e.reps)} · ${Number(e.restSec)} sec${e.status === 'skipped' ? ' · skipped' : ''}</small></span>
        </li>`;
      }).join('')}</ol>
      <div class="ws-side__foot">
        ${USE_MOCK && canShorten ? '<button class="ws-link" type="button" id="ws-shorten">Short on time? Shorten the rest →</button>' : ''}
        <button class="btn ws-finish" type="button" id="ws-finish">Finish workout</button>
        <p>${USE_MOCK ? 'Finishing marks today done and updates your streak.' : 'Finishing records a self-reported workout, even if some sets are unfinished.'}</p>
      </div>
    </section>`;
}

function render({focus = false} = {}) {
  const grid = $('#ws .ws-grid');
  if (grid) {
    grid.innerHTML = `${mainCard()}${listCard()}`;
    const bar = $('#ws .ws-bar');
    bar.setAttribute('aria-valuenow', String(percent()));
    bar.firstElementChild.style.width = `${percent()}%`;
  } else $('#ws').innerHTML = `
    <header class="ws-head">
      <img class="ws-logo" src="${LOGO}" alt="" width="40" height="40">
      <div class="ws-head__title"><h1>${esc(day.title)}</h1><p>${esc(day.dateLabel)} · ${esc(day.focus)}</p></div>
      <div class="ws-head__right">
        <span class="ws-clock" id="ws-clock" role="timer" aria-label="Workout time">${clock(elapsed())}</span>
        <button class="btn ws-exit" type="button" id="ws-exit">Exit</button>
      </div>
    </header>
    <div class="ws-bar" role="progressbar" aria-label="Workout progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent()}"><span style="width:${percent()}%"></span></div>
    <div class="ws-grid">${mainCard()}${listCard()}</div>`;
  $('#ws').setAttribute('aria-busy', 'false');
  updateRest();
  if (focus) ($('#ws-go') ?? $('#ws-finish-main') ?? $('#ws-finish'))?.focus();
}

/** Called every second: updates the clock and the rest ring without redrawing the page (so keyboard focus stays put). */
function updateRest() {
  const c = $('#ws-clock');
  if (c) c.textContent = clock(elapsed());
  if (phase !== 'rest' || !$('#ws-arc')) return;
  const left = restLeft();
  if (!left) {
    phase = 'set';
    restEndsAt = 0;
    restTotal = 0;
    persist();
    render();
    return;
  }
  $('#ws-rest-time').textContent = `${Math.floor(left / 60)}:${pad(left % 60)}`;
  $('#ws-rest-label').textContent = left === 0 ? 'Ready' : 'Rest';
  $('#ws-arc').setAttribute('stroke-dashoffset', String(RING * (1 - (restTotal ? left / restTotal : 0))));
}

// ---- actions ----
function advance() { // go to the next exercise that is still to do (or to the "all done" view)
  cur = nextTodo(cur + 1);
  phase = 'set';
}

function completeSet() {
  const e = ex[cur];
  e.setsDone += 1;
  if (e.setsDone >= e.sets) {
    e.status = 'done';
    const name = e.name;
    advance();
    live(`${name} done. ${cur === -1 ? 'All exercises are finished.' : `Next: ${ex[cur].name}.`}`);
  } else {
    phase = 'rest';
    restTotal = e.restSec;
    restEndsAt = Date.now() + e.restSec * 1000;
    live(`Set ${e.setsDone} done. Rest for ${e.restSec} seconds.`);
  }
  persist();
  render({focus: true});
}

function skipExercise() {
  ex[cur].status = 'skipped';
  live(`${ex[cur].name} skipped.`);
  advance();
  persist();
  render({focus: true});
}

// ---- Exit (06o) ----
function openExit(trigger) {
  const dlg = openDialog({trigger});
  dlg.el.classList.add('dlg--leave');
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Leave this workout?</h2>
      <p class="dlg__sub">${USE_MOCK ? 'Your progress is saved. You can pick up where you left off.' : 'Your progress stays on this device. You can pick up where you left off.'}</p>
    <div class="dlg__actions"><button class="btn" type="button" id="leave-go">Leave workout</button><button class="btn btn--primary" type="button" data-close>Keep going</button></div>`);
  dlg.el.querySelector('#leave-go').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    dlg.lock(true);
    await persist();
    location.href = PLAN_URL;
  });
}

// ---- Shorten the rest ----
function openShorten(trigger) {
  openShortenDialog({
    trigger,
    day: {id: day.id, title: day.title, minutes: day.minutes, lead: day.shorten.lead},
    onShortened: async (r) => {
      const fresh = new Map(r.exercises.map((x) => [x.name, x]));
      const here = ex[cur];
      const before = ex.length;
      // keep what is finished, what you are doing now, and the exercises the AI kept; drop the rest of the "to do" list
      ex = ex.filter((e) => e.status !== 'todo' || e === here || fresh.has(e.name));
      ex.forEach((e) => {
        const f = fresh.get(e.name);
        if (f && e.status === 'todo' && e !== here) { e.sets = f.sets; e.restSec = f.restSec; }
      });
      cur = here ? ex.indexOf(here) : -1;
      phase = phase === 'rest' && cur !== -1 ? 'rest' : 'set';
      const dropped = before - ex.length;
      persist();
      render({focus: true});
      toast(dropped ? `Rest of your workout shortened. ${dropped} ${dropped === 1 ? 'exercise' : 'exercises'} skipped.` : 'Rest of your workout adjusted.');
    },
  });
}

// ---- Finish (06n) ----
function onFinishClick(btn) {
  const left = ex.filter((e) => e.status === 'todo').length;
  if (CONFIRM_EARLY_FINISH && left) openFinishConfirm(btn, left); else finish(btn);
}

// Optional prompt, only used when CONFIRM_EARLY_FINISH is true. Reuses the "Leave this workout?" dialog look.
function openFinishConfirm(btn, left) {
  const dlg = openDialog({trigger: btn});
  dlg.el.classList.add('dlg--leave');
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Finish with ${left} ${left === 1 ? 'exercise' : 'exercises'} left?</h2>
    <p class="dlg__sub">They won’t count as done. Your streak still updates.</p>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Keep going</button><button class="btn btn--primary" type="button" id="fin-go">Finish workout</button></div>`);
  // TODO: backend: decide whether exercises left undone count toward the streak (the mock always counts the day).
  dlg.el.querySelector('#fin-go').addEventListener('click', () => { dlg.close(); finish(btn); });
}

async function finish(btn) {
  if (finishing) return;
  finishing = true;
  const buttons = [$('#ws-finish'), $('#ws-finish-main')].filter(Boolean);
  buttons.forEach((b) => { b.disabled = true; });
  btn.textContent = 'Finishing…';
  try {
    const summary = await completeWorkout({dayId: day.id, seconds: elapsed(), done: doneCount(), total: ex.length, exercises: ex});
    clearInterval(tick);
    renderComplete(summary);
  } catch {
    finishing = false;
    buttons.forEach((b) => { b.disabled = false; });
    btn.textContent = 'Finish workout';
    toast('We couldn’t save your workout. Try again in a moment.');
  }
}

function renderComplete(s) {
  if (!USE_MOCK && s.logId) {
    history.replaceState(null, '', `workout-session.html?log=${encodeURIComponent(s.logId)}`);
  }
  $('#ws').className = 'ws ws--done';
  $('#ws').innerHTML = `
    <header class="ws-brand"><img src="${LOGO}" alt="" width="28" height="28"><span>KRATOS</span></header>
    <section class="ws-win" aria-labelledby="win-title">
      <div class="ws-win__icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></div>
      <h1 id="win-title" tabindex="-1">Workout complete</h1>
      <p class="ws-win__sub">Nice work. ${esc(day.title)} is done.</p>
      <dl class="ws-stats">
        ${s.minutes == null && s.seconds == null ? '' : `<div><dt>Time</dt><dd>${esc(s.summary ? achievementDuration(s.summary) : `${Number(s.minutes)} min`)}</dd></div>`}
        ${s.done == null || s.total == null ? '' : `<div><dt>Exercises</dt><dd>${Number(s.done)} of ${Number(s.total)}</dd></div>`}
        <div><dt>Streak</dt><dd class="ws-stats__hot">${s.streak == null ? 'Not recorded' : `${Number(s.streak)} in a row`}</dd></div>
      </dl>
      <p class="ws-win__note">Eat your protein and get some rest.${s.next ? `<br>Next up: ${esc(s.next.title)} on ${esc(s.next.weekday)}.` : ''}</p>
        ${!USE_MOCK && s.publication?.state === 'visible'
          ? `<a class="btn btn--primary ws-big" href="community.html#post-${encodeURIComponent(s.publication.postId)}">View post</a>`
          : !USE_MOCK && s.publication?.state === 'removed'
            ? '<p class="ws-win__note">This workout was already shared. The post is no longer available.</p>'
            : USE_MOCK || s.logId ? '<button class="btn btn--primary ws-big" type="button" id="ws-share">Share to Feed</button>' : ''}
      <a class="btn ws-big ws-back" href="${DASH_URL}">Back to dashboard</a>
    </section>`;
  $('#ws').setAttribute('aria-busy', 'false');
  live('Workout complete.');
  $('#win-title').focus();
  $('#ws-share')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = USE_MOCK ? 'Sharing…' : 'Checking…';
    try {
      if (!USE_MOCK) {
        const achievement = await getWorkoutAchievement(s.logId);
        const acknowledge = (result, redirect = false) => {
          const publication = result.publication;
          // Replace the actions from canonical state instead of retaining a
          // hidden Share button whose display can be overridden by button CSS.
          renderComplete({...s, publication});
          if (publication?.state === 'visible' && publication.postId) {
            if (redirect) location.href = `community.html#post-${encodeURIComponent(publication.postId)}`;
            else toast('This workout is already shared.');
          }
        };
        if (achievement.publication.state !== 'unshared') {
          acknowledge({publication: achievement.publication});
        } else {
          openPostDialog({trigger: btn, achievement, onDone: result => acknowledge(result, true)});
          btn.disabled = false;
          btn.textContent = 'Share to Feed';
        }
        return;
      }
      await shareWorkout({dayId: day.id, minutes: s.minutes});
      btn.textContent = 'Shared ✓';
      toast('Shared to your feed.');
    } catch {
      btn.disabled = false;
      btn.textContent = 'Share to feed';
      toast('We couldn’t share that. Try again in a moment.');
    }
  });
}

// ---- errors ----
function renderError() {
  $('#ws').setAttribute('aria-busy', 'false');
  $('#ws').innerHTML = `
    <section class="ws-card ws-error" role="alert">
      <h1 class="ws-error__title">We couldn’t open your workout</h1>
      <p class="ws-cue">Check your connection and try again.</p>
      <div class="ws-error__row"><button class="btn btn--primary" type="button" id="retry">Try again</button><a class="btn" href="${PLAN_URL}">Back to workout plan</a></div>
    </section>`;
  $('#retry').addEventListener('click', () => location.reload());
}

// ---- one click handler for the whole screen ----
$('#ws').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !day) return;
  if (b.id === 'ws-go') {
    if (phase === 'rest') { phase = 'set'; persist(); live(`Set ${ex[cur].setsDone + 1} started.`); render({focus: true}); } else completeSet();
  } else if (b.id === 'ws-skiprest') { restEndsAt = Date.now(); updateRest(); $('#ws-go')?.focus(); }
  else if (b.id === 'ws-skip') skipExercise();
  else if (b.id === 'ws-exit') openExit(b);
  else if (b.id === 'ws-shorten') openShorten(b);
  else if (b.id === 'ws-finish' || b.id === 'ws-finish-main') onFinishClick(b);
});
window.addEventListener('pagehide', () => { if (day && !finishing) persist(); });

// ---- start ----
try {
  const {day: d, saved, completed} = await getWorkoutSession({
    dayId: new URLSearchParams(location.search).get('day'),
    logId: new URLSearchParams(location.search).get('log'),
  });
  day = d;
  if (completed) {
    finishing = true;
    renderComplete(completed);
  } else {
    ex = (saved?.exercises ?? d.exercises).map((e) => ({
      planExerciseId: e.planExerciseId,
      exerciseId: e.exerciseId, name: e.name, cue: e.cue, equipment: e.equipment, reps: e.reps, sets: e.sets, restSec: e.restSec,
      setsDone: e.setsDone ?? 0, status: e.status ?? 'todo',
    }));
    startedAt = Date.now() - (saved?.elapsed ?? 0) * 1000;
    cur = nextTodo(0);
    if (saved?.restEndsAt && cur !== -1 && ex[cur].setsDone > 0
        && ex[cur].setsDone < ex[cur].sets && saved.restEndsAt > Date.now()) {
      phase = 'rest';
      restEndsAt = saved.restEndsAt;
      restTotal = ex[cur].restSec;
    } else if (saved?.restEndsAt) {
      persist();
    }
    render();
    tick = setInterval(updateRest, 1000);
    if (saved) toast('Welcome back. You are right where you left off.');
  }
} catch {
  renderError();
}
