import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

const failure = (code, status = 409) => Object.assign(new Error(code), {code, status});
const nutritionPlan = {
  goal: {key: 'maintenance', label: 'Maintain weight'},
  plan: {bmr: 1411, tdee: 2047, daily_calories: 2047, protein: 103, carbohydrates: 260, fat: 66},
};
const schedule = {today: '2026-12-21', revision: 3, routine: [], occurrences: [],
  availability: {days: ['mon'], sessionMinutes: 45}, streak: {current: 0, best: 0}};

// Load the real dashboard, plan formatters, and schedule reader; replace only external boundaries.
async function dashboard({nutrition = 'missing', workout = 'missing', scheduleError = 'PLAN_REGENERATION_REQUIRED',
  assessment = {answers: {goal: 'maintenance'}, revision: 7}, overrides = {}} = {}) {
  const calls = [];
  const context = createContext({Date, Map, Intl, structuredClone, URLSearchParams});
  const deps = {
    '../core/config.js': {USE_MOCK: false},
    '../mock/mock-data.js': {MOCK: {dashboardEmpty: {hero: {title: 'Start assessment'}, features: []}}},
    '../core/auth.js': {getSession: () => ({id: 'owner'})},
    './assessment.service.js': {loadDraft: async () => ({saved: true, dirty: true, revision: 2, answers: {age: 33}})},
    './profile.service.js': {getAssessmentAnswers() {}, getProfile() {}},
    '../features/assessment-steps.js': {formatTime: () => ''},
    './plan.service.js': {downloadPlanPdf() {}},
    '../core/api.js': {api: async (path, options) => {
      calls.push([path, options?.method ?? 'GET']);
      const route = path.split('?')[0];
      if (Object.hasOwn(overrides, route)) {
        const value = overrides[route];
        if (value instanceof Error) throw value;
        return structuredClone(value);
      }
      if (route === '/me') return {name: 'Test Owner', timezone: 'UTC'};
      if (route === '/assessment') return structuredClone(assessment);
      if (route === '/nutrition-plan') return nutrition === 'missing'
        ? {plan: null, status: null} : {...structuredClone(nutritionPlan), status: nutrition};
      if (route === '/workout-plan') return {plan: workout === 'missing' ? null : {id: 'saved-workout'},
        status: workout === 'missing' ? null : workout};
      if (route === '/schedule') {
        if (scheduleError) throw typeof scheduleError === 'string' ? failure(scheduleError) : scheduleError;
        return structuredClone(schedule);
      }
      throw new Error(`Unexpected request: ${path}`);
    }},
  };
  const cache = new Map();
  async function load(url) {
    if (cache.has(url.href)) return cache.get(url.href);
    const module = new SourceTextModule(await readFile(url, 'utf8'), {context, identifier: url.href});
    cache.set(url.href, module);
    await module.link(async (name, parent) => {
      if (deps[name]) {
        const entries = Object.entries(deps[name]);
        return new SyntheticModule(entries.map(([key]) => key), function () {
          entries.forEach(([key, value]) => this.setExport(key, value));
        }, {context});
      }
      return load(new URL(name, parent.identifier));
    });
    return module;
  }
  const module = await load(new URL('../js/services/dashboard.service.js', import.meta.url));
  await module.evaluate();
  return {read: () => module.namespace.getDashboard(), calls};
}

test('no saved assessment keeps the pre-assessment dashboard and makes no plan/schedule requests', async () => {
  const fixture = await dashboard({assessment: {answers: null, revision: null}});
  const result = await fixture.read();
  assert.equal(result.state, 'empty');
  assert.equal(result.started, true);
  assert.deepEqual(fixture.calls, [['/me', 'GET'], ['/assessment', 'GET']]);
});

for (const [nutrition, workout, count, label, href] of [
  ['missing', 'missing', 1, 'Generate targets', 'nutrition-plan.html'],
  ['draft', 'missing', 1, 'Generate routine', 'workout-plan.html'],
  ['missing', 'draft', 1, 'Generate targets', 'nutrition-plan.html'],
  ['draft', 'draft', 1, 'Review nutrition plan', 'nutrition-plan.html'],
  ['active', 'draft', 2, 'Review workout plan', 'workout-plan.html'],
  ['active', 'active', 3, 'Check schedule', 'workout-schedule.html'],
]) {
  test(`setup distinguishes ${nutrition}/${workout} without counting drafts as active`, async () => {
    const fixture = await dashboard({nutrition, workout});
    const result = await fixture.read();
    assert.equal(result.state, 'setup');
    assert.equal(result.setup.nutrition, nutrition);
    assert.equal(result.setup.workout, workout);
    assert.equal(result.setup.count, count);
    assert.equal(result.setup.next.label, label);
    assert.equal(result.setup.next.href, href);
    assert.notEqual(result.setup.schedule, 'active');
    assert.ok(fixture.calls.every(([, method]) => method === 'GET'));
    assert.deepEqual(fixture.calls.filter(([path]) => /plan|schedule/.test(path)), [
      ['/nutrition-plan?assessmentRevision=7', 'GET'], ['/workout-plan?assessmentRevision=7', 'GET'],
      ['/schedule?assessmentRevision=7', 'GET'],
    ]);
  });
}

