import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

const source = await readFile(new URL('../js/pages/profile.js', import.meta.url), 'utf8');

const MEMBER = '00000000-0000-4000-8000-000000000005';
const FIRST = '00000000-0000-4000-8000-000000000006';
const SECOND = '00000000-0000-4000-8000-000000000007';

async function profilePage({search = '', getMember} = {}) {
  const elements = new Map();
  const reads = [];
  const postReads = [];
  const windowEvents = {};
  const documentEvents = {};
  const $ = (selector) => {
    if (!elements.has(selector)) elements.set(selector, {
      innerHTML: '', style: {setProperty() {}}, events: {},
      addEventListener(type, handler) { this.events[type] = handler; }, setAttribute() {}, focus() {},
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
    '../features/post-dialog.js': {openPostDialog: () => assert.fail('Unexpected composer')},
    '../services/community.service.js': {
      getMemberProfile: async (id, options) => {
        postReads.push('member');
        assert.ok(getMember, 'Member API must not load');
        return getMember(id, options);
      },
      getMyCommunityProfilePosts: async () => {
        postReads.push('own');
        return {postCount: 1, posts: [{id: 'one', caption: 'My workout', comments: []}]};
      },
      toggleFollowUser: () => {}, likePost: () => {}, addComment: () => {},
      updatePost: () => {}, deletePost: () => {},
    },
    '../services/profile.service.js': {
      getPublicProfile: async () => { reads.push(1); return own; },
      updateMyProfile: () => {}, uploadAvatar: () => {}, coverCssOf: () => '',
      isCoverValid: () => true, tenureOf: () => null, COVER_PRESETS: {},
      BIO_MAX: 160, AVATAR_TYPES: ['image/png'],
    },
  };
  const document = {title: '', visibilityState: 'visible',
    addEventListener(type, handler) { documentEvents[type] = handler; }};
  const context = createContext({document, window: {
    addEventListener(type, handler) { windowEvents[type] = handler; },
  }, location: {search, replace() {}}, URLSearchParams, Set, Map, Number, Date, Object});
  const module = new SourceTextModule(source, {context});
  await module.link(async (specifier) => {
    if (specifier === '../components/workout-achievement.js') {
      const card = new SourceTextModule(await readFile(new URL('../js/components/workout-achievement.js', import.meta.url), 'utf8'), {context});
      await card.link(() => new SyntheticModule(['esc'], function() {
        this.setExport('esc', deps['../core/utils.js'].esc);
      }, {context}));
      return card;
    }
    const exports = deps[specifier];
    assert.ok(exports, `Unexpected import ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, {context});
  });
  await module.evaluate();
  await new Promise((resolve) => setImmediate(resolve));
  return {$, reads, postReads, windowEvents, documentEvents};
}

test('real personal profile displays editor and own posts without calling deferred member features', async () => {
  const {$, reads, postReads} = await profilePage();
  assert.match($('#ap').innerHTML, /Edit profile/);
  assert.match($('#ap').innerHTML, /Training/);
  assert.match($('#ap').innerHTML, /Your posts/);
  assert.match($('#ap-posts').innerHTML, /My workout/);
  assert.doesNotMatch($('#ap').innerHTML, /followers|following/i);
  assert.equal(reads.length, 1);
  assert.deepEqual(postReads, ['own']);
});

const member = (id, text, cursor = null) => ({
  profile: {id: MEMBER, name:'Riley', bio:'Training outdoors', postCount:2,
    posts: id ? [{id, text, author:'Riley', topic:'Community', when:'Dec 19, 2026', mine:false}] : []},
  nextCursor: cursor,
});

test('member route renders a read-only profile and appends another page without loading self', async () => {
  const {$, reads} = await profilePage({search:`?id=${MEMBER}`, getMember: async (id, {cursor} = {}) => {
    assert.equal(id, MEMBER);
    return cursor ? member(SECOND, 'Second workout') : member(FIRST, 'First workout', 'next-cursor');
  }});
  assert.deepEqual(reads, []);
  assert.match($('#ap').innerHTML, /Training outdoors[\s\S]*Posts by Riley/);
  assert.doesNotMatch($('#ap').innerHTML, /Edit profile|Account settings|Create post|ap-follow/);
  assert.match($('#ap-posts').innerHTML, /First workout[\s\S]*community\.html#post-/);
  assert.doesNotMatch($('#ap-posts').innerHTML, /data-act="(?:like|edit-post|delete-post|comments)"/);
  await $('#ap-member-more').events.click({currentTarget: $('#ap-member-more')});
  assert.match($('#ap-posts').innerHTML, /First workout[\s\S]*Second workout/);
  assert.doesNotMatch($('#ap-member-pagination').innerHTML, /Load more/);
});

test('member profile 404 and invalid links show unavailable rather than loading the viewer', async () => {
  const missing = await profilePage({search:`?id=${MEMBER}`, getMember: async () => {
    throw Object.assign(new Error(), {status:404});
  }});
  assert.match(missing.$('#ap').innerHTML, /couldn’t find that member/i);
  assert.deepEqual(missing.reads, []);
  const invalid = await profilePage({search:'?id=invalid'});
  assert.match(invalid.$('#ap').innerHTML, /couldn’t find that member/i);
  assert.deepEqual(invalid.postReads, []);
});

test('empty member profile is distinct from a service outage and a later 404 clears its content', async () => {
  let fail;
  const {$, windowEvents} = await profilePage({search:`?id=${MEMBER}`, getMember: async () => {
    if (fail) throw Object.assign(new Error(), {status:fail});
    return member();
  }});
  assert.match($('#ap-posts').innerHTML, /Riley hasn’t posted yet/);
  fail = 404;
  windowEvents.pageshow({persisted:true});
  await new Promise(resolve => setImmediate(resolve));
  assert.match($('#ap').innerHTML, /couldn’t find that member/i);
  assert.doesNotMatch($('#ap').innerHTML, /Training outdoors/);
  const unavailable = await profilePage({search:`?id=${MEMBER}`, getMember: async () => {
    throw Object.assign(new Error(), {status:503});
  }});
  assert.match(unavailable.$('#ap').innerHTML, /Try again/);
});

test('a pagination failure leaves the visible page in place and retries the same cursor', async () => {
  let attempts = 0;
  const {$} = await profilePage({search:`?id=${MEMBER}`, getMember: async (_id, {cursor} = {}) => {
    if (!cursor) return member(FIRST, 'First workout', 'same-cursor');
    assert.equal(cursor, 'same-cursor');
    if (++attempts === 1) throw Object.assign(new Error(), {status:503});
    return member(SECOND, 'Second workout');
  }});
  const button = $('#ap-member-more');
  await button.events.click({currentTarget:button});
  assert.match($('#ap-posts').innerHTML, /First workout/);
  assert.match($('#ap-member-page-status').textContent, /Try again/);
  assert.equal(button.disabled, false);
  await button.events.click({currentTarget:button});
  assert.match($('#ap-posts').innerHTML, /First workout[\s\S]*Second workout/);
});

test('returning to the same tab keeps already loaded member posts in place', async () => {
  const {$, documentEvents} = await profilePage({search:`?id=${MEMBER}`, getMember: async (_id, {cursor} = {}) =>
    cursor ? member(SECOND, 'Second workout') : member(FIRST, 'First workout', 'next-cursor'),
  });
  const button = $('#ap-member-more');
  await button.events.click({currentTarget:button});
  documentEvents.visibilitychange();
  await new Promise(resolve => setImmediate(resolve));
  assert.match($('#ap-posts').innerHTML, /First workout[\s\S]*Second workout/);
});
