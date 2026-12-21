import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

const source = await readFile(new URL('../js/services/dashboard.service.js', import.meta.url), 'utf8');
const activePair = {
  status: 'active',
  plan: {id: 'saved-workout', days: []},
  nutrition: {calories: 2200, goal: {label: 'Maintenance'}, macros: [
    {label: 'Protein', grams: 120, percent: 22},
    {label: 'Carbohydrates', grams: 280, percent: 52},
    {label: 'Fats', grams: 60, percent: 26},
  ]},
};
const setupReads = ['/me', '/assessment', '/nutrition-plan?assessmentRevision=7', '/workout-plan?assessmentRevision=7',
  ['schedule', {assessmentRevision: 7, initialize: false}]];

async function dashboardFor({saved = true, answers = {}, nutrition = null, plan = null,
  status = null, nutritionStatus = status, workoutStatus = status,
  nutritionError = null, workoutError = null, schedule = null,
  scheduleError = null, occurrence = null, occurrenceError = null} = {}) {
  const calls = [];
  const deps = {
    '../core/config.js': {USE_MOCK: false},
    '../mock/mock-data.js': {MOCK: {dashboardEmpty: {greeting: 'Welcome', tagline: 'Get started',
      hero: {title: 'Build your plan', text: 'Answer a few questions and we will create your plans.'},
      features: [], links: [], disclaimer: ''}}},
    '../core/api.js': {api: async (path, options) => {
      assert.equal(options?.method ?? 'GET', 'GET', 'Dashboard API requests must remain read-only');
      calls.push(path);
      if (path === '/me') return {name: 'Sam Lee', timezone: 'UTC'};
      if (path === '/assessment') return {answers: saved ? answers : null, revision: saved ? 7 : null};
      throw new Error(`Unexpected API read ${path}`);
    }},
    '../core/auth.js': {getSession: () => ({id: 'sam'})},
    './assessment.service.js': {loadDraft: async () => ({saved, answers, revision: 2})},
    './nutrition.service.js': {getNutritionPlan: async (options) => {
      assert.deepEqual(structuredClone(options), {assessmentRevision: 7}, 'Use the persisted revision, not local draft revision 2');
      calls.push('/nutrition-plan?assessmentRevision=7');
      if (nutritionError) throw nutritionError;
      return {plan: nutrition, status: nutritionStatus};
    }},
    './workout.service.js': {
      getWorkoutPlan: async (options) => {
        assert.deepEqual(structuredClone(options), {assessmentRevision: 7});
        calls.push('/workout-plan?assessmentRevision=7');
        if (workoutError) throw workoutError;
        return {plan, status: workoutStatus};
      },
    },
    './schedule.service.js': {
      getSchedule: async (options) => {
        assert.deepEqual(structuredClone(options), {assessmentRevision: 7, initialize: false});
        calls.push(['schedule', structuredClone(options)]);
        if (scheduleError) throw scheduleError;
        if (schedule === null) throw Object.assign(new Error('Plans are not active yet'), {
          status: 409, code: 'PLAN_REGENERATION_REQUIRED',
        });
        return schedule;
      },
      getScheduledOccurrence: async () => {
        if (occurrenceError) throw occurrenceError;
        return occurrence;
      },
      workoutPlanOccurrenceLink: (id) => `workout-plan.html?occurrence=${id}`,
    },
    './plan.service.js': {downloadPlanPdf: async () => {}},
  };
  const context = createContext({structuredClone, URLSearchParams, Intl, Date, location: {search: ''}});
  const module = new SourceTextModule(source, {context});
  await module.link(async (specifier) => {
    const exports = deps[specifier];
    assert.ok(exports, `Unexpected import ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, {context});
  });
  await module.evaluate();
  return {data: await module.namespace.getDashboard(), calls};
}

test('no assessment keeps the assessment empty state without plan reads', async () => {
  const {data, calls} = await dashboardFor({saved: false});
  assert.equal(data.state, 'empty');
  assert.equal(data.started, false);
  assert.match(data.hero.text, /Then generate your workout routine and nutrition targets/);
  assert.deepEqual(calls, ['/me', '/assessment']);
});

test('saved assessment without generated plans requests generation, not a ready dashboard', async () => {
  const {data, calls} = await dashboardFor();
  assert.equal(data.state, 'setup');
  assert.equal(data.workoutPlan, null);
  assert.equal(data.targets, null);
  assert.equal(data.setup.count, 1);
  assert.equal(data.setup.schedule, 'locked');
  assert.deepEqual(calls, setupReads);
});

test('an assessment draft remains resumable rather than masquerading as a saved assessment', async () => {
  const {data} = await dashboardFor({saved: false, answers: {goal: 'maintenance'}});
  assert.equal(data.state, 'empty');
  assert.equal(data.started, true);
});

test('draft nutrition is not displayed as an active target', async () => {
  const {data, calls} = await dashboardFor({nutritionStatus: 'draft',
    nutrition: {...activePair.nutrition, calories: 2100}});
  assert.equal(data.state, 'setup');
  assert.equal(data.targets, null);
  assert.equal(data.nutrition.calories, 2100, 'Saved draft data remains visible without active target statistics');
  assert.equal(data.setup.nutrition, 'draft');
  assert.equal(data.setup.count, 1);
  assert.deepEqual(calls, setupReads);
});

test('plan API errors do not masquerade as missing plans', async () => {
  const nutritionFailure = await dashboardFor({...activePair, nutritionError: new Error('nutrition offline')});
  assert.equal(nutritionFailure.data.state, 'setup');
  assert.equal(nutritionFailure.data.setup.nutrition, 'unverifiable');
  assert.equal(nutritionFailure.data.setup.workout, 'active');
  assert.equal(nutritionFailure.data.setup.partial, true);
  assert.equal(nutritionFailure.data.nutrition, null);
  assert.equal(nutritionFailure.data.targets, null);
  assert.equal(nutritionFailure.data.workoutPlan.id, 'saved-workout');
  const workoutFailure = await dashboardFor({...activePair, workoutError: new Error('workout offline')});
  assert.equal(workoutFailure.data.state, 'setup');
  assert.equal(workoutFailure.data.setup.workout, 'unverifiable');
  assert.equal(workoutFailure.data.setup.nutrition, 'active');
  assert.equal(workoutFailure.data.workoutPlan, null);
  assert.equal(workoutFailure.data.targets.calories, 2200);
  for (const result of [nutritionFailure, workoutFailure]) assert.deepEqual(result.calls, setupReads);
});

test('draft workout is not displayed as active and only verifies the schedule without initializing', async () => {
  const {data, calls} = await dashboardFor({workoutStatus: 'draft', plan: activePair.plan});
  assert.equal(data.state, 'setup');
  assert.equal(data.workoutPlan, null);
  assert.equal(data.schedule, null);
  assert.equal(data.setup.workout, 'draft');
  assert.equal(data.setup.count, 1);
  assert.deepEqual(calls, setupReads);
});

test('an active pair shows plans and reads the schedule without initializing it', async () => {
  const {data, calls} = await dashboardFor({...activePair, schedule: {
    today: '2026-12-08', days: [], nextUp: null, streak: {current: 0, best: 2}, weekLabel: '7–13 Dec',
  }});
  assert.equal(data.state, 'ready');
  assert.equal(data.targets.calories, 2200);
  assert.equal(data.next, null);
  assert.equal(data.scheduleUnavailable, false);
  assert.equal(calls.at(-1)[0], 'schedule');
  assert.equal(calls.at(-1)[1].initialize, false);
  assert.equal(calls.at(-1)[1].assessmentRevision, 7);
});

test('a failed schedule read leaves saved plans visible without pretending the streak is zero', async () => {
  const {data} = await dashboardFor({...activePair, scheduleError: new Error('offline')});
  assert.equal(data.state, 'ready');
  assert.equal(data.workoutPlan.days.length, 0);
  assert.equal(data.targets.calories, 2200);
  assert.equal(data.scheduleUnavailable, true);
  assert.equal(data.streak, null);
  assert.equal(data.weekProgress, null);
});

test('an uninitialized schedule is distinct from a temporary schedule outage', async () => {
  const {data} = await dashboardFor({
    ...activePair,
    scheduleError: Object.assign(new Error('Initialize first'), {
      status: 409, code: 'SCHEDULE_NOT_INITIALIZED',
    }),
  });
  assert.equal(data.scheduleNeedsSetup, true);
  assert.equal(data.state, 'setup');
  assert.equal(data.setup.schedule, 'ready');
  assert.equal(data.setup.count, 3);
  assert.equal(data.scheduleUnavailable, false);
  assert.equal(data.streak, null);
});

test('schedule authorization failures cannot be disguised as a temporary outage', async () => {
  await assert.rejects(dashboardFor({
    ...activePair,
    scheduleError: Object.assign(new Error('Account unavailable'), {status: 403}),
  }), /Account unavailable/);
});

test('upcoming occurrence authorization failures are not silently hidden', async () => {
  await assert.rejects(dashboardFor({
    ...activePair, schedule: {
      today: '2026-12-08', days: [], weekLabel: '7–13 Dec',
      nextUp: {scheduleId: 'owned', title: 'Push', whenLabel: 'Today'},
    },
    occurrenceError: Object.assign(new Error('Sign in again'), {status: 401}),
  }), /Sign in again/);
});

test('today remains marked on a rest day and missed sessions are not upcoming', async () => {
  const {data} = await dashboardFor({...activePair, schedule: {
    today: '2026-12-08', weekLabel: '7–13 Dec', nextUp: null,
    days: [
      {name: 'Mon', title: 'Push', routineDayId: 'push', iso: '2026-12-07', status: 'missed', done: false},
      {name: 'Tue', title: null, routineDayId: null, iso: '2026-12-08', today: true, done: false},
    ], streak: {current: 0, best: 2},
  }});
  assert.equal(data.weekDays[0].state, 'missed');
  assert.equal(data.weekDays[1].state, 'today');
  assert.equal(data.weekDays[1].detail, 'Today');
  assert.equal(data.weekProgress.total, 1);
});
