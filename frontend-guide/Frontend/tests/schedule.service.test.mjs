import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('real schedule and plan link dated today to the existing session', async () => {
  const schedule = await readFile(new URL('../js/pages/workout-schedule.js', import.meta.url), 'utf8');
  const plan = await readFile(new URL('../js/pages/workout-plan.js', import.meta.url), 'utf8');
  assert.match(schedule, /workout-session\.html\?day=/);
  assert.match(schedule, /completeScheduledWorkout/);
  assert.match(schedule, /schedule\.streak\.current/);
  assert.match(plan, /workout-session\.html\?day=/);
  const session = await readFile(new URL('../js/pages/workout-session.js', import.meta.url), 'utf8');
  assert.match(session, /exerciseId: e\.exerciseId/);
  assert.match(session, /USE_MOCK && canShorten/);
  assert.match(session, /USE_MOCK \? '<button class="btn btn--primary ws-big" type="button" id="ws-share"/);
});

test('quick completion sends dated ID and revision, then reads server streak', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
  })]]);
  globalThis.localStorage = {getItem: (key) => store.get(key) ?? null, removeItem: (key) => store.delete(key)};
  globalThis.sessionStorage = {getItem: (key) => store.get(key) ?? null, removeItem: (key) => store.delete(key)};
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push([url, options]);
    return {ok: true, status: 200, json: async () => url.endsWith('/complete')
      ? {created: true}
      : {today: '2026-12-08', revision: 4, routine: [], missedCandidates: [],
        availability: {days: ['tue'], sessionMinutes: 45}, streak: {current: 2, best: 3},
        occurrences: [{schedule_id: 'today-id', scheduled_date: '2026-12-08',
          routine_day_id: null, status: 'completed', workout_duration: 45}]},
    };
  };
  const service = await import('../js/services/schedule.service.js');
  const result = await service.completeScheduledWorkout({scheduleId: 'today-id', revision: 3});
  assert.deepEqual(JSON.parse(requests[0][1].body), {revision: 3, durationMinutes: null});
  assert.equal(result.schedule.streak.current, 2);
});

test('quick completion distinguishes saved result from a failed schedule refresh', async () => {
  const session = JSON.stringify({access_token: 'valid', refresh_token: 'refresh',
    expires_at: Date.now() / 1000 + 3600});
  globalThis.localStorage = {getItem: () => session, removeItem: () => {}};
  globalThis.sessionStorage = {getItem: () => session, removeItem: () => {}};
  globalThis.fetch = async (url) => url.endsWith('/complete')
    ? {ok: true, status: 200, json: async () => ({created: true, streak: {current: 1, best: 1}})}
    : {ok: false, status: 503, json: async () => ({detail: 'Unavailable'})};
  const service = await import('../js/services/schedule.service.js');
  const result = await service.completeScheduledWorkout({scheduleId: 'dated', revision: 1});
  assert.equal(result.saved, true);
  assert.equal(result.schedule, null);
});

test('real schedule maps saved routine only and confirms with preview revision', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
  })]]);
  globalThis.localStorage = {getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k)};
  globalThis.sessionStorage = {getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k)};
  const requests = [];
  globalThis.fetch = async (url, opts) => {
    requests.push([url, opts]);
    const data = url.endsWith('/schedule/preview') ? {
      revision: 3, fallback: true, changedDates: ['2026-12-07'],
      days: [{scheduled_date: '2026-12-07', routine_day_id: 'push'}],
    } : url.endsWith('/schedule/availability') ? {revision: 4, changed: true} : {
      today: '2026-12-03', revision: requests.length === 1 ? 3 : 4,
      availability: {days: ['mon', 'wed', 'fri'], sessionMinutes: 45},
      routine: [{routine_day_id: 'push', title: 'Push Day', day_order: 1}],
      occurrences: [{schedule_id: 'one', scheduled_date: '2026-12-03',
        routine_day_id: 'push', status: 'planned', workout_duration: 60}],
    };
    return {ok: true, status: 200, json: async () => data};
  };
  const {getSchedule, previewWeek, updateAvailability} = await import('../js/services/schedule.service.js');
  const schedule = await getSchedule();
  assert.equal(schedule.days.find((d) => d.today).title, 'Push Day');
  assert.equal(schedule.days.find((d) => d.today).minutes, 60);
  const preview = await previewWeek({days: ['mon', 'tue', 'wed'], sessionMinutes: 30});
  assert.equal(preview.fallback, true);
  assert.equal(preview.revision, 3);
  const result = await updateAvailability({days: ['mon', 'tue', 'wed'], sessionMinutes: 30, revision: 3});
  assert.equal(result.schedule.revision, 4);
  assert.equal(JSON.parse(requests[2][1].body).revision, 3);
});

