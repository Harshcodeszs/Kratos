import assert from 'node:assert/strict';
import {beforeEach, test} from 'node:test';

const store = () => {
  const data = new Map();
  return {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: k => data.delete(k),
  };
};
globalThis.localStorage = store();
globalThis.sessionStorage = store();
globalThis.location = {href: 'http://localhost:5500/pages/auth/login.html', pathname: '/pages/auth/login.html', search: '', hash: '', origin: 'http://localhost:5500'};
globalThis.KRATOS_CONFIG = {SUPABASE_URL: 'https://demo.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'publishable'};

const {setSession, getSession, clearSession, getAccessToken, requireAuth, postLoginDestination} = await import('../js/core/auth.js');
const {login, signup, requestPasswordReset, logout, recoveryToken, ROUTES} = await import('../js/services/auth.service.js');
const {mountSidebar} = await import('../js/components/sidebar.js');

beforeEach(() => {
  clearSession();
  sessionStorage.removeItem('kratos_after_login');
  globalThis.location.href = 'http://localhost:5500/pages/auth/login.html';
  globalThis.location.pathname = '/pages/auth/login.html';
  globalThis.fetch = async () => { throw Error('Unexpected request'); };
});

test('signup waits for confirmation and does not create a local session', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push([url, options]);
    return {ok: true, json: async () => ({user: {id: 'new'}})};
  };
  const result = await signup({name: 'Pat Doe', email: 'pat@example.test', password: 'StrongPass8'});
  assert.equal(result.pendingVerification, true);
  assert.equal(getSession(), null);
  assert.match(calls[0][0], /\/auth\/v1\/signup/);
  assert.equal(JSON.parse(calls[0][1].body).data.full_name, 'Pat Doe');
});

test('signup refuses names too long for the profile schema before contacting Auth', async () => {
  globalThis.fetch = async () => { throw Error('Should not contact Auth'); };
  await assert.rejects(
    signup({name: 'x'.repeat(101), email: 'pat@example.test', password: 'StrongPass8'}),
    error => error.code === 'INVALID',
  );
});

test('mock dashboard route is retained while real integration opens supported profile', () => {
  assert.equal(ROUTES.dashboard, '../app/dashboard.html');
  assert.equal(ROUTES.profile, '../app/profile-settings.html');
});

test('login uses Supabase password grant and verified backend profile', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push([url, options]);
    if (url.includes('/auth/v1/token')) return {ok: true, json: async () => ({access_token: 'access', refresh_token: 'refresh', expires_in: 3600})};
    if (url.includes('/api/me')) return {ok: true, json: async () => ({id: 'user-id', name: 'Pat', role: 'user', email: 'pat@example.test'})};
    if (url.includes('/api/assessment')) return {ok: true, json: async () => ({answers: {age: 24}})};
    throw Error('Unexpected request');
  };
  const result = await login({email: 'pat@example.test', password: 'StrongPass8', remember: false});
  assert.equal(result.redirect, '../app/profile-settings.html');
  assert.equal(getSession().name, 'Pat');
  assert.equal(calls[1][1].headers.Authorization, 'Bearer access');
  assert.equal(localStorage.getItem('kratos_auth'), null);
  assert.ok(sessionStorage.getItem('kratos_auth'));
});

test('schedule visit without a session resumes there after successful returning-user login only once', async () => {
  location.pathname = '/pages/app/workout-schedule.html';
  requireAuth();
  assert.equal(location.href, '../auth/login.html');
  globalThis.fetch = async url => {
    if (url.includes('/auth/v1/token')) return {ok: true, json: async () => ({access_token: 'access', refresh_token: 'refresh', expires_in: 3600})};
    if (url.includes('/api/me')) return {ok: true, json: async () => ({id: 'user-id', name: 'Pat', role: 'user'})};
    if (url.includes('/api/assessment')) return {ok: true, json: async () => ({answers: {age: 24}})};
    throw Error('Unexpected request');
  };
  const result = await login({email: 'pat@example.test', password: 'StrongPass8', remember: false});
  assert.equal(result.redirect, '../app/workout-schedule.html');
  const second = await login({email: 'pat@example.test', password: 'StrongPass8', remember: false});
  assert.equal(second.redirect, ROUTES.profile);
});

