import assert from 'node:assert/strict';
import {beforeEach, test} from 'node:test';

const store = () => {
  const data = new Map();
  return {getItem: key => data.get(key) ?? null, setItem: (key, v) => data.set(key, v), removeItem: key => data.delete(key)};
};
globalThis.localStorage = store();
globalThis.sessionStorage = store();
globalThis.KRATOS_CONFIG = {SUPABASE_URL: 'https://demo.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'publishable', API_BASE: 'http://localhost:8000/api'};
globalThis.location = {href: 'http://localhost:5500/pages/onboarding/assessment.html', pathname: '/pages/onboarding/assessment.html'};
const {clearSession, setSession} = await import('../js/core/auth.js');
const {loadDraft, saveDraft, clearDraft, saveAssessment} = await import('../js/services/assessment.service.js');
const {flowFor, pruneAnswers, validateStep, STEPS} = await import('../js/features/assessment-steps.js');

const ANSWERS = {
  age: 24, sex: 'female', heightCm: 168, weightKg: 64.5,
  activity: 'moderate', goal: 'conditioning', experience: 'beginner',
  sessionMinutes: 45, days: ['mon', 'wed'], equipment: 'limited',
  equipmentMajor: ['dumbbells'], dumbbellMax: 'kg-20', preferredTime: '18:30',
};

beforeEach(() => {
  clearSession();
  setSession({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now()/1000 + 3600,
    user: {id: 'user-a', email: 'pat@example.test'},
  });
  sessionStorage.removeItem('kratos_assessment_draft:user-a');
  sessionStorage.removeItem('kratos_assessment_draft:user-b');
});

test('real wizard omits prototype-only conditioning and cardio branch questions', () => {
  const ids = flowFor({...ANSWERS, hybridSplit: 'balanced', cardioLocation: ['outdoor']}).map(step => step.id);
  assert.ok(!ids.includes('hybrid-split'));
  assert.ok(!ids.includes('cardio-location'));
  assert.ok(!ids.some(id => id.startsWith('confirm-')));
  const cleaned = pruneAnswers({...ANSWERS, hybridSplit: 'balanced', cardioLocation: ['outdoor']});
  assert.deepEqual(cleaned, ANSWERS);
});

test('wizard validation rejects out-of-range times and unknown choices before save', () => {
  const time = STEPS.find(step => step.id === 'time');
  const goal = STEPS.find(step => step.id === 'goal');
  const days = STEPS.find(step => step.id === 'days');
  assert.ok(validateStep(time, '25:99').error);
  assert.ok(validateStep(goal, 'bulk').error);
  assert.ok(validateStep(days, ['mon', 'mon']).error);
  assert.ok(validateStep(days, ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']).value);
});

test('draft is stored only in current user session and does not write to API', async () => {
  globalThis.fetch = async url => {
    assert.match(url, /\/api\/assessment$/);
    return {ok: true, json: async () => ({answers: null})};
  };
  await saveDraft({answers: {age: 24}});
  assert.ok(sessionStorage.getItem('kratos_assessment_draft:user-a'));
  assert.equal(localStorage.getItem('kratos_assessment_draft:user-a'), null);
  assert.deepEqual((await loadDraft()).answers, {age: 24});
  setSession({access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now()/1000+3600, user: {id: 'user-b'}});
  assert.deepEqual((await loadDraft()).answers, {});
});

test('saved assessment loads from server when no local draft remains', async () => {
  globalThis.fetch = async () => ({ok: true, json: async () => ({answers: ANSWERS})});
  assert.deepEqual(await loadDraft(), {answers: ANSWERS, plan: null, saved: true, dirty: false});
});

test('final save sends ERD answers only and clears the session draft', async () => {
  await saveDraft({answers: ANSWERS});
  const sent = [];
  globalThis.fetch = async (url, options) => {
    sent.push([url, options]);
    return {ok: true, json: async () => ({answers: ANSWERS})};
  };
  const result = await saveAssessment({...ANSWERS, hybridSplit: 'balanced', cardioLocation: ['outdoor']});
  assert.deepEqual(result.answers, ANSWERS);
  assert.equal(sent[0][1].method, 'PUT');
  assert.deepEqual(JSON.parse(sent[0][1].body), {answers: ANSWERS});
  assert.equal(sessionStorage.getItem('kratos_assessment_draft:user-a'), null);
  assert.equal(sent.length, 1);
});

test('failed server save keeps this user’s session draft for retry', async () => {
  await saveDraft({answers: ANSWERS});
  globalThis.fetch = async () => ({ok: false, status: 503, json: async () => ({})});
  await assert.rejects(saveAssessment(ANSWERS), error => error.status === 503);
  assert.ok(sessionStorage.getItem('kratos_assessment_draft:user-a'));
});

test('failed server read does not mistake a local draft for a saved assessment', async () => {
  await saveDraft({answers: {age: 24}});
  globalThis.fetch = async () => ({ok: false, status: 503, json: async () => ({})});
  await assert.rejects(loadDraft(), error => error.status === 503);
  assert.ok(sessionStorage.getItem('kratos_assessment_draft:user-a'));
});

test('blocked session storage surfaces a draft error rather than pretending to save', async () => {
  const original = sessionStorage.setItem;
  sessionStorage.setItem = () => { throw Error('Storage blocked'); };
  try {
    await assert.rejects(saveDraft({answers: {age: 24}}), error => error.code === 'DRAFT_UNAVAILABLE');
  } finally {
    sessionStorage.setItem = original;
  }
});

test('revisiting a saved assessment with an unsent draft resumes the draft', async () => {
  await saveDraft({answers: {age: 28}});
  globalThis.fetch = async () => ({ok: true, json: async () => ({answers: ANSWERS})});
  assert.deepEqual(await loadDraft(), {answers: {age: 28}, plan: null, saved: true, dirty: true});
});
