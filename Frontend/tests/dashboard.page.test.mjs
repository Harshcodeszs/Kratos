import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';
import {esc} from '../js/core/utils.js';

const source = await readFile(new URL('../js/pages/dashboard.js', import.meta.url), 'utf8');
const loadingSource = await readFile(new URL('../js/components/loading.js', import.meta.url), 'utf8');
const pageHtml = await readFile(new URL('../pages/app/dashboard.html', import.meta.url), 'utf8');
const activeMarkup = pageHtml.match(/<template id="dash-active-template">([\s\S]*?)<\/template>/)?.[1];
assert.ok(activeMarkup, 'The active layout must come from the actual dashboard template');

async function renderDashboard(data) {
  const elements = new Map();
  const sidebar = [];
  const documentEvents = new Map();
  let avatarReads = 0;
  const children = new Set();
  function element(selector) {
    let html = '';
    const attributes = new Map(), classes = new Set();
    return {
      textContent: '', className: '',
      classList: {add: name => classes.add(name), remove: name => classes.delete(name)},
      setAttribute: (key, value) => attributes.set(key, value),
      getAttribute: key => attributes.get(key), addEventListener() {}, focus() {},
      get innerHTML() { return html; },
      set innerHTML(value) {
        html = value;
        if (selector !== '#dash') return;
        for (const child of children) elements.delete(child);
        children.clear();
        for (const [, id] of value.matchAll(/\bid="([^"]+)"/g)) {
          const key = `#${id}`;
          elements.set(key, element(key));
          children.add(key);
        }
      },
      replaceChildren(fragment) { this.innerHTML = fragment.html; },
    };
  }
  for (const selector of ['#dash', '#dash-status', '#greeting', '#subtitle', '#avatar', '.dash-header']) {
    elements.set(selector, element(selector));
  }
  elements.set('#dash-active-template', {content: {cloneNode(deep) {
    assert.equal(deep, true);
    return {html: activeMarkup};
  }}});
  // Missing card nodes stay absent until production mounts the actual active template.
  const $ = selector => elements.get(selector) ?? null;
  const deps = {
    '../core/utils.js': {$, esc},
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
    if (specifier === '../components/loading.js') return new SourceTextModule(loadingSource, {context});
    const exports = deps[specifier];
    assert.ok(exports, `Unexpected import ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, {context});
  });
  await module.evaluate();
  return {html: selector => {
    assert.ok($(selector), `Expected rendered element ${selector}`);
    return $(selector).innerHTML;
  }, exists: selector => Boolean($(selector)), sidebar,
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

function setup(overrides = {}) {
  return ready({
    state: 'setup', workoutPlan: null, nutrition: null, weekProgress: null, streak: null,
    setup: {assessment: 'active', nutrition: 'missing', workout: 'missing', schedule: 'locked',
      count: 1, partial: false, stale: false, pending: false,
      next: {title: 'Generate your nutrition targets', text: 'Get your saved-assessment targets.',
        label: 'Generate targets', href: 'nutrition-plan.html'}},
    ...overrides,
  });
}

test('saved assessment without plans offers both generation routes without locking navigation', async () => {
  const view = await renderDashboard(setup());
  assert.match(view.html('#dash'), /Generate workout routine/);
  assert.match(view.html('#dash'), /href="workout-plan\.html"/);
  assert.match(view.html('#dash'), /Generate nutrition targets/);
  assert.match(view.html('#dash'), /href="nutrition-plan\.html"/);
  assert.match(view.html('#dash'), /1 of 4 verified/);
  assert.match(view.html('#dash'), /Locked/);
  assert.equal(view.exists('#card-streak'), false, 'Setup must not mount empty statistic cards');
  assert.equal(view.exists('#card-week'), false);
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
  const view = await renderDashboard(setup({
    scheduleNeedsSetup: true, weekProgress: null, streak: null,
    setup: {...setup().setup, nutrition: 'active', workout: 'active', schedule: 'ready', count: 3,
      next: {title: 'Open your workout schedule', text: 'Both plans are active and verified.',
        label: 'Open schedule', href: 'workout-schedule.html'}},
  }));
  assert.match(view.html('#dash'), /Open your workout schedule/);
  assert.match(view.html('#dash'), /href="workout-schedule\.html"/);
  assert.match(view.html('#dash'), /3 of 4 verified/);
  assert.doesNotMatch(view.html('#dash'), /Schedule unavailable|Check your connection/);
});

test('nutrition-only plan remains visible while workout generation is offered', async () => {
  const view = await renderDashboard(setup({
    nutrition: {calories: 2200, macros: [
      {label: 'Protein', grams: 120}, {label: 'Carbohydrates', grams: 280}, {label: 'Fats', grams: 60},
    ]},
    setup: {...setup().setup, nutrition: 'draft', pending: true,
      next: {title: 'Generate your workout routine', text: 'Complete your saved nutrition draft with a workout.',
        label: 'Generate routine', href: 'workout-plan.html'}},
  }));
  assert.match(view.html('#dash'), /2,200/);
  assert.match(view.html('#dash'), /120 g/);
  assert.match(view.html('#dash'), /Saved draft/);
  assert.match(view.html('#dash'), /Generate your workout routine/);
  assert.match(view.html('#dash'), /href="workout-plan\.html"/);
  assert.match(view.html('#dash'), /Paired activation pending/);
  assert.match(view.html('#dash'), /1 of 4 verified/, 'A draft must not count as active');
});

test('returning to dashboard renews a short-lived signed avatar URL', async () => {
  const view = await renderDashboard(ready());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(view.avatarReads(), 1);
  view.documentEvents.get('visibilitychange')();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(view.avatarReads(), 2);
});
