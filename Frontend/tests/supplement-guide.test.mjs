import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext, SourceTextModule, SyntheticModule} from 'node:vm';

const source = await readFile(new URL('../js/pages/supplement-guide.js', import.meta.url), 'utf8');
const guide = {
  eligible: true, assessmentRevision: 7, experience: 'beginner', goal: 'Conditioning',
  banner: 'Food first.', checklist: [],
  items: [
    {key: 'electrolytes', id: 'a', name: 'Electrolytes', status: 'may_be_relevant', tag: 'May be relevant', reason: 'confirmed_need',
      guidance: 'An optional guide.', why: 'A training example.', safety: 'Check ingredients.'},
    {key: 'creatine', id: 'b', name: 'Creatine', status: 'not_currently_indicated', tag: 'Not currently indicated', reason: 'screening_incomplete',
      guidance: 'Safety screening is incomplete.', why: 'A training example.', safety: 'Check ingredients.'},
    {key: 'protein', id: 'c', name: 'Protein Powder', status: 'not_currently_indicated', tag: 'Not currently indicated', reason: 'no_confirmed_need',
      guidance: 'You reported that this need does not apply.', why: 'A training example.', safety: 'Check ingredients.'},
    {key: 'caffeine', id: 'd', name: 'Caffeine', status: 'educational_only', tag: 'Educational only',
      guidance: 'General information only.', why: 'A training example.', safety: 'Check ingredients.'},
  ],
};
const incompleteGuide = {
  ...guide,
  items: guide.items.map(item => item.key === 'caffeine' ? item : {
    ...item, status: 'not_currently_indicated', tag: 'Not currently indicated',
    reason: 'screening_incomplete', guidance: 'Safety screening is incomplete.',
  }),
};

async function render(payload = guide, {load = async () => payload, save = async () => payload} = {}) {
  const nodes = new Map();
  const windowEvents = {};
  const $ = selector => {
    if (!nodes.has(selector)) nodes.set(selector, {
      innerHTML: '', textContent: '', attributes: {}, events: {}, values: {}, focus() {},
      setAttribute(key, value) { this.attributes[key] = value; },
      addEventListener(key, callback) { this.events[key] = callback; },
      reset() { this.values = {}; },
      querySelector() { return $('#sup-submit'); },
    });
    return nodes.get(selector);
  };
  const deps = {
    '../core/utils.js': {$, esc: String},
    '../core/auth.js': {requireAuth() {}, getSession: () => ({name: 'Test'})},
    '../components/sidebar.js': {mountSidebar() {}},
    '../services/supplement.service.js': {
      getSupplementGuide: load,
      refreshSupplementRecommendations: async data => { result.request = data; return save(data); },
    },
  };
  const form = $('#supplement-confirmation');
  const result = {$, form, windowEvents};
  result.submit = () => form.events.submit({preventDefault() {}, currentTarget: form});
  const context = createContext({encodeURIComponent, window: {
    addEventListener(event, callback) { windowEvents[event] = callback; },
  }, FormData: class {
    constructor(form) { this.form = form; }
    get(key) { return this.form.values[key] ?? null; }
  }});
  const module = new SourceTextModule(source, {context});
  await module.link(specifier => {
    const entries = Object.entries(deps[specifier]);
    return new SyntheticModule(entries.map(([name]) => name), function () {
      entries.forEach(([name, value]) => this.setExport(name, value));
    }, {context});
  });
  await module.evaluate();
  return result;
}

test('conditional guidance and educational cards are separate, with distinct reasons', async () => {
  const {$} = await render();
  const html = $('#sup').innerHTML;
  assert.match($('#sup-results').innerHTML, /Safety screening is incomplete[\s\S]*You reported that this need does not apply/);
  assert.match(html, /Your supplement guidance[\s\S]*Explore supplements[\s\S]*Caffeine/);
  assert.doesNotMatch(html, /Demo controls/);
  assert.match(html, /does not establish medical suitability/);
});

test('screening submits explicit choices and leaves unanswered choices unset', async () => {
  const result = await render(incompleteGuide);
  result.form.values = {'protein-need': 'no', 'general-safety': 'unsure'};
  await result.submit();
  assert.deepEqual(JSON.parse(JSON.stringify(result.request)), {
    expectedRevision: 7, needs: {protein: 'no', creatine: null, electrolytes: null},
    safety: {general: 'unsure', protein: null, creatine: null, electrolytes: null},
  });
});

