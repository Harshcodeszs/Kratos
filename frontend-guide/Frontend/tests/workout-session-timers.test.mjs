import {test} from 'node:test';
import assert from 'node:assert/strict';

let visit = 0;

async function sessionFixture() {
  const originalNow = Date.now;
  const originalSetInterval = globalThis.setInterval;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const originalClearInterval = globalThis.clearInterval;
  let now = 1_700_000_000_000;
  Date.now = () => now;
  const store = new Map([['kratos_auth', JSON.stringify({
    access_token: 'access', refresh_token: 'refresh', expires_at: 9_999_999_999,
    user: {id: 'timer-owner'},
  })]]);
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key),
  };
  globalThis.sessionStorage = {getItem: key => store.get(key) ?? null};
  globalThis.location = {pathname: '/pages/app/workout-session.html',
    search: '?day=timer-occurrence', href: '/pages/app/workout-session.html?day=timer-occurrence'};
  const requests = [];
  let completion = null;
  globalThis.fetch = async (url, options) => {
    requests.push([url, options]);
    if (url.endsWith('/complete')) {
      completion = {duration_minutes: JSON.parse(options.body).durationMinutes,
        completed_at: '2026-12-08T11:00:00Z', streak: {current: 1, best: 1}};
      return {ok: true, status: 200, json: async () => completion};
    }
    return {ok: true, status: 200, json: async () => ({
      revision: 2, occurrence: {scheduled_date: '2026-12-08', workout_duration: 30,
        status: completion ? 'completed' : 'planned'},
        routine: {title: 'Push', target_muscle_groups: ['chest']},
        exercises: [{exercise_id: 'press', name: 'Press', cue: 'Steady',
          equipment: 'Dumbbells', sets: 2, repetitions: '10', rest_seconds: 45}],
      ...(completion ? {completion} : {}),
    })};
  };
  const ws = {innerHTML: '', className: 'ws', setAttribute() {}, addEventListener(name, handler) {
    if (name === 'click') this.click = id => handler({target: {closest: () => ({id, textContent: '', disabled: false})}});
  }};
  const display = new Map();
  const element = key => {
    if (!display.has(key)) display.set(key, {
      textContent: '', setAttribute() {}, focus() {}, append() {}, replaceChildren() {},
    });
    return display.get(key);
  };
  globalThis.document = {
    querySelector: selector => {
      if (selector === '#ws') return ws;
      if (['#ws-arc', '#ws-go', '#ws-finish', '#ws-finish-main', '#ws-share'].includes(selector)
          && !ws.innerHTML.includes(`id="${selector.slice(1)}"`)) return null;
      return element(selector);
    },
    getElementById: id => element(id),
    createElement: () => ({setAttribute() {}, append() {}, className: ''}),
    createTextNode: text => text,
  };
  let tick;
  let pagehide;
  globalThis.setInterval = fn => { tick = fn; return 1; };
  globalThis.clearInterval = () => {};
  globalThis.setTimeout = () => 1;
  globalThis.clearTimeout = () => {};
  globalThis.window = {addEventListener: (name, fn) => { if (name === 'pagehide') pagehide = fn; }};
  const open = async () => {
    await import(`../js/pages/workout-session.js?timer-visit=${++visit}`);
    return {ws, tick: () => tick(), pagehide: () => pagehide(),
      clock: () => element('#ws-clock').textContent,
      rest: () => element('#ws-rest-time').textContent};
  };
  return {
    open, store, requests, advance: milliseconds => { now += milliseconds; },
    forceCompletion: value => { completion = value; },
    now: () => now,
    restore: () => {
      Date.now = originalNow;
      globalThis.setInterval = originalSetInterval;
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
      globalThis.clearInterval = originalClearInterval;
    },
  };
}