test('real shortening targets one occurrence and refreshes after confirmation and restore', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
  })]]);
  globalThis.localStorage = {getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k)};
  globalThis.sessionStorage = {getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k)};
  const requests = [];
  let shortened = false;
  globalThis.fetch = async (url, opts) => {
    requests.push([url, opts]);
    let data;
    if (url.endsWith('/shorten-preview')) data = {
      outcome: 'ready', revision: 1, estimatedMinutes: 28, originalEstimatedMinutes: 42,
      proposed: [], skipped: [],
    };
    else if (url.endsWith('/restore-preview')) data = {outcome: 'ready', revision: 2, proposed: []};
    else if (url.endsWith('/shortened') && opts.method === 'PUT') {
      shortened = true; data = {revision: 2};
    } else if (url.endsWith('/restore')) {
      shortened = false; data = {revision: 3};
    } else data = {
      today: '2026-12-03', revision: shortened ? 2 : 1,
      availability: {days: ['fri'], sessionMinutes: 75},
      routine: [{routine_day_id: 'push', title: 'Push Day', day_order: 1}],
      occurrences: [{schedule_id: shortened ? 'short' : 'original',
        scheduled_date: '2026-12-04', routine_day_id: 'push', status: 'planned',
        workout_duration: shortened ? 28 : 75,
        shortened_from_id: shortened ? 'original' : null}],
    };
    return {ok: true, status: 200, json: async () => data};
  };
  const service = await import('../js/services/schedule.service.js');
  let schedule = await service.getSchedule();
  assert.equal(schedule.nextUp.scheduleId, 'original');
  assert.equal(schedule.nextUp.shortened, false);
  const preview = await service.previewShortening({scheduleId: 'original', minutes: 30});
  assert.equal(preview.estimatedMinutes, 28);
  schedule = (await service.confirmShortening({scheduleId: 'original', minutes: 30, revision: 1})).schedule;
  assert.equal(schedule.nextUp.scheduleId, 'short');
  assert.equal(schedule.nextUp.shortened, true);
  assert.deepEqual(JSON.parse(requests[2][1].body), {minutes: 30, revision: 1});
  assert.equal((await service.previewRestore({scheduleId: 'short'})).revision, 2);
  schedule = (await service.confirmRestore({scheduleId: 'short', revision: 2})).schedule;
  assert.equal(schedule.nextUp.shortened, false);
  assert.equal(JSON.parse(requests[5][1].body).revision, 2);
});

test('rescheduling exposes today and missed choices and confirms an outside-availability date', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
  })]]);
  globalThis.localStorage = {getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k)};
  globalThis.sessionStorage = {getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k)};
  const requests = [];
  globalThis.fetch = async (url, opts) => {
    requests.push([url, opts]);
    if (url.endsWith('/reschedule-preview')) return {ok: true, status: 200, json: async () => ({
      kind: 'move', revision: 3, sourceDate: '2026-12-03', targetDate: '2026-12-05',
      outsideAvailability: true, title: 'Push Day', minutes: 30, shortened: true,
    })};
    if (url.endsWith('/reschedule')) return {ok: true, status: 200, json: async () => ({
      schedule_id: 'moved', revision: 4,
    })};
    return {ok: true, status: 200, json: async () => ({
      today: '2026-12-03', revision: requests.length > 2 ? 4 : 3,
      availability: {days: ['thu'], sessionMinutes: 75},
      routine: [{routine_day_id: 'push', title: 'Push Day', day_order: 1}],
      missedCandidates: [{schedule_id: 'missed', scheduled_date: '2026-12-02',
        routine_day_id: 'push', status: 'missed', workout_duration: 75}],
      occurrences: [
        {schedule_id: 'today', scheduled_date: '2026-12-03', routine_day_id: 'push',
          status: 'planned', workout_duration: 30, shortened_from_id: 'original'},
        {schedule_id: 'rest', scheduled_date: '2026-12-05', routine_day_id: null,
          status: 'planned', workout_duration: null},
        {schedule_id: 'next', scheduled_date: '2026-12-10', routine_day_id: 'push',
          status: 'planned', workout_duration: 75},
        {schedule_id: 'next-rest', scheduled_date: '2026-12-11', routine_day_id: null,
          status: 'planned', workout_duration: null},
      ],
    })};
  };
  const service = await import('../js/services/schedule.service.js');
  const schedule = await service.getSchedule();
  const sources = service.reschedulingSources(schedule);
  assert.deepEqual(sources.map((row) => row.schedule_id), ['missed', 'today', 'next']);
  assert.deepEqual(service.reschedulingTargets(schedule, sources[1]).map((row) => row.schedule_id), ['rest']);
  assert.deepEqual(service.reschedulingTargets(schedule, sources[2]).map((row) => row.schedule_id), ['next-rest']);
  const preview = await service.previewRescheduling({scheduleId: 'today', targetDate: '2026-12-05'});
  assert.equal(preview.outsideAvailability, true);
  assert.match(service.reschedulingNotice(preview), /outside your saved training days/i);
  assert.equal(service.reschedulingNotice({...preview, outsideAvailability: false}), '');
  const updated = await service.confirmRescheduling({scheduleId: 'today', targetDate: '2026-12-05',
    revision: preview.revision, acknowledgeOutsideAvailability: true});
  assert.equal(updated.schedule.revision, 4);
  assert.deepEqual(JSON.parse(requests[2][1].body), {
    targetDate: '2026-12-05', revision: 3, acknowledgeOutsideAvailability: true,
  });
});

