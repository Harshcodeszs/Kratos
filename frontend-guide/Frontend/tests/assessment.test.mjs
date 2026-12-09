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
const {loadDraft, saveDraft, clearDraft, saveAssessment, interpretCustomText} = await import('../js/services/assessment.service.js');
const {flowFor, pruneAnswers, validateStep, validateCustom, STEPS, equipmentBranchReset, isComplete} = await import('../js/features/assessment-steps.js');
const {recognizeEquipment, confirmationOptions, confirmedEquipment} = await import('../js/features/equipment.js');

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

test('real wizard offers categorized equipment and explicit full-gym extras without changing legacy answers', () => {
  const full = flowFor({...ANSWERS, equipment: 'full-gym', equipmentMajor: undefined});
  const extras = full.find(step => step.id === 'equipment-major');
  assert.ok(extras);
  assert.deepEqual(extras.options.filter(option => option.category).map(option => option.value),
    ['kettlebell', 'leg_press', 'smith_machine', 'dip_bars',
      'resistance_bands', 'stability_ball', 'rowing_machine', 'jump_rope']);
  const limited = flowFor(ANSWERS).find(step => step.id === 'equipment-major');
  assert.ok(limited.options.some(option => option.value === 'dumbbells' && option.category === 'Free weights'));
  assert.ok(limited.options.some(option => option.value === 'rowing_machine' && option.category === 'Cardio'));
  assert.ok(flowFor({...ANSWERS, equipmentMajor: ['custom'], equipmentMajorCustom: 'rower'})
    .some(step => step.id === 'confirm-major'));
  const {dumbbellMax, ...expected} = ANSWERS;
  assert.deepEqual(pruneAnswers({...ANSWERS, equipment: 'full-gym',
    equipmentMajor: ['kettlebell'], dumbbellMax: undefined}),
  {...expected, equipment: 'full-gym', equipmentMajor: ['kettlebell']});
});

test('real custom equipment continues to typo confirmation before categorized selection', () => {
  const path = flowFor({...ANSWERS, equipment: 'custom', equipmentCustom: 'Dumbell',
    equipmentMajor: undefined, dumbbellMax: undefined});
  const equipmentIndex = path.findIndex(step => step.id === 'equipment');
  assert.equal(path[equipmentIndex + 1].id, 'confirm-equipment');
  assert.equal(path[equipmentIndex + 2].id, 'equipment-major');
  assert.deepEqual(recognizeEquipment('Dumbell'), [
    {text: 'Dumbell', code: 'dumbbells', kind: 'suggestion'},
  ]);
});

test('standalone DB is expanded for both equipment text fields without relaxing unsupported input', () => {
  for (const id of ['equipment', 'equipment-major']) {
    const step = STEPS.find(s => s.id === id);
    assert.deepEqual(validateCustom(step, 'DB'), {value: 'Dumbbells'});
    assert.ok(validateCustom(step, 'XY').error);
  }
});

test('previously saved full-gym answers remain complete without an extras answer', () => {
  const {equipmentMajor, dumbbellMax, ...legacy} = ANSWERS;
  assert.equal(isComplete({...legacy, equipment: 'full-gym'}), true);
  assert.deepEqual(pruneAnswers({...legacy, equipment: 'full-gym'}).equipmentMajor, undefined);
});

test('equipment alias recognition never grants typo or unsupported equipment without confirmation', () => {
  assert.deepEqual(recognizeEquipment('Cable machine, stationary bike and resistance band'), [
    {text: 'Cable machine', code: 'cable', kind: 'alias'},
    {text: 'stationary bike', code: 'bike', kind: 'alias'},
    {text: 'resistance band', code: 'resistance_bands', kind: 'alias'},
  ]);
  assert.deepEqual(recognizeEquipment('squat rak; magic machine'), [
    {text: 'squat rak', code: 'rack', kind: 'suggestion'},
    {text: 'magic machine', code: null, kind: 'unsupported'},
  ]);
  assert.deepEqual(confirmedEquipment({equipment: 'limited', equipmentMajor: ['dumbbells']},
    'squat rak; magic machine', ['rack', 'magic_machine']), ['dumbbells', 'rack']);
  assert.deepEqual(confirmedEquipment({equipment: 'limited', equipmentMajor: ['dumbbells']},
    'squat rak; magic machine', []), ['dumbbells']);
  assert.deepEqual(confirmedEquipment({equipment: 'full-gym', equipmentMajor: ['none']},
    'squat rak, kettlebell', ['rack', 'kettlebell']), ['kettlebell']);
});

