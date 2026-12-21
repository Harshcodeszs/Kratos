import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext, SourceTextModule, SyntheticModule} from 'node:vm';

async function load(file, deps, globals = {}) {
  const context = createContext({Blob, AbortController, DOMException, URLSearchParams, ...globals});
  const module = new SourceTextModule(await readFile(new URL(file, import.meta.url), 'utf8'), {context});
  await module.link(name => {
    assert.ok(deps[name], `Unexpected import ${name}`);
    const entries = Object.entries(deps[name]);
    return new SyntheticModule(entries.map(([key]) => key), function () {
      entries.forEach(([key, value]) => this.setExport(key, value));
    }, {context});
  });
  await module.evaluate();
  return module.namespace;
}

async function apiFor(response) {
  const calls = [];
  let cleared = false;
  const module = await load('../js/core/api.js', {
    './config.js': {API_BASE: 'https://local.invalid/api', USE_MOCK: false},
    './auth.js': {getAccessToken: async () => 'local-token', clearSession: () => { cleared = true; }},
  }, {FormData, fetch: async (...args) => {
    calls.push(args);
    if (response instanceof Error) throw response;
    return response;
  }});
  return {api: module.api, calls, cleared: () => cleared};
}

const pdfResponse = (body = '%PDF-1.4\nlocal sample', type = 'application/pdf') => ({
  ok: true, status: 200,
  headers: new Headers({'Content-Type': type, 'Content-Disposition': 'attachment; filename="kratos-nutrition-plan-2026-12-21.pdf"'}),
  blob: async () => new Blob([body], {type}),
});

test('JSON defaults stay JSON; binary mode preserves authentication, errors and AbortSignal', async () => {
  const json = await apiFor({ok: true, status: 200, json: async () => ({saved: true})});
  assert.deepEqual(await json.api('/me'), {saved: true});
  const f = await apiFor(pdfResponse());
  const controller = new AbortController();
  const result = await f.api('/plan/pdf', {responseType: 'pdf', signal: controller.signal});
  assert.equal(await result.blob.text(), '%PDF-1.4\nlocal sample');
  assert.match(result.filename, /^kratos-nutrition/);
  assert.equal(f.calls[0][1].headers.Authorization, 'Bearer local-token');
  assert.equal(f.calls[0][1].signal, controller.signal);
  assert.equal(Object.hasOwn(f.calls[0][1], 'responseType'), false);
  const error = await apiFor({ok: false, status: 409, json: async () => ({detail: {
    code: 'STALE_ASSESSMENT', message: 'Check the saved assessment',
  }})});
  await assert.rejects(error.api('/plan/pdf', {responseType: 'pdf'}), {code: 'STALE_ASSESSMENT', status: 409});
  const unauthorized = await apiFor({ok: false, status: 401, json: async () => ({})});
  await assert.rejects(unauthorized.api('/plan/pdf', {responseType: 'pdf'}), {status: 401});
  assert.equal(unauthorized.cleared(), true);
});

test('invalid, oversized and mislabeled files are rejected instead of downloaded', async () => {
  for (const response of [pdfResponse('not a PDF'), pdfResponse('%PDF-local', 'application/json'),
    pdfResponse('%PDF-' + 'x'.repeat(5 * 1024 * 1024))]) {
    const f = await apiFor(response);
    await assert.rejects(f.api('/plan/pdf', {responseType: 'pdf'}), {code: 'PDF_RESPONSE'});
  }
});

test('rejected PDF response headers cancel the unused response body', async () => {
  let cancellations = 0;
  const response = pdfResponse('error', 'text/html');
  response.body = {cancel: async () => { cancellations++; }};
  const f = await apiFor(response);
  await assert.rejects(f.api('/plan/pdf', {responseType: 'pdf'}), {code: 'PDF_RESPONSE'});
  assert.equal(cancellations, 1);
});

test('AbortError is never converted to a generic network error', async () => {
  const f = await apiFor(new DOMException('Cancelled', 'AbortError'));
  await assert.rejects(f.api('/plan/pdf', {responseType: 'pdf'}), {name: 'AbortError'});
});

