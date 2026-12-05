import {test} from 'node:test';
import assert from 'node:assert/strict';

test('concurrent workout generation clicks make one request', async () => {
  const store = new Map();
  globalThis.localStorage = {getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k)};
  globalThis.sessionStorage = {getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k)};
  store.set('kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
  }));
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    await new Promise((resolve) => setImmediate(resolve));
    return {ok: true, status: 200, json: async () => ({plan: {days: []}})};
  };
  const {generateWorkoutPlan} = await import('../js/services/workout.service.js');
  const [first, second] = await Promise.all([generateWorkoutPlan(), generateWorkoutPlan()]);
  assert.deepEqual(first, second);
  assert.equal(requests, 1);
});
