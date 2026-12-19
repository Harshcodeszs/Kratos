import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

test('real sidebar links own profile and community without exposing admin pages', async () => {
  const source = await readFile(new URL('../js/components/sidebar.js', import.meta.url), 'utf8');
  const element = {
    innerHTML: '', classList: {toggle() {}, contains: () => false},
    querySelector: () => null, closest: () => null,
    addEventListener() {},
  };
  const context = createContext({
    window: {matchMedia: () => ({matches: false, addEventListener() {}})},
    document: {getElementById: () => element},
    localStorage: {getItem: () => null}, requestAnimationFrame: () => {},
  });
  const deps = {
    '../core/auth.js': {getSession: () => ({name: 'Sam Lee'})},
    '../services/auth.service.js': {logout: () => {}},
    '../core/config.js': {USE_MOCK: false},
    '../core/api.js': {api: async (path) => {
      assert.equal(path, '/assessment');
      return {answers: {}};
    }},
  };
  const module = new SourceTextModule(source, {context});
  await module.link(async (specifier) => new SyntheticModule(
    Object.keys(deps[specifier]), function () {
      for (const [name, value] of Object.entries(deps[specifier])) this.setExport(name, value);
    }, {context},
  ));
  await module.evaluate();
  module.namespace.mountSidebar('view-profile', {user: {name: 'Sam Lee'}});
  await new Promise(resolve => setImmediate(resolve));
  assert.match(element.innerHTML, /href="profile\.html"/);
  assert.match(element.innerHTML, /href="community\.html"/);
  assert.doesNotMatch(element.innerHTML, /href="reported-posts\.html"/);
});
