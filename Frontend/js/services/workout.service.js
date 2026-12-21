// workout data layer. Pages call these functions; swap mock for real API here.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';
import {getSchedule} from './schedule.service.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => structuredClone(x);

// Mock "server copy" of the plan for the current page visit.
let server = null;

/** Runs the stages of a slow AI job in the mock, telling the UI which one is active (drives the checklist). */
async function runStages(stages, onStage) {
  for (const [name, ms] of stages) {
    onStage?.(name, 'active');
    await wait(ms);
    onStage?.(name, 'done');
  }
}

/** Schedule session name -> workout plan day id: 'Pull' -> 'pull', 'Full body' -> 'full-body'. */
export const planDayId = (short) => String(short).toLowerCase().trim().replace(/\s+/g, '-');

// Mock: a day of the plan, or one of the extra sessions the schedule can place (Core, Cardio, Upper, Lower, Full body).
const findDay = (id) => [...(server ?? MOCK.workoutPlan).days, ...MOCK.extraSessions].find((d) => d.id === id);

/**
 * One session by id, for screens that open a day from the schedule (shorten dialog, workout session). Resolves {day} (same shape as a plan day).
 * Rejects with Error('NOT_FOUND') when no session has that id.
 */
export async function getPlanDay({dayId}) {
  if (USE_MOCK) {
    const day = findDay(dayId);
    if (!day) throw new Error('NOT_FOUND');
    return clone({day});
  }
  // TODO: backend: GET /workout-plan/days/:dayId -> {day}. Every training day on the schedule must have a session here (Push, Pull, Legs, Upper, Lower, Core, Cardio, Full body).
  return api(`/workout-plan/days/${dayId}`);
}

/**
 * The whole workout plan. Expected shape (the page only reads these fields):
 * {syncedWithSchedule, equipment, activeDay,
 *  days: [{id, tab, title, focus, dateLabel, timeLabel|null, status: 'done'|'upcoming', minutes,
 *          shorten: {lead, headline, skippedNote},
 *          exercises: [{name, cue, sets, reps, restSec, equipment, priority}]}]}
 * `reps` is text because it can be "10", "10 / side" or "30 sec". `equipment` is one of "Dumbbells", "Mat", "Bodyweight".
 */
export async function getWorkoutPlan({assessmentRevision, signal} = {}) {
  if (USE_MOCK) {
    server ??= clone(MOCK.workoutPlan);
    return clone(server);
  }
  // TODO: backend: GET /workout-plan -> the shape above. Each session should already sit on the person's free days (the schedule screen reads the same plan).
  const query = assessmentRevision == null ? '' : `?assessmentRevision=${encodeURIComponent(assessmentRevision)}`;
  return api(`/workout-plan${query}`, signal ? {signal} : undefined);
}

/** Load the original first; an unavailable schedule must never hide the saved routine. */
export async function getWorkoutPlanWithSchedule({initializeSchedule = true, assessmentRevision} = {}) {
  const response = await getWorkoutPlan({assessmentRevision});

  if (USE_MOCK) {
    return {
      plan: response,
      status: 'active',
      schedule: null,
      scheduleUnavailable: false
    };
  }

  const result = {
    plan: response.plan,
    status: response.status,
    schedule: null,
    scheduleUnavailable: false
  };

  if (!response.plan || response.status !== 'active') {
    return result;
  }

  try {
    result.schedule = await getSchedule({initialize: initializeSchedule, assessmentRevision});
    if (result.schedule.workoutPlanId && result.schedule.workoutPlanId !== response.plan.id) {
      result.schedule = null;
      result.scheduleUnavailable = true;
      result.scheduleMismatch = true;
    }
  } catch (error) {
    if (assessmentRevision != null && (error.code === 'STALE_ASSESSMENT' || [401, 403].includes(error.status))) throw error;
    result.scheduleUnavailable = true;
  }

  return result;
}

const generationRequests = new Map();
/** Reuse in-flight requests only when they target the same assessment revision. */
export function generateWorkoutPlan(assessmentRevision) {
  if (!generationRequests.has(assessmentRevision)) {
    const query = assessmentRevision == null ? '' : `?assessmentRevision=${encodeURIComponent(assessmentRevision)}`;
    generationRequests.set(assessmentRevision, api(`/workout-plan${query}`, {method: 'POST'})
      .finally(() => generationRequests.delete(assessmentRevision)));
  }
  return generationRequests.get(assessmentRevision);
}

