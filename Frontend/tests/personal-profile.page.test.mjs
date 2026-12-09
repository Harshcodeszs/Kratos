import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

const source = await readFile(new URL('../js/pages/profile.js', import.meta.url), 'utf8');

test('real personal profile displays editor without calling or showing deferred social features', async () => {
  const elements = new Map();
  const reads = [];
  const $ = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      innerHTML: '', style: {setProperty() {}}, addEventListener() {}, setAttribute() {},
    });
    return elements.get(selector);
  };
  const own = {id: 'owner', name: 'Sam Lee', avatar: null, coverBg: 'night',
    coverCss: 'linear-gradient(red,black)', bio: 'Training', trainingSince: null,
    tenure: null, mine: true};
  const deps = {
    '../core/utils.js': {$, esc: String},
    '../core/config.js': {USE_MOCK: false},
    '../core/auth.js': {requireAuth: () => {}, getSession: () => ({id: 'owner', name: 'Sam Lee'})},
    '../components/sidebar.js': {mountSidebar: () => {}},
    '../components/toast.js': {toast: () => {}},
    '../components/dialog.js': {openDialog: () => {}},
    '../core/avatar.js': {avatarHtml: () => '<span class="ava">SL</span>'},
    '../services/community.service.js': {
      getMemberProfile: async () => { throw Error('Social API must not load'); },
      toggleFollowUser: () => {}, likePost: () => {}, addComment: () => {},
    },
    '../services/profile.service.js': {
      getPublicProfile: async () => { reads.push(1); return own; },
      updateMyProfile: () => {}, uploadAvatar: () => {}, coverCssOf: () => '',
      isCoverValid: () => true, tenureOf: () => null, COVER_PRESETS: {},
      BIO_MAX: 160, AVATAR_TYPES: ['image/png'],
    },
  };
  const document = {title: '', visibilityState: 'visible', addEventListener() {}};
  const context = createContext({document, window: {addEventListener() {}},
    location: {search: '', replace() {}}, URLSearchParams, Set, Map, Number, Date, Object});
  const module = new SourceTextModule(source, {context});
  await module.link(async (specifier) => {
    const exports = deps[specifier];
    assert.ok(exports, `Unexpected import ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, {context});
  });
  await module.evaluate();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match($('#ap').innerHTML, /Edit profile/);
  assert.match($('#ap').innerHTML, /Training/);
  assert.doesNotMatch($('#ap').innerHTML, /posts|followers|following|Community/i);
  assert.equal(reads.length, 1);
});
