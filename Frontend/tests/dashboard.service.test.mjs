import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

const source = await readFile(new URL('../js/services/dashboard.service.js', import.meta.url), 'utf8');
const activePair = {
  status: 'active',
  plan: {days: []},
  nutrition: {calories: 2200, goal: {label: 'Maintenance'}, macros: []},
};

async function dashboardFor({saved = true, answers = {}, nutrition = null, plan = null,
  status = null, nutritionError = null, workoutError = null, schedule = null,
  scheduleError = null, occurrence = null, occurrenceError = null} = {}) {
  const calls = [];
  const deps = {
    '../core/config.js': {USE_MOCK: false},
    '../mock/mock-data.js': {MOCK: {dashboardEmpty: {greeting: 'Welcome', tagline: 'Get started',
      hero: {title: 'Build your plan', text: 'Answer a few questions and we will create your plans.'},
      features: [], links: [], disclaimer: ''}}},
    '../core/api.js': {api: async (path) => {
      calls.push(path);
      if (path === '/me') return {name: 'Sam Lee', timezone: 'UTC'};
      throw new Error(`Unexpected API read ${path}`);
    }},
    '../core/auth.js': {getSession: () => ({id: 'sam'})},
    './assessment.service.js': {loadDraft: async () => ({saved, answers})},
    './nutrition.service.js': {getNutritionPlan: async () => {
      calls.push('/nutrition-plan');
      if (nutritionError) throw nutritionError;
      return {plan: nutrition, status};
    }},
    './workout.service.js': {
      getWorkoutPlan: async () => {
        calls.push('/workout-plan');
        if (workoutError) throw workoutError;
        return {plan, status};
      },
    },
    './schedule.service.js': {
      getSchedule: async (options) => {
        calls.push(['schedule', options]);
        if (scheduleError) throw scheduleError;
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
  assert.deepEqual(calls, ['/me']);
});

test('saved assessment without generated plans requests generation, not a ready dashboard', async () => {
  const {data, calls} = await dashboardFor();
  assert.equal(data.state, 'setup');
  assert.equal(data.workoutPlan, null);
  assert.equal(data.targets, null);
  assert.deepEqual(calls, ['/me', '/nutrition-plan', '/workout-plan']);
});

test('an assessment draft remains resumable rather than masquerading as a saved assessment', async () => {
  const {data} = await dashboardFor({saved: false, answers: {goal: 'maintenance'}});
  assert.equal(data.state, 'empty');
  assert.equal(data.started, true);
});

test('draft nutrition is not displayed as an active target', async () => {
  const {data, calls} = await dashboardFor({status: 'draft', nutrition: {
    calories: 2100, goal: {label: 'Maintenance'}, macros: [],
  }});
  assert.equal(data.state, 'setup');
  assert.equal(data.targets, null);
  assert.deepEqual(calls, ['/me', '/nutrition-plan', '/workout-plan']);
});

test('plan API errors do not masquerade as missing plans', async () => {
  await assert.rejects(dashboardFor({nutritionError: new Error('nutrition offline')}), /nutrition offline/);
  await assert.rejects(dashboardFor({workoutError: new Error('workout offline')}), /workout offline/);
});

test('draft workout is not displayed and does not trigger a schedule read', async () => {
  const {data, calls} = await dashboardFor({status: 'draft', plan: {days: []}});
  assert.equal(data.state, 'setup');
  assert.equal(data.workoutPlan, null);
  assert.equal(data.schedule, null);
  assert.deepEqual(calls, ['/me', '/nutrition-plan', '/workout-plan']);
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
