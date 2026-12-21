import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, createContext} from 'node:vm';

async function component() {
  const context = createContext({});
  const module = new SourceTextModule(
    await readFile(new URL('../js/components/plan-generation.js', import.meta.url), 'utf8'), {context});
  await module.link(() => { throw Error('Presentation must not import services'); });
  await module.evaluate();
  return module.namespace;
}

for (const [kind, count, labels] of [
  ['workout', 4, ['Personalized workout routine', 'Exercises, sets, reps and rest', 'Training split', 'Tailored to you']],
  ['nutrition', 3, ['Daily calorie target', 'Protein, carbs and fats', 'Personalized guidance']],
]) {
  test(`${kind} preview matches the reference without fabricated results or completion controls`, async () => {
    const {planGeneration} = await component();
    const html = planGeneration({kind, body: '<fieldset id="real-fields"></fieldset>',
      actions: '<button id="real-action">Generate</button>', statusId: 'real-status'});
    assert.match(html, /class="card plan-build/);
    assert.equal((html.match(/class="plan-build__feature"/g) ?? []).length, count);
    for (const label of labels) assert.ok(html.includes(label));
    assert.match(html, /id="real-fields"/);
    assert.match(html, /id="real-action"/);
    assert.match(html, /id="real-status"[^>]*role="status"/);
    assert.match(html, /role="progressbar"[^>]*hidden/);
    assert.match(html, /What you will get/);
    assert.doesNotMatch(html, /aria-valuenow|Cancel|Start over|View my plan|\bReady\b|setTimeout/);
    assert.match(html, /aria-hidden="true"/);
  });
}

test('pending and failed request states update the same controls and announce plain status text', async () => {
  const {setGenerationState} = await component();
  const nodes = new Map();
  const root = {dataset: {kind: 'workout'}, querySelector: selector => {
    if (!nodes.has(selector)) nodes.set(selector, {textContent: '', hidden: true});
    return nodes.get(selector);
  }};
  const sameNode = root.querySelector('.plan-build__title');
  setGenerationState(root, {busy: true, message: 'Saving movement restrictions…'});
  assert.equal(root.dataset.state, 'loading');
  assert.equal(sameNode.textContent, 'Generating your routine');
  assert.equal(root.querySelector('[role="progressbar"]').hidden, false);
  assert.equal(root.querySelector('[role="status"]').textContent, 'Saving movement restrictions…');
  setGenerationState(root, {busy: false, message: '<error> Try again.'});
  assert.equal(root.dataset.state, 'idle');
  assert.equal(sameNode.textContent, 'Build your workout routine');
  assert.equal(root.querySelector('[role="progressbar"]').hidden, true);
  assert.equal(root.querySelector('[role="status"]').textContent, '<error> Try again.');
  assert.equal(root.querySelector('.plan-build__title'), sameNode);
});

test('nutrition pending copy never claims a server-side phase or percentage', async () => {
  const {setGenerationState} = await component();
  const nodes = new Map();
  const root = {dataset: {kind: 'nutrition'}, querySelector: selector => {
    if (!nodes.has(selector)) nodes.set(selector, {});
    return nodes.get(selector);
  }};
  setGenerationState(root, {busy: true, message: 'Preparing your personalized nutrition targets…'});
  assert.equal(root.querySelector('.plan-build__title').textContent, 'Generating your targets');
  assert.doesNotMatch(root.querySelector('.plan-build__description').textContent, /step|of 3|%|ready/i);
});