test('real workout session keeps its dated occurrence for signed-in users but requires login otherwise', () => {
  location.pathname = '/pages/app/workout-session.html';
  location.href = 'http://localhost:5500/pages/app/workout-session.html?day=dated-occurrence';
  setSession({access_token: 'access', refresh_token: 'refresh', user: {id: 'user-id'}});
  requireAuth();
  assert.equal(location.href, 'http://localhost:5500/pages/app/workout-session.html?day=dated-occurrence');

  clearSession();
  requireAuth();
  assert.equal(location.href, '../auth/login.html');
});

test('ordinary login cannot follow an arbitrary return URL or bypass assessment', async () => {
  let answers = {age: 24};
  globalThis.fetch = async url => {
    if (url.includes('/auth/v1/token')) return {ok: true, json: async () => ({access_token: 'access', refresh_token: 'refresh', expires_in: 3600})};
    if (url.includes('/api/me')) return {ok: true, json: async () => ({id: 'user-id', name: 'Pat', role: 'user'})};
    if (url.includes('/api/assessment')) return {ok: true, json: async () => ({answers})};
    throw Error('Unexpected request');
  };
  sessionStorage.setItem('kratos_after_login', 'https://attacker.example/');
  assert.equal((await login({email: 'pat@example.test', password: 'StrongPass8', remember: false})).redirect, ROUTES.profile);
  sessionStorage.setItem('kratos_after_login', 'schedule');
  answers = null;
  assert.equal((await login({email: 'pat@example.test', password: 'StrongPass8', remember: false})).redirect, ROUTES.assessment);
  assert.equal(postLoginDestination(ROUTES.profile), ROUTES.profile);
});

test('real-mode sidebar shows Workout Schedule after Workout Routine as current page', () => {
  const sidebar = {
    classList: {add() {}}, innerHTML: '',
    querySelector: () => ({addEventListener() {}}),
  };
  globalThis.document = {getElementById: () => sidebar};
  mountSidebar('schedule', {user: {name: 'Pat'}});
  assert.match(sidebar.innerHTML, /Workout routine.*Workout schedule/s);
  assert.match(sidebar.innerHTML, /href="\.\.\/app\/workout-schedule\.html"[^>]*aria-current="page"/);
});

test('new real-mode user is sent to the assessment when no saved answers exist', async () => {
  globalThis.fetch = async url => {
    if (url.includes('/auth/v1/token')) return {ok: true, json: async () => ({access_token: 'access', refresh_token: 'refresh', expires_in: 3600})};
    if (url.includes('/api/me')) return {ok: true, json: async () => ({id: 'user-id', name: 'Pat', role: 'user', email: 'pat@example.test'})};
    if (url.includes('/api/assessment')) return {ok: true, json: async () => ({answers: null})};
    throw Error('Unexpected request');
  };
  const result = await login({email: 'pat@example.test', password: 'StrongPass8', remember: false});
  assert.equal(result.redirect, '../onboarding/assessment.html');
});

test('refreshes expired session before returning a bearer token', async () => {
  setSession({access_token: 'old', refresh_token: 'refresh', expires_at: 1, user: {id: 'x'}}, false);
  globalThis.fetch = async (url) => {
    assert.match(url, /grant_type=refresh_token/);
    return {ok: true, json: async () => ({access_token: 'new', refresh_token: 'next', expires_in: 3600})};
  };
  assert.equal(await getAccessToken(), 'new');
  assert.equal(getSession().access_token, 'new');
});

test('forgot password does not reveal whether an email exists', async () => {
  globalThis.fetch = async () => ({ok: true, json: async () => ({})});
  assert.deepEqual(await requestPasswordReset({email: 'missing@example.test'}), {ok: true});
});

test('recovery accepts only Supabase recovery links and rejects unrelated fragments', () => {
  assert.equal(recoveryToken('#type=recovery&access_token=one'), 'one');
  assert.equal(recoveryToken('#type=signup&access_token=one'), null);
  assert.equal(recoveryToken('#access_token=one'), null);
});

test('logout revokes the refresh token and clears local state even if offline', async () => {
  setSession({access_token: 'access', refresh_token: 'refresh', expires_at: Date.now()/1000 + 3600, user: {id: 'x'}}, true);
  globalThis.fetch = async () => { throw Error('offline'); };
  await logout();
  assert.equal(getSession(), null);
});