test('educational users do not get a screening form', async () => {
  const {$} = await render({...guide, eligible: false});
  assert.doesNotMatch($('#sup').innerHTML, /id="supplement-confirmation"/);
  assert.match($('#sup').innerHTML, /Explore supplements/);
});

test('a fresh load with only incomplete results opens the form without claiming a save', async () => {
  const {$, form} = await render(incompleteGuide);
  assert.equal(form.hidden, false);
  assert.equal($('#sup-saved').hidden, true);
});

test('an acknowledged save collapses and clears the form even if screening is incomplete', async () => {
  const result = await render(incompleteGuide);
  result.form.values = {'protein-need': 'yes'};
  await result.submit();
  assert.equal(result.form.hidden, true);
  assert.equal(result.$('#sup-saved').hidden, false);
  assert.deepEqual(result.form.values, {});
  assert.match(result.$('#sup-results').innerHTML, /Safety screening is incomplete/);
});

test('editing a saved guide keeps results visible and cancel discards the draft', async () => {
  const {$, form} = await render();
  assert.equal(form.hidden, true);
  assert.equal($('#sup-saved').hidden, false);
  $('#sup-update').events.click();
  assert.equal(form.hidden, false);
  assert.deepEqual(form.values, {});
  assert.match($('#sup-results').innerHTML, /An optional guide/);
  form.values = {'protein-safety': 'yes'};
  $('#sup-cancel').events.click();
  assert.equal(form.hidden, true);
  assert.equal($('#sup-saved').hidden, false);
  assert.deepEqual(form.values, {});
});

test('a failed save preserves answers and the displayed guidance for retry', async () => {
  let attempts = 0;
  const result = await render(guide, {save: async () => {
    if (++attempts === 1) throw new Error('Network error');
    return guide;
  }});
  result.$('#sup-update').events.click();
  result.form.values = {'creatine-need': 'yes'};
  await result.submit();
  assert.equal(result.form.hidden, false);
  assert.deepEqual(result.form.values, {'creatine-need': 'yes'});
  assert.match(result.$('#sup-results').innerHTML, /An optional guide/);
  assert.match(result.$('#sup-error').textContent, /try again/i);
  await result.submit();
  assert.equal(result.request.needs.creatine, 'yes');
  assert.equal(result.form.hidden, true);
});

test('answers cannot be edited while their save is pending', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const result = await render(incompleteGuide, {save: () => pending});
  result.form.values = {'general-safety': 'unsure'};
  const submission = result.submit();
  assert.equal(result.$('#sup-fields').disabled, true);
  assert.equal(result.request.safety.general, 'unsure');
  finish(incompleteGuide);
  await submission;
  assert.equal(result.$('#sup-fields').disabled, false);
});

test('a stale response removes old guidance and requires an explicit retry at the new revision', async () => {
  let loads = 0;
  let attempts = 0;
  const current = {...incompleteGuide, assessmentRevision: 8};
  const result = await render(guide, {
    load: async () => ++loads === 1 ? guide : current,
    save: async () => {
      if (++attempts === 1) throw Object.assign(new Error(), {code: 'STALE_ASSESSMENT'});
      return current;
    },
  });
  result.$('#sup-update').events.click();
  result.form.values = {'protein-need': 'yes'};
  await result.submit();
  assert.equal(result.$('#sup-saved').hidden, true);
  assert.equal(result.$('#sup-cancel').hidden, true);
  assert.doesNotMatch(result.$('#sup-results').innerHTML, /An optional guide/);
  assert.match(result.$('#sup-reconfirm').textContent, /assessment changed/i);
  assert.equal(result.request.expectedRevision, 7);
  assert.deepEqual(result.form.values, {'protein-need': 'yes'});
  await result.submit();
  assert.equal(result.request.expectedRevision, 8);
  assert.equal(result.form.hidden, true);
});

test('leaving the page clears unsubmitted screening answers', async () => {
  const {form, windowEvents} = await render(incompleteGuide);
  form.values = {'general-safety': 'yes'};
  windowEvents.pagehide();
  assert.deepEqual(form.values, {});
});
