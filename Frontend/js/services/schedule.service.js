// schedule data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';
import {getAssessmentAnswers, getProfile} from './profile.service.js';
import {formatTime} from '../features/assessment-steps.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => structuredClone(x);

// ---- mock rules (stand-in for what the backend/AI will decide) ----
const ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const NAMES = {mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun'};
const FULL = {mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday'};
const SPLITS = { // how many training days -> which sessions, in week order
  1: ['Full body'], 2: ['Upper', 'Lower'], 3: ['Push', 'Pull', 'Legs'], 4: ['Push', 'Pull', 'Legs', 'Core'],
  5: ['Push', 'Pull', 'Legs', 'Core', 'Cardio'], 6: ['Push', 'Pull', 'Legs', 'Upper', 'Lower', 'Core'],
};
const TITLES = {Push: 'Push Day', Pull: 'Pull Day', Legs: 'Leg Day', Core: 'Core Day', 'Full body': 'Full Body Day', Upper: 'Upper Day', Lower: 'Lower Day', Cardio: 'Cardio Day'};
const FOCUS = {
  Push: 'Chest, shoulders and triceps.', Pull: 'Back and biceps.', Legs: 'Quads, hamstrings, glutes and calves.', Core: 'Abs, obliques and lower back.',
  'Full body': 'Your whole body.', Upper: 'Chest, back, shoulders and arms.', Lower: 'Legs and glutes.', Cardio: 'Heart and lungs.',
};

/** Which session lands on which chosen day, e.g. {mon: 'Push', wed: 'Pull', fri: 'Legs'}. */
function pattern(days) {
  const picked = ORDER.filter((d) => days.includes(d));
  return Object.fromEntries(picked.map((d, i) => [d, SPLITS[picked.length][i]]));
}

/** The "Next up" card: the first training day from today on that is not done yet. Worked out from the week, so it always matches the tiles. */
function nextUpFor(week) {
  const todayIdx = Math.max(0, week.findIndex((d) => d.today));
  const d = week.find((x, i) => i >= todayIdx && x.short && !x.done);
  if (!d) return null;
  const s = d.shortened;
  return {
    dayKey: d.key, shortened: !!s,
    baseTitle: d.title, title: s ? `${d.title} · Shortened` : d.title,
    dayLabel: `${NAMES[d.key]} ${d.date} Nov`, whenLabel: `${FULL[d.key]} ${d.date} Nov · ${d.time}`,
    focus: FOCUS[d.short].replace(/\.$/, ''),
    minutes: d.minutes,
    exercises: s ? s.exercises : Math.max(4, Math.round((6 * d.minutes) / 60)),
    equipment: s ? s.equipment : 'Dumbbells and mat',
    note: `${FOCUS[d.short]} Have water ready and warm up for 5 minutes.`,
  };
}

/** Rebuild the week for new availability. Days that are already over keep what happened; today and later follow the new pattern. */
function rebuild(current, {days, sessionMinutes}) {
  const p = pattern(days);
  const todayIdx = current.days.findIndex((d) => d.today);
  const week = current.days.map((d, i) => {
    if (i < todayIdx) return d;
    const short = p[d.key] ?? null;
    return {key: d.key, name: d.name, date: d.date, short, title: short ? TITLES[short] : null, today: d.today, done: false, shortened: null,
      time: short ? formatTime(current.preferredTime) : null, minutes: short ? sessionMinutes : null};
  });
  return {...current, availability: {days: [...days], sessionMinutes}, days: week, nextUp: nextUpFor(week)};
}

// Mock "server copy" so changes survive within one page visit.
let server = null;
let realRoutine = [];

function realSchedule(data) {
  const [year, month, day] = data.today.split('-').map(Number);
  const today = new Date(year, month - 1, day);
  const monday = new Date(today);
  monday.setDate(today.getDate() - (today.getDay() + 6) % 7);
  const source = new Map(data.routine.map((r) => [r.routine_day_id, r]));
  const occurrences = new Map(data.occurrences.map((r) => [r.scheduled_date, r]));
  const days = ORDER.map((key, i) => {
    const current = new Date(monday);
    current.setDate(monday.getDate() + i);
    const iso = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}-${String(current.getDate()).padStart(2, '0')}`;
    const row = occurrences.get(iso);
    const routine = source.get(row?.routine_day_id);
    return {key, name: NAMES[key], date: current.getDate(), iso,
      scheduleId: row?.schedule_id ?? null, routineDayId: row?.routine_day_id ?? null,
      short: routine?.title ?? null,
      title: routine?.title ?? null, minutes: row?.workout_duration ?? null,
      done: row?.status === 'completed', today: iso === data.today,
      unscheduled: !row, status: row?.status,
      shortened: row?.shortened_from_id ? {originalId: row.shortened_from_id} : null};
  });
  const next = days.find((d) => d.iso >= data.today && d.short && d.status === 'planned');
  const when = next && new Date(Number(next.iso.slice(0, 4)), Number(next.iso.slice(5, 7)) - 1, Number(next.iso.slice(8)));
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  const startMonth = monday.toLocaleString('en', {month: 'short'});
  const endMonth = sunday.toLocaleString('en', {month: 'short'});
  const weekLabel = startMonth === endMonth
    ? `${monday.getDate()}–${sunday.getDate()} ${startMonth}`
    : `${monday.getDate()} ${startMonth}–${sunday.getDate()} ${endMonth}`;
  return {...data, days, weekLabel,
    nextUp: next ? {title: next.title, dayKey: next.key, scheduleId: next.scheduleId,
      shortened: Boolean(next.shortened),
      whenLabel: when.toLocaleDateString('en', {weekday: 'long', month: 'short', day: 'numeric'}),
      minutes: next.minutes} : null};
}

export const getScheduledOccurrence = ({scheduleId}) => api(`/schedule/occurrences/${encodeURIComponent(scheduleId)}`);
export async function completeScheduledWorkout({scheduleId, revision}) {
  const result = await api(`/schedule/occurrences/${encodeURIComponent(scheduleId)}/complete`, {
    method: 'POST', body: JSON.stringify({revision, durationMinutes: null}),
  });
  try {
    return {schedule: await getSchedule(), saved: true};
  } catch {
    return {schedule: null, saved: true, streak: result.streak};
  }
}
export const workoutPlanOccurrenceLink = (scheduleId) =>
  `workout-plan.html?occurrence=${encodeURIComponent(scheduleId)}`;
const mondayFor = (iso) => {
  const day = new Date(`${iso}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  return day.toISOString().slice(0, 10);
};
export function reschedulingSources(schedule) {
  return [...(schedule?.missedCandidates ?? []), ...(schedule?.occurrences ?? [])]
    .filter((row) => row.routine_day_id && (row.status === 'planned'
      || (row.status === 'missed' && row.scheduled_date < schedule.today))
      && (row.scheduled_date >= schedule.today || mondayFor(row.scheduled_date) === mondayFor(schedule.today)))
    .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date));
}
export function reschedulingTargets(schedule, source) {
  if (!source) return [];
  return (schedule?.occurrences ?? []).filter((row) => row.status === 'planned'
    && !row.routine_day_id && row.scheduled_date >= schedule.today
    && mondayFor(row.scheduled_date) === mondayFor(source.scheduled_date));
}
export const reschedulingNotice = (preview) => preview.outsideAvailability
  ? 'This date is outside your saved training days. This one-time move will not change your availability.'
  : '';
export const previewRescheduling = ({scheduleId, targetDate}) => api(
  `/schedule/occurrences/${encodeURIComponent(scheduleId)}/reschedule-preview`,
  {method: 'POST', body: JSON.stringify({targetDate})},
);
export async function confirmRescheduling({scheduleId, targetDate, revision, acknowledgeOutsideAvailability}) {
  await api(`/schedule/occurrences/${encodeURIComponent(scheduleId)}/reschedule`, {
    method: 'POST', body: JSON.stringify({targetDate, revision, acknowledgeOutsideAvailability}),
  });
  return {schedule: await getSchedule()};
}
export function shortenedVariants(schedule, routineDayId) {
  return (schedule?.occurrences ?? [])
    .filter((row) => row.routine_day_id === routineDayId && row.status === 'planned'
      && row.shortened_from_id)
    .map((row) => ({scheduleId: row.schedule_id, date: row.scheduled_date}))
    .sort((a, b) => a.date.localeCompare(b.date) || a.scheduleId.localeCompare(b.scheduleId));
}
export const previewShortening = ({scheduleId, minutes}) => api(
  `/schedule/occurrences/${encodeURIComponent(scheduleId)}/shorten-preview`,
  {method: 'POST', body: JSON.stringify({minutes})},
);
export async function confirmShortening({scheduleId, minutes, revision}) {
  await api(`/schedule/occurrences/${encodeURIComponent(scheduleId)}/shortened`,
    {method: 'PUT', body: JSON.stringify({minutes, revision})});
  return {schedule: await getSchedule()};
}
export const previewRestore = ({scheduleId}) => api(
  `/schedule/occurrences/${encodeURIComponent(scheduleId)}/restore-preview`, {method: 'POST'},
);
export async function confirmRestore({scheduleId, revision}) {
  await api(`/schedule/occurrences/${encodeURIComponent(scheduleId)}/restore`,
    {method: 'POST', body: JSON.stringify({revision})});
  return {schedule: await getSchedule()};
}

/**
 * The week. Expected shape (the page only reads these fields):
 * {weekLabel, availability: {days: ['mon', ...], sessionMinutes},
 *  days: [{key: 'mon'..'sun', name, date, short: 'Push'|null, title: 'Push Day'|null, time: '6:00 PM'|null, minutes|null, done, today, shortened}],
 *  days[].shortened: {exercises, equipment, originalMinutes} | null  (set when the person shortened that day; `minutes` is then the short length)
 *  nextUp: {dayKey, shortened, baseTitle, title, dayLabel, whenLabel, focus, minutes, exercises, equipment, note} | null,
 *  reminders: {email, scheduleChanges}, streak: {current}}
 * A day with `short: null` is a rest day. "n of m workouts done" is worked out from `days` by the page.
 */
export async function getSchedule({initialize = true, assessmentRevision} = {}) {
  if (USE_MOCK) {
    if (!server) {
      const [{answers}, profile] = await Promise.all([getAssessmentAnswers(), getProfile()]);
      server = clone(MOCK.schedule);
      server.preferredTime = answers.preferredTime;
      server.timezone = profile.timezone;
      server.days.forEach((day) => { if (day.short && !day.done) day.time = formatTime(answers.preferredTime); });
      server.nextUp = nextUpFor(server.days);
    }
    return clone(server);
  }
  const query = assessmentRevision == null ? '' : `?assessmentRevision=${encodeURIComponent(assessmentRevision)}`;
  let data;
  try {
    data = await api(`/schedule${query}`);
  } catch (error) {
    if (!initialize || error.status !== 409 || !['SCHEDULE_HORIZON_INCOMPLETE', 'SCHEDULE_NOT_INITIALIZED'].includes(error.code)) throw error;
    await api(`/schedule/initialize${query}`, {method: 'POST'});
    data = await api(`/schedule${query}`);
  }
  realRoutine = data.routine;
  return realSchedule(data);
}

/** Read-only setup indicators. These never authorize activation or initialize a schedule. */
export async function getSchedulePrerequisites() {
  const assessment = await api('/assessment');
  if (assessment.answers === null) {
    return {hasAssessment: false, revision: null, nutrition: 'missing', workout: 'missing', stale: false};
  }
  const unknown = {hasAssessment: true, revision: assessment.revision,
    nutrition: 'unverifiable', workout: 'unverifiable', stale: false};
  if (!assessment.answers || !Number.isInteger(assessment.revision) || assessment.revision < 1) {
    return {...unknown, stale: true};
  }
  const results = await Promise.allSettled(['nutrition', 'workout'].map(kind =>
    api(`/${kind}-plan?assessmentRevision=${assessment.revision}`)));
  for (const result of results) {
    if (result.status === 'rejected' && [401, 403].includes(result.reason?.status)) throw result.reason;
  }
  if (results.some(result => result.status === 'rejected' && result.reason?.code === 'STALE_ASSESSMENT')) {
    return {...unknown, stale: true};
  }
  const state = result => {
    if (result.status !== 'fulfilled') return 'unverifiable';
    const value = result.value;
    if (value?.plan && ['draft', 'active'].includes(value.status)) return value.status;
    if (!value?.plan && [null, 'draft', 'regeneration_required'].includes(value?.status)) return 'missing';
    return 'unverifiable';
  };
  return {...unknown, nutrition: state(results[0]), workout: state(results[1])};
}

/**
 * "Your new week" preview inside Edit availability. Called every time a day or the session length changes, so it must be quick.
 * Resolves {week: [{key, name, short: 'Push'|null}]} (7 entries, Mon to Sun).
 */
export async function previewWeek({days, sessionMinutes}) {
  if (USE_MOCK) {
    const p = pattern(days);
    return {week: ORDER.map((key) => ({key, name: NAMES[key], short: p[key] ?? null}))};
  }
  const result = await api('/schedule/preview', {method: 'POST', body: JSON.stringify({days, sessionMinutes})});
  const titles = new Map(realRoutine.map((r) => [r.routine_day_id, r.title]));
  const shown = result.fallback ? result.days.slice(-7) : result.days.slice(0, 7);
  return {...result, week: shown.map((row) => {
    const date = new Date(`${row.scheduled_date}T12:00:00`);
    const key = ORDER[(date.getDay() + 6) % 7];
    return {key, name: NAMES[key], short: titles.get(row.routine_day_id) ?? null};
  })};
}

/**
 * "Update schedule": save the new availability and reorganize the week.
 * Resolves {schedule} (same shape as getSchedule). Finished workouts and the streak must not change.
 */
export async function updateAvailability({days, sessionMinutes, revision}) {
  if (USE_MOCK) {
    await wait(900);
    server = rebuild(server ?? clone(MOCK.schedule), {days, sessionMinutes});
    return {schedule: clone(server)};
  }
  await api('/schedule/availability', {method: 'PUT', body: JSON.stringify({days, sessionMinutes, revision})});
  return {schedule: await getSchedule()};
}

/** Save the two reminder switches. `key` is 'email' or 'scheduleChanges'. Resolves {ok: true}. */
export async function saveReminder({key, on}) {
  if (USE_MOCK) {
    await wait(250);
    server ??= clone(MOCK.schedule);
    server.reminders[key] = on;
    return {ok: true};
  }
  // TODO: backend: PUT /schedule/reminders {email?: boolean, scheduleChanges?: boolean}. The server sends the email 30 minutes before each session.
  return api('/schedule/reminders', {method: 'PUT', body: JSON.stringify({[key]: on})});
}

/** Make sure the mock server copy exists (used by the three functions below). */
function ensureServer() {
  if (!server) { server = clone(MOCK.schedule); server.nextUp = nextUpFor(server.days); }
  return server;
}

/**
 * Shorten ONE day ("Short on time?" result). Only that day changes; the rest of the week and the streak stay.
 * `minutes`, `exercises`, `equipment` come from the shortened workout the AI made (workout.service.js requestShorterWorkout).
 * Resolves {schedule}.
 */
export async function shortenDay({dayKey, minutes, exercises, equipment}) {
  if (USE_MOCK) {
    await wait(350);
    const s = ensureServer();
    const d = s.days.find((x) => x.key === dayKey);
    if (!d || !d.short || d.done) throw new Error('NOT_FOUND');
    if (!d.shortened) d.shortened = {originalMinutes: d.minutes};
    d.shortened.exercises = exercises; d.shortened.equipment = equipment;
    d.minutes = minutes;
    s.nextUp = nextUpFor(s.days);
    return {schedule: clone(s)};
  }
  // TODO: backend: PUT /schedule/days/:dayKey/shortened {minutes, exercises, equipment} -> {schedule}. Must also save the shortened workout on the
  // workout plan screen for that session (same data as PUT /workout-plan/days/:dayId/shortened). Nothing else in the week changes.
  return api(`/schedule/days/${dayKey}/shortened`, {method: 'PUT', body: JSON.stringify({minutes, exercises, equipment})});
}

/** "Back to original": drop the shortened version of one day. Resolves {schedule}. */
export async function restoreDay({dayKey}) {
  if (USE_MOCK) {
    await wait(250);
    const s = ensureServer();
    const d = s.days.find((x) => x.key === dayKey);
    if (!d || !d.shortened) throw new Error('NOT_FOUND');
    d.minutes = d.shortened.originalMinutes;
    d.shortened = null;
    s.nextUp = nextUpFor(s.days);
    return {schedule: clone(s)};
  }
  // TODO: backend: DELETE /schedule/days/:dayKey/shortened -> {schedule}. Also removes the shortened workout on the workout plan screen.
  return api(`/schedule/days/${dayKey}/shortened`, {method: 'DELETE'});
}

/**
 * "Mark as done": the person already trained. The day becomes done and the streak goes up by one right away.
 * Marking the same day twice must not add to the streak twice. Resolves {schedule}.
 */
export async function markDone({dayKey}) {
  if (USE_MOCK) {
    await wait(350);
    const s = ensureServer();
    const d = s.days.find((x) => x.key === dayKey);
    if (!d || !d.short) throw new Error('NOT_FOUND');
    if (!d.done) { d.done = true; s.streak.current += 1; }
    s.nextUp = nextUpFor(s.days);
    return {schedule: clone(s)};
  }
  // TODO: backend: POST /schedule/days/:dayKey/done -> {schedule}. The server adds the workout to history and works out the new streak.
  return api(`/schedule/days/${dayKey}/done`, {method: 'POST'});
}
