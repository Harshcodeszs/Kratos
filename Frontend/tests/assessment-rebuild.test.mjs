import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext, SourceTextModule, SyntheticModule} from 'node:vm';

const storage = {
  getItem: () => JSON.stringify({
    access_token: 'test', refresh_token: 'test', expires_at: Date.now() / 1000 + 3600,
    user: {id: 'owner'},
  }),
  removeItem() {},
};
globalThis.window = {location: {hostname: 'localhost'}};
globalThis.sessionStorage = storage;
globalThis.localStorage = storage;
const {saveAssessment} = await import('../js/services/assessment.service.js');
const profile = await import('../js/services/profile.service.js');
const assessmentSteps = await import('../js/features/assessment-steps.js');
const equipment = await import('../js/features/equipment.js');
const {rebuildPlans} = profile;
const {STEPS, validateStep} = assessmentSteps;
const answers = {
  age: 30, heightCm: 170, weightKg: 70, sex: 'female', activity: 'light',
  goal: 'maintenance', experience: 'some', sessionMinutes: 45,
  days: ['mon', 'fri'], preferredTime: '18:00', equipment: 'full-gym',
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {status});

test('save sends a revision and only explicit API fields after equipment normalization', async () => {
  globalThis.fetch = async (_url, request) => {
    assert.deepEqual(JSON.parse(request.body), {
      answers: {...answers, equipmentMajor: ['rowing_machine', 'custom'],
        equipmentMajorCustom: 'TRX strap'}, expectedRevision: 5,
    });
    return json({answers, revision: 6});
  };
  await saveAssessment({...answers, equipmentMajor: ['cable machine', 'rower', 'rowing_machine', 'custom'],
    equipmentMajorCustom: 'TRX strap', dumbbellMax: 'kg-20', physicalLimitations: [],
    confirmed: {equipmentMajorCustom: 'TRX strap'}, understood: {equipmentMajorCustom: []}}, {expectedRevision: 5});
});

test('resume pins both plan reads and schedule initialization to the saved revision', async () => {
  const calls = [];
  globalThis.fetch = async (url, request) => {
    const {pathname, search} = new URL(url);
    calls.push([request.method ?? 'GET', pathname, search]);
    if (pathname.endsWith('/assessment')) return json({answers, revision: 6});
    if (pathname.endsWith('/schedule')) {
      if (calls.some(([, path]) => path.endsWith('/initialize'))) {
        return json({routine: [], availability: {days: [], sessionMinutes: 45},
          occurrences: [], today: '2026-12-07', streak: {}});
      }
      return json({detail: {code: 'SCHEDULE_NOT_INITIALIZED'}}, 409);
    }
    return json({status: 'active', plan: {}});
  };
  await rebuildPlans({revision: 6});
  assert.deepEqual(calls, [
    ['GET', '/api/assessment', ''],
    ['GET', '/api/nutrition-plan', '?assessmentRevision=6'],
    ['GET', '/api/workout-plan', '?assessmentRevision=6'],
    ['GET', '/api/schedule', '?assessmentRevision=6'],
    ['POST', '/api/schedule/initialize', '?assessmentRevision=6'],
    ['GET', '/api/schedule', '?assessmentRevision=6'],
  ]);
});

test('resume refuses a revision superseded by another tab', async () => {
  globalThis.fetch = async (url) => {
    assert.equal(new URL(url).pathname, '/api/assessment');
    return json({answers, revision: 7});
  };
  await assert.rejects(rebuildPlans({revision: 6}), {code: 'STALE_ASSESSMENT'});
});

test('after a workout failure, retry reuses the saved assessment and draft nutrition', async () => {
  let revision = 5;
  let assessmentWrites = 0;
  let nutritionWrites = 0;
  let workoutWrites = 0;
  globalThis.fetch = async (url, request) => {
    const {pathname, searchParams} = new URL(url);
    const write = request.method === 'POST';
    if (pathname.endsWith('/assessment')) {
      if (request.method === 'PUT') {
        assert.equal(JSON.parse(request.body).expectedRevision, 5);
        assessmentWrites++;
        revision++;
      }
      return json({answers, revision});
    }
    assert.equal(searchParams.get('assessmentRevision'), '6');
    const active = workoutWrites >= 2;
    if (pathname.endsWith('/nutrition-plan')) {
      if (write) nutritionWrites++;
      return json({status: active ? 'active' : 'draft', plan: nutritionWrites ? {} : null});
    }
    if (pathname.endsWith('/workout-plan')) {
      if (write && ++workoutWrites === 1) return json({detail: 'Workout unavailable'}, 503);
      return json({status: workoutWrites >= 2 ? 'active' : 'draft', plan: workoutWrites >= 2 ? {} : null});
    }
    return json({routine: [], availability: {days: [], sessionMinutes: 45},
      occurrences: [], today: '2026-12-07', streak: {}});
  };
  let savedRevision;
  await assert.rejects(rebuildPlans({
    revision: 5,
    answers: {...answers, height: 170, weight: 70, session: 45},
  }, {onSaved: value => { savedRevision = value; }}), {status: 503});
  await rebuildPlans({revision: savedRevision});
  assert.equal(assessmentWrites, 1);
  assert.equal(nutritionWrites, 1);
  assert.equal(workoutWrites, 2);
});

