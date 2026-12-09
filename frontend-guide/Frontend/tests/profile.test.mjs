import assert from 'node:assert/strict';
import {beforeEach, test} from 'node:test';

const store = () => {
  const data = new Map();
  return {getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k)};
};
globalThis.localStorage = store();
globalThis.sessionStorage = store();
globalThis.KRATOS_CONFIG = {SUPABASE_URL: 'https://demo.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'public', API_BASE: 'http://localhost:8000/api'};
globalThis.location = {href: 'http://localhost:5500/pages/app/profile-settings.html', pathname: '/pages/app/profile-settings.html'};
const {setSession, clearSession} = await import('../js/core/auth.js');
const {getProfile, saveAccount, changePassword, saveNotification} = await import('../js/services/profile.service.js');

beforeEach(() => {
  clearSession();
  setSession({
    access_token: 'valid', refresh_token: 'refresh', expires_at: Date.now()/1000 + 3600,
    user: {id: 'user-id', email: 'pat@example.test'},
  });
});

test('profile reads only persisted supported fields without a fake plan', async () => {
  globalThis.fetch = async () => ({ok: true, json: async () => ({
    name: 'Pat', email: 'pat@example.test', timezone: 'UTC', notificationsEnabled: true,
  })});
  const result = await getProfile();
  assert.deepEqual(result, {name: 'Pat', email: 'pat@example.test', timezone: 'UTC', notificationsEnabled: true});
});

test('profile update never sends email or privilege fields to FastAPI', async () => {
  const sent = [];
  globalThis.fetch = async (url, options) => {
    sent.push([url, options]);
    if (url.includes('/auth/v1/user')) return {ok: true, json: async () => ({})};
    return {ok: true, json: async () => ({name: 'Pat Doe', email: 'pat@example.test', timezone: 'UTC', notificationsEnabled: true})};
  };
  const result = await saveAccount({name: 'Pat Doe', email: 'pat@example.test', timezone: 'UTC'});
  assert.equal(result.name, 'Pat Doe');
  assert.deepEqual(JSON.parse(sent[0][1].body), {name: 'Pat Doe', timezone: 'UTC'});
});

test('email change stays pending in Auth and never overwrites profile email directly', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push([url, options]);
    if (url.includes('/auth/v1/user')) return {ok: true, json: async () => ({})};
    return {ok: true, json: async () => ({name: 'Pat Doe', email: 'pat@example.test', timezone: 'UTC', notificationsEnabled: true})};
  };
  const result = await saveAccount({name: 'Pat Doe', email: 'next@example.test', timezone: 'UTC'});
  assert.equal(result.email, 'pat@example.test');
  assert.equal(result.pendingEmail, true);
  assert.deepEqual(JSON.parse(calls[0][1].body), {name: 'Pat Doe', timezone: 'UTC'});
  assert.match(calls[1][0], /\/auth\/v1\/user/);
  assert.deepEqual(JSON.parse(calls[1][1].body), {email: 'next@example.test'});
});

test('single notification preference updates only own profile', async () => {
  let sent;
  globalThis.fetch = async (url, options) => {
    sent = [url, options];
    return {ok: true, json: async () => ({name: 'Pat', email: 'pat@example.test', timezone: 'UTC', notificationsEnabled: false})};
  };
  assert.deepEqual(await saveNotification({on: false}), {notificationsEnabled: false});
  assert.deepEqual(JSON.parse(sent[1].body), {notificationsEnabled: false});
});

test('password update verifies current password before changing it', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push([url, options]);
    return {ok: true, json: async () => url.includes('grant_type=password') ? {access_token: 'reauth'} : {}};
  };
  assert.deepEqual(await changePassword({current: 'old12345', next: 'new12345'}), {ok: true});
  assert.match(calls[0][0], /grant_type=password/);
  assert.match(calls[1][0], /\/auth\/v1\/logout/);
  assert.match(calls[1][0], /scope=local/);
  assert.equal(calls[1][1].headers.Authorization, 'Bearer reauth');
  assert.match(calls[2][0], /\/auth\/v1\/user/);
});

test('expired or invalid bearer request drops the local session', async () => {
  globalThis.fetch = async () => ({ok: false, status: 401, json: async () => ({})});
  await assert.rejects(getProfile(), error => error.status === 401);
  const {getSession} = await import('../js/core/auth.js');
  assert.equal(getSession(), null);
});
