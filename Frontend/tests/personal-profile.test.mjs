import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

const source = await readFile(new URL('../js/services/profile.service.js', import.meta.url), 'utf8');

async function profileService(responses, updateEmail = async () => ({})) {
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
    './assessment.service.js': {compatibleAnswers: () => true, saveAssessment: () => assert.fail('Unexpected assessment save')},
    './schedule.service.js': {getSchedule: () => assert.fail('Unexpected schedule read')},
    './auth.service.js': {updateEmail, updatePassword: async () => ({})},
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

test('fitness summary maps the real assessment fields and displays days in training-week order', async () => {
  const {service, calls} = await profileService({'/assessment': {revision: 14, answers: {
    goal:'lean-bulk', experience:'beginner', weightKg:75, heightCm:175, activity:'moderate',
    days:['fri', 'mon', 'wed'], sessionMinutes:60, equipment:'dumbbells-mat',
  }}});
  const summary = await service.getFitnessSummary();
  assert.deepEqual(JSON.parse(JSON.stringify(summary)), {
    label:'Lean bulking · Beginner', body:'75 kg · 175 cm · Moderately active',
    schedule:'Mon, Wed, Fri · 60 minutes', equipment:'Dumbbells and mat',
  });
  assert.deepEqual(calls, [{path:'/assessment', options:undefined}]);
});

test('email failure returns already-saved account details without changing confirmed email', async () => {
  const updated = {...saved, name:'Samuel Lee'};
  const {service, calls} = await profileService({'/me': updated}, async () => {
    throw Object.assign(new Error('Request failed'), {code:'EMAIL_TAKEN'});
  });
  const result = await service.saveAccount({...updated, email:'taken@example.test'}, saved);
  assert.deepEqual(JSON.parse(calls[0].options.body), {name:'Samuel Lee'});
  assert.equal(result.detailsSaved, true);
  assert.equal(result.name, 'Samuel Lee');
  assert.equal(result.email, saved.email);
  assert.equal(result.emailError, 'EMAIL_TAKEN');
});

test('an email-only save does not write details and keeps the confirmed address when pending', async () => {
  const {service, calls} = await profileService({}, async email => {
    assert.equal(email, 'new@example.test');
    return {pendingVerification:true};
  });
  const result = await service.saveAccount({...saved, email:'new@example.test'}, saved);
  assert.equal(calls.length, 0);
  assert.equal(result.detailsSaved, false);
  assert.equal(result.pendingEmail, true);
  assert.equal(result.email, saved.email);
});

test('a details save never requests an untouched email that differs from the latest confirmed address', async () => {
  const {service} = await profileService({'/me': {...saved, name:'Samuel Lee', email:'confirmed@example.test'}},
    () => assert.fail('Unexpected email change request'));
  const result = await service.saveAccount({name:'Samuel Lee', timezone:'UTC'}, saved);
  assert.equal(result.email, 'confirmed@example.test');
  assert.equal(result.detailsSaved, true);
});