test('shortened variants are keyed by occurrence, date, and routine day', async () => {
  const {shortenedVariants} = await import('../js/services/schedule.service.js');
  const schedule = {occurrences: [
    {schedule_id: 'old', routine_day_id: 'push', scheduled_date: '2026-12-09',
      status: 'cancelled', shortened_from_id: 'source'},
    {schedule_id: 'wed', routine_day_id: 'push', scheduled_date: '2026-12-09',
      status: 'planned', shortened_from_id: 'source'},
    {schedule_id: 'next-wed', routine_day_id: 'push', scheduled_date: '2026-12-16',
      status: 'planned', shortened_from_id: 'source-2'},
    {schedule_id: 'leg', routine_day_id: 'legs', scheduled_date: '2026-12-10',
      status: 'planned', shortened_from_id: 'leg-source'},
    {schedule_id: 'plain', routine_day_id: 'push', scheduled_date: '2026-12-23',
      status: 'planned', shortened_from_id: null},
  ]};
  assert.deepEqual(shortenedVariants(schedule, 'push'), [
    {scheduleId: 'wed', date: '2026-12-09'},
    {scheduleId: 'next-wed', date: '2026-12-16'},
  ]);
  assert.deepEqual(shortenedVariants(null, 'push'), []);
  const restored = {occurrences: schedule.occurrences.map((row) =>
    row.schedule_id === 'wed' ? {...row, status: 'cancelled'} : row)};
  assert.deepEqual(shortenedVariants(restored, 'push'),
    [{scheduleId: 'next-wed', date: '2026-12-16'}]);
  assert.deepEqual(shortenedVariants({occurrences: restored.occurrences.map((row) =>
    row.schedule_id === 'next-wed' ? {...row, status: 'cancelled'} : row)}, 'push'), []);
});

test('schedule links target a dated workout, not a recurring routine', async () => {
  const {workoutPlanOccurrenceLink} = await import('../js/services/schedule.service.js');
  assert.equal(workoutPlanOccurrenceLink('moved/1'),
    'workout-plan.html?occurrence=moved%2F1');
});

test('original workout remains available when the schedule read fails without writing or regenerating', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
  })]]);
  globalThis.localStorage = {getItem: (key) => store.get(key) ?? null,
    removeItem: (key) => store.delete(key)};
  globalThis.sessionStorage = {getItem: (key) => store.get(key) ?? null,
    removeItem: (key) => store.delete(key)};
  const requests = [];
  globalThis.fetch = async (url, opts) => {
    requests.push([url, opts]);
    if (url.endsWith('/workout-plan')) return {ok: true, status: 200, json: async () => ({
      plan: {days: [{id: 'original', title: 'Original', exercises: []}]},
    })};
    if (url.endsWith('/schedule')) return {ok: false, status: 503,
      json: async () => ({detail: 'Schedule unavailable'})};
    throw Error(`Unexpected request ${url}`);
  };
  const {getWorkoutPlanWithSchedule} = await import('../js/services/workout.service.js');
  const result = await getWorkoutPlanWithSchedule();
  assert.equal(result.plan.days[0].title, 'Original');
  assert.equal(result.schedule, null);
  assert.equal(result.scheduleUnavailable, true);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(([, opts]) => !opts?.method || opts.method === 'GET'));
});

