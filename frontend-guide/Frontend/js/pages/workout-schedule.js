// Workout schedule (07), Edit availability (07b), shortened day (07c) and Mark as done (07e). UI only: data comes from services/schedule.service.js (mock for now).
import {$, esc} from '../core/utils.js';
import {USE_MOCK} from '../core/config.js';
import {requireAuth, getSession} from '../core/auth.js';
import {mountSidebar} from '../components/sidebar.js';
import {toast} from '../components/toast.js';
import {openDialog} from '../components/dialog.js';
import {initToggles} from '../components/toggle.js';
import {openShortenDialog, realShorteningChoices, realShorteningSummary, realRestoreSummary} from '../features/shorten-workout.js';
import {getWorkoutPlan} from '../services/workout.service.js';
import {getSchedule, previewWeek, updateAvailability, saveReminder, shortenDay, restoreDay, markDone,
  previewShortening, confirmShortening, previewRestore, confirmRestore,
  workoutPlanOccurrenceLink} from '../services/schedule.service.js';

requireAuth(); // TODO: backend: also enforce this on the server

mountSidebar('schedule', {user: {name: getSession()?.name || 'Alex Morgan'}});

const MAX_DAYS = USE_MOCK ? 6 : 7;
const DAY_PILLS = [['mon', 'Mon', 'Monday'], ['tue', 'Tue', 'Tuesday'], ['wed', 'Wed', 'Wednesday'], ['thu', 'Thu', 'Thursday'], ['fri', 'Fri', 'Friday'], ['sat', 'Sat', 'Saturday'], ['sun', 'Sun', 'Sunday']];

let schedule = null;
const fullName = (key) => DAY_PILLS.find((p) => p[0] === key)?.[2] ?? 'This day';

// ---- This week ----
function tile(d) {
  const rest = !d.short;
  const status = d.done ? '✓ Done' : d.unscheduled ? 'Not scheduled' : rest ? (d.today ? 'Today' : '') : d.time;
  return `
    <li class="tile ${rest ? 'tile--rest' : ''} ${d.today ? 'tile--today' : ''} ${d.done ? 'tile--done' : ''}"${d.today ? ' aria-current="date"' : ''}>
      <span class="tile__name">${esc(d.name)}</span>
      <strong class="tile__date">${Number(d.date)}</strong>
      <span class="tile__title">${esc(d.unscheduled ? 'Not scheduled' : rest ? 'Rest day' : d.title)}</span>
      ${status ? `<span class="tile__status">${esc(status)}</span>` : ''}
      ${rest ? '' : `<span class="tile__min">${d.shortened ? 'Short · ' : ''}${Number(d.minutes)} min</span>`}
    </li>`;
}

function weekCard(s) {
  const total = s.days.filter((d) => d.short).length;
  const done = s.days.filter((d) => d.done).length;
  return `
    <div class="sch-week__head">
      <h2 class="card__title" id="week-title">This week</h2>
      <span class="muted sch-week__count">${esc(s.weekLabel)} · ${done} of ${total} workouts done</span>
    </div>
    <ul class="tiles">${s.days.map(tile).join('')}</ul>`;
}

// ---- Next up ----
function nextCard(s) {
  const n = s.nextUp;
  if (!n) {
    return `
      <h2 class="sch-next__label" id="next-label">Next up</h2>
      <p class="sch-next__title">Nothing left this week</p>
      <p class="sch-next__line">Your next session comes with next week’s plan.</p>`;
  }
  if (!USE_MOCK) return `
    <h2 class="sch-next__label" id="next-label">Next up</h2>
    <p class="sch-next__title">${esc(n.title)}</p>
    <p class="sch-next__line">${esc(n.whenLabel)}</p>
    <p class="sch-next__line">${n.shortened ? 'Shortened · ' : ''}${Number(n.minutes)}-minute session</p>
    <p class="sch-next__note">Workout completion is not available yet.</p>
    <div class="sch-next__actions">
      <a class="btn btn--white" href="${esc(workoutPlanOccurrenceLink(n.scheduleId))}">View workout</a>
      <button class="btn btn--outline-light" type="button" id="${n.shortened ? 'restore-btn' : 'shorten-btn'}">
        ${n.shortened ? 'Restore original' : 'Shorten workout'}</button>
    </div>`;
  return `
    <h2 class="sch-next__label" id="next-label" tabindex="-1">Next up</h2>
    <p class="sch-next__title">${esc(n.title)}</p>
    <p class="sch-next__line">${esc(n.whenLabel)}</p>
    <p class="sch-next__line">${Number(n.minutes)} minutes · ${Number(n.exercises)} exercises · ${esc(n.equipment)}</p>
    <p class="sch-next__note">${esc(n.note)}</p>
    <div class="sch-next__actions">
      <a class="btn btn--white" href="workout-plan.html">View workout</a>
      ${n.shortened
        ? '<button class="btn btn--outline-light" type="button" id="restore-btn">Back to original</button>'
        : '<button class="btn btn--outline-light" type="button" id="shorten-btn">Shorten workout</button>'}
      <button class="sch-next__link" type="button" id="done-btn">Mark as done</button>
    </div>`;
}