async function downloadFixture({abort = false} = {}) {
  const calls = [], urls = [], clicks = [];
  const controller = new AbortController();
  const module = await load('../js/services/plan.service.js', {
    '../core/config.js': {USE_MOCK: false},
    '../core/api.js': {api: async (path, options) => {
      calls.push([path, options]);
      if (abort) controller.abort();
      return {blob: new Blob(['%PDF-local']), filename: '../../unsafe.html'};
    }},
  }, {
    URL: {createObjectURL: () => { urls.push('created'); return 'blob:local'; },
      revokeObjectURL: value => urls.push(value)},
    document: {body: {append() {}}, createElement: name => {
      assert.equal(name, 'a');
      return {click() { clicks.push(this.download); }, remove() {}};
    }},
    setTimeout: callback => callback(),
  });
  return {download: module.downloadPlanPdf, calls, clicks, urls, signal: controller.signal};
}

test('download uses pinned GET, safe filename and cleans the blob URL', async () => {
  const f = await downloadFixture();
  await f.download({include: {nutrition: true, workout: false}, assessmentRevision: 7, signal: f.signal});
  assert.equal(f.calls[0][0], '/plan/pdf?workout=0&nutrition=1&assessmentRevision=7');
  assert.equal(f.calls[0][1].responseType, 'pdf');
  assert.equal(f.calls[0][1].signal, f.signal);
  assert.equal(f.calls[0][1].method ?? 'GET', 'GET');
  assert.deepEqual(f.clicks, ['kratos-plan.pdf']);
  assert.deepEqual(f.urls, ['created', 'blob:local']);
});

test('no selection or missing revision never fetches; cancellation after response never starts download', async () => {
  const f = await downloadFixture({abort: true});
  await assert.rejects(f.download({include: {nutrition: false, workout: false}, assessmentRevision: 7}));
  await assert.rejects(f.download({include: {nutrition: true, workout: false}}));
  assert.equal(f.calls.length, 0);
  await assert.rejects(f.download({include: {nutrition: true, workout: false}, assessmentRevision: 7, signal: f.signal}), {name: 'AbortError'});
  assert.equal(f.clicks.length, 0);
  assert.equal(f.urls.length, 0);
});

async function modalFixture({verify, download, origin = 'nutrition'}) {
  const events = new Map(), notices = [], nodes = new Map();
  const node = () => ({innerHTML: '', textContent: '', disabled: false, checked: false,
    handlers: new Map(), focus() {}, addEventListener(name, callback) { this.handlers.set(name, callback); }});
  for (const key of ['#pdf-title', '#pdf-sub', '#pdf-side', '#pdf-go', '#pdf-cancel', '#inc-workout', '#inc-nutrition']) nodes.set(key, node());
  const side = nodes.get('#pdf-side');
  Object.defineProperty(side, 'innerHTML', {get() { return this.html ?? ''; }, set(value) {
    this.html = value;
    for (const key of ['#inc-workout', '#inc-nutrition']) {
      const tag = new RegExp(`<input[^>]*id="${key.slice(1)}"[^>]*>`).exec(value)?.[0];
      if (tag) { nodes.get(key).checked = /\bchecked\b/.test(tag); nodes.get(key).disabled = /\bdisabled\b/.test(tag); }
    }
  }});
  side.insertAdjacentHTML = (_, html) => { side.html = html + side.html; };
  const modal = {setAttribute() {},
    querySelector: selector => { assert.ok(nodes.has(selector), selector); return nodes.get(selector); },
    querySelectorAll: selector => {
      assert.ok(['.pdf-option input', 'button:not(:disabled), input:not(:disabled)'].includes(selector), selector);
      return ['#pdf-cancel', '#pdf-go', '#inc-workout', '#inc-nutrition']
        .filter(key => selector === '.pdf-option input' ? key.startsWith('#inc-') : !nodes.get(key).disabled)
        .map(key => nodes.get(key));
    }};
  const backdrop = node();
  const root = {innerHTML: '', querySelector: selector => {
    assert.ok(['.modal', '.modal-backdrop'].includes(selector));
    return selector === '.modal' ? modal : backdrop;
  }};
  const loading = await load('../js/components/loading.js', {});
  const module = await load('../js/components/pdf-modal.js', {
    './toast.js': {toast: message => notices.push(message)}, './loading.js': loading,
  }, {document: {getElementById: id => { assert.equal(id, 'modal-root'); return root; },
    addEventListener: (name, callback) => events.set(name, callback),
    removeEventListener: name => events.delete(name)}});
  module.openPdfModal({origin, verify, download, trigger: {focus() {}}});
  await new Promise(resolve => setImmediate(resolve));
  return {nodes, notices, root, cancel: () => nodes.get('#pdf-cancel').handlers.get('click')(),
    go: () => nodes.get('#pdf-go').onclick()};
}

