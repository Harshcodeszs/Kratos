import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

async function service(respond) {
  const calls = [];
  const context = createContext({Date, Map, Intl, structuredClone});
  const dependencies = {
    '../core/config.js': {USE_MOCK: false}, '../mock/mock-data.js': {MOCK: {}},
    '../core/api.js': {api: async (path, options) => {
      calls.push([path, options?.method ?? 'GET']);
      return respond(path);
    }},
    './profile.service.js': {getAssessmentAnswers() {}, getProfile() {}},
    '../features/assessment-steps.js': {formatTime() {}},
  };
  const module = new SourceTextModule(await readFile(
    new URL('../js/services/schedule.service.js', import.meta.url), 'utf8'), {context});
  await module.link(name => {
    const entries = Object.entries(dependencies[name]);
    return new SyntheticModule(entries.map(([name]) => name), function () {
      entries.forEach(([key, value]) => this.setExport(key, value));
    }, {context});
  });
  await module.evaluate();
  return {read: () => module.namespace.getSchedulePrerequisites(), calls};
}

for (const [nutrition, workout] of [
  ['missing', 'missing'], ['draft', 'missing'], ['missing', 'draft'], ['active', 'active'],
]) {
  test(`saved-plan prerequisites distinguish ${nutrition} / ${workout} with pinned GETs only`, async () => {
    const fixture = await service(path => {
      if (path === '/assessment') return {revision: 7, answers: {}};
      const state = path.startsWith('/nutrition') ? nutrition : workout;
      return {plan: state === 'missing' ? null : {id: 'saved'}, status: state === 'missing' ? null : state};
    });
    const result = await fixture.read();
    assert.equal(result.revision, 7);
    assert.equal(result.nutrition, nutrition);
    assert.equal(result.workout, workout);
    assert.deepEqual(fixture.calls, [
      ['/assessment', 'GET'], ['/nutrition-plan?assessmentRevision=7', 'GET'],
      ['/workout-plan?assessmentRevision=7', 'GET'],
    ]);
  });
}

test('a missing assessment does not trigger plan reads', async () => {
  const fixture = await service(() => ({answers: null}));
  const result = await fixture.read();
  assert.equal(result.hasAssessment, false);
  assert.equal(result.nutrition, 'missing');
  assert.deepEqual(fixture.calls, [['/assessment', 'GET']]);
});

test('a failed read remains unverifiable without discarding the other saved draft', async () => {
  const fixture = await service(path => {
    if (path === '/assessment') return {revision: 7, answers: {}};
    if (path.startsWith('/nutrition')) throw Object.assign(Error('offline'), {status: 503});
    return {plan: {}, status: 'draft'};
  });
  const result = await fixture.read();
  assert.equal(result.nutrition, 'unverifiable');
  assert.equal(result.workout, 'draft');
});

test('an assessment conflict invalidates both indicators instead of combining revisions', async () => {
  const fixture = await service(path => {
    if (path === '/assessment') return {revision: 7, answers: {}};
    if (path.startsWith('/workout')) throw Object.assign(Error('changed'), {status: 409, code: 'STALE_ASSESSMENT'});
    return {plan: {}, status: 'active'};
  });
  const result = await fixture.read();
  assert.equal(result.stale, true);
  assert.equal(result.nutrition, 'unverifiable');
  assert.equal(result.workout, 'unverifiable');
});

test('missing revision never produces unpinned plan reads', async () => {
  const fixture = await service(() => ({answers: {}}));
  const result = await fixture.read();
  assert.equal(result.nutrition, 'unverifiable');
  assert.equal(fixture.calls.length, 1);
});

test('authentication failures are not converted to missing plans', async () => {
  const fixture = await service(path => {
    if (path === '/assessment') return {revision: 7, answers: {}};
    throw Object.assign(Error('unauthorized'), {status: 401});
  });
  await assert.rejects(fixture.read(), {status: 401});
});

async function component() {
  const module = new SourceTextModule(await readFile(
    new URL('../js/components/plan-generation.js', import.meta.url), 'utf8'), {context: createContext({})});
  await module.link(() => assert.fail('Presentation must not read plans'));
  await module.evaluate();
  return module.namespace;
}

test('two saved plans remain activation-pending, not schedule-ready', async () => {
  const {scheduleSetup} = await component();
  const html = scheduleSetup({hasAssessment: true, nutrition: 'draft', workout: 'active'});
  assert.match(html, /Plans saved — activation pending/);
  assert.match(html, /2 of 2 plans saved/);
  assert.match(html, /aria-valuemax="2" aria-valuenow="2"/);
  assert.match(html, /Saved — awaiting paired activation/);
  assert.match(html, /Saved and active/);
  assert.match(html, /href="nutrition-plan.html"/);
  assert.match(html, /href="workout-plan.html"/);
  assert.doesNotMatch(html, /Your schedule is ready|View my schedule|Demo state/);
});

test('unknown status hides the numeric rail and never reports a false zero', async () => {
  const {scheduleSetup} = await component();
  const html = scheduleSetup({hasAssessment: true, nutrition: 'unverifiable', workout: 'missing'});
  assert.match(html, /Couldn’t verify/);
  assert.doesNotMatch(html, /aria-valuenow|0 of 2/);
  assert.equal((html.match(/class="plan-build__feature"/g) ?? []).length, 4);
  assert.doesNotMatch(html, /data-state="loading"/);
});