export const getWorkoutAssessment = () => api('/assessment');
export const saveWorkoutLimitations = (physicalLimitations, expectedRevision) =>
  api('/assessment/limitations', {method: 'PATCH', body: JSON.stringify({physicalLimitations, expectedRevision})});

/**
 * "Shorten workout": AI trims one day's session to the minutes the person has. Only that day changes; the weekly plan stays.
 * onStage(stage, 'active' | 'done') drives the checklist: stages are 'reading', 'choosing', 'adjusting'.
 * Resolves {dayId, minutes, headline, equipment,
 *           exercises: [{name, cue, sets, reps, restSec, equipment, was: {sets, reps, restSec}}], skipped: [names], skippedNote}.
 * Mock rule: keep the most important exercises (by `priority`), cut one set from all but the top one, take 15 sec off each rest (never under 30).
 */
export async function requestShorterWorkout({dayId, minutes}, {onStage} = {}) {
  if (USE_MOCK) {
    await runStages([['reading', 600], ['choosing', 900], ['adjusting', 700]], onStage);
    const day = findDay(dayId);
    if (!day) throw new Error('NOT_FOUND');
    const n = day.exercises.length;
    const keep = Math.max(3, Math.min(n, Math.round(n * (0.25 + 0.75 * (minutes / day.minutes)))));
    const kept = [...day.exercises].sort((a, b) => a.priority - b.priority).slice(0, keep);
    const names = new Set(kept.map((e) => e.name));
    const labels = [...new Set(kept.map((e) => e.equipment))];
    return {
      dayId, minutes, headline: day.shorten.headline,
      equipment: labels.map((l, i) => (i ? l.toLowerCase() : l)).join(' and '),
      exercises: kept.map((e, i) => ({
        name: e.name, cue: e.cue, equipment: e.equipment, reps: e.reps,
        sets: i === 0 ? e.sets : Math.max(2, e.sets - 1),
        restSec: Math.max(30, e.restSec - 15),
        was: {sets: e.sets, reps: e.reps, restSec: e.restSec},
      })),
      skipped: day.exercises.filter((e) => !names.has(e.name)).map((e) => e.name),
      skippedNote: day.shorten.skippedNote,
    };
  }
  // TODO: backend/AI: POST /workout-plan/days/:dayId/shorten {minutes} -> the shape above. The AI keeps the key lifts for the day's main muscle
  // group, drops accessory work first, then reduces sets and rest. It must not add exercises that need equipment the person doesn't have.
  return api(`/workout-plan/days/${dayId}/shorten`, {method: 'POST', body: JSON.stringify({minutes})});
}

/** "Use for Wednesday": keep the shortened version for that day. Resolves {ok: true}. */
export async function applyShortenedWorkout({dayId, shortened}) {
  if (USE_MOCK) { await wait(350); return {ok: true}; }
  // TODO: backend: PUT /workout-plan/days/:dayId/shortened (body: the shortened workout). Also update that day on the schedule.
  return api(`/workout-plan/days/${dayId}/shortened`, {method: 'PUT', body: JSON.stringify(shortened)});
}

/** "Back to original": drop the shortened version for that day. Resolves {ok: true}. */
export async function revertShortenedWorkout({dayId}) {
  if (USE_MOCK) { await wait(250); return {ok: true}; }
  // TODO: backend: DELETE /workout-plan/days/:dayId/shortened
  return api(`/workout-plan/days/${dayId}/shortened`, {method: 'DELETE'});
}

/**
 * "Regenerate plan": AI builds a new routine from the saved assessment and places the sessions on the person's free days.
 * mode: 'fresh' (same split, different exercises) | 'split' (change how muscles are grouped) | 'refresh' (rebuild from current answers).
 * onStage(stage, 'active' | 'done'): stages are 'reading', 'building', 'placing'.
 * Resolves {plan} (same shape as getWorkoutPlan). Nutrition targets, past workouts and the streak must not change.
 * Mock: 'refresh' returns the current plan again; 'fresh' and 'split' return a different set of exercises (the mock has no real new split).
 */
export async function regeneratePlan(request, {onStage} = {}) {
  if (USE_MOCK) {
    await runStages([['reading', 700], ['building', 1100], ['placing', 800]], onStage);
    server = clone(request.mode === 'refresh' ? MOCK.workoutPlan : MOCK.workoutPlanAlt);
    return {plan: clone(server)};
  }
  return api('/workout-plan/regenerate', {method: 'POST', body: JSON.stringify(request)});
}

export const getRegenerationStatus = () => api('/workout-plan/regenerate/status');