const activeContext = {assessment: 'verified', revision: 7,
  nutrition: {state: 'active', plan: {calories: 2047}},
  workout: {state: 'active', plan: {days: [{exercises: [{}, {}]}]}}};

test('modal verifies active sections, defaults to its origin and announces download initiation only', async () => {
  const requests = [];
  const f = await modalFixture({verify: async () => activeContext, download: async options => { requests.push(options); return {started: true}; }});
  assert.equal(f.nodes.get('#inc-nutrition').checked, true);
  assert.equal(f.nodes.get('#inc-workout').checked, false);
  await f.go();
  assert.equal(requests[0].assessmentRevision, 7);
  assert.equal(requests[0].include.workout, false);
  assert.equal(f.root.innerHTML, '');
  assert.deepEqual(f.notices, ['Your PDF download has started.']);
});

test('modal excludes drafts/unverifiable counterparts and cancellation aborts actual preparation', async () => {
  for (const state of ['draft', 'unverifiable']) {
    let signal;
    const f = await modalFixture({verify: async () => ({...activeContext, workout: {state, plan: null}}),
      download: options => { signal = options.signal; return new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')))); }});
    assert.equal(f.nodes.get('#inc-workout').disabled, true);
    const pending = f.go();
    f.cancel();
    await pending;
    assert.equal(signal.aborted, true);
    assert.equal(f.root.innerHTML, '');
    assert.equal(f.notices.length, 0);
  }
});

test('stale export errors require explicit rechecking; verification never exports automatically', async () => {
  let reads = 0, downloads = 0;
  const f = await modalFixture({verify: async () => { reads++; return activeContext; },
    download: async () => { downloads++; throw Object.assign(Error('Changed'), {code: 'STALE_ASSESSMENT', status: 409}); }});
  await f.go();
  assert.equal(reads, 1);
  assert.equal(downloads, 1);
  assert.match(f.nodes.get('#pdf-go').textContent, /Check/);
  await f.go();
  assert.equal(reads, 2);
  assert.equal(downloads, 1);
});

test('cancellation also aborts metadata verification and never starts the export', async () => {
  let signal;
  const f = await modalFixture({verify: options => {
    signal = options.signal;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError'))));
  }, download: () => assert.fail('Cancelled metadata must not export')});
  f.cancel();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(signal.aborted, true);
  assert.equal(f.notices.length, 0);
  assert.equal(f.root.innerHTML, '');
});

test('the workout origin and combined selection export only explicitly checked active sections', async () => {
  const requests = [];
  const f = await modalFixture({origin: 'workout', verify: async () => activeContext,
    download: async options => { requests.push(options); return {started: true}; }});
  assert.equal(f.nodes.get('#inc-workout').checked, true);
  assert.equal(f.nodes.get('#inc-nutrition').checked, false);
  f.nodes.get('#inc-nutrition').checked = true;
  await f.go();
  assert.equal(requests[0].include.workout, true);
  assert.equal(requests[0].include.nutrition, true);
});
