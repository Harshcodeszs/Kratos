// workout session data layer (06d, 06o, 06n). Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';
import {getSession} from '../core/auth.js';
import {getWorkoutPlan, getPlanDay} from './workout.service.js';
import {getScheduledOccurrence} from './schedule.service.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const KEY = 'kratos_workout_progress'; // mock only: stands in for the server saving where the person stopped
const FULL_DAY = {Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday'};
const realSessions = new Map();
const progressKey = (dayId) => {
  const user = getSession()?.id;
  if (!user || !dayId) throw new Error('SESSION_UNAVAILABLE');
  return `kratos_workout_progress_real:${user}:${dayId}`;
};
const signature = (items) => JSON.stringify(items.map((item) => [
  item.exercise_id, item.sets, item.repetitions, item.rest_seconds,
]));

function readSaved() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}

/**
 * The day to train, plus saved progress if the person left earlier. Expected shape:
 * {day: {id, title, focus, dateLabel, minutes, shorten: {lead}, exercises: [{name, cue, sets, reps, restSec, equipment}]},
 *  saved: {elapsed, exercises: [{name, cue, equipment, reps, sets, restSec, setsDone, status: 'todo'|'done'|'skipped'}]} | null}
 * `reps` is text ("10", "10 / side", "40 sec"). `dayId` can be null: then the plan's active day is used.
 */
