// Dashboard data layer: mock preview or account-specific reads from existing APIs.
import {USE_MOCK} from '../core/config.js';
import {MOCK} from '../mock/mock-data.js';
import {api} from '../core/api.js';
import {getSession} from '../core/auth.js';
import {loadDraft} from './assessment.service.js';

import {getNutritionPlan} from './nutrition.service.js';
import {getWorkoutPlan} from './workout.service.js';
import {
  getSchedule,
  getScheduledOccurrence,
  workoutPlanOccurrenceLink
} from './schedule.service.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Mock only: has this person finished the assessment? Accounts made on the signup screen start as not done (see auth.service.js).
// Add ?empty=1 to the dashboard address to preview the empty state with any account.
function assessmentDone() {
  if (new URLSearchParams(location.search).has('empty')) return false;
  const email = getSession()?.email;
  if (!email) return true;
  const saved = JSON.parse(localStorage.getItem('kratos_mock_accounts') || '[]');
  const account = [...MOCK.accounts, ...saved].find((a) => a.email === email);
  return account ? account.assessmentDone !== false : true;
}

/**
 * Everything the dashboard shows. `state` says which screen to draw.
 *
 * state 'ready' (assessment done):
 * {state: 'ready', greeting, dateLabel, tagline,
 *  next: {dayId, lead, whenLabel, title, focus, minutes, exercises, note},   dayId = the workout plan session (e.g. 'pull'), lead = the muscle named in the shorten dialog
 *  weekProgress: {done, total, next},
 *  streak: {current, best},
 *  targets: {calories, goal, macros: [{key, label, grams, percent, progress}]},
 *  weekRange, weekDays: [{day, type, state: 'done'|'today'|'upcoming'|'rest', detail}],
 *  habit: {text, footer},
 *  shortcuts: [{label, href?, action?}]}
 *
  * state 'empty' (no saved assessment, 0.4b):
  * {state: 'empty', greeting, tagline, started: boolean (some answers are already saved),
  *  hero: {title, text, minutes}, features: [{key: 'workout'|'schedule'|'nutrition', title, text}],
  *  links: [{label, href}], disclaimer}
  *
  * state 'setup': assessment saved, no workout routine yet. Nutrition may exist.
  * 'ready': workout exists; schedule may still need setup or be temporarily unavailable.
 */
function getWeekProgress(schedule) {
  if (!schedule) return null;

  const workouts = schedule.days.filter(
    day => day.routineDayId && day.status !== 'cancelled'
  );

  return {
    done: workouts.filter(day => day.done).length,
    total: workouts.length,
    next: schedule.nextUp?.title ?? null,
  };
}



export async function getDashboard() {
  if (USE_MOCK) {
    if (!assessmentDone()) {
      const draft = await loadDraft().catch(() => null);
      return structuredClone({state: 'empty', ...MOCK.dashboardEmpty, started: Object.keys(draft?.answers ?? {}).length > 0});
    }
    const d = MOCK.dashboard;
    const t = MOCK.targets; // same targets the nutrition screens use
    const macro = (key, label, grams) => ({key, label, grams, ...d.macroMeta[key]});
    return structuredClone({
      state: 'ready',
      ...d,
      targets: {calories: t.calories, goal: d.targetGoal, macros: [macro('protein', 'Protein', t.protein), macro('carbs', 'Carbs', t.carbs), macro('fats', 'Fats', t.fat)]},
    });
  }
  const [profile, assessment] = await Promise.all([api('/me'), loadDraft()]);
  if (!assessment.saved) {
    return {
      ...structuredClone(MOCK.dashboardEmpty), state: 'empty', profile,
      hero: {...MOCK.dashboardEmpty.hero,
        text: 'Save your assessment to get started. Then generate your workout routine and nutrition targets.'},
      started: Object.keys(assessment.answers ?? {}).length > 0, links: [],
    };
  }

  // Plan reads must succeed: an API failure is not evidence that a plan is absent.
 const [nutritionResult, workout] = await Promise.all([
  getNutritionPlan(),
  getWorkoutPlan()
]);

const nutrition = nutritionResult.status === 'active'
  ? nutritionResult.plan
  : null;

const plan = workout.status === 'active'
  ? workout.plan
  : null;
  let schedule = null;
  let scheduleUnavailable = false;
  let scheduleNeedsSetup = false;
  if (plan) {
    try {
      // Dashboard visits must not initialize or extend a schedule.
      schedule = await getSchedule({initialize: false});
    } catch (error) {
      if (error.status === 401 || error.status === 403) throw error;
      scheduleNeedsSetup = error.status === 409
        && ['SCHEDULE_NOT_INITIALIZED', 'SCHEDULE_HORIZON_INCOMPLETE'].includes(error.code);
      scheduleUnavailable = !scheduleNeedsSetup;
    }
  }

  const upcoming = schedule?.nextUp;
  let occurrence = null;
  if (upcoming) {
    try {
      occurrence = await getScheduledOccurrence({scheduleId: upcoming.scheduleId});
    } catch (error) {
      if (error.status === 401 || error.status === 403) throw error;
      // The schedule still identifies the next workout if its details are temporarily unavailable.
    }
  }
  const next = upcoming ? {
    scheduleId: upcoming.scheduleId, title: upcoming.title,
    whenLabel: upcoming.whenLabel, minutes: upcoming.minutes,
    href: workoutPlanOccurrenceLink(upcoming.scheduleId),
    focus: occurrence?.routine?.target_muscle_groups?.join(', ') ?? null,
    exercises: occurrence?.exercises?.length ?? null,
  } : null;

  return {
    state: plan ? 'ready' : 'setup',
    profile,
    greeting: `Hello, ${profile.name?.trim().split(/\s+/)[0] || 'Athlete'}!`,
    dateLabel: new Intl.DateTimeFormat('en-US', {
      timeZone: profile.timezone || 'UTC',
      weekday: 'long', month: 'long', day: 'numeric',
    }).format(new Date()),
    tagline: 'Stay consistent and work toward your fitness goals.',
    next, nutrition, workoutPlan: plan, schedule, scheduleUnavailable, scheduleNeedsSetup,
    weekProgress: getWeekProgress(schedule),
    targets: nutrition ? {
      calories: nutrition.calories, goal: nutrition.goal.label, macros: nutrition.macros,
    } : null,
    streak: schedule?.streak ?? null,
    weekDays: schedule?.days.map(day => ({
      day: day.name,
      type: day.title ?? (day.unscheduled ? 'Unscheduled' : 'Rest'),
      state: day.done ? 'done'
        : day.status === 'missed' || (day.routineDayId && day.iso < schedule.today) ? 'missed'
        : day.today ? 'today'
        : day.unscheduled ? 'unscheduled'
        : !day.routineDayId ? 'rest'
        : 'upcoming',
      detail: day.today && !day.routineDayId ? 'Today'
        : day.minutes ? `${day.minutes} min` : '',
    })) ?? [],
    weekRange: schedule?.weekLabel ?? '',
    habit: {
      text: 'Focus on consistency, not perfection.',
      footer: 'Build healthy habits one day at a time.',
    },
    shortcuts: [
      {label: 'Workout Plan', href: 'workout-plan.html'},
      {label: 'Nutrition Plan', href: 'nutrition-plan.html'},
      {label: 'Workout Schedule', href: 'workout-schedule.html'},
    ],
  };
}

// The PDF logic lives in plan.service.js only.
export {downloadPlanPdf} from './plan.service.js';