// ---- Reminders ----
function remindersCard(s) {
  if (!USE_MOCK) return `
    <h2 class="card__title" id="rem-title">Reminders</h2>
    <p class="muted">Reminders and training streaks are not available yet.</p>`;
  const row = (key, label, sub, on) => `
    <div class="rem">
      <div><p class="rem__label" id="rem-${key}">${label}</p><p class="rem__sub">${sub}</p></div>
      <button class="toggle ${on ? 'is-on' : ''}" type="button" role="switch" aria-checked="${on}" aria-labelledby="rem-${key}" data-key="${key}"></button>
    </div>`;
  return `
    <h2 class="card__title" id="rem-title">Reminders</h2>
    ${row('email', 'Email reminder', `30 minutes before ${esc(s.preferredTime ?? '18:00')} (${esc(s.timezone ?? 'your timezone')})`, s.reminders.email)}
    ${row('scheduleChanges', 'Schedule changes', 'Get told when your plan moves', s.reminders.scheduleChanges)}
    <div class="streak">
      <p class="streak__label">Training streak</p>
      <p class="streak__value">${Number(s.streak.current)} in a row</p>
    </div>`;
}

function render() {
  $('#sch-week').innerHTML = weekCard(schedule);
  $('#sch-next').innerHTML = nextCard(schedule);
  $('#sch-rem').innerHTML = remindersCard(schedule);
  if (USE_MOCK) initToggles($('#sch-rem'), onReminder);
  $('#sch').setAttribute('aria-busy', 'false');
}

/** After a change the buttons are redrawn, so put keyboard focus back on the card's heading. */
const focusNext = () => $('#next-label')?.focus();

function renderError() {
  $('#sch').setAttribute('aria-busy', 'false');
  $('#sch').innerHTML = `
    <section class="card sch-error" role="alert">
      <h2 class="card__title">We couldn’t load your schedule</h2>
      <p class="muted">Check your connection and try again.</p>
      <button class="btn btn--primary" type="button" id="retry">Try again</button>
    </section>`;
  $('#retry').addEventListener('click', () => location.reload());
}

async function onReminder(btn, on) {
  const key = btn.dataset.key;
  try {
    await saveReminder({key, on});
    schedule.reminders[key] = on;
  } catch { // put the switch back so the screen never lies about what is saved
    btn.classList.toggle('is-on', !on);
    btn.setAttribute('aria-checked', String(!on));
    toast('We couldn’t save that. Try again in a moment.');
  }
}

