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
   * state 'setup': revision-verified setup checklist; drafts are saved but not active.
   * 'ready': verified active pair and schedule, or the existing temporary schedule-error recovery.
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



const readableObject = value => value && typeof value === 'object' && !Array.isArray(value);
const readableNutrition = plan => readableObject(plan) && Number.isFinite(plan.calories) && plan.calories > 0
  && typeof plan.goal?.label === 'string' && Array.isArray(plan.macros) && plan.macros.length === 3
  && plan.macros.every(row => Number.isFinite(row.grams) && row.grams >= 0 && typeof row.label === 'string');

function planState(result, readable) {
  if (result?.status !== 'fulfilled') return 'unverifiable';
  const value = result.value;
  if (!readableObject(value)) return 'unverifiable';
  if (value.plan === null && [null, 'draft', 'regeneration_required'].includes(value.status)) return 'missing';
  if (['draft', 'active'].includes(value.status) && readable(value.plan)) return value.status;
  return 'unverifiable';
}

function setupState(assessment, nutrition, workout, schedule, stale) {
  const partial = [assessment, nutrition, workout, schedule].includes('unverifiable');
  const count = stale ? null : [assessment, nutrition, workout, schedule].filter(state => state === 'active').length;
  const pending = [nutrition, workout].includes('draft') || schedule === 'pending';
  let next;
  if (stale) {
    next = {title: 'Check your saved assessment', text: 'Your assessment changed or could not be verified. Check again to load the current setup.',
      label: 'Review assessment', href: '../onboarding/assessment.html'};
  } else {
    const states = {nutrition, workout};
    const kind = ['missing', 'unverifiable', 'draft'].find(state => Object.values(states).includes(state));
    const key = Object.keys(states).find(key => states[key] === kind);
    const name = `${key} plan`;
    const href = `${key}-plan.html`;
    if (kind === 'missing') {
      next = key === 'nutrition'
        ? {title: 'Generate your nutrition targets', text: 'Get a daily calorie and macro target based on your assessment.', label: 'Generate targets', href}
        : {title: 'Generate your workout routine', text: 'Get exercises, sets, reps and rest matched to your goal and equipment.', label: 'Generate routine', href};
    } else if (kind === 'unverifiable') {
      next = {title: `Check your ${name}`, text: 'We could not verify this plan. Open it to check your saved plan or retry.',
        label: 'Check plan', href};
    } else if (kind === 'draft') {
      next = {title: 'Review your saved plans', text: `Your ${name} is saved as a draft. Both plans activate together through the existing plan workflow.`,
        label: `Review ${name}`, href};
    } else {
      next = {title: schedule === 'ready' ? 'Open your workout schedule' : 'Check your workout schedule',
        text: schedule === 'ready' ? 'Both plans are active and verified. Open your schedule to finish its existing setup.'
          : 'Both plans are active. Your schedule is not confirmed yet; open it to check its status.',
        label: schedule === 'ready' ? 'Open schedule' : 'Check schedule', href: 'workout-schedule.html'};
    }
  }
  return {assessment, nutrition, workout, schedule, count, partial, stale, pending, next};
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
  // Local edits may carry an older revision. Only the persisted assessment pins this view.
  const [profile, assessment] = await Promise.all([api('/me'), api('/assessment')]);
  if (assessment?.answers === null) {
    const draft = await loadDraft();
    return {
      ...structuredClone(MOCK.dashboardEmpty), state: 'empty', profile,
      hero: {...MOCK.dashboardEmpty.hero,
        text: 'Save your assessment to get started. Then generate your workout routine and nutrition targets.'},
      started: Object.keys(draft.answers ?? {}).length > 0, links: [],
    };
  }

  const validAssessment = readableObject(assessment?.answers)
    && Number.isInteger(assessment.revision) && assessment.revision > 0;
  const options = {assessmentRevision: assessment?.revision};
  // Independent failures must not invent missing plans or discard another verified draft.
  const results = validAssessment ? await Promise.allSettled([
    getNutritionPlan(options), getWorkoutPlan(options),
    getSchedule({...options, initialize: false}),
  ]) : [];
  for (const result of results) {
    if (result.status === 'rejected' && [401, 403].includes(result.reason?.status)) throw result.reason;
  }
  const stale = !validAssessment || results.some(result =>
    result.status === 'rejected' && result.reason?.code === 'STALE_ASSESSMENT');
  const nutritionState = stale ? 'unverifiable' : planState(results[0], readableNutrition);
  const workoutState = stale ? 'unverifiable' : planState(results[1], plan =>
    readableObject(plan) && typeof plan.id === 'string' && Boolean(plan.id));
  const nutrition = ['draft', 'active'].includes(nutritionState) ? results[0].value.plan : null;
  const plan = workoutState === 'active' ? results[1].value.plan : null;
  const activePair = nutritionState === 'active' && workoutState === 'active';
  const scheduleResult = results[2];
  let schedule = null;
  let scheduleUnavailable = false;
  let scheduleNeedsSetup = false;
  let scheduleState = 'unverifiable';
  if (!stale && scheduleResult?.status === 'fulfilled' && Array.isArray(scheduleResult.value?.days)) {
    // Independent reads can straddle a paired-generation change. Conflicting
    // plan evidence must not turn a successful schedule read into completed setup.
    if (activePair) {
      scheduleState = 'active';
      schedule = scheduleResult.value;
    }
  } else if (!stale && scheduleResult?.status === 'rejected') {
    const error = scheduleResult.reason;
    scheduleNeedsSetup = error.status === 409
      && ['SCHEDULE_NOT_INITIALIZED', 'SCHEDULE_HORIZON_INCOMPLETE'].includes(error.code);
    if (scheduleNeedsSetup) scheduleState = activePair ? 'ready' : 'locked';
    else if (error.status === 409 && error.code === 'PLAN_REGENERATION_REQUIRED') {
      scheduleState = [nutritionState, workoutState].includes('missing') ? 'locked' : 'pending';
    } else scheduleUnavailable = true;
  }
  const setup = setupState(stale ? 'unverifiable' : 'active', nutritionState, workoutState, scheduleState, stale);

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
    state: activePair && (schedule || scheduleUnavailable) ? 'ready' : 'setup',
    setup,
    profile,
    greeting: `Hello, ${profile.name?.trim().split(/\s+/)[0] || 'Athlete'}!`,
    dateLabel: new Intl.DateTimeFormat('en-US', {
      timeZone: profile.timezone || 'UTC',
      weekday: 'long', month: 'long', day: 'numeric',
    }).format(new Date()),
    tagline: 'Stay consistent and work toward your fitness goals.',
    next, nutrition, workoutPlan: plan, schedule, scheduleUnavailable, scheduleNeedsSetup,
    weekProgress: getWeekProgress(schedule),
    targets: nutritionState === 'active' ? {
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