test('confirmation shows one option per canonical code and retains unsupported phrases', () => {
  assert.deepEqual(confirmationOptions(recognizeEquipment('DB, Dumbbells, Dumbell; unknown device; rower')), [
    {text: 'DB, Dumbbells, Dumbell', code: 'dumbbells', kind: 'suggestion'},
    {text: 'unknown device', code: null, kind: 'unsupported'},
    {text: 'rower', code: 'rowing_machine', kind: 'alias'},
  ]);
});

test('repeated confirmed aliases save one equipment code even with duplicate prior selections', async () => {
  let sent;
  globalThis.fetch = async (_url, options) => {
    sent = JSON.parse(options.body).answers;
    return {ok: true, json: async () => ({answers: sent})};
  };
  const equipmentMajor = confirmedEquipment(
    {equipment: 'limited', equipmentMajor: ['dumbbells', 'dumbbells']},
    'DB, Dumbbells, Dumbell', ['dumbbells', 'dumbbells'],
  );
  const equipmentCustom = validateCustom(STEPS.find(step => step.id === 'equipment'), 'DB').value;
  await saveAssessment({...ANSWERS, equipment: 'custom', equipmentCustom, equipmentMajor});
  assert.equal(sent.equipmentCustom, 'Dumbbells');
  assert.deepEqual(sent.equipmentMajor, ['dumbbells']);
});

test('changing equipment mode clears stale selections before full-gym extras are requested', () => {
  assert.deepEqual(equipmentBranchReset('limited', 'full-gym'), {
    equipmentMajor: undefined, equipmentMajorCustom: undefined, dumbbellMax: undefined,
    equipmentCustom: undefined, confirmed: undefined, understood: undefined,
  });
  assert.deepEqual(equipmentBranchReset('full-gym', 'full-gym'), {});
});

test('real equipment text interpretation is deterministic and makes no AI request', async () => {
  globalThis.fetch = async () => { throw Error('No network call expected'); };
  assert.deepEqual((await interpretCustomText({kind: 'equipment', text: 'rower; unknown device'})).items, [
    {text: 'rower', code: 'rowing_machine', kind: 'alias'},
    {text: 'unknown device', code: null, kind: 'unsupported'},
  ]);
});

test('real equipment interpretation offers one confirmation per recognized code', async () => {
  globalThis.fetch = async () => { throw Error('No network call expected'); };
  assert.deepEqual((await interpretCustomText({kind: 'equipment', text: 'DB, Dumbbells, Dumbell'})).items, [
    {text: 'DB, Dumbbells, Dumbell', code: 'dumbbells', kind: 'suggestion'},
  ]);
});

test('only checked equipment suggestions enter the saved assessment', async () => {
  let sent;
  globalThis.fetch = async (_url, options) => {
    sent = JSON.parse(options.body).answers;
    return {ok: true, json: async () => ({answers: sent})};
  };
  const selected = confirmedEquipment({...ANSWERS, equipmentMajor: ['dumbbells', 'custom'],
    equipmentMajorCustom: 'rower and mystery machine'}, 'rower and mystery machine',
  ['rowing_machine', 'mystery_machine']);
  await saveAssessment({...ANSWERS, equipmentMajor: selected,
    equipmentMajorCustom: 'rower and mystery machine'});
  assert.deepEqual(sent.equipmentMajor, ['dumbbells', 'custom', 'rowing_machine']);
  assert.equal(sent.equipmentMajorCustom, 'rower and mystery machine');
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
