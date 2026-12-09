import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

const source = await readFile(new URL('../js/services/profile.service.js', import.meta.url), 'utf8');

async function profileService(responses) {
  const calls = [];
  const deps = {
    '../core/config.js': {USE_MOCK: false},
    '../mock/mock-data.js': {MOCK: {profile: {email: 'mock@example.test'}}},
    '../core/api.js': {api: async (path, options) => {
      calls.push({path, options});
      return typeof responses[path] === 'function'
        ? responses[path](options) : responses[path];
    }},
    '../core/auth.js': {getSession: () => ({id: 'owner', name: 'Sam Lee'})},
    './assessment.service.js': {compatibleAnswers: () => true},
    './auth.service.js': {updateEmail: async () => ({}), updatePassword: async () => ({})},
  };
  const context = createContext({Date, Intl, structuredClone, Object, URL, URLSearchParams,
    localStorage: {getItem: () => null}});
  const module = new SourceTextModule(source, {context});
  await module.link(async (specifier) => {
    const exports = deps[specifier];
    assert.ok(exports, `Unexpected import ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, {context});
  });
  await module.evaluate();
  return {service: module.namespace, calls};
}

const saved = {
  name: 'Sam Lee', email: 'sam@example.test', timezone: 'UTC',
  notificationsEnabled: true,
  details: {avatar: 'https://signed.example/first', avatarPath: 'owner/a.webp',
    bio: 'Training', coverBg: 'ember', since: '2025-04'},
};

test('real profile read refreshes signed avatar URL and preserves settings shape', async () => {
  let reads = 0;
  const {service} = await profileService({'/me/profile': () => ({
    ...saved, details: {...saved.details, avatar: `https://signed.example/${++reads}`},
  })});
  const first = await service.getProfile();
  const second = await service.getProfile();
  assert.equal(first.details.avatar, 'https://signed.example/1');
  assert.equal(second.details.avatar, 'https://signed.example/2');
  assert.equal(first.details.tenure.label, 'Started Apr 2025');
  const own = await service.getPublicProfile();
  assert.equal(own.id, 'owner');
  assert.equal(own.coverBg, 'ember');
  assert.equal(own.bio, 'Training');
});

test('real edit sends only allowlisted details and owner object path, never signed URL', async () => {
  const {service, calls} = await profileService({'/me/profile': saved});
  await service.updateMyProfile({
    avatar: 'https://signed.example/first', avatarPath: 'owner/new.webp',
    bio: 'New', coverBg: 'night', trainingSince: '2025-05',
  });
  const body = JSON.parse(calls[0].options.body);
  assert.deepEqual(body, {avatarPath: 'owner/new.webp', bio: 'New',
    coverBg: 'night', trainingSince: '2025-05'});
});

test('real upload sends raw original bytes rather than multipart data', async () => {
  const file = new Blob(['image bytes'], {type: 'image/png'});
  const {service, calls} = await profileService({'/me/avatar': {path: 'owner/new.webp', url: 'signed'}});
  const uploaded = await service.uploadAvatar({file});
  assert.equal(uploaded.path, 'owner/new.webp');
  assert.equal(calls[0].options.body, file);
  assert.equal(calls[0].options.headers['Content-Type'], 'image/png');
});