test('saved draft nutrition exposes only its actual saved calories and grams', async () => {
  const fixture = await dashboard({nutrition: 'draft'});
  const result = await fixture.read();
  assert.equal(result.nutrition.calories, 2047);
  assert.deepEqual(Array.from(result.nutrition.macros, row => row.grams), [103, 260, 66]);
  assert.equal(result.targets, null, 'draft targets must not populate active dashboard statistics');
});

test('failed/unknown/malformed plans are unverifiable, not missing; the other plan survives', async () => {
  for (const invalid of [failure('OFFLINE', 503), null, {}, {status: null},
    {status: null, plan: false}, {status: 'draft', plan: 0}, {status: 'draft', plan: ''},
    {status: 'future', plan: {}},
    {status: 'active', plan: {}}, {status: 'active', plan: null}]) {
    const fixture = await dashboard({workout: 'draft', overrides: {'/nutrition-plan': invalid}});
    const result = await fixture.read();
    assert.equal(result.setup.nutrition, 'unverifiable');
    assert.equal(result.setup.workout, 'draft');
    assert.equal(result.setup.partial, true);
    assert.equal(result.nutrition, null);
    assert.equal(result.setup.next.label, 'Check plan');
    assert.equal(result.setup.next.href, 'nutrition-plan.html');
  }
});

test('malformed workout reads stay unverifiable rather than becoming missing or active', async () => {
  for (const invalid of [null, {}, {status: null}, {status: 'active', plan: {}}, {status: 'draft', plan: []}]) {
    const fixture = await dashboard({nutrition: 'draft', overrides: {'/workout-plan': invalid}});
    const result = await fixture.read();
    assert.equal(result.setup.workout, 'unverifiable');
    assert.equal(result.setup.nutrition, 'draft');
    assert.equal(result.setup.next.href, 'workout-plan.html');
  }
});

test('stale assessment from any read invalidates all setup evidence and hides nutrition', async () => {
  for (const route of ['/nutrition-plan', '/workout-plan', '/schedule']) {
    const fixture = await dashboard({nutrition: 'active', workout: 'active', scheduleError: null,
      overrides: {[route]: failure('STALE_ASSESSMENT')}});
    const result = await fixture.read();
    assert.equal(result.state, 'setup');
    assert.equal(result.setup.stale, true);
    assert.equal(result.setup.assessment, 'unverifiable');
    assert.equal(result.setup.nutrition, 'unverifiable');
    assert.equal(result.setup.workout, 'unverifiable');
    assert.equal(result.setup.schedule, 'unverifiable');
    assert.equal(result.setup.count, null);
    assert.equal(result.nutrition, null);
    assert.equal(result.schedule, null);
  }
});

test('invalid saved revision never produces unpinned dependent reads or verified progress', async () => {
  const fixture = await dashboard({assessment: {answers: {age: 33}, revision: null}});
  const result = await fixture.read();
  assert.equal(result.state, 'setup');
  assert.equal(result.setup.count, null);
  assert.equal(fixture.calls.length, 2);
});

test('successful schedule preserves the active dashboard, including a week with no upcoming workout', async () => {
  const fixture = await dashboard({nutrition: 'active', workout: 'active', scheduleError: null});
  const result = await fixture.read();
  assert.equal(result.state, 'ready');
  assert.equal(result.setup.count, 4);
  assert.equal(result.setup.schedule, 'active');
  assert.equal(result.targets.calories, 2047);
  assert.equal(result.next, null);
  assert.equal(result.weekDays.length, 7);
  assert.ok(fixture.calls.every(([, method]) => method === 'GET'));
});

test('a schedule response never confirms activation when the plan reads conflict or cannot be verified', async () => {
  for (const workout of ['missing', 'draft', 'unverifiable']) {
    const fixture = await dashboard({nutrition: 'active', workout, scheduleError: null});
    const result = await fixture.read();
    assert.equal(result.state, 'setup');
    assert.equal(result.setup.schedule, 'unverifiable');
    assert.equal(result.setup.count, 2);
    assert.equal(result.setup.partial, true);
    assert.equal(result.schedule, null);
  }
});

test('schedule setup conflicts use setup mode; transient active-pair failures keep existing error recovery', async () => {
  for (const code of ['SCHEDULE_NOT_INITIALIZED', 'SCHEDULE_HORIZON_INCOMPLETE']) {
    const fixture = await dashboard({nutrition: 'active', workout: 'active', scheduleError: code});
    const result = await fixture.read();
    assert.equal(result.state, 'setup');
    assert.equal(result.setup.schedule, 'ready');
    assert.equal(result.setup.count, 3);
    assert.equal(result.setup.next.label, 'Open schedule');
  }
  const fixture = await dashboard({nutrition: 'active', workout: 'active', scheduleError: failure('OFFLINE', 503)});
  const result = await fixture.read();
  assert.equal(result.state, 'ready');
  assert.equal(result.scheduleUnavailable, true);
  assert.equal(result.setup.schedule, 'unverifiable');
  assert.equal(result.targets.calories, 2047);
});

test('authentication failures are propagated, never converted to missing prerequisites', async () => {
  for (const route of ['/assessment', '/nutrition-plan', '/workout-plan', '/schedule']) {
    const fixture = await dashboard({overrides: {[route]: failure('AUTH', 401)}});
    await assert.rejects(fixture.read(), {status: 401});
  }
});
