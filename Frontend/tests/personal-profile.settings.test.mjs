import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

async function settings({plan = async () => null, save = async () => {}, password = async () => {}} = {}) {
  const source = await readFile(new URL('../js/pages/profile-settings.js', import.meta.url), 'utf8');
  const elements = new Map(), windowEvents = new Map(), documentEvents = new Map();
  const messages = [];
  let session = {id:'owner', name:'Sam Lee'};
  let reloads = 0;
  const $ = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      innerHTML: '', outerHTML: '', textContent: '', value: '', events: {},
      addEventListener(event, handler) { this.events[event] = handler; }, setAttribute() {}, focus() {},
    });
    return elements.get(selector);
  };
  let reads = 0;
  const deps = {
    '../core/utils.js': {$, esc: String},
    '../core/config.js': {USE_MOCK: false},
    '../core/auth.js': {
      requireAuth: () => {}, getSession: () => session,
      setSession: () => {}, clearSession: () => {},
    },
    '../components/sidebar.js': {mountSidebar: () => {}},
    '../components/toast.js': {toast: text => messages.push(text)},
    '../components/toggle.js': {initToggles: () => {}},
    '../core/avatar.js': {avatarHtml: ({src}) => `<img src="${src}">`},
    '../services/profile.service.js': {
      getProfile: async () => ({name: 'Sam Lee', email: 'sam@example.test',
        timezone: 'UTC', notificationsEnabled: true,
        details: {avatar: `https://signed.example/${++reads}`}}),
      getFitnessSummary: plan, saveAccount: save, changePassword: password, saveNotification: () => {},
    },
  };
  const context = createContext({
    window: {addEventListener: (name, fn) => windowEvents.set(name, fn)},
    document: {visibilityState: 'visible',
      addEventListener: (name, fn) => documentEvents.set(name, fn)},
    location: {search: '', reload() { reloads++; }}, URLSearchParams, Intl,
  });
  const module = new SourceTextModule(source, {context});
  await module.link(async (specifier) => {
    const exports = deps[specifier];
    assert.ok(exports, `Unexpected import ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, {context});
  });
  await module.evaluate();
  const submit = id => $('#pf').events.submit({target: {id}, preventDefault() {}});
  return {$, documentEvents, windowEvents, messages, submit, reads: () => reads,
    switchAccount() { session = {id:'other', name:'Different user'}; },
    reloads: () => reloads};
}

test('returning to settings refreshes its short-lived signed avatar URL', async () => {
  const {$, reads, documentEvents} = await settings();
  assert.match($('#pf').innerHTML, /id="pp-card"[\s\S]*signed\.example\/1/);
  assert.equal(reads(), 1);
  documentEvents.get('visibilitychange')();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads(), 2);
  assert.match($('#pp-card').outerHTML, /https:\/\/signed\.example\/2/);
});

test('settings renders a saved assessment summary and links to the existing editor', async () => {
  const {$} = await settings({plan: async () => ({
    label: 'Conditioning · Some experience', body: '75 kg · 175 cm · Moderately active',
    schedule: 'Mon, Fri · 60 minutes', equipment: 'Dumbbells and mat',
  })});
  assert.match($('#pf-summary').innerHTML, /Conditioning[\s\S]*75 kg · 175 cm[\s\S]*Mon, Fri · 60 minutes[\s\S]*Dumbbells and mat[\s\S]*update-assessment\.html/);
});

test('missing or unavailable assessment data leaves account settings usable', async () => {
  const missing = await settings();
  assert.match(missing.$('#pf-summary').innerHTML, /Start assessment/);
  assert.doesNotMatch(missing.$('#pf-summary').innerHTML, /update-assessment\.html/);
  const failed = await settings({plan: async () => { throw new Error('Unavailable'); }});
  assert.match(failed.$('#pf-summary').innerHTML, /Try again/);
  assert.match(failed.$('#pf').innerHTML, /id="acc-form"/);
});

test('unimplemented services are visible as Coming soon without action buttons', async () => {
  const {$} = await settings();
  const html = $('#pf').innerHTML;
  for (const action of ['Workout reminders', 'Schedule changes', 'Export my data', 'Delete account']) {
    assert.match(html, new RegExp(`${action}</span>\\s*<span[^>]*>Coming soon</span>`));
  }
  assert.doesNotMatch(html, /id="(?:export|delete)-btn"/);
});

test('account validation rejects a one-character name and a numeric timezone offset', async () => {
  let saves = 0;
  const {$, submit} = await settings({save: async () => { saves++; }});
  $('#acc-name').value = 'A';
  $('#acc-email').value = 'sam@example.test';
  $('#acc-timezone').value = 'UTC';
  await submit('acc-form');
  assert.match($('#acc-name-err').textContent, /2/);
  $('#acc-name').value = 'Samuel Lee';
  $('#acc-timezone').value = '+05:30';
  await submit('acc-form');
  assert.match($('#acc-timezone-err').textContent, /valid timezone/i);
  assert.equal(saves, 0);
});

test('saved details and pending email verification are shown separately', async () => {
  const {$, submit, messages} = await settings({save: async () => ({
    name:'Samuel Lee', email:'sam@example.test', timezone:'UTC', detailsSaved:true, pendingEmail:true,
  })});
  $('#acc-name').value = 'Samuel Lee';
  $('#acc-email').value = 'new@example.test';
  $('#acc-timezone').value = 'UTC';
  await submit('acc-form');
  assert.equal($('#acc-email').value, 'sam@example.test');
  assert.match($('#acc-email-status').textContent, /pending confirmation/i);
  assert.ok(messages.includes('Account details saved.'));
});

test('email failure keeps the proposed address available for retry after saving other details', async () => {
  const {$, submit, messages} = await settings({save: async () => ({
    name:'Samuel Lee', email:'sam@example.test', timezone:'UTC', detailsSaved:true, emailError:'EMAIL_TAKEN',
  })});
  $('#acc-name').value = 'Samuel Lee';
  $('#acc-email').value = 'taken@example.test';
  $('#acc-timezone').value = 'UTC';
  await submit('acc-form');
  assert.equal($('#acc-email').value, 'taken@example.test');
  assert.match($('#acc-email-err').textContent, /already in use/i);
  assert.ok(messages.includes('Account details saved.'));
});

test('switching accounts while an assessment read is pending clears the previous owner’s settings', async () => {
  let complete;
  let reads = 0;
  const {switchAccount, windowEvents, $, reloads} = await settings({
    plan: () => ++reads === 1 ? null : new Promise(resolve => { complete = resolve; }),
  });
  windowEvents.get('pageshow')({persisted:true});
  switchAccount();
  windowEvents.get('storage')?.({key:'kratos_auth'});
  complete({label:'Previous owner’s data'});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal($('#pf').innerHTML, '');
  assert.doesNotMatch($('#pf-summary').innerHTML, /Previous owner/);
  assert.equal(reloads(), 1);
});

test('a name-only change updates the confirmed email displayed without submitting an email request', async () => {
  let request;
  const {$, submit} = await settings({save: async data => {
    request = data;
    return {name:'Samuel Lee', email:'confirmed@example.test', timezone:'UTC', detailsSaved:true};
  }});
  $('#acc-name').value = 'Samuel Lee';
  $('#acc-email').value = 'sam@example.test';
  $('#acc-timezone').value = 'UTC';
  await submit('acc-form');
  assert.equal(request.email, undefined);
  assert.equal($('#acc-email').value, 'confirmed@example.test');
});
