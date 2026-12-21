import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext, SourceTextModule, SyntheticModule} from 'node:vm';
import {MOCK} from '../js/mock/mock-data.js';
import {esc} from '../js/core/utils.js';

const source = await readFile(new URL('../js/services/nutrition.service.js', import.meta.url), 'utf8');
const savedPlan = {
  bmr: 1600, tdee: 2400, daily_calories: 2160,
  protein: 120, carbohydrates: 285, fat: 60, explanation: 'Saved guidance.',
};

async function loadPlan({goal = 'cutting', calories = 2160, tdee = 2400, mock = false, status = 'active'} = {}) {
  const calls = [];
  const deps = {
    '../core/config.js': {USE_MOCK: mock},
    '../mock/mock-data.js': {MOCK},
    '../core/api.js': {api: async (path, options) => {
      calls.push([path, options]);
      const label = goal === 'lean-bulk' ? 'Lean bulking' : goal;
      return {status, goal: {key: goal, label}, plan: {...savedPlan, tdee, daily_calories: calories}};
    }},
  };
  const context = createContext({structuredClone});
  const module = new SourceTextModule(source, {context});
  await module.link(specifier => {
    const entries = Object.entries(deps[specifier]);
    return new SyntheticModule(entries.map(([name]) => name), function () {
      for (const [name, value] of entries) this.setExport(name, value);
    }, {context});
  });
  await module.evaluate();
  return {...await module.namespace.getNutritionPlan(), calls};
}

for (const [goal, calories, balance, difference, explanation] of [
  ['cutting', 2160, 'Deficit', -240, /support gradual weight loss/],
  ['lean-bulk', 2520, 'Surplus', 120, /support muscle gain/],
  ['maintenance', 2400, 'Maintenance', 0, /maintaining your weight/],
  ['conditioning', 2400, 'Maintenance', 0, /fuel conditioning sessions/],
  ['conditioning', 2400.01, 'Surplus', 0.01, /saved target is a surplus/],
  ['lean-bulk', 2260, 'Deficit', -140, /saved target is a deficit/],
]) {
  test(`${goal} with a ${difference} kcal difference displays ${balance}`, async () => {
    const {plan, calls} = await loadPlan({goal, calories});
    assert.deepEqual(calls, [['/nutrition-plan', undefined]]);
    assert.equal(plan.calories, calories);
    assert.equal(plan.tdee, 2400);
    assert.equal(plan.targetGuide?.balance, balance);
    assert.equal(plan.targetGuide.difference, difference);
    assert.match(plan.targetGuide.goalExplanation, explanation);
    assert.equal(plan.guidance.body, 'Saved guidance.');
    assert.equal(plan.disclaimer, 'Estimates only. Consult a qualified professional for medical or dietary needs.');
  });
}

test('mock nutrition uses the same comparison while keeping its meals', async () => {
  const {plan, calls} = await loadPlan({mock: true});
  assert.deepEqual(calls, []);
  assert.equal(plan?.targetGuide?.difference, 199);
  assert.match(plan.targetGuide.goalExplanation, /support muscle gain/);
  assert.equal(plan.meals.length, 4);
});

test('reading draft values does not mark the plan active', async () => {
  const {status} = await loadPlan({status: 'draft'});
  assert.equal(status, 'draft');
});

