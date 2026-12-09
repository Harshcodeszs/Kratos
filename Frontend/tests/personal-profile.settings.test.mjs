import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

test('returning to settings refreshes its short-lived signed avatar URL', async () => {
  const source = await readFile(new URL('../js/pages/profile-settings.js', import.meta.url), 'utf8');
  const elements = new Map(), windowEvents = new Map(), documentEvents = new Map();
  const $ = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      innerHTML: '', outerHTML: '', value: '',
      addEventListener() {}, setAttribute() {},
    });
    return elements.get(selector);
  };
  let reads = 0;
  const deps = {
    '../core/utils.js': {$, esc: String},
    '../core/config.js': {USE_MOCK: false},
    '../core/auth.js': {
      requireAuth: () => {}, getSession: () => ({name: 'Sam Lee'}),
      setSession: () => {}, clearSession: () => {},
    },
    '../components/sidebar.js': {mountSidebar: () => {}},
    '../components/toast.js': {toast: () => {}},
    '../components/dialog.js': {openDialog: () => {}},
    '../components/toggle.js': {initToggles: () => {}},
    '../core/avatar.js': {avatarHtml: ({src}) => `<img src="${src}">`},
    '../services/profile.service.js': {
      getProfile: async () => ({name: 'Sam Lee', email: 'sam@example.test',
        timezone: 'UTC', notificationsEnabled: true,
        details: {avatar: `https://signed.example/${++reads}`}}),
      saveAccount: () => {}, changePassword: () => {}, saveNotification: () => {},
      requestExport: () => {}, deleteAccount: () => {},
    },
  };
  const context = createContext({
    window: {addEventListener: (name, fn) => windowEvents.set(name, fn)},
    document: {visibilityState: 'visible',
      addEventListener: (name, fn) => documentEvents.set(name, fn)},
    location: {search: ''}, URLSearchParams, Intl,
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
  assert.equal(reads, 1);
  documentEvents.get('visibilitychange')();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 2);
  assert.match($('#pp-card').outerHTML, /https:\/\/signed\.example\/2/);
});
