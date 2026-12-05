import assert from 'node:assert/strict';
import {beforeEach, test} from 'node:test';

globalThis.localStorage = {getItem: () => null, setItem: () => {}, removeItem: () => {}};
globalThis.sessionStorage = {
  values: new Map(),
  getItem(key) { return this.values.get(key) ?? null; },
  setItem(key, value) { this.values.set(key, value); },
  removeItem(key) { this.values.delete(key); },
};
globalThis.KRATOS_CONFIG = {
  SUPABASE_URL: 'https://demo.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'publishable',
  API_BASE: 'http://localhost:8000/api',
};
globalThis.location = {href: 'http://localhost:5500/pages/app/nutrition-plan.html',
  pathname: '/pages/app/nutrition-plan.html'};
const {setSession, clearSession, requireAuth} = await import('../js/core/auth.js');
const {getNutritionPlan, generateNutritionPlan} = await import('../js/services/nutrition.service.js');
const saved = {
  plan: {
    id: 'plan', assessmentId: 'assessment', bmr: 1451.5, tdee: 2249.83,
    daily_calories: 2249.83, protein: 112, carbohydrates: 309.83,
    fat: 62.5, explanation: 'These are estimates.',
  },
  goal: {key: 'maintenance', label: 'Maintenance', level: 'Beginner'},
};

beforeEach(() => {
  clearSession();
  setSession({access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now()/1000+3600,
    user: {id: 'user-a'}});
});

test('nutrition page is accessible without unlocking deferred app pages', () => {
  requireAuth();
  assert.equal(location.href, 'http://localhost:5500/pages/app/nutrition-plan.html');
});

test('real nutrition service maps only persisted targets and explanation', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push([url, options]);
    return {ok: true, json: async () => saved};
  };
  const plan = await getNutritionPlan();
  assert.equal(plan.bmr, 1451.5);
  assert.equal(plan.calories, 2249.83);
  assert.equal(plan.macros.find(m => m.key === 'carbs').grams, 309.83);
  assert.equal(plan.guidance.body, 'These are estimates.');
  assert.deepEqual(plan.meals, []);
  assert.equal(plan.pdf, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'http://localhost:8000/api/nutrition-plan');
});

test('missing plan does not generate until explicitly requested', async () => {
  const methods = [];
  globalThis.fetch = async (url, options) => {
    methods.push(options?.method ?? 'GET');
    return {ok: true, json: async () => ({plan: null})};
  };
  assert.equal(await getNutritionPlan(), null);
  assert.deepEqual(methods, ['GET']);
  await generateNutritionPlan();
  assert.deepEqual(methods, ['GET', 'POST']);
});