export async function getWorkoutSession({dayId, logId} = {}) {
  if (!USE_MOCK && logId) {
    const data = await getWorkoutAchievement(logId);
    return {day: {title: data.summary.title, id: null}, saved: null,
      completed: savedCompletion({log_id: data.logId, summary: data.summary, publication: data.publication})};
  }
  if (USE_MOCK) {
    const plan = await getWorkoutPlan();
    const {day} = await getPlanDay({dayId: dayId || plan.activeDay}); // also finds Core, Cardio, Upper, Lower and Full body sessions
    if (!day) throw new Error('NOT_FOUND');
    const s = readSaved();
    return {day, saved: s && s.dayId === day.id ? s.state : null};
  }
  const key = progressKey(dayId);
  const data = await getScheduledOccurrence({scheduleId: dayId});
  const exercises = data.exercises.map((item) => ({
    planExerciseId: item.plan_exercise_id,
    exerciseId: item.exercise_id, name: item.name, cue: item.cue,
    equipment: item.equipment, reps: item.repetitions, sets: item.sets,
    restSec: item.rest_seconds,
  }));
  const stamp = signature(data.exercises);
  const date = new Date(`${data.occurrence.scheduled_date}T12:00:00Z`);
  const day = {
    id: dayId, title: data.routine.title, focus: data.routine.target_muscle_groups.join(', '),
    dateLabel: date.toLocaleDateString('en', {weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC'}),
    minutes: data.occurrence.workout_duration, shorten: {lead: ''}, exercises,
  };
  if (data.occurrence.status === 'completed') {
    if (!data.completion?.completed_at || !data.completion.streak) {
      throw new Error('COMPLETION_UNAVAILABLE');
    }
    realSessions.delete(key);
    return {day, saved: null, completed: savedCompletion({...data.completion, ...{
       minutes: data.completion.duration_minutes,
       done: null, total: null,
       streak: data.completion.streak.current, next: null,
    }})};
  }
  realSessions.set(key, {revision: data.revision, stamp});
  let saved = null;
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    if (value?.stamp === stamp && Number.isInteger(value.state?.elapsed)
        && value.state.elapsed >= 0 && value.state.exercises?.length === exercises.length
        && value.state.exercises.every((item, i) =>
          item.exerciseId === exercises[i].exerciseId
          && Number.isInteger(item.setsDone) && item.setsDone >= 0
          && item.setsDone <= exercises[i].sets
          && ['todo', 'done', 'skipped'].includes(item.status))) {
      saved = {elapsed: value.state.elapsed,
        restEndsAt: Number.isSafeInteger(value.state.restEndsAt) && value.state.restEndsAt > 0
          ? value.state.restEndsAt : null,
        exercises: exercises.map((item, i) => ({
          ...item, setsDone: value.state.exercises[i].setsDone,
          status: value.state.exercises[i].status,
        }))};
    }
  } catch { /* Invalid or unavailable device progress starts fresh. */ }
  return {day, saved};
}

/**
 * Save where the person is (called after every set, and when they leave). `state` is the same shape as `saved` above.
 * Resolves {ok: true}. The page ignores a failure here: the workout keeps going.
 */
export async function saveProgress({dayId, state}) {
  if (USE_MOCK) {
    try { localStorage.setItem(KEY, JSON.stringify({dayId, state})); } catch { /* storage full or blocked: skip */ }
    return {ok: true};
  }
  const key = progressKey(dayId);
  const active = realSessions.get(key);
  if (!active) throw new Error('SESSION_UNAVAILABLE');
  localStorage.setItem(key, JSON.stringify({stamp: active.stamp, state: {
    elapsed: state.elapsed,
    restEndsAt: Number.isSafeInteger(state.restEndsAt) && state.restEndsAt > 0
      ? state.restEndsAt : null,
    exercises: state.exercises.map(({exerciseId, setsDone, status}) =>
      ({exerciseId, setsDone, status})),
  }}));
  return {ok: true};
}

/**
 * "Finish workout": marks the day done, updates the streak and clears saved progress.
 * Resolves {minutes, done, total, streak, next: {title, weekday} | null}  (next = the next training day, e.g. {title: 'Leg Day', weekday: 'Friday'}).
 */
export async function completeWorkout({dayId, seconds, done, total, exercises}) {
  if (USE_MOCK) {
    await wait(500);
    try { localStorage.removeItem(KEY); } catch { /* ignore */ }
    const plan = await getWorkoutPlan();
    const i = plan.days.findIndex((d) => d.id === dayId);
    const nextDay = i === -1 ? null : plan.days.slice(i + 1).find((d) => d.status === 'upcoming'); // sessions outside the plan tabs have no "next" here
    return {
      minutes: Math.max(1, Math.round(seconds / 60)), done, total,
      streak: MOCK.schedule.streak.current + 1,
      next: nextDay ? {title: nextDay.title, weekday: FULL_DAY[nextDay.dateLabel.split(' ')[0]] ?? 'soon'} : null,
    };
  }
  const key = progressKey(dayId);
  const active = realSessions.get(key);
  if (!active) throw new Error('SESSION_UNAVAILABLE');
  const result = await api(`/schedule/occurrences/${encodeURIComponent(dayId)}/complete`, {
    method: 'POST', body: JSON.stringify({
      revision: active.revision, durationMinutes: Math.max(1, Math.round(seconds / 60)),
      ...(exercises?.every(e => e.planExerciseId) ? {
        durationSeconds: seconds,
        progress: exercises.map(e => ({id: e.planExerciseId, setsDone: e.setsDone, skipped: e.status === 'skipped'})),
      } : {}),
    }),
  });
  try { localStorage.removeItem(key); } catch { /* Saved server completion is authoritative. */ }
  return savedCompletion({...result, minutes: result.duration_minutes, done, total,
    streak: result.streak.current, next: null});
}

function savedCompletion(result) {
  const s = result.summary;
  if (!s) return {...result, logId: result.log_id ?? null};
  return {logId: result.log_id, summary: s, publication: result.publication,
    minutes: s.durationMinutes, seconds: s.durationSeconds,
    done: s.exercisesDone, total: s.exercisesTotal, streak: s.streak, next: null};
}

export function getWorkoutAchievement(logId) {
  return api(`/community/workout-achievements/${encodeURIComponent(logId)}`);
}

/** "Share to feed": post a short "workout complete" card to the community feed. Resolves {ok: true}. */
export async function shareWorkout({dayId, minutes}) {
  if (USE_MOCK) { await wait(400); return {ok: true}; }
  // TODO: backend: POST /community/posts {type: 'workout', dayId, minutes} -> {ok: true}. Use the same endpoint the Community "New post" screen will use.
  return api('/community/posts', {method: 'POST', body: JSON.stringify({type: 'workout', dayId, minutes})});
}