async function renderPage(getNutritionPlan, {savedPair} = {}) {
  const source = await readFile(new URL('../js/pages/nutrition-plan.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../pages/app/nutrition-plan.html', import.meta.url), 'utf8');
  const elements = new Map();
  const children = new Set(), events = new Map();
  let pairReads = 0;
  function element(selector) {
    let content = '';
    const attributes = new Map();
    return {
      addEventListener() {}, focus() {},
      setAttribute: (key, value) => attributes.set(key, value),
      getAttribute: key => attributes.get(key),
      remove: () => elements.delete(selector),
      get innerHTML() { return content; },
      set innerHTML(value) {
        content = value;
        if (selector !== '#nutri') return;
        for (const key of children) elements.delete(key);
        children.clear();
        for (const [, id] of value.matchAll(/\bid="([^"]+)"/g)) {
          const key = `#${id}`;
          elements.set(key, element(key));
          children.add(key);
        }
      },
    };
  }
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) elements.set(`#${id}`, element(`#${id}`));
  elements.set('.nutri-header h1', element('.nutri-header h1'));
  const $ = selector => elements.get(selector) ?? null;
  const activeMarkup = html.match(/<div class="nutri" id="nutri"[^>]*>([\s\S]*?)\n    <\/div>/)?.[1];
  assert.ok(activeMarkup, 'Use the actual nutrition layout, not fabricated selectors');
  $('#nutri').innerHTML = activeMarkup;
  $.pairReads = () => pairReads;
  const deps = {
    '../core/utils.js': {$, esc},
    '../core/auth.js': {requireAuth() {}, getSession: () => ({name: 'Test User'})},
    '../components/sidebar.js': {mountSidebar() {}},
    '../components/pdf-modal.js': {openPdfModal() {}},
    '../services/plan.service.js': {downloadPlanPdf() {}},
    '../core/config.js': {USE_MOCK: false},
    '../services/nutrition.service.js': {
      getNutritionPlan,
      generateNutritionPlan: () => assert.fail('Opening the page must not generate targets'),
    },
    '../services/plan-draft.service.js': {getSavedPlanPair: async () => {
      pairReads++;
      assert.ok(savedPair, 'Only a draft scenario may request saved-pair verification');
      return structuredClone(savedPair);
    }},
  };
  const context = createContext({document: {addEventListener: (name, callback) => events.set(name, callback)}});
  const page = new SourceTextModule(source, {context});
  await page.link(async specifier => {
    if (['../components/loading.js', '../components/plan-generation.js'].includes(specifier)) {
      return new SourceTextModule(
        await readFile(new URL('../js/' + specifier.slice(3), import.meta.url), 'utf8'), {context});
    }
    assert.ok(deps[specifier], `Unexpected page import ${specifier}`);
    const entries = Object.entries(deps[specifier]);
    return new SyntheticModule(entries.map(([name]) => name), function () {
      for (const [name, value] of entries) this.setExport(name, value);
    }, {context});
  });
  await page.evaluate();
  return $;
}

test('the nutrition page shows saved draft targets and points to workout generation without showing an active plan', async () => {
  const draft = await loadPlan({status: 'draft'});
  const $ = await renderPage(async () => draft, {savedPair: {
    assessment: 'verified', answers: {goal: 'cutting'}, revision: 7, stale: false,
    nutrition: {state: 'draft', plan: draft.plan}, workout: {state: 'missing', plan: null},
  }});
  assert.match($('#nutri').innerHTML, /href="workout-plan\.html"/);
  assert.match($('#nutri').innerHTML, /Nutrition plan saved as a draft/);
  assert.match($('#nutri').innerHTML, /2,160/);
  assert.match($('#nutri').innerHTML, /120 g/);
  assert.match($('#nutri').innerHTML, /Not active yet/);
  assert.equal($('#nutri-stats'), null, 'Do not mount the active nutrition statistics for a saved draft');
  assert.equal($.pairReads(), 1, 'Verify once without polling');
  assert.doesNotMatch($('#nutri').innerHTML, /Generate targets|What these numbers mean/);
});

for (const [goal, calories, balance, comparison] of [
  ['cutting', 2399.99, 'Deficit', /less than 1 kcal\/day below/i],
  ['maintenance', 2400, 'Maintenance', /0 kcal\/day difference/],
  ['conditioning', 2400, 'Maintenance', /0 kcal\/day difference/],
  ['lean-bulk', 2520.4, 'Surplus', /120 kcal\/day above/],
]) {
  test(`the page highlights ${balance} for ${goal} before rounding the display`, async () => {
    const $ = await renderPage(() => loadPlan({goal, calories}));
    const stats = $('#nutri-stats').innerHTML;
    assert.match(stats, new RegExp(`aria-current="true"[^>]*>\\s*${balance}\\s*<`));
    assert.equal((stats.match(/aria-current="true"/g) ?? []).length, 1);
    assert.match(stats, comparison);
    assert.doesNotMatch(stats, /2,399\.99|2,520\.4/);
    assert.match($('#card-mean').innerHTML, new RegExp(`For ${goal === 'lean-bulk' ? 'lean bulking' : goal}`, 'i'));
  });
}

test('active plans include food examples, saved notes, and the original disclaimer', async () => {
  const $ = await renderPage(() => loadPlan());
  assert.match($('#card-balance').innerHTML, /Your daily nutrition targets/);
  for (const food of ['tofu', 'oats', 'olive oil']) assert.match($('#card-balance').innerHTML, new RegExp(food));
  assert.match($('#card-mean').innerHTML, /Saved guidance\./);
  assert.match($('#card-mean').innerHTML, /Estimates only\. Consult a qualified professional for medical or dietary needs\./);
});

test('an empty plan keeps the generation prompt, and a failed read keeps the retry prompt', async () => {
  const empty = await renderPage(async () => ({plan: null, status: null}));
  assert.match(empty('#nutri').innerHTML, /Generate targets/);
  const failed = await renderPage(async () => { throw new Error('offline'); });
  assert.match(failed('#nutri').innerHTML, /role="alert".*Try again/s);
});
