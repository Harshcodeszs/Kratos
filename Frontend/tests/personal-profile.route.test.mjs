import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

test('signed-in real user can reach profile and community while admin remains deferred', async () => {
  const source = await readFile(new URL('../js/core/auth.js', import.meta.url), 'utf8');
  const storage = {getItem: (key) => key === 'kratos_auth'
    ? JSON.stringify({user: {id: 'owner'}, access_token: 'token'}) : null,
  removeItem() {}, setItem() {}};
  const location = {pathname: '/pages/app/profile.html', href: ''};
  const context = createContext({localStorage: storage, sessionStorage: storage,
    location, Date, JSON, URL, fetch: () => {}});
  const module = new SourceTextModule(source, {context});
  await module.link(() => new SyntheticModule(
    ['USE_MOCK', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY'],
    function () {
      this.setExport('USE_MOCK', false);
      this.setExport('SUPABASE_URL', 'https://demo.supabase.co');
      this.setExport('SUPABASE_PUBLISHABLE_KEY', 'public');
    }, {context},
  ));
  await module.evaluate();
  module.namespace.requireAuth();
  assert.equal(location.href, '');
  location.pathname = '/pages/app/community.html';
  module.namespace.requireAuth();
  assert.equal(location.href, '');
  location.pathname = '/pages/admin/reported-posts.html';
  module.namespace.requireAuth();
  assert.equal(location.href, '../app/profile-settings.html');
});
