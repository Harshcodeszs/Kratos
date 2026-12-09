import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SourceTextModule, SyntheticModule, createContext} from 'node:vm';

test('profile validation fields reach the existing edit form without exposing server internals', async () => {
  const source = await readFile(new URL('../js/core/api.js', import.meta.url), 'utf8');
  const context = createContext({
    fetch: async () => ({ok: false, status: 422, json: async () => ({
      detail: {code: 'VALIDATION', message: 'Invalid profile',
        fields: {avatar: 'Picture not found'}},
    })}),
    FormData,
  });
  const module = new SourceTextModule(source, {context});
  await module.link(async (specifier) => {
    const deps = specifier === './config.js'
      ? {API_BASE: 'https://api.example/api', USE_MOCK: false}
      : {getAccessToken: async () => 'valid', clearSession: () => {}};
    return new SyntheticModule(Object.keys(deps), function () {
      for (const [name, value] of Object.entries(deps)) this.setExport(name, value);
    }, {context});
  });
  await module.evaluate();
  await assert.rejects(module.namespace.api('/me/profile', {method: 'PATCH'}),
    (error) => error.code === 'VALIDATION'
      && error.fields.avatar === 'Picture not found');
});
