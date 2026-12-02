// workout session data layer (06d, 06o, 06n). Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';
import {getWorkoutPlan, getPlanDay} from './workout.service.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const KEY = 'kratos_workout_progress'; // mock only: stands in for the server saving where the person stopped
const FULL_DAY = {Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday'};

function readSaved() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}

/**
 * The day to train, plus saved progress if the person left earlier. Expected shape:
 * {day: {id, title, focus, dateLabel, minutes, shorten: {lead}, exercises: [{name, cue, sets, reps, restSec, equipment}]},
 *  saved: {elapsed, exercises: [{name, cue, equipment, reps, sets, restSec, setsDone, status: 'todo'|'done'|'skipped'}]} | null}
 * `reps` is text ("10", "10 / side", "40 sec"). `dayId` can be null: then the plan's active day is used.
 */
export async function getWorkoutSession({dayId}) {
  if (USE_MOCK) {
    const plan = await getWorkoutPlan();
    const {day} = await getPlanDay({dayId: dayId || plan.activeDay}); // also finds Core, Cardio, Upper, Lower and Full body sessions
    if (!day) throw new Error('NOT_FOUND');
    const s = readSaved();
    return {day, saved: s && s.dayId === day.id ? s.state : null};
  }
  // TODO: backend: GET /workout-session?day=:dayId -> the shape above. `saved` is the last progress the server stored for that day, or null.
  return api(`/workout-session${dayId ? `?day=${encodeURIComponent(dayId)}` : ''}`);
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
  // TODO: backend: PUT /workout-session/:dayId/progress {elapsed, exercises} -> {ok: true}
  return api(`/workout-session/${dayId}/progress`, {method: 'PUT', body: JSON.stringify(state)});
}

/**
 * "Finish workout": marks the day done, updates the streak and clears saved progress.
 * Resolves {minutes, done, total, streak, next: {title, weekday} | null}  (next = the next training day, e.g. {title: 'Leg Day', weekday: 'Friday'}).
 */
export async function completeWorkout({dayId, seconds, done, total}) {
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
  // TODO: backend: POST /workout-session/:dayId/complete {seconds, done, total} -> the shape above. The server also marks that day done on the
  // schedule, adds it to history and works out the streak (calling it twice for the same day must not add to the streak twice).
  return api(`/workout-session/${dayId}/complete`, {method: 'POST', body: JSON.stringify({seconds, done, total})});
}

/** "Share to feed": post a short "workout complete" card to the community feed. Resolves {ok: true}. */
export async function shareWorkout({dayId, minutes}) {
  if (USE_MOCK) { await wait(400); return {ok: true}; }
  // TODO: backend: POST /community/posts {type: 'workout', dayId, minutes} -> {ok: true}. Use the same endpoint the Community "New post" screen will use.
  return api('/community/posts', {method: 'POST', body: JSON.stringify({type: 'workout', dayId, minutes})});
}