test('missing schedule horizon initializes once then reads once more', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
  })]]);
  globalThis.localStorage = {getItem: (key) => store.get(key) ?? null,
    removeItem: (key) => store.delete(key)};
  globalThis.sessionStorage = {getItem: (key) => store.get(key) ?? null,
    removeItem: (key) => store.delete(key)};
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push([url.split('/api')[1], opts.method ?? 'GET']);
    if (calls.length === 1) return {ok: false, status: 409, json: async () => ({
      detail: {code: 'SCHEDULE_HORIZON_INCOMPLETE', message: 'Schedule has missing dates'},
    })};
    if (calls.length === 2) return {ok: true, status: 200, json: async () => ({ok: true})};
    return {ok: true, status: 200, json: async () => ({
      today: '2026-12-14', revision: 2, routine: [], occurrences: [],
    })};
  };
  const {getSchedule} = await import('../js/services/schedule.service.js');
  assert.equal((await getSchedule()).today, '2026-12-14');
  assert.deepEqual(calls, [
    ['/schedule', 'GET'], ['/schedule/initialize', 'POST'], ['/schedule', 'GET'],
  ]);
});

test('missing schedule preferences initialize once and retry GET only once', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
  })]]);
  globalThis.localStorage = {getItem: (key) => store.get(key) ?? null,
    removeItem: (key) => store.delete(key)};
  globalThis.sessionStorage = {getItem: (key) => store.get(key) ?? null,
    removeItem: (key) => store.delete(key)};
  const {getSchedule} = await import('../js/services/schedule.service.js');
  for (const succeeds of [true, false]) {
    const calls = [];
    globalThis.fetch = async (url, opts) => {
      calls.push([url.split('/api')[1], opts.method ?? 'GET']);
      if (url.endsWith('/initialize')) {
        return {ok: true, status: 200, json: async () => ({ok: true})};
      }
      if (calls.length === 1 || !succeeds) {
        return {ok: false, status: 409, json: async () => ({
          detail: {code: 'SCHEDULE_NOT_INITIALIZED', message: 'Initialize your schedule first'},
        })};
      }
      return {ok: true, status: 200, json: async () => ({
        today: '2026-12-14', revision: 1, routine: [], occurrences: [],
      })};
    };
    if (succeeds) assert.equal((await getSchedule()).today, '2026-12-14');
    else await assert.rejects(() => getSchedule(), (error) =>
      error.status === 409 && error.code === 'SCHEDULE_NOT_INITIALIZED');
    assert.deepEqual(calls, [
      ['/schedule', 'GET'], ['/schedule/initialize', 'POST'], ['/schedule', 'GET'],
    ]);
  }
});

test('unrelated 409 cannot initialize and a second missing-horizon 409 cannot loop', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
  })]]);
  globalThis.localStorage = {getItem: (key) => store.get(key) ?? null,
    removeItem: (key) => store.delete(key)};
  globalThis.sessionStorage = {getItem: (key) => store.get(key) ?? null,
    removeItem: (key) => store.delete(key)};
  const {getSchedule} = await import('../js/services/schedule.service.js');
  for (const detail of ['Schedule has missing or duplicate dates; review required',
    {code: 'SCHEDULE_HORIZON_INCOMPLETE', message: 'Schedule has missing dates'}]) {
    const calls = [];
    globalThis.fetch = async (url, opts) => {
      calls.push([url.split('/api')[1], opts.method ?? 'GET']);
      return url.endsWith('/initialize')
        ? {ok: true, status: 200, json: async () => ({ok: true})}
        : {ok: false, status: 409, json: async () => ({detail})};
    };
    await assert.rejects(() => getSchedule(), (error) => error.status === 409);
    assert.deepEqual(calls, typeof detail === 'string'
      ? [['/schedule', 'GET']]
      : [['/schedule', 'GET'], ['/schedule/initialize', 'POST'], ['/schedule', 'GET']]);
  }
});

test('failed initialization never retries GET or alters the schedule in the browser', async () => {
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now() / 1000 + 3600,
  })]]);
  globalThis.localStorage = {getItem: (key) => store.get(key) ?? null,
    removeItem: (key) => store.delete(key)};
  globalThis.sessionStorage = {getItem: (key) => store.get(key) ?? null,
    removeItem: (key) => store.delete(key)};
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push([url.split('/api')[1], opts.method ?? 'GET']);
    return {ok: false, status: 409, json: async () => ({
      detail: url.endsWith('/initialize') ? 'Partial scheduling week requires review'
        : {code: 'SCHEDULE_HORIZON_INCOMPLETE', message: 'Schedule has missing dates'},
    })};
  };
  const {getSchedule} = await import('../js/services/schedule.service.js');
  await assert.rejects(() => getSchedule(), (error) => error.status === 409);
  assert.deepEqual(calls, [['/schedule', 'GET'], ['/schedule/initialize', 'POST']]);
});
