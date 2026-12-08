import {test} from 'node:test';
import assert from 'node:assert/strict';

test('real session saves only this user and occurrence progress, and clears it on completion', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
    user: {id: 'owner-a'},
  })]]);
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  globalThis.sessionStorage = {getItem: (key) => store.get(key) ?? null,
    removeItem: (key) => store.delete(key)};
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push([url, options]);
    return {ok: true, status: 200, json: async () => url.endsWith('/complete')
      ? {duration_minutes: 5, streak: {current: 1, best: 1}, created: true}
      : {revision: 2, occurrence: {scheduled_date: '2026-12-08', workout_duration: 30, status: 'planned'},
        routine: {title: 'Push', target_muscle_groups: ['chest']},
        exercises: [{schedule_id: 'dated', exercise_id: 'press', name: 'Press',
          cue: 'Stay steady', equipment: 'Dumbbells', sets: 2,
          repetitions: '10', rest_seconds: 45}]},
    };
  };
  const service = await import('../js/services/session.service.js');
  const current = await service.getWorkoutSession({dayId: 'dated'});
  assert.equal(current.day.id, 'dated');
  assert.equal(current.day.exercises[0].sets, 2);
  assert.equal(current.saved, null);
  await service.saveProgress({dayId: 'dated', state: {elapsed: 120,
    exercises: [{...current.day.exercises[0], setsDone: 1, status: 'todo'}]}});
  assert.equal(requests.length, 1, 'set progress must not reach the backend');
  assert.equal((await service.getWorkoutSession({dayId: 'dated'})).saved.exercises[0].setsDone, 1);
  store.set('kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
    user: {id: 'owner-b'},
  }));
  assert.equal((await service.getWorkoutSession({dayId: 'dated'})).saved, null);
  store.set('kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
    user: {id: 'owner-a'},
  }));
  assert.equal((await service.getWorkoutSession({dayId: 'other-date'})).saved, null);
  const result = await service.completeWorkout({dayId: 'dated', seconds: 300, done: 1, total: 1});
  assert.equal(result.streak, 1);
  assert.deepEqual(JSON.parse(requests.at(-1)[1].body), {revision: 2, durationMinutes: 5});
  assert.equal((await service.getWorkoutSession({dayId: 'dated'})).saved, null);
});

test('local progress survives a failed completion and discards an obsolete snapshot', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
    user: {id: 'owner-c'},
  })]]);
  globalThis.localStorage = {getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key)};
  globalThis.sessionStorage = {getItem: (key) => store.get(key) ?? null,
    removeItem: (key) => store.delete(key)};
  let exerciseId = 'first';
  globalThis.fetch = async (url) => url.endsWith('/complete')
    ? {ok: false, status: 409, json: async () => ({detail: 'Schedule changed'})}
    : {ok: true, status: 200, json: async () => ({
      revision: 1, occurrence: {scheduled_date: '2026-12-08', workout_duration: 30},
      routine: {title: 'Push', target_muscle_groups: ['chest']},
      exercises: [{exercise_id: exerciseId, name: 'Press', sets: 2, repetitions: '10', rest_seconds: 45}],
    })};
  const service = await import('../js/services/session.service.js');
  const current = await service.getWorkoutSession({dayId: 'dated-fail'});
  await service.saveProgress({dayId: 'dated-fail', state: {elapsed: 23,
    exercises: [{...current.day.exercises[0], setsDone: 1, status: 'todo'}]}});
  await assert.rejects(() => service.completeWorkout({
    dayId: 'dated-fail', seconds: 120, done: 0, total: 1,
  }));
  assert.equal((await service.getWorkoutSession({dayId: 'dated-fail'})).saved.exercises[0].setsDone, 1);
  exerciseId = 'replacement';
  assert.equal((await service.getWorkoutSession({dayId: 'dated-fail'})).saved, null);
});

test('real session keeps a rest deadline with completed sets in occurrence-scoped device progress', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
    user: {id: 'owner-rest'},
  })]]);
  globalThis.localStorage = {getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key)};
  globalThis.sessionStorage = {getItem: key => store.get(key) ?? null,
    removeItem: key => store.delete(key)};
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return {ok: true, status: 200, json: async () => ({
      revision: 2, occurrence: {scheduled_date: '2026-12-08', workout_duration: 30},
      routine: {title: 'Push', target_muscle_groups: ['chest']},
      exercises: [{exercise_id: 'press', name: 'Press', sets: 3,
        repetitions: '10', rest_seconds: 45}],
    })};
  };
  const service = await import('../js/services/session.service.js');
  const current = await service.getWorkoutSession({dayId: 'rest-day'});
  const restEndsAt = Date.now() + 45_000;
  await service.saveProgress({dayId: 'rest-day', state: {elapsed: 42,
    restEndsAt, exercises: [{...current.day.exercises[0], setsDone: 1, status: 'todo'}]}});
  const saved = (await service.getWorkoutSession({dayId: 'rest-day'})).saved;
  assert.equal(saved.restEndsAt, restEndsAt);
  assert.equal(saved.elapsed, 42);
  assert.equal(saved.exercises[0].setsDone, 1);
  assert.equal((await service.getWorkoutSession({dayId: 'other-rest-day'})).saved, null);
  assert.equal(requests, 3, 'saving a timer must not contact the backend');
});

test('confirmed completion restores recorded duration and only matching local exercise counts without posting again', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
    user: {id: 'summary-owner'},
  })]]);
  globalThis.localStorage = {getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key)};
  globalThis.sessionStorage = {getItem: key => store.get(key) ?? null,
    removeItem: key => store.delete(key)};
  const requests = [];
  let completed = false;
  globalThis.fetch = async (url, options) => {
    requests.push([url, options]);
    if (url.endsWith('/complete')) {
      completed = true;
      return {ok: true, status: 200, json: async () => ({
        duration_minutes: 5, completed_at: '2026-12-08T11:00:00Z',
        streak: {current: 1}, created: true,
      })};
    }
    return {ok: true, status: 200, json: async () => ({
      revision: 2, occurrence: {scheduled_date: '2026-12-08',
        workout_duration: 30, status: completed ? 'completed' : 'planned'},
      routine: {title: 'Push', target_muscle_groups: ['chest']},
      exercises: [{exercise_id: 'press', name: 'Press', sets: 2, repetitions: '10', rest_seconds: 45}],
      ...(completed ? {completion: {duration_minutes: 5, completed_at: '2026-12-08T11:00:00Z',
        streak: {current: 1, best: 1}}} : {}),
    })};
  };
  const service = await import('../js/services/session.service.js');
  await service.getWorkoutSession({dayId: 'completed-day'});
  await service.completeWorkout({dayId: 'completed-day', seconds: 300, done: 1, total: 1});
  const saved = await service.getWorkoutSession({dayId: 'completed-day'});
  assert.deepEqual(saved.completed, {minutes: 5, done: 1, total: 1, streak: 1, next: null});
  assert.equal(saved.saved, null);
  assert.equal(requests.filter(([url]) => url.endsWith('/complete')).length, 1);
  store.delete('kratos_workout_summary_real:summary-owner:completed-day');
  assert.deepEqual((await service.getWorkoutSession({dayId: 'completed-day'})).completed,
    {minutes: 5, done: null, total: null, streak: 1, next: null});
  assert.equal(requests.filter(([url]) => url.endsWith('/complete')).length, 1);
});