test('refresh resumes rest countdown; reopening after expiry keeps sets and submits only active elapsed time', async () => {
  const fixture = await sessionFixture();
  try {
    const first = await fixture.open();
    fixture.advance(125_000);
    first.ws.click('ws-go');
    assert.equal(fixture.store.get('kratos_workout_progress_real:timer-owner:timer-occurrence') !== undefined, true);
    assert.equal(JSON.parse(fixture.store.get('kratos_workout_progress_real:timer-owner:timer-occurrence')).state.restEndsAt,
      fixture.now() + 45_000);
    fixture.advance(4_000);
    first.pagehide();
    fixture.advance(20_000);
    const resumed = await fixture.open();
    assert.equal(resumed.rest(), '0:21');
    assert.equal(resumed.clock(), '02:09');
    assert.match(resumed.ws.innerHTML, /Rest, then set 2/);
    assert.match(resumed.ws.innerHTML, /Set 1<\/span>.*✓ Done/s);

    fixture.advance(46_000);
    const reopened = await fixture.open();
    assert.doesNotMatch(reopened.ws.innerHTML, /Rest, then set 2/);
    assert.match(reopened.ws.innerHTML, /Finished set 2/);
    assert.equal(reopened.clock(), '02:09', 'closed time must not double-count toward workout duration');
    assert.equal(JSON.parse(fixture.store.get('kratos_workout_progress_real:timer-owner:timer-occurrence')).state.restEndsAt, null);
    fixture.advance(171_000);
    reopened.tick();
    assert.equal(reopened.clock(), '05:00');
    reopened.ws.click('ws-go');
    assert.match(reopened.ws.innerHTML, /Every exercise is finished/);
    reopened.ws.click('ws-finish-main');
    await new Promise(setImmediate);
    assert.deepEqual(JSON.parse(fixture.requests.at(-1)[1].body),
      {revision: 2, durationMinutes: 5});
    assert.equal(fixture.store.has('kratos_workout_progress_real:timer-owner:timer-occurrence'), false);
  } finally {
    fixture.restore();
  }
});

test('rest expiry while open advances to the next set without losing completed sets', async () => {
  const fixture = await sessionFixture();
  try {
    const page = await fixture.open();
    page.ws.click('ws-go');
    fixture.advance(45_000);
    page.tick();
    assert.doesNotMatch(page.ws.innerHTML, /Rest, then set 2/);
    assert.match(page.ws.innerHTML, /Finished set 2/);
    const saved = JSON.parse(fixture.store.get('kratos_workout_progress_real:timer-owner:timer-occurrence')).state;
    assert.equal(saved.exercises[0].setsDone, 1);
    assert.equal(saved.restEndsAt, null);
  } finally {
    fixture.restore();
  }
});

test('refresh after successful completion restores the existing summary without another POST or progress save', async () => {
  const fixture = await sessionFixture();
  try {
    const page = await fixture.open();
    page.ws.click('ws-go');
    page.ws.click('ws-finish');
    await new Promise(setImmediate);
    assert.match(page.ws.innerHTML, /Workout complete/);
    const refreshed = await fixture.open();
    assert.match(refreshed.ws.innerHTML, /Workout complete/);
    assert.match(refreshed.ws.innerHTML, /<dt>Exercises<\/dt><dd>0 of 1<\/dd>/);
    assert.equal(fixture.requests.filter(([url]) => url.endsWith('/complete')).length, 1);
    refreshed.pagehide();
    assert.equal(fixture.store.has('kratos_workout_progress_real:timer-owner:timer-occurrence'), false);
  } finally {
    fixture.restore();
  }
});

test('completed session without device counts still shows recorded completion without inventing numbers', async () => {
  const fixture = await sessionFixture();
  try {
    fixture.forceCompletion({duration_minutes: null, completed_at: '2026-12-08T11:00:00Z',
      streak: {current: 1, best: 1}});
    const page = await fixture.open();
    assert.match(page.ws.innerHTML, /Workout complete/);
    assert.doesNotMatch(page.ws.innerHTML, /<dt>Exercises<\/dt>/);
    assert.doesNotMatch(page.ws.innerHTML, /<dt>Time<\/dt>/);
    assert.equal(fixture.requests.filter(([url]) => url.endsWith('/complete')).length, 0);
  } finally {
    fixture.restore();
  }
});
