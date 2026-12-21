import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, createContext} from 'node:vm';

async function load(file, globals = {}) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const module = new SourceTextModule(source, {context: createContext(globals)});
  await module.link(() => { throw Error('Unexpected dependency'); });
  await module.evaluate();
  return module.namespace;
}

function mediaEnvironment(reduced) {
  const changes = new Map(), events = new Map();
  const preference = {matches: reduced, addEventListener: (name, fn) => changes.set(name, fn)};
  const video = {
    plays: 0, pauses: 0, removed: [],
    play() { this.plays++; return Promise.resolve(); },
    pause() { this.pauses++; },
    removeAttribute(name) { this.removed.push(name); },
    querySelector: () => null, closest: () => null,
  };
  return {
    preference, video, changes, events,
    globals: {
      document: {
        hidden: false, fonts: {ready: Promise.resolve()},
        querySelector: selector => selector === '.auth__video' ? video : null,
        querySelectorAll: selector => selector === 'video' ? [video] : [],
        addEventListener: (name, fn) => events.set(name, fn),
      },
      window: {
        matchMedia: () => preference,
        addEventListener: (name, fn) => events.set(name, fn),
      },
      setTimeout, clearTimeout,
    },
  };
}

test('landing videos remain paused for reduced motion, including visibility and interaction', async () => {
  const env = mediaEnvironment(true);
  await load('../js/pages/landing.js', env.globals);
  env.events.get('visibilitychange')();
  env.events.get('pointerdown')();
  assert.equal(env.video.plays, 0);
  assert.ok(env.video.pauses > 0);
  assert.ok(env.video.removed.includes('autoplay'));
});

test('landing videos respond to a changed motion preference without restarting in the background', async () => {
  const env = mediaEnvironment(false);
  await load('../js/pages/landing.js', env.globals);
  assert.equal(env.video.plays, 1);
  env.preference.matches = true;
  env.changes.get('change')();
  assert.ok(env.video.pauses > 0);
  env.globals.document.hidden = true;
  env.preference.matches = false;
  env.changes.get('change')();
  assert.equal(env.video.plays, 1);
  env.globals.document.hidden = false;
  env.events.get('visibilitychange')();
  assert.equal(env.video.plays, 2);
});

test('auth background respects motion preference changes after the page has opened', async () => {
  const env = mediaEnvironment(false);
  const auth = await load('../js/components/auth_form.js', env.globals);
  auth.initAuthVideo();
  env.preference.matches = true;
  env.changes.get('change')();
  assert.equal(env.video.plays, 1);
  assert.equal(env.video.pauses, 1);
});

test('request busy state uses the existing spinner without enabling a disabled control', async () => {
  const {setRequestBusy, loadingRing} = await load('../js/components/loading.js');
  const attrs = new Map(), classes = new Set();
  const button = {disabled: true, textContent: 'Preview changes',
    setAttribute: (key, value) => attrs.set(key, value),
    classList: {toggle: (key, on) => on ? classes.add(key) : classes.delete(key)}};
  setRequestBusy(button, true);
  assert.equal(attrs.get('aria-busy'), 'true');
  assert.ok(classes.has('is-loading'));
  assert.equal(button.textContent, 'Preview changes');
  setRequestBusy(button, false);
  assert.equal(attrs.get('aria-busy'), 'false');
  assert.equal(classes.has('is-loading'), false);
  assert.equal(button.disabled, true);
  assert.match(loadingRing(), /class="dlg-ring"/);
  assert.match(loadingRing(), /aria-hidden="true"/);
  assert.doesNotMatch(loadingRing(), /aria-valuenow|%|setTimeout/);
});

test('reduced-motion auth busy indicators do not rotate', async () => {
  const css = await readFile(new URL('../css/pages/auth.css', import.meta.url), 'utf8');
  for (const selector of ['.auth .btn--primary.is-busy::before', '.auth .btn--google.is-busy::before']) {
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion:reduce)'));
    assert.ok(reduced.includes(`${selector}{animation:none}`), `${selector} must be static`);
  }
});
