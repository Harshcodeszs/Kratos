import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

const source = await readFile(new URL('../js/services/auth.service.js', import.meta.url), 'utf8');

async function authService(responses) {
  const calls = [];
  const deps = {
    '../core/config.js': {USE_MOCK: false},
    '../mock/mock-data.js': {MOCK: {}},
    '../core/api.js': {api() {}},
    '../core/auth.js': {
      authHeaders: token => ({Authorization: `Bearer ${token}`}), authURL: path => path,
      getAccessToken: async () => 'active-token', getSession: () => ({email:'old@example.test'}),
      setSession() {}, clearSession() {}, postLoginDestination() {},
    },
  };
  const context = createContext({URL, fetch: async (path, options) => {
    calls.push({path, ...options});
    const [status, data] = responses.shift();
    return {ok: status < 400, status, json: async () => data};
  }});
  const module = new SourceTextModule(source, {context});
  await module.link(name => {
    const entries = Object.entries(deps[name]);
    return new SyntheticModule(entries.map(([key]) => key), function () {
      entries.forEach(([key, value]) => this.setExport(key, value));
    }, {context});
  });
  await module.evaluate();
  return {auth:module.namespace, calls};
}

test('password change uses confirmed Auth identity and revokes the separate verification session', async () => {
  const {auth, calls} = await authService([
    [200, {id:'owner', email:'confirmed@example.test'}],
    [200, {access_token:'verification-token', user:{id:'owner'}}],
    [204, {}], [200, {}], [204, {}],
  ]);
  await auth.updatePassword('old password', 'NewPassword1');
  assert.deepEqual(calls.map(call => call.path), ['/user', '/token?grant_type=password', '/logout?scope=local', '/user', '/logout?scope=others']);
  assert.equal(JSON.parse(calls[1].body).email, 'confirmed@example.test');
  assert.equal(calls[2].headers.Authorization, 'Bearer verification-token');
  assert.equal(calls[3].headers.Authorization, 'Bearer active-token');
});

test('a password for another Auth identity cannot authorize a password change', async () => {
  const {auth, calls} = await authService([
    [200, {id:'owner', email:'confirmed@example.test'}],
    [200, {access_token:'verification-token', user:{id:'different'}}], [204, {}],
  ]);
  await assert.rejects(auth.updatePassword('old password', 'NewPassword1'), {code:'PASSWORD_VERIFY_FAILED'});
  assert.equal(calls.some(call => call.method === 'PUT'), false);
});

test('Auth email conflicts are reported without exposing the provider response', async () => {
  const {auth} = await authService([[422, {code:'email_exists', message:'private provider value'}]]);
  await assert.rejects(auth.updateEmail('taken@example.test'), {code:'EMAIL_TAKEN', message:'Authentication request failed'});
});
