import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

test('real regeneration submits the mode, revision, base workout and retry identity', async () => {
  const source = await readFile(new URL('../js/services/workout.service.js', import.meta.url), 'utf8');
  const calls = [];
  const deps = {
    '../core/config.js': {USE_MOCK: false},
    '../mock/mock-data.js': {MOCK: {}},
    '../core/api.js': {api: async (path, options) => {
      calls.push({path, options});
      return path === '/workout-plan' ? {status: 'active', plan: {id: 'first-read'}} : {};
    }},
    './schedule.service.js': {getSchedule: async ({initialize}) => {
      assert.equal(initialize, false);
      return {workoutPlanId: 'different-plan'};
    }},
  };
  const context = createContext({});
  const module = new SourceTextModule(source, {context});
  await module.link(name => {
    const entries = Object.entries(deps[name]);
    return new SyntheticModule(entries.map(([key]) => key), function () {
      entries.forEach(([key, value]) => this.setExport(key, value));
    }, {context});
  });
  await module.evaluate();
  await module.namespace.regeneratePlan({
    mode: 'fresh', requestId: 'attempt', expectedAssessmentRevision: 8, expectedWorkoutPlanId: 'base-plan',
  });
  assert.equal(calls[0].path, '/workout-plan/regenerate');
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    mode: 'fresh', requestId: 'attempt', expectedAssessmentRevision: 8, expectedWorkoutPlanId: 'base-plan',
  });
  assert.equal('undoRegenerate' in module.namespace, false);
  await module.namespace.getRegenerationStatus();
  assert.equal(calls[1].path, '/workout-plan/regenerate/status');
  const result = await module.namespace.getWorkoutPlanWithSchedule({initializeSchedule: false});
  assert.equal(result.schedule, null);
  assert.equal(result.scheduleMismatch, true);
});