test('onboarding age validation accepts only ages 18 through 65', () => {
  const age = STEPS.find(({id}) => id === 'age');
  assert.ok(validateStep(age, '17').error);
  assert.equal(validateStep(age, '18').value, 18);
  assert.equal(validateStep(age, '65').value, 65);
  assert.ok(validateStep(age, '66').error);
});

async function updatePage(assessment) {
  const source = await readFile(new URL('../js/pages/update-assessment.js', import.meta.url), 'utf8');
  const values = {
    '#ua-age': '30', '#ua-height': '170', '#ua-weight': '70', '#ua-sex': 'female',
    '#ua-activity': 'light', '#ua-goal': 'maintenance', '#ua-experience': 'some',
    'input[name="session"]:checked': '45',
  };
  const nodes = new Map();
  const $ = selector => {
    if (!nodes.has(selector)) nodes.set(selector, {
      value: values[selector] ?? '', innerHTML: '', dataset: {}, events: {},
      setAttribute() {}, focus() {}, addEventListener(name, callback) { this.events[name] = callback; },
    });
    return nodes.get(selector);
  };
  let checked = [];
  const $$ = selector => selector === '.ua-day[aria-pressed="true"]'
    ? answers.days.map(day => ({dataset: {day}})) : checked;
  let confirmation = '';
  const deps = {
    '../core/utils.js': {$, $$, esc: String},
    '../core/auth.js': {requireAuth() {}, getSession: () => ({name: 'Owner'})},
    '../components/sidebar.js': {mountSidebar() {}},
    '../components/toast.js': {toast: message => assert.fail(message)},
    '../components/dialog.js': {openDialog: () => ({
      el: {classList: {add() {}}, querySelector: () => ({addEventListener() {}})},
      set(html) { confirmation = html; },
    })},
    '../features/assessment-steps.js': assessmentSteps,
    '../features/equipment.js': equipment,
    '../services/profile.service.js': {
      OPTIONS: profile.OPTIONS, canResumeRebuild: async () => false,
      getAssessmentAnswers: async () => assessment,
      rebuildPlans: () => assert.fail('Unexpected rebuild'),
    },
  };
  const context = createContext({});
  const module = new SourceTextModule(source, {context});
  await module.link(specifier => {
    const exports = deps[specifier];
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, {context});
  });
  await module.evaluate();
  return {$, setChecked: value => { checked = value; }, getConfirmation: () => confirmation};
}

test('a direct visit to the update form without a saved assessment offers the start link', async () => {
  const {$} = await updatePage({answers:null});
  assert.match($('#ua').innerHTML, /haven’t saved a fitness assessment/);
  assert.match($('#ua').innerHTML, /onboarding\/assessment\.html/);
  assert.doesNotMatch($('#ua').innerHTML, /id="ua-form"|couldn’t load/);
});

test('update form preserves custom equipment and requires new details when switching', async () => {
  const {$, setChecked, getConfirmation} = await updatePage({
    revision: 5,
    answers: {...answers, height: 170, weight: 70, session: 45, equipment: 'custom',
      equipmentCustom: 'My home gym', equipmentMajor: ['none']},
  });
  assert.match($('#ua').innerHTML, /value="custom" selected/);
  assert.match($('#ua').innerHTML, /min="18" max="65"/);
  assert.match($('#ua-equipment-details').innerHTML, /value="My home gym"/);

  const events = $('#ua').events;
  const submit = () => events.submit({target: {id: 'ua-form'}, preventDefault() {}});
  events.change({target: {id: 'ua-equipment', value: 'limited'}});
  submit();
  assert.match($('#ua-equipment-err').textContent, /Select at least one/);
  assert.equal(getConfirmation(), '');
  const dumbbells = {name: 'equipmentMajor', checked: true, value: 'dumbbells'};
  setChecked([dumbbells]);
  events.change({target: dumbbells});
  submit();
  assert.equal($('#ua-equipment-err').textContent, 'Choose one to continue.');
  events.input({target: {dataset: {equipmentKey: 'dumbbellMax'}, value: 'kg-20'}});
  submit();
  assert.match(getConfirmation(), /Custom equipment → Limited gym equipment/);
  assert.match(getConfirmation(), /Up to 20 kg/);
});
