import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

const problem = (code, status = 409) => Object.assign(new Error(code), {code, status});
const nutrition = {
  goal: {key: 'maintenance', label: 'Maintain weight'},
  plan: {bmr: 1400, tdee: 2010, daily_calories: 2010, protein: 110, carbohydrates: 250, fat: 60},
};
const workout = {id: 'saved-workout', days: [
  {id: 'first', tab: 'Day 1', title: 'Push <script>alert(1)</script>', minutes: 30},
  {id: 'second', tab: 'Day 2', title: 'Pull', minutes: 45},
]};

async function fixture({nut = 'draft', wo = 'missing', assessment = {answers: {goal: 'maintenance'}, revision: 9},
  overrides = {}} = {}) {
  const calls = [];
  const context = createContext({Date, Map, Intl, structuredClone});
  const deps = {
    '../core/config.js': {USE_MOCK: false}, '../mock/mock-data.js': {MOCK: {}},
    './profile.service.js': {getAssessmentAnswers() {}, getProfile() {}},
    '../features/assessment-steps.js': {formatTime() {}},
    '../core/api.js': {api: async (path, options) => {
      calls.push([path, options?.method ?? 'GET']);
      const route = path.split('?')[0];
      if (Object.hasOwn(overrides, route)) {
        const value = overrides[route];
        if (value instanceof Error) throw value;
        return structuredClone(value);
      }
      if (route === '/assessment') return structuredClone(assessment);
      if (route === '/nutrition-plan') return {plan: null, status: null,
        ...(nut === 'missing' ? {} : {...structuredClone(nutrition), status: nut})};
      if (route === '/workout-plan') return {plan: wo === 'missing' ? null : structuredClone(workout),
        status: wo === 'missing' ? null : wo};
      throw new Error(`Unexpected request: ${path}`);
    }},
  };
  const cache = new Map();
  async function load(url) {
    if (cache.has(url.href)) return cache.get(url.href);
    const module = new SourceTextModule(await readFile(url, 'utf8'), {context, identifier: url.href});
    cache.set(url.href, module);
    await module.link((name, parent) => {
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
  const module = await load(new URL('../js/services/plan-draft.service.js', import.meta.url));
  await module.evaluate();
  return {read: () => module.namespace.getSavedPlanPair(), calls,
    readWorkout: options => cache.get(new URL('../js/services/workout.service.js', import.meta.url).href)
      .namespace.getWorkoutPlanWithSchedule(options)};
}

async function presentation() {
  const module = new SourceTextModule(await readFile(
    new URL('../js/components/plan-generation.js', import.meta.url), 'utf8'), {context: createContext({Intl})});
  await module.link(() => assert.fail('Shared presentation must remain independent of data services.'));
  await module.evaluate();
  return module.namespace.savedPlanDraft;
}

for (const [nut, wo] of [['draft', 'missing'], ['missing', 'draft'], ['draft', 'draft'], ['draft', 'active']]) {
  test(`saved pair verifies ${nut}/${wo} with revision-pinned GETs only`, async () => {
    const f = await fixture({nut, wo});
    const result = await f.read();
    assert.equal(result.nutrition.state, nut);
    assert.equal(result.workout.state, wo);
    assert.equal(result.revision, 9);
    assert.deepEqual(f.calls, [['/assessment', 'GET'], ['/nutrition-plan?assessmentRevision=9', 'GET'],
      ['/workout-plan?assessmentRevision=9', 'GET']]);
  });
}

test('a failed counterpart read preserves actual saved nutrition; only a manual reread retries', async () => {
  const overrides = {'/workout-plan': problem('OFFLINE', 503)};
  const f = await fixture({overrides});
  const result = await f.read();
  assert.equal(result.workout.state, 'unverifiable');
  assert.equal(result.nutrition.state, 'draft');
  assert.equal(result.nutrition.plan.calories, 2010);
  assert.deepEqual(Array.from(result.nutrition.plan.macros, row => row.grams), [110, 250, 60]);
  assert.equal(f.calls.length, 3);
  delete overrides['/workout-plan'];
  assert.equal((await f.read()).workout.state, 'missing');
  assert.equal(f.calls.length, 6);
});

test('a stale read invalidates both saved summaries instead of mixing revisions', async () => {
  for (const route of ['/nutrition-plan', '/workout-plan']) {
    const f = await fixture({nut: 'draft', wo: 'draft', overrides: {[route]: problem('STALE_ASSESSMENT')}});
    const result = await f.read();
    assert.equal(result.stale, true);
    assert.equal(result.nutrition.state, 'unverifiable');
    assert.equal(result.workout.state, 'unverifiable');
    assert.equal(result.nutrition.plan, null);
    assert.equal(result.workout.plan, null);
  }
});

test('missing assessment or invalid revision never causes unpinned plan reads', async () => {
  for (const assessment of [{answers: null, revision: null}, {answers: {}, revision: null}]) {
    const f = await fixture({assessment});
    const result = await f.read();
    assert.equal(result.assessment, assessment.answers === null ? 'missing' : 'unverifiable');
    assert.equal(f.calls.length, 1);
    assert.equal(result.nutrition.plan, null);
  }
});

test('malformed or unknown responses stay unverifiable, never a false missing/saved plan', async () => {
  for (const route of ['/nutrition-plan', '/workout-plan']) {
    for (const value of [null, {}, {status: 'draft', plan: false}, {status: 'draft', plan: {}},
      {status: 'active', plan: null}, {status: 'future', plan: workout}]) {
      const f = await fixture({overrides: {[route]: value}});
      const result = await f.read();
      assert.equal(result[route === '/nutrition-plan' ? 'nutrition' : 'workout'].state, 'unverifiable');
    }
  }
});

test('authentication failures keep the existing error path', async () => {
  for (const route of ['/assessment', '/nutrition-plan', '/workout-plan']) {
    for (const status of [401, 403]) {
      const f = await fixture({overrides: {[route]: problem('AUTH', status)}});
      await assert.rejects(f.read(), {status});
    }
  }
});

test('draft-to-active workout recovery keeps both plan and schedule reads pinned and never initializes', async () => {
  const f = await fixture({wo: 'active', overrides: {'/schedule': problem('SCHEDULE_NOT_INITIALIZED')}});
  const result = await f.readWorkout({initializeSchedule: false, assessmentRevision: 9});
  assert.equal(result.status, 'active');
  assert.equal(result.scheduleUnavailable, true);
  assert.deepEqual(f.calls, [['/workout-plan?assessmentRevision=9', 'GET'], ['/schedule?assessmentRevision=9', 'GET']]);
});

test('pinned active recovery propagates stale/auth schedule failures rather than showing stale routine data', async () => {
  for (const error of [problem('STALE_ASSESSMENT'), problem('AUTH', 401), problem('AUTH', 403)]) {
    const f = await fixture({wo: 'active', overrides: {'/schedule': error}});
    await assert.rejects(f.readWorkout({initializeSchedule: false, assessmentRevision: 9}), {code: error.code, status: error.status});
  }
});

test('nutrition draft renders actual saved values and the missing-counterpart link', async () => {
  const render = await presentation();
  const context = await (await fixture()).read();
  const html = render({kind: 'nutrition', context});
  assert.match(html, /Nutrition plan saved as a draft/);
  assert.match(html, /2,010/);
  assert.match(html, /110 g/);
  assert.match(html, /href="workout-plan.html"/);
  assert.match(html, /Still required/);
  assert.doesNotMatch(html, /2,339|350 g|Your plan is ready|id="generate"/);
});

test('both saved drafts show both summaries and activation-pending review links, never activation controls', async () => {
  const render = await presentation();
  const context = await (await fixture({wo: 'draft'})).read();
  for (const kind of ['nutrition', 'workout']) {
    const html = render({kind, context});
    assert.match(html, /Both plans saved\. Activation pending\./);
    assert.match(html, /Nutrition targets/);
    assert.match(html, /Workout routine/);
    assert.match(html, /2 days/);
    assert.match(html, /30–45 min/);
    assert.match(html, /href="nutrition-plan.html"/);
    assert.match(html, /href="workout-plan.html"/);
    assert.match(html, /id="plan-draft-check"/);
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /<script>|3 days|Up to 45 min|data-action="activate"|role="progressbar"/);
  }
});

test('active counterpart keeps its real badge; uncertain states never claim both drafts are saved', async () => {
  const render = await presentation();
  const context = await (await fixture({wo: 'active'})).read();
  const html = render({kind: 'nutrition', context});
  assert.match(html, /Saved and active/);
  assert.match(html, /Activation pending/);
  assert.doesNotMatch(html, /Both plans are saved as drafts/);
  context.workout = {state: 'unverifiable', plan: null};
  const uncertain = render({kind: 'nutrition', context});
  assert.match(uncertain, /Couldn’t verify/);
  assert.match(uncertain, /2,010/);
  assert.doesNotMatch(uncertain, /Both plans saved/);
});

test('checking/stale views hide saved claims and values; unavailable duration is omitted', async () => {
  const render = await presentation();
  const checking = render({kind: 'workout'});
  assert.match(checking, /Checking saved plans/);
  assert.match(checking, /data-state="checking"/);
  assert.doesNotMatch(checking, /Draft saved|Not active yet|2,010/);
  const context = await (await fixture({wo: 'draft', overrides: {
    '/nutrition-plan': problem('STALE_ASSESSMENT'),
  }})).read();
  const stale = render({kind: 'workout', context});
  assert.match(stale, /assessment changed/i);
  assert.doesNotMatch(stale, /Draft saved|30–45 min|2,010/);
  const incomplete = await (await fixture({nut: 'missing', wo: 'draft'})).read();
  delete incomplete.workout.plan.days[1].minutes;
  assert.doesNotMatch(render({kind: 'workout', context: incomplete}), /Planned session length|30–45 min/);
});