// ---- Edit availability (07b) ----
function openEdit(trigger) {
  const dlg = openDialog({trigger});
  const days = new Set(schedule.availability.days);
  let minutes = schedule.availability.sessionMinutes;
  let latest = 0;
  let hint = '';
  let preview = null;

  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Edit availability</h2>
    <p class="dlg__sub">Pick the days you can train. Your week reorganizes automatically.</p>
    <p class="dlg__label" id="av-days-label">Training days</p>
    <div class="av-days" role="group" aria-labelledby="av-days-label">${DAY_PILLS.map(([k, short, full]) => `
      <button class="av-day" type="button" data-day="${k}" aria-pressed="${days.has(k)}" aria-label="${full}">${short}</button>`).join('')}
    </div>
    <p class="av-count" id="av-count" role="status" aria-live="polite"></p>
    <p class="dlg__label" id="av-len-label">Session length</p>
    <div class="dlg-times av-len" role="radiogroup" aria-labelledby="av-len-label">${[30, 45, 60, 75].map((m) => `
      <label class="dlg-time"><input type="radio" name="len" value="${m}" ${m === minutes ? 'checked' : ''}><span>${m} min</span></label>`).join('')}
    </div>
    ${USE_MOCK ? '' : '<p class="av-count">Session length is a preference; it does not shorten saved workouts.</p>'}
    <p class="dlg__label" id="av-week-label">Your new week</p>
    <ul class="av-week" id="av-week" aria-labelledby="av-week-label"></ul>
    <p class="av-count" id="av-warning" role="status" aria-live="polite"></p>
    <p class="av-error" id="av-error" role="alert" hidden></p>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" id="av-save">Update schedule</button></div>`);

  const updateCount = () => {
    const n = days.size;
    $('#av-count').textContent = `${n} ${n === 1 ? 'day' : 'days'} selected${hint ? `. ${hint}` : ''}`;
  };
  async function refreshPreview() {
    const id = ++latest; // ignore answers that arrive after a newer choice
    preview = null;
    $('#av-save').disabled = true;
    $('#av-warning').textContent = 'Checking availability…';
    try {
      const result = await previewWeek({days: [...days], sessionMinutes: minutes});
      if (id !== latest || dlg.closed) return;
      preview = result;
      $('#av-week').innerHTML = result.week.map((x) => `
        <li class="av-cell ${x.short ? '' : 'is-rest'}"><span>${esc(x.name)}</span><strong>${esc(x.short ?? 'Rest')}</strong></li>`).join('');
      $('#av-warning').textContent = result.fallback
        ? 'Not enough future training slots this week. This week stays unchanged; the new availability starts next week.'
        : `${result.changedDates?.length ?? 0} future dates change${result.changedDates?.length ? ` (${result.changedDates.join(', ')})` : ''}. Other dates keep their workouts and IDs. Completed workouts and past dates stay unchanged.`;
      $('#av-save').disabled = false;
    } catch (error) {
      if (id !== latest || dlg.closed) return;
      $('#av-week').innerHTML = '';
      $('#av-warning').textContent = error.status === 422
        ? `Choose at least ${schedule.routine?.length ?? 1} training days to fit your routine.`
        : 'Preview unavailable. Check your connection and try again.';
    }
  }

  dlg.el.addEventListener('click', (e) => {
    const pill = e.target.closest('.av-day');
    if (!pill) return;
    const key = pill.dataset.day;
    hint = '';
    if (days.has(key)) {
      if (days.size === 1) hint = 'Pick at least one day.';
      else days.delete(key);
    } else if (days.size >= MAX_DAYS) {
      hint = 'Maximum days selected.';
    } else {
      days.add(key);
    }
    pill.setAttribute('aria-pressed', String(days.has(key)));
    updateCount();
    refreshPreview();
  });
  dlg.el.addEventListener('change', (e) => {
    if (e.target.name !== 'len') return;
    minutes = Number(e.target.value);
    refreshPreview();
  });

  $('#av-save').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!preview) return;
    const before = schedule.availability;
    const unchanged = minutes === before.sessionMinutes && days.size === before.days.length && before.days.every((d) => days.has(d));
    if (unchanged) return dlg.close();

    btn.disabled = true;
    btn.textContent = 'Updating…';
    dlg.lock(true);
    $('#av-error').hidden = true;
    try {
      const result = await updateAvailability({days: [...days], sessionMinutes: minutes, revision: preview.revision});
      schedule = result.schedule;
      dlg.lock(false);
      dlg.close();
      render();
      toast('Schedule updated. Your week was reorganized.');
    } catch (error) {
      dlg.lock(false);
      btn.disabled = false;
      btn.textContent = 'Update schedule';
      $('#av-error').textContent = error.status === 409
        ? 'Your schedule changed. Reload to review the latest dates before confirming.'
        : 'We couldn’t update your schedule. Your week is unchanged. Try again in a moment.';
      $('#av-error').hidden = false;
      if (error.status === 409) {
        preview = null;
        btn.disabled = true;
        $('#av-warning').textContent = 'Reload the page and preview again.';
      }
    }
  });

  updateCount();
  refreshPreview();
}

