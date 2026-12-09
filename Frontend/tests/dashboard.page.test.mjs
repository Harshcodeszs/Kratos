import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

const source = await readFile(new URL('../js/pages/dashboard.js', import.meta.url), 'utf8');

async function renderDashboard(data) {
  const elements = new Map();
  const sidebar = [];
  const documentEvents = new Map();
  let avatarReads = 0;
  const $ = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      innerHTML: '', textContent: '', className: '',
      setAttribute() {}, addEventListener() {},
    });
    return elements.get(selector);
  };
  const deps = {
    '../core/utils.js': {$, esc: (value) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')},
    '../core/auth.js': {requireAuth: () => {}, getSession: () => ({name: 'Sam Lee'})},
    '../components/sidebar.js': {mountSidebar: (...args) => sidebar.push(args)},
    '../components/toast.js': {toast: () => {}},
    '../features/shorten-workout.js': {openShortenDialog: () => {}},
    '../services/dashboard.service.js': {getDashboard: async () => data},
    '../services/workout.service.js': {applyShortenedWorkout: async () => {}},
    '../services/plan.service.js': {downloadPlanPdf: async () => {}},
    '../services/profile.service.js': {getProfile: async () => { avatarReads++; return {details: {}}; }},
    '../core/avatar.js': {avatarHtml: () => 'SL'},
  };
  const context = createContext({
    document: {visibilityState: 'visible',
      addEventListener: (name, callback) => documentEvents.set(name, callback)},
    window: {addEventListener() {}},
    location: {reload() {}}, Math, Number, Intl,
  });
  const module = new SourceTextModule(source, {context});
  await module.link(async (specifier) => {
    const exports = deps[specifier];
    assert.ok(exports, `Unexpected import ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, {context});
  });
  await module.evaluate();
  return {html: (selector) => $(selector).innerHTML, sidebar,
    documentEvents, avatarReads: () => avatarReads};
}

function ready(overrides = {}) {
  return {
    state: 'ready', profile: {name: 'Sam Lee'}, greeting: 'Hello, Sam!',
    dateLabel: 'Tuesday, December 8', tagline: 'Keep going.',
    workoutPlan: {days: []}, next: null, scheduleUnavailable: false,
    weekProgress: {done: 1, total: 3, next: null},
    streak: {current: 1, best: 3}, targets: null,
    weekDays: [], weekRange: '7–13 Dec',
    habit: {text: 'Keep moving.', footer: 'Small steps.'}, shortcuts: [],
    ...overrides,
  };
}

test('saved assessment without plans offers both generation routes without locking navigation', async () => {
  const view = await renderDashboard(ready({
    state: 'setup', workoutPlan: null, weekProgress: null, streak: null,
  }));
  assert.match(view.html('#card-hero'), /Build your workout routine/);
  assert.match(view.html('#card-hero'), /workout-plan\.html/);
  assert.match(view.html('#card-targets'), /Generate nutrition targets/);
  assert.match(view.html('#card-targets'), /nutrition-plan\.html/);
  assert.match(view.html('#card-streak'), /Not started/);
  assert.equal(view.sidebar.at(-1)[1].lockPlan, undefined);
});

test('no upcoming workout keeps weekly progress and links to schedule', async () => {
  const view = await renderDashboard(ready());
  assert.match(view.html('#card-hero'), /No upcoming workout this week/);
  assert.match(view.html('#card-hero'), /workout-schedule\.html/);
  assert.match(view.html('#card-week'), /1\/3/);
  assert.doesNotMatch(view.html('#card-hero'), /Schedule unavailable/);
});

test('schedule outage keeps the plan link and never displays a zero streak', async () => {
  const view = await renderDashboard(ready({
    scheduleUnavailable: true, weekProgress: null, streak: null,
  }));
  assert.match(view.html('#card-hero'), /Schedule unavailable/);
  assert.match(view.html('#card-hero'), /workout-plan\.html/);
  assert.match(view.html('#card-streak'), /Streak unavailable/);
  assert.doesNotMatch(view.html('#card-streak'), />0</);
});

test('an uninitialized schedule offers setup without describing a network outage', async () => {
  const view = await renderDashboard(ready({
    scheduleNeedsSetup: true, weekProgress: null, streak: null,
  }));
  assert.match(view.html('#card-hero'), /Schedule not ready/);
  assert.match(view.html('#card-hero'), /workout-schedule\.html/);
  assert.doesNotMatch(view.html('#card-hero'), /Schedule unavailable/);
});

test('nutrition-only plan remains visible while workout generation is offered', async () => {
  const view = await renderDashboard(ready({
    state: 'setup', workoutPlan: null, weekProgress: null, streak: null,
    targets: {calories: 2200, goal: 'Maintenance', macros: []},
  }));
  assert.match(view.html('#card-targets'), /2,200/);
  assert.match(view.html('#card-hero'), /Build your workout routine/);
});

test('returning to dashboard renews a short-lived signed avatar URL', async () => {
  const view = await renderDashboard(ready());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(view.avatarReads(), 1);
  view.documentEvents.get('visibilitychange')();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(view.avatarReads(), 2);
});