// ---- Shorten one day (07c) ----
async function openRealShorten(trigger) {
  const n = schedule.nextUp;
  if (!n?.scheduleId) return;
  const choices = realShorteningChoices(n.minutes);
  const dlg = openDialog({trigger});
  if (!choices.length) {
    dlg.set('<h2 class="dlg__title" id="dlg-title">Already a short one</h2><p>No shorter time budget is available.</p><button class="btn" type="button" data-close>Close</button>');
    return;
  }
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Short on time?</h2>
    <p class="dlg__sub">Choose a time budget for this dated workout. Your original routine stays unchanged.</p>
    <div class="dlg-times" role="radiogroup" aria-labelledby="dlg-title">${choices.map((m, i) => `
      <label class="dlg-time"><input type="radio" name="mins" value="${m}" ${i === 0 ? 'checked' : ''}><span>${m} min</span></label>`).join('')}</div>
    <p class="av-error" id="short-error" role="alert" hidden></p>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button>
      <button class="btn btn--primary" type="button" id="short-preview">Preview changes</button></div>`);
  dlg.el.querySelector('#short-preview').addEventListener('click', async (event) => {
    const minutes = Number(dlg.el.querySelector('input[name="mins"]:checked').value);
    event.currentTarget.disabled = true;
    try {
      const preview = await previewShortening({scheduleId: n.scheduleId, minutes});
      if (dlg.closed) return;
      const canSave = preview.outcome === 'ready';
      dlg.set(`<h2 class="dlg__title" id="dlg-title">Review this workout</h2>
        ${realShorteningSummary(preview)}
        <p class="av-error" id="short-error" role="alert" hidden></p>
        <div class="dlg__actions"><button class="btn" type="button" data-close>Close</button>
          ${canSave ? '<button class="btn btn--primary" type="button" id="short-confirm">Use shortened workout</button>' : ''}</div>`);
      if (canSave) dlg.el.querySelector('#short-confirm').addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        dlg.lock(true);
        try {
          schedule = (await confirmShortening({
            scheduleId: n.scheduleId, minutes, revision: preview.revision,
          })).schedule;
          dlg.lock(false);
          dlg.close();
          render();
          focusNext();
          toast('This workout was shortened. Your other workouts are unchanged.');
        } catch (error) {
          dlg.lock(false);
          if (error.status !== 409) e.currentTarget.disabled = false;
          dlg.el.querySelector('#short-error').textContent = error.status === 409
            ? 'Your schedule changed. Reload and preview again.'
            : 'We couldn’t save this workout. Try again.';
          dlg.el.querySelector('#short-error').hidden = false;
        }
      });
    } catch (error) {
      if (dlg.closed) return;
      event.currentTarget.disabled = error.status === 409;
      dlg.el.querySelector('#short-error').textContent = error.status === 409
        ? 'Your schedule changed. Reload and preview again.'
        : 'Preview unavailable. Try again.';
      dlg.el.querySelector('#short-error').hidden = false;
    }
  });
}

async function openRealRestore(trigger) {
  const n = schedule.nextUp;
  if (!n?.scheduleId) return;
  const dlg = openDialog({trigger});
  dlg.set('<h2 class="dlg__title" id="dlg-title">Checking original workout…</h2>');
  try {
    const preview = await previewRestore({scheduleId: n.scheduleId});
    if (dlg.closed) return;
    dlg.set(`<h2 class="dlg__title" id="dlg-title">Restore original workout?</h2>
      ${realRestoreSummary(preview)}
      <p class="av-error" id="restore-error" role="alert" hidden></p>
      <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button>
        <button class="btn btn--primary" type="button" id="restore-confirm">Restore original</button></div>`);
    dlg.el.querySelector('#restore-confirm').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      dlg.lock(true);
      try {
        schedule = (await confirmRestore({
          scheduleId: n.scheduleId, revision: preview.revision,
        })).schedule;
        dlg.lock(false);
        dlg.close();
        render();
        focusNext();
        toast('Original workout restored.');
      } catch (error) {
        dlg.lock(false);
        if (error.status !== 409) e.currentTarget.disabled = false;
        dlg.el.querySelector('#restore-error').textContent = error.status === 409
          ? 'Your schedule changed. Reload and preview again.' : 'Restore failed. Try again.';
        dlg.el.querySelector('#restore-error').hidden = false;
      }
    });
  } catch {
    if (dlg.closed) return;
    dlg.set('<h2 class="dlg__title" id="dlg-title">Original unavailable</h2><p role="alert">Reload and try again.</p><button class="btn" type="button" data-close>Close</button>');
  }
}

async function openShorten(trigger) {
  const n = schedule.nextUp;
  const d = n && schedule.days.find((x) => x.key === n.dayKey);
  if (!d) return;
  let planDay = null;
  try { // TODO: backend: the schedule day should carry the id of its workout plan session; until then the mock matches by name (Pull -> 'pull')
    planDay = (await getWorkoutPlan()).days.find((p) => p.id === d.short.toLowerCase());
  } catch { /* handled below */ }
  if (!planDay) return toast('We couldn’t open that workout. Try again in a moment.');
  const dayName = fullName(d.key);
  openShortenDialog({
    trigger,
    day: {id: planDay.id, title: d.title, minutes: d.minutes, lead: planDay.shorten.lead},
    onShortened: async (r) => {
      const result = await shortenDay({dayKey: d.key, minutes: r.minutes, exercises: r.exercises.length, equipment: r.equipment});
      schedule = result.schedule;
      render();
      focusNext();
      toast(`${dayName} updated. The rest of your week is unchanged.`);
    },
  });
}

async function backToOriginal(btn) {
  const key = schedule.nextUp.dayKey;
  btn.disabled = true;
  try {
    schedule = (await restoreDay({dayKey: key})).schedule;
    render();
    focusNext();
    toast(`${fullName(key)} is back to the original workout.`);
  } catch {
    btn.disabled = false;
    toast('We couldn’t restore the original. Try again in a moment.');
  }
}

// ---- Mark as done (07e) ----
function openDone(trigger) {
  const n = schedule.nextUp;
  if (!n) return;
  const dlg = openDialog({trigger});
  dlg.set(`
    <h2 class="dlg__title" id="dlg-title">Mark ${esc(n.baseTitle)} as done?</h2>
    <p class="dlg__sub">Use this if you already trained. Your streak updates right away.</p>
    <div class="md-sum">
      <strong>${esc(n.baseTitle)}</strong>
      <span>${esc(n.dayLabel)} · ${Number(n.minutes)} min · ${esc(n.focus)}</span>
    </div>
    <p class="av-error" id="md-error" role="alert" hidden></p>
    <div class="dlg__actions"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn--primary" type="button" id="md-go">Mark as done</button></div>`);

  $('#md-go').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Saving…';
    dlg.lock(true);
    $('#md-error').hidden = true;
    try {
      schedule = (await markDone({dayKey: n.dayKey})).schedule;
      dlg.lock(false);
      dlg.close();
      render();
      focusNext();
      toast(`${n.baseTitle} marked as done. Your streak is now ${schedule.streak.current}.`);
    } catch {
      dlg.lock(false);
      btn.disabled = false;
      btn.textContent = 'Mark as done';
      $('#md-error').textContent = 'We couldn’t save that. Nothing changed. Try again in a moment.';
      $('#md-error').hidden = false;
    }
  });
}

$('#sch-next').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !schedule) return;
  if (!USE_MOCK) {
    if (b.id === 'shorten-btn') openRealShorten(b);
    else if (b.id === 'restore-btn') openRealRestore(b);
    return;
  }
  if (b.id === 'shorten-btn') openShorten(b);
  else if (b.id === 'restore-btn') backToOriginal(b);
  else if (b.id === 'done-btn') openDone(b);
});

$('#edit-btn').addEventListener('click', (e) => { if (schedule) openEdit(e.currentTarget); });

// ---- start ----
try {
  schedule = await getSchedule();
  render();
} catch {
  renderError();
}